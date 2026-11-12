import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import inquirer from "inquirer";
import nodemailer from "nodemailer";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const envPath = path.join(root, ".env");

const ENV_KEYS = ["GMAIL_USER", "GMAIL_APP_PASSWORD", "GMAIL_FROM_NAME", "APP_BASE_URL"];

const mask = (value) => {
  const clean = String(value || "");
  if (clean.length <= 4) return "****";
  return `${clean.slice(0, 2)}${"*".repeat(Math.max(4, clean.length - 4))}${clean.slice(-2)}`;
};

const readEnv = () => {
  if (!fs.existsSync(envPath)) {
    console.error("No .env file found. Copy .env.example to .env first.");
    process.exit(1);
  }
  return fs.readFileSync(envPath, "utf8");
};

const upsertEnv = (content, updates) => {
  const lines = content.split(/\r?\n/);
  const seen = new Set();

  const next = lines.map((line) => {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (!match) return line;
    const key = match[1];
    if (!(key in updates)) return line;
    seen.add(key);
    return `${key}=${updates[key]}`;
  });

  const missing = Object.keys(updates).filter((key) => !seen.has(key));
  if (missing.length) {
    if (next.length && next[next.length - 1].trim() !== "") next.push("");
    next.push("# Gmail SMTP (added by scripts/setup-gmail.js)");
    for (const key of missing) next.push(`${key}=${updates[key]}`);
  }

  return next.join("\n").replace(/\n{3,}/g, "\n\n");
};

const args = process.argv.slice(2);
const nonInteractive = args.length >= 2;
let gmailUser = args[0];
let appPassword = args[1];

if (!nonInteractive) {
  console.log("\nDALIResolve · Gmail SMTP setup");
  console.log("You need a 16-character Google App Password (2-Step Verification must be ON).");
  console.log("Create one here: https://myaccount.google.com/apppasswords\n");

  const answers = await inquirer.prompt([
    {
      type: "input",
      name: "gmailUser",
      message: "Gmail address used to send reset codes:",
      validate: (value) => {
        const email = String(value || "").trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Enter a valid email address.";
        if (!/(@gmail\.com|@googlemail\.com)$/.test(email)) {
          return "Gmail SMTP needs a @gmail.com address (or a Google Workspace account).";
        }
        return true;
      }
    },
    {
      type: "password",
      name: "appPassword",
      message: "Google App Password (16 characters, spaces are fine):",
      mask: "*",
      validate: (value) => {
        const clean = String(value || "").replace(/\s+/g, "");
        if (clean.length !== 16) return "An App Password must be exactly 16 characters.";
        return true;
      }
    },
    {
      type: "input",
      name: "fromName",
      message: "Sender name shown in the email:",
      default: "DALIResolve"
    },
    {
      type: "input",
      name: "baseUrl",
      message: "Public app URL used in emails:",
      default: "http://localhost:3000"
    }
  ]);

  gmailUser = answers.gmailUser;
  appPassword = answers.appPassword;
  args[2] = answers.fromName;
  args[3] = answers.baseUrl;
}

gmailUser = String(gmailUser || "").trim().toLowerCase();
appPassword = String(appPassword || "").replace(/\s+/g, "");
const fromName = String(args[2] || process.env.GMAIL_FROM_NAME || "DALIResolve").trim();
const baseUrl = String(args[3] || process.env.APP_BASE_URL || "http://localhost:3000").trim().replace(/\/+$/, "");

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(gmailUser)) {
  console.error("Invalid Gmail address.");
  process.exit(1);
}
if (appPassword.length !== 16) {
  console.error("An App Password must be exactly 16 characters (spaces removed).");
  process.exit(1);
}

console.log("\nVerifying Gmail SMTP…");

const transporter = nodemailer.createTransport({
  host: "smtp.gmail.com",
  port: 465,
  secure: true,
  auth: { user: gmailUser, pass: appPassword }
});

try {
  await transporter.verify();
  console.log("SMTP login OK ✅");
} catch (error) {
  console.error("\nSMTP login FAILED ❌");
  console.error("Reason:", error.message);
  if (/EAUTH|Invalid login|Username and Password not accepted/i.test(error.message)) {
    console.error("\nFix this:");
    console.error("  1. Turn ON 2-Step Verification: https://myaccount.google.com/security");
    console.error("  2. Create a new App Password:  https://myaccount.google.com/apppasswords");
    console.error("  3. Paste the 16-character password exactly (no spaces needed).");
  }
  process.exit(1);
}

console.log(`Sending a test email to ${gmailUser}…`);
try {
  await transporter.sendMail({
    from: `"${fromName}" <${gmailUser}>`,
    to: gmailUser,
    subject: "DALIResolve SMTP test",
    text: "Your DALIResolve Gmail SMTP is configured correctly. Password reset codes will now be delivered to this inbox.",
    html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px">
      <div style="background:#a91680;color:#fff;padding:18px 24px;border-radius:10px 10px 0 0;font-weight:bold;font-size:18px">DALI<span style="font-weight:normal">Resolve</span></div>
      <div style="border:1px solid #e8e1e7;border-top:0;padding:24px;border-radius:0 0 10px 10px;color:#2b2430">
        <p style="margin:0 0 12px">Your Gmail SMTP is configured correctly. ✅</p>
        <p style="margin:0;color:#5c5361;font-size:14px;line-height:1.7">
          Password reset verification codes will now be delivered to this inbox.
        </p>
      </div>
    </div>`
  });
  console.log("Test email sent ✅  Check your inbox (and Spam).");
} catch (error) {
  console.error("\nTest email failed ❌");
  console.error("Reason:", error.message);
  process.exit(1);
}

const updates = {
  GMAIL_USER: gmailUser,
  GMAIL_APP_PASSWORD: appPassword,
  GMAIL_FROM_NAME: fromName,
  APP_BASE_URL: baseUrl
};

const content = readEnv();
const backupPath = `${envPath}.bak`;
fs.writeFileSync(backupPath, content, "utf8");
fs.writeFileSync(envPath, upsertEnv(content, updates), "utf8");

console.log("\nSaved to .env ✅");
console.log("  GMAIL_USER        :", gmailUser);
console.log("  GMAIL_APP_PASSWORD:", mask(appPassword), "(hidden)");
console.log("  GMAIL_FROM_NAME   :", fromName);
console.log("  APP_BASE_URL      :", baseUrl);
console.log("  previous .env     :", path.basename(backupPath));
console.log("\nRestart the server (npm start). The development code box will disappear");
console.log("and real verification codes will arrive in your Gmail inbox.\n");
