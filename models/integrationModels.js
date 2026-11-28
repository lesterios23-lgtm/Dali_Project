import { DataTypes } from "sequelize";
import { sequelize } from "./db.js";

// Local prototype tables for the DALICheck connection. They reference complaints
// by integer id only and deliberately declare no foreign keys, so sequelize.sync()
// can create them without touching the existing complaints table.
export const ComplaintRef = sequelize.define("ComplaintRef", {
  complaintId: { type: DataTypes.INTEGER, allowNull: false, unique: true },
  ref: { type: DataTypes.UUID, allowNull: false, unique: true }
}, { tableName: "complaint_refs" });

export const ComplaintReferral = sequelize.define("ComplaintReferral", {
  complaintId: { type: DataTypes.INTEGER, allowNull: false },
  complaintRef: { type: DataTypes.UUID, allowNull: false },
  referralType: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "quality-finding" },
  eventId: { type: DataTypes.UUID, allowNull: false, unique: true },
  state: {
    type: DataTypes.ENUM("pending", "acknowledged", "rejected", "cancelled"),
    allowNull: false,
    defaultValue: "pending"
  },
  payload: { type: DataTypes.TEXT, allowNull: false },
  payloadHash: { type: DataTypes.STRING(64), allowNull: false },
  findingRef: { type: DataTypes.STRING(64), allowNull: true },
  findingStatus: { type: DataTypes.STRING(40), allowNull: true },
  errorCode: { type: DataTypes.STRING(64), allowNull: true },
  errorMessage: { type: DataTypes.STRING(500), allowNull: true },
  attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  approvedBy: { type: DataTypes.INTEGER, allowNull: false },
  approvedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  lastAttemptAt: { type: DataTypes.DATE, allowNull: true }
}, {
  tableName: "complaint_referrals",
  indexes: [{ fields: ["complaintId", "referralType", "state"] }]
});

export const QualityFindingLink = sequelize.define("QualityFindingLink", {
  eventId: { type: DataTypes.UUID, allowNull: false, unique: true },
  complaintId: { type: DataTypes.INTEGER, allowNull: false },
  complaintRef: { type: DataTypes.UUID, allowNull: false },
  findingRef: { type: DataTypes.STRING(64), allowNull: false },
  findingStatus: { type: DataTypes.STRING(40), allowNull: false },
  source: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "DALICheck" },
  payload: { type: DataTypes.TEXT, allowNull: false },
  payloadHash: { type: DataTypes.STRING(64), allowNull: false },
  occurredAt: { type: DataTypes.DATE, allowNull: false },
  receivedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, {
  tableName: "quality_finding_links",
  indexes: [{ fields: ["complaintId"] }]
});
