import bcrypt from "bcrypt";
import mysql from "mysql2/promise";

const db = await mysql.createConnection({ host: "localhost", user: "root", password: "", database: "DaliResolve" });
const email = "shot.manager@example.com";
await db.query("DELETE FROM users WHERE email = ?", [email]);
const hash = await bcrypt.hash("password1", 12);
const [res] = await db.query(
  "INSERT INTO users (name,email,username,password,phone,employeeId,department,position,role,isActive,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,1,NOW(),NOW())",
  ["Maria Santos", email, "maria.santos", hash, "0917 555 0100", "MGR-2041", "Service Operations", "Operations Manager", "manager"]
);
console.log(JSON.stringify({ id: res.insertId, email }));
await db.end();
