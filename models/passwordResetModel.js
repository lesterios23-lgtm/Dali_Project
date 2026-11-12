import { DataTypes } from "sequelize";
import { sequelize } from "./db.js";

/*
 * Email verification codes for password reset (Facebook-style OTP).
 *
 * - The 6-digit code is stored only as a bcrypt hash, never in plain text.
 * - Codes expire (expiresAt) and die after a few wrong attempts (attempts).
 * - verifiedAt marks that the real owner of the mailbox entered the code.
 * - usedAt marks that the code is spent and can never be reused.
 * - userId links the request to a single account.
 */
export const PasswordResetCode = sequelize.define("PasswordResetCode", {
  codeHash: {
    type: DataTypes.STRING(72),
    allowNull: false
  },
  expiresAt: {
    type: DataTypes.DATE,
    allowNull: false
  },
  verifiedAt: {
    type: DataTypes.DATE,
    allowNull: true
  },
  usedAt: {
    type: DataTypes.DATE,
    allowNull: true
  },
  attempts: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0
  },
  requestedIp: {
    type: DataTypes.STRING(64),
    allowNull: true
  }
}, {
  tableName: "password_reset_codes",
  indexes: [
    { fields: ["userId"] },
    { fields: ["expiresAt"] }
  ]
});
