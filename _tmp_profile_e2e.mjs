import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcrypt";
import mysql from "mysql2/promise";

const root = path.dirname(fileURLToPath(import.meta.url));
const db = await mysql.createConnection({ host: "localhost", port: 3306, user: "root", password: "", database: "DaliResolve" });

let pass = 0;
let fail = 0;
const P = (name, ok, extra = "") => {
  if (ok) pass += 1; else fail += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  | " + extra : ""}`);
};

const startApp = async (port) => {
  const child = spawn(process.execPath, ["index.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d.toString()));
  child.stderr.on("data", (d) => (log += d.toString()));
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`http://localhost:${port}/login`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return { child, log: () => log };
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`app did not start:\n${log.slice(-3000)}`);
};

const stopApp = async (child) => {
  if (!child || child.killed) return;
  child.kill("SIGKILL");
  await new Promise((r) => setTimeout(r, 800));
};

const session = (base) => {
  const jar = {};
  const cookie = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
  const store = (r) => {
    for (const c of (r.headers.getSetCookie ? r.headers.getSetCookie() : [])) {
      const [kv] = c.split(";");
      const i = kv.indexOf("=");
      jar[kv.slice(0, i)] = kv.slice(i + 1);
    }
  };
  return {
    async get(p) {
      const r = await fetch(base + p, { headers: { cookie: cookie() }, redirect: "manual", signal: AbortSignal.timeout(20000) });
      store(r);
      return { r, body: await r.text() };
    },
    async post(p, data) {
      const r = await fetch(base + p, {
        method: "POST",
        redirect: "manual",
        headers: { cookie: cookie(), "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(data),
        signal: AbortSignal.timeout(20000)
      });
      store(r);
      return { r, body: await r.text() };
    },
    async upload(p, form) {
      const r = await fetch(base + p, {
        method: "POST",
        redirect: "manual",
        headers: { cookie: cookie() },
        body: form,
        signal: AbortSignal.timeout(20000)
      });
      store(r);
      return { r, body: await r.text() };
    }
  };
};

const csrf = (html) => {
  const m = html.match(/name="_csrf" value="([^"]+)"/);
  return m ? m[1] : null;
};
const loc = (r) => r.headers.get("location");

const login = async (base, email, password) => {
  const s = session(base);
  const page = await s.get("/login");
  const out = await s.post("/login", { _csrf: csrf(page.body), email, password });
  return { s, out };
};

/* --------------------------------------------------------------- fixtures */
const PASSWORD = "password1";
const NEW_PASSWORD = "newpassword2";
const hash = await bcrypt.hash(PASSWORD, 12);
const emails = [
  "prof.customer@example.com", "prof.other@example.com",
  "prof.staff@example.com", "prof.manager@example.com"
];
await db.query("DELETE FROM notifications WHERE userId IN (SELECT id FROM users WHERE email IN (?))", [emails]);
await db.query("DELETE FROM status_logs WHERE changedBy IN (SELECT id FROM users WHERE email IN (?))", [emails]);
await db.query("DELETE FROM assignments WHERE staffId IN (SELECT id FROM users WHERE email IN (?))", [emails]);
await db.query("DELETE FROM complaints WHERE customerId IN (SELECT id FROM users WHERE email IN (?))", [emails]);
await db.query("DELETE FROM users WHERE email IN (?)", [emails]);

const insertUser = async (name, email, username, role, extra = {}) => {
  const [res] = await db.query(
    "INSERT INTO users (name,email,username,password,phone,deliveryAddress,employeeId,department,position,role,isActive,createdAt,updatedAt) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,1,NOW(),NOW())",
    [name, email, username, hash, extra.phone || null, extra.deliveryAddress || null,
      extra.employeeId || null, extra.department || null, extra.position || null, role]
  );
  return res.insertId;
};

const customerId = await insertUser("Profile Customer", "prof.customer@example.com", "prof_customer", "customer");
const otherId = await insertUser("Other Customer", "prof.other@example.com", "prof_other", "customer");
const staffId = await insertUser("Profile Staff", "prof.staff@example.com", "prof_staff", "staff", {
  employeeId: "EMP-001", department: "Customer Care", position: "Support Specialist"
});
const managerId = await insertUser("Profile Manager", "prof.manager@example.com", "prof_manager", "manager", {
  employeeId: "MGR-001", department: "Operations", position: "Operations Manager"
});

const [[category]] = await db.query("SELECT id FROM categories ORDER BY id ASC LIMIT 1");

const [openRes] = await db.query(
  "INSERT INTO complaints (ticketNo,subject,description,priority,status,slaDueAt,customerId,categoryId,createdAt,updatedAt) " +
  "VALUES ('PRF-OPEN-1','Open profile ticket','Open ticket for profile tests','Medium','Investigating',DATE_ADD(NOW(), INTERVAL 1 DAY),?,?,NOW(),NOW())",
  [customerId, category.id]
);
const [closedRes] = await db.query(
  "INSERT INTO complaints (ticketNo,subject,description,priority,status,slaDueAt,customerId,categoryId,closedAt,createdAt,updatedAt) " +
  "VALUES ('PRF-CLOSED-1','Resolved profile ticket','Resolved ticket for profile tests','Low','Resolved',NOW(),?,?,NOW(),NOW(),NOW())",
  [customerId, category.id]
);
await db.query(
  "INSERT INTO assignments (complaintId,staffId,assignedBy,assignedAt,active,createdAt,updatedAt) VALUES (?,?,?,NOW(),1,NOW(),NOW())",
  [openRes.insertId, staffId, managerId]
);
await db.query(
  "INSERT INTO assignments (complaintId,staffId,assignedBy,assignedAt,active,createdAt,updatedAt) VALUES (?,?,?,NOW(),0,NOW(),NOW())",
  [closedRes.insertId, staffId, managerId]
);
await db.query(
  "INSERT INTO status_logs (complaintId,changedBy,fromStatus,toStatus,note,createdAt,updatedAt) VALUES (?,?,'Investigating','Resolved','Profile test resolution',NOW(),NOW())",
  [closedRes.insertId, staffId]
);

/* -------------------------------------------------------------------- run */
const BASE = "http://localhost:3100";
const app = await startApp(3100);

try {
  /* ---- A. authentication ---- */
  const anon = session(BASE);
  let { r } = await anon.get("/profile");
  P("A1 profile requires sign-in", r.status === 302 && loc(r) === "/login", `status ${r.status} -> ${loc(r)}`);
  ({ r } = await anon.get("/profile/avatar"));
  P("A2 avatar requires sign-in", r.status === 302 && loc(r) === "/login", `status ${r.status}`);

  /* ---- B. customer profile ---- */
  const { s: customer } = await login(BASE, "prof.customer@example.com", PASSWORD);
  let page = await customer.get("/profile");
  P("B1 customer profile loads", page.r.status === 200, `status ${page.r.status}`);
  P("B2 shows personal information", /Personal information/i.test(page.body));
  P("B3 shows account information", /Account information/i.test(page.body));
  P("B4 shows security settings", /Security settings/i.test(page.body));
  P("B5 shows customer shortcuts", /My complaints/i.test(page.body) && /Complaint history/i.test(page.body) && /File a complaint/i.test(page.body));
  P("B6 shows delivery address field", /deliveryAddress/i.test(page.body) && /Complete delivery address/i.test(page.body));
  P("B7 shows change-password form", /Update password/i.test(page.body) && /Current password/i.test(page.body));
  P("B8 shows account status and created date", /Account status/.test(page.body) && /Account created/.test(page.body));
  P("B9 customer cannot see staff employee fields", !/Employee ID<\/label>/i.test(page.body));
  P("B10 stats reflect complaints", />1<\/strong>/.test(page.body) && /Total complaints/.test(page.body));

  const token = csrf(page.body);
  let out = await customer.post("/profile", {
    _csrf: token,
    name: "Updated Customer",
    username: "prof_customer_new",
    phone: "+63 917 123 4567",
    deliveryAddress: "123 Sample St, Barangay 1, Manila",
    role: "manager",
    isActive: "0",
    email: "hacked@example.com",
    employeeId: "EVIL-1"
  });
  P("B11 profile update redirects", out.r.status === 302 && loc(out.r) === "/profile?updated=1", `status ${out.r.status} -> ${loc(out.r)}`);

  let [[row]] = await db.query("SELECT name,username,phone,deliveryAddress,role,isActive,email,employeeId FROM users WHERE id = ?", [customerId]);
  P("B12 name, username, phone, address saved", row.name === "Updated Customer" && row.username === "prof_customer_new" && row.phone === "+63 917 123 4567" && /Manila/.test(row.deliveryAddress || ""));
  P("B13 role cannot be self-escalated", row.role === "customer", `role ${row.role}`);
  P("B14 status cannot be self-disabled", Number(row.isActive) === 1, `isActive ${row.isActive}`);
  P("B15 email cannot be self-changed", row.email === "prof.customer@example.com");
  P("B16 customer cannot set employee fields", row.employeeId === null);

  page = await customer.get("/profile?updated=1");
  P("B17 success notification shown", /profile has been updated/i.test(page.body));
  P("B18 updated name shown", /Updated Customer/.test(page.body));

  /* ---- C. validation + password ---- */
  page = await customer.get("/profile");
  out = await customer.post("/profile", { _csrf: csrf(page.body), name: "X", username: "prof_customer_new", phone: "" });
  P("C1 short name rejected", out.r.status === 422 && /2–120 characters/i.test(out.body), `status ${out.r.status}`);

  page = await customer.get("/profile");
  out = await customer.post("/profile", { _csrf: csrf(page.body), name: "Updated Customer", username: "bad user name!", phone: "" });
  P("C2 invalid username rejected", out.r.status === 422 && /Usernames use/i.test(out.body), `status ${out.r.status}`);

  page = await customer.get("/profile");
  out = await customer.post("/profile/password", { _csrf: csrf(page.body), currentPassword: "wrongpass1", password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD });
  P("C3 wrong current password rejected", out.r.status === 422 && /current password is incorrect/i.test(out.body), `status ${out.r.status}`);

  page = await customer.get("/profile");
  out = await customer.post("/profile/password", { _csrf: csrf(page.body), currentPassword: PASSWORD, password: "short1", confirmPassword: "short1" });
  P("C4 short new password rejected", out.r.status === 422 && /at least 8 characters/i.test(out.body), `status ${out.r.status}`);

  page = await customer.get("/profile");
  out = await customer.post("/profile/password", { _csrf: csrf(page.body), currentPassword: PASSWORD, password: NEW_PASSWORD, confirmPassword: "different2" });
  P("C5 mismatched passwords rejected", out.r.status === 422 && /do not match/i.test(out.body), `status ${out.r.status}`);

  page = await customer.get("/profile");
  out = await customer.post("/profile/password", { _csrf: csrf(page.body), currentPassword: PASSWORD, password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD });
  P("C6 password changed", out.r.status === 302 && loc(out.r) === "/profile?password=1", `status ${out.r.status} -> ${loc(out.r)}`);

  const relogin = await login(BASE, "prof.customer@example.com", NEW_PASSWORD);
  P("C7 new password works", loc(relogin.out.r) === "/dashboard", `-> ${loc(relogin.out.r)}`);

  /* ---- D. avatar upload ---- */
  page = await customer.get("/profile");
  let form = new FormData();
  form.append("_csrf", csrf(page.body));
  form.append("profilePicture", new Blob(["this is not an image"], { type: "image/png" }), "fake.png");
  out = await customer.upload("/profile/picture", form);
  P("D1 fake image rejected", out.r.status === 302 && /error=/.test(loc(out.r) || "") && /not a valid/i.test(decodeURIComponent(loc(out.r) || "")), `-> ${loc(out.r)}`);

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  page = await customer.get("/profile");
  form = new FormData();
  form.append("_csrf", csrf(page.body));
  form.append("profilePicture", new Blob([png], { type: "image/png" }), "avatar.png");
  out = await customer.upload("/profile/picture", form);
  P("D2 valid image uploaded", out.r.status === 302 && loc(out.r) === "/profile?picture=1", `-> ${loc(out.r)}`);

  [[row]] = await db.query("SELECT profilePicture FROM users WHERE id = ?", [customerId]);
  const avatarFile = row.profilePicture;
  P("D3 picture stored on profile", !!avatarFile && /\.png$/.test(avatarFile), `file ${avatarFile}`);

  let avatar = await customer.get("/profile/avatar");
  P("D4 avatar served to owner", avatar.r.status === 200 && /image\/png/.test(avatar.r.headers.get("content-type") || ""), `status ${avatar.r.status}`);

  const other = await login(BASE, "prof.other@example.com", PASSWORD);
  avatar = await other.s.get("/profile/avatar");
  P("D5 users without a picture get 404", avatar.r.status === 404, `status ${avatar.r.status}`);

  page = await customer.get("/profile?picture=1");
  P("D6 avatar shown after upload", /\/profile\/avatar/.test(page.body) && /picture has been updated/i.test(page.body));

  /* ---- E. complaint history ---- */
  let history = await customer.get("/complaints?history=1");
  P("E1 history page loads", history.r.status === 200 && /Complaint history/i.test(history.body), `status ${history.r.status}`);
  P("E2 history includes resolved ticket", /Resolved profile ticket/.test(history.body));
  P("E3 history excludes active ticket", !/Open profile ticket/.test(history.body));

  let active = await customer.get("/complaints");
  P("E4 active list includes open ticket", /Open profile ticket/.test(active.body));
  P("E5 active list links to history", /\/complaints\?history=1/.test(active.body));

  /* ---- F. staff profile ---- */
  const staff = await login(BASE, "prof.staff@example.com", PASSWORD);
  page = await staff.s.get("/profile");
  P("F1 staff profile loads", page.r.status === 200, `status ${page.r.status}`);
  P("F2 staff sees employee ID/department/position", /EMP-001/.test(page.body) && /Customer Care/.test(page.body) && /Support Specialist/.test(page.body));
  P("F3 employee fields are read-only", /id="employeeId"[^>]*readonly/.test(page.body) && /id="department"[^>]*readonly/.test(page.body));
  P("F4 staff sees assigned/handling links", /Assigned complaints/i.test(page.body) && /Handling history/i.test(page.body));
  P("F5 staff stats shown", /Assigned to me/.test(page.body) && /Total handled/.test(page.body));
  P("F6 staff has no password form", !/Update password/i.test(page.body) && /coordinate with the Manager/i.test(page.body));

  out = await staff.s.post("/profile", {
    _csrf: csrf(page.body),
    name: "Updated Staff",
    username: "prof_staff",
    phone: "09170000000",
    employeeId: "HACK-9",
    department: "Hacked Dept",
    position: "Hacked Position"
  });
  P("F7 staff profile update redirects", out.r.status === 302 && loc(out.r) === "/profile?updated=1", `-> ${loc(out.r)}`);
  [[row]] = await db.query("SELECT name,employeeId,department,position FROM users WHERE id = ?", [staffId]);
  P("F8 staff personal info saved", row.name === "Updated Staff");
  P("F9 staff cannot self-edit employee fields", row.employeeId === "EMP-001" && row.department === "Customer Care" && row.position === "Support Specialist");

  page = await staff.s.get("/profile");
  out = await staff.s.post("/profile/password", { _csrf: csrf(page.body), currentPassword: PASSWORD, password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD });
  P("F10 staff password change blocked", out.r.status === 403 && /manager/i.test(out.body), `status ${out.r.status}`);
  [[row]] = await db.query("SELECT password FROM users WHERE id = ?", [staffId]);
  P("F11 staff password unchanged", await bcrypt.compare(PASSWORD, row.password));

  /* ---- G. manager profile + audit ---- */
  const manager = await login(BASE, "prof.manager@example.com", PASSWORD);
  page = await manager.s.get("/profile");
  P("G1 manager profile loads", page.r.status === 200, `status ${page.r.status}`);
  P("G2 manager sees access level", /Full administrator/i.test(page.body));
  P("G3 manager sees admin shortcuts", /User management/i.test(page.body) && /Staff accounts/i.test(page.body) && /System activity/i.test(page.body));
  P("G4 manager sees audit log", /System activity and audit log/i.test(page.body) && /PRF-CLOSED-1/.test(page.body) && /Profile test resolution/.test(page.body));
  P("G5 manager sees role and status", /Operations Manager/.test(page.body) && /Manager/.test(page.body));

  out = await manager.s.post("/profile", {
    _csrf: csrf(page.body),
    name: "Profile Manager",
    username: "prof_manager",
    phone: "09171112222",
    employeeId: "MGR-009",
    department: "Service Operations",
    position: "Senior Manager",
    role: "customer",
    isActive: "0",
    email: "changed@example.com"
  });
  P("G6 manager profile update redirects", out.r.status === 302 && loc(out.r) === "/profile?updated=1", `-> ${loc(out.r)}`);
  [[row]] = await db.query("SELECT employeeId,department,position,role,isActive,email FROM users WHERE id = ?", [managerId]);
  P("G7 manager employee fields editable", row.employeeId === "MGR-009" && row.department === "Service Operations" && row.position === "Senior Manager");
  P("G8 manager cannot self-demote", row.role === "manager", `role ${row.role}`);
  P("G9 manager cannot self-disable", Number(row.isActive) === 1, `isActive ${row.isActive}`);
  P("G10 manager email unchanged", row.email === "prof.manager@example.com");

  /* ---- H. username uniqueness ---- */
  page = await other.s.get("/profile");
  out = await other.s.post("/profile", { _csrf: csrf(page.body), name: "Other Customer", username: "prof_customer_new", phone: "" });
  P("H1 duplicate username rejected", out.r.status === 409 && /already taken/i.test(out.body), `status ${out.r.status}`);
  [[row]] = await db.query("SELECT username FROM users WHERE id = ?", [otherId]);
  P("H2 duplicate username not applied", row.username === "prof_other", `username ${row.username}`);

  /* ---- I. CSRF ---- */
  out = await customer.post("/profile", { name: "No Token" });
  P("I1 profile update requires CSRF", out.r.status === 403, `status ${out.r.status}`);
  out = await customer.post("/profile/password", { currentPassword: PASSWORD, password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD });
  P("I2 password change requires CSRF", out.r.status === 403, `status ${out.r.status}`);

  /* ---- J. no leaked secrets ---- */
  P("J1 no password hashes in profile page", !/\\$2[aby]\\$/.test((await customer.get("/profile")).body));
  P("J2 server log has no password or hash", !/password1|newpassword2|\\$2[aby]\\$/.test(app.log()), "");
} finally {
  await stopApp(app.child);

  // Remove uploaded avatar file(s) used by the test before deleting accounts.
  const [[avatarRow]] = await db.query("SELECT profilePicture FROM users WHERE id = ?", [customerId]);
  if (avatarRow?.profilePicture) {
    try { await fs.unlink(path.join(root, "uploads", "avatars", path.basename(avatarRow.profilePicture))); } catch {}
  }

  await db.query("DELETE FROM notifications WHERE userId IN (SELECT id FROM users WHERE email IN (?))", [emails]);
  await db.query("DELETE FROM status_logs WHERE changedBy IN (SELECT id FROM users WHERE email IN (?)) OR complaintId IN (?,?)", [emails, openRes.insertId, closedRes.insertId]);
  await db.query("DELETE FROM assignments WHERE staffId IN (SELECT id FROM users WHERE email IN (?)) OR complaintId IN (?,?)", [emails, openRes.insertId, closedRes.insertId]);
  await db.query("DELETE FROM complaints WHERE id IN (?,?)", [openRes.insertId, closedRes.insertId]);
  await db.query("DELETE FROM users WHERE email IN (?)", [emails]);
  await db.end();

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}
