import bcrypt from "bcrypt";
import inquirer from "inquirer";
import { User, sequelize } from "../models/daliModels.js";
import { uniqueUsername } from "../utils/username.js";

try {
  await sequelize.authenticate();
  await sequelize.sync();
  const answers = await inquirer.prompt([
    { type: "input", name: "name", message: "Manager name:", validate: (value) => value.trim().length >= 2 || "Enter at least 2 characters." },
    { type: "input", name: "email", message: "Manager email:", validate: (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) || "Enter a valid email address." },
    {
      type: "password",
      name: "password",
      message: "Temporary password (8–72 UTF-8 bytes):",
      mask: "*",
      validate: (value) => value.length >= 8 && Buffer.byteLength(value, "utf8") <= 72 || "Use at least 8 characters and no more than 72 UTF-8 bytes."
    }
  ]);
  const email = answers.email.trim().toLowerCase();
  const existing = await User.findOne({ where: { email } });
  if (existing) throw new Error("An account already uses that email. No account was changed.");
  await User.create({
    name: answers.name.trim(),
    email,
    username: await uniqueUsername(email.split("@")[0]),
    password: await bcrypt.hash(answers.password, 12),
    role: "manager"
  });
  console.log("Manager account created. Sign in at /login and change the temporary password when password management is configured.");
} catch (error) {
  console.error("Could not create manager account:", error.message);
  process.exitCode = 1;
} finally {
  await sequelize.close();
}
