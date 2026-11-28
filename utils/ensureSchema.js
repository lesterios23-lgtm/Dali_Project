import bcrypt from "bcrypt";
import { sequelize } from "../models/db.js";
import { User } from "../models/userModel.js";
import { uniqueUsername } from "./username.js";

/**
 * Applies idempotent schema alterations and backfills needed for guest
 * complaints and ticket-level status logging without dropping existing data.
 */
export const ensureSchema = async () => {
  const [complaintCols] = await sequelize.query("SHOW COLUMNS FROM `complaints`");
  const complaintColMap = new Map(complaintCols.map((col) => [col.Field, col]));

  if (complaintColMap.get("customerId")?.Null === "NO") {
    await sequelize.query("ALTER TABLE `complaints` MODIFY COLUMN `customerId` INT NULL");
  }

  const complaintAdditions = [
    ["customerName", "VARCHAR(120) NULL"],
    ["customerEmail", "VARCHAR(254) NULL"],
    ["customerPhone", "VARCHAR(30) NULL"],
    ["storeBranch", "VARCHAR(120) NULL"],
    ["productIssueType", "VARCHAR(40) NULL"]
  ];
  for (const [column, definition] of complaintAdditions) {
    if (!complaintColMap.has(column)) {
      await sequelize.query(`ALTER TABLE \`complaints\` ADD COLUMN \`${column}\` ${definition}`);
    }
  }

  const [statusLogCols] = await sequelize.query("SHOW COLUMNS FROM `status_logs`");
  const statusLogColMap = new Map(statusLogCols.map((col) => [col.Field, col]));

  if (statusLogColMap.get("changedBy")?.Null === "NO") {
    await sequelize.query("ALTER TABLE `status_logs` MODIFY COLUMN `changedBy` INT NULL");
  }

  const statusLogAdditions = [
    ["ticketNo", "VARCHAR(24) NULL"],
    ["statusCategory", "ENUM('Pending','Resolved','Rejected') NOT NULL DEFAULT 'Pending'"],
    ["actorName", "VARCHAR(120) NULL"]
  ];
  for (const [column, definition] of statusLogAdditions) {
    if (!statusLogColMap.has(column)) {
      await sequelize.query(`ALTER TABLE \`status_logs\` ADD COLUMN \`${column}\` ${definition}`);
    }
  }

  const [statusLogIndexes] = await sequelize.query("SHOW INDEX FROM `status_logs`");
  const hasTicketNoIndex = statusLogIndexes.some((idx) => idx.Key_name === "status_logs_ticket_no_idx");
  if (!hasTicketNoIndex) {
    await sequelize.query("CREATE INDEX `status_logs_ticket_no_idx` ON `status_logs` (`ticketNo`)");
  }

  const [attachmentCols] = await sequelize.query("SHOW COLUMNS FROM `attachments`");
  const attachmentColMap = new Map(attachmentCols.map((col) => [col.Field, col]));
  if (attachmentColMap.get("uploadedBy")?.Null === "NO") {
    await sequelize.query("ALTER TABLE `attachments` MODIFY COLUMN `uploadedBy` INT NULL");
  }

  await sequelize.query(`
    UPDATE \`complaints\` c
    JOIN \`users\` u ON u.id = c.customerId
    SET c.customerName = u.name,
        c.customerEmail = COALESCE(c.customerEmail, u.email)
    WHERE c.customerName IS NULL
  `);

  await sequelize.query(`
    UPDATE \`status_logs\` sl
    JOIN \`complaints\` c ON c.id = sl.complaintId
    SET sl.ticketNo = c.ticketNo
    WHERE sl.ticketNo IS NULL OR sl.ticketNo = ''
  `);

  await sequelize.query(`
    UPDATE \`status_logs\`
    SET \`statusCategory\` = CASE
      WHEN \`toStatus\` IN ('Resolved', 'Closed') THEN 'Resolved'
      WHEN \`toStatus\` = 'Rejected' THEN 'Rejected'
      ELSE 'Pending'
    END
  `);

  await sequelize.query(`
    UPDATE \`status_logs\` sl
    JOIN \`users\` u ON u.id = sl.changedBy
    SET sl.actorName = u.name
    WHERE sl.actorName IS NULL
  `);

  const defaultAdmins = [
    { name: "DALI Administrator", email: "admin@daliresole.com" },
    { name: "DALI Administrator", email: "admin@daliresolve.com" }
  ];
  const hashedPass = await bcrypt.hash("daliadmin123", 12);
  for (const admin of defaultAdmins) {
    const existing = await User.findOne({ where: { email: admin.email } });
    if (existing) {
      await existing.update({ password: hashedPass, role: "manager", isActive: true });
    } else {
      await User.create({
        name: admin.name,
        email: admin.email,
        username: await uniqueUsername(admin.email.split("@")[0]),
        password: hashedPass,
        role: "manager",
        isActive: true
      });
    }
  }
};
