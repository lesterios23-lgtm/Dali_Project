
    /*
    MIT License
    
    Copyright (c) 2025 Christian I. Cabrera || XianFire Framework
    Mindoro State University - Philippines

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.
    */
    
import "dotenv/config";
import { Sequelize } from "sequelize";
import { Category, sequelize } from "./models/daliModels.js";
import { ensureSchema } from "./utils/ensureSchema.js";
import inquirer from "inquirer";

const database = process.env.DB_NAME || "DaliResolve";
if (!/^[A-Za-z0-9_]+$/.test(database)) throw new Error("DB_NAME may contain only letters, numbers, and underscores.");

const createDb = process.argv.includes("--yes") || (await inquirer.prompt([{
  type: "confirm",
  name: "createDb",
  message: `Create database '${database}' if it does not exist?`,
  default: true
}])).createDb;

let server;
try {
  if (createDb) {
    server = new Sequelize(
      "",
      process.env.DB_USER || "root",
      process.env.DB_PASSWORD || "",
      {
        host: process.env.DB_HOST || "localhost",
        port: Number(process.env.DB_PORT || 3306),
        dialect: "mysql",
        logging: false
      }
    );
    await server.query(`CREATE DATABASE IF NOT EXISTS \`${database}\``);
    console.log(`Database '${database}' is ready.`);
  }

  await sequelize.authenticate();

  // The password reset flow now uses 6-digit email verification codes stored in
  // password_reset_codes. Drop the obsolete link-token table if it still exists.
  const [legacyResetTables] = await sequelize.query(
    "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'password_resets'",
    { replacements: [database] }
  );
  if (legacyResetTables.length > 0) {
    await sequelize.query("DROP TABLE `password_resets`");
    console.log("Removed legacy password_resets table (replaced by password_reset_codes).");
  }

  await sequelize.sync();
  await ensureSchema();
  const [userColumns] = await sequelize.query("SHOW COLUMNS FROM `users`");
  const columnNames = new Set(userColumns.map((column) => column.Field));
  if (!columnNames.has("role")) {
    await sequelize.query("ALTER TABLE `users` ADD COLUMN `role` ENUM('customer','staff','manager') NOT NULL DEFAULT 'customer'");
  }
  if (!columnNames.has("isActive")) {
    await sequelize.query("ALTER TABLE `users` ADD COLUMN `isActive` TINYINT(1) NOT NULL DEFAULT 1");
  }

  // Profile information is stored on the existing users table. These columns
  // are added only when missing so re-running the migration is safe.
  const profileColumns = [
    ["username", "VARCHAR(40) NULL"],
    ["phone", "VARCHAR(30) NULL"],
    ["deliveryAddress", "TEXT NULL"],
    ["employeeId", "VARCHAR(40) NULL"],
    ["department", "VARCHAR(80) NULL"],
    ["position", "VARCHAR(80) NULL"],
    ["profilePicture", "VARCHAR(255) NULL"]
  ];
  for (const [column, definition] of profileColumns) {
    if (!columnNames.has(column)) {
      await sequelize.query(`ALTER TABLE \`users\` ADD COLUMN \`${column}\` ${definition}`);
      console.log(`Added users.${column}.`);
    }
  }

  const [userIndexes] = await sequelize.query("SHOW INDEX FROM `users`");
  const hasUniqueEmail = userIndexes.some((index) =>
    index.Column_name === "email" && Number(index.Non_unique) === 0
  );
  if (!hasUniqueEmail) {
    await sequelize.query("CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`)");
  }

  // Give every existing account a stable, unique display username derived from
  // its email local part. Email remains the login identity.
  const [existingUsernames] = await sequelize.query(
    "SELECT `id`, `email`, `username` FROM `users` ORDER BY `id` ASC"
  );
  const taken = new Set(
    existingUsernames
      .map((row) => String(row.username || "").toLowerCase())
      .filter(Boolean)
  );
  const sanitize = (value) => String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 34);
  let backfilled = 0;
  for (const row of existingUsernames) {
    if (row.username) continue;
    const localPart = String(row.email || "").split("@")[0];
    const base = sanitize(localPart) || `user${row.id}`;
    let candidate = base.length >= 3 ? base : `user${row.id}`;
    let suffix = 0;
    while (taken.has(candidate)) {
      suffix += 1;
      candidate = `${base.slice(0, 30)}${suffix}`;
    }
    taken.add(candidate);
    await sequelize.query("UPDATE `users` SET `username` = ? WHERE `id` = ?", {
      replacements: [candidate, row.id]
    });
    backfilled += 1;
  }
  if (backfilled > 0) console.log(`Generated usernames for ${backfilled} account(s).`);

  const hasUniqueUsername = (await sequelize.query("SHOW INDEX FROM `users`"))[0]
    .some((index) => index.Column_name === "username" && Number(index.Non_unique) === 0);
  if (!hasUniqueUsername) {
    await sequelize.query("CREATE UNIQUE INDEX `users_username_unique` ON `users` (`username`)");
  }
  await Category.bulkCreate([
    { name: "Product quality", description: "Products, freshness, or product safety", slaHours: 24 },
    { name: "Staff service", description: "Help and service in store", slaHours: 24 },
    { name: "Billing and payments", description: "Receipts, pricing, and payment issues", slaHours: 12 },
    { name: "Other", description: "Other store concerns", slaHours: 48 }
  ], { ignoreDuplicates: true });
  console.log("DALIResolve tables and default categories are ready. Existing records were preserved.");
} catch (err) {
  console.error("DALIResolve setup failed:", err);
  process.exitCode = 1;
} finally {
  await sequelize.close();
  if (server) await server.close();
}
