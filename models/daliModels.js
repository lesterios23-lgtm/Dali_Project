import { DataTypes } from "sequelize";
import { sequelize } from "./db.js";
import { User } from "./userModel.js";
import { PasswordResetCode } from "./passwordResetModel.js";
import {
  ComplaintRef, ComplaintReferral, QualityFindingLink
} from "./integrationModels.js";

export const Category = sequelize.define("Category", {
  name: { type: DataTypes.STRING(100), allowNull: false, unique: true },
  description: { type: DataTypes.TEXT, allowNull: true },
  slaHours: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 24 },
  isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true }
}, { tableName: "categories" });

export const Complaint = sequelize.define("Complaint", {
  ticketNo: { type: DataTypes.STRING(24), allowNull: false, unique: true },
  customerName: { type: DataTypes.STRING(120), allowNull: true },
  customerEmail: { type: DataTypes.STRING(254), allowNull: true },
  customerPhone: { type: DataTypes.STRING(30), allowNull: true },
  storeBranch: { type: DataTypes.STRING(120), allowNull: true },
  productIssueType: { type: DataTypes.STRING(40), allowNull: true },
  subject: { type: DataTypes.STRING(180), allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: false },
  priority: {
    type: DataTypes.ENUM("Low", "Medium", "High", "Urgent"),
    allowNull: false,
    defaultValue: "Medium"
  },
  status: {
    type: DataTypes.ENUM(
      "New", "Under Review", "Rejected", "Assigned",
      "Investigating", "Awaiting Customer", "Resolved", "Closed"
    ),
    allowNull: false,
    defaultValue: "New"
  },
  slaDueAt: { type: DataTypes.DATE, allowNull: false },
  closedAt: { type: DataTypes.DATE, allowNull: true }
}, { tableName: "complaints" });

export const Assignment = sequelize.define("Assignment", {
  assignedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true }
}, { tableName: "assignments" });

export const StatusLog = sequelize.define("StatusLog", {
  ticketNo: { type: DataTypes.STRING(24), allowNull: true },
  fromStatus: { type: DataTypes.STRING(40), allowNull: true },
  toStatus: { type: DataTypes.STRING(40), allowNull: false },
  statusCategory: {
    type: DataTypes.ENUM("Pending", "Resolved", "Rejected"),
    allowNull: false,
    defaultValue: "Pending"
  },
  actorName: { type: DataTypes.STRING(120), allowNull: true },
  note: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: "status_logs" });

export const Comment = sequelize.define("Comment", {
  message: { type: DataTypes.TEXT, allowNull: false },
  isInternal: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }
}, { tableName: "comments" });

export const Attachment = sequelize.define("Attachment", {
  fileName: { type: DataTypes.STRING(255), allowNull: false },
  filePath: { type: DataTypes.STRING(500), allowNull: false },
  mimeType: { type: DataTypes.STRING(100), allowNull: false },
  sizeBytes: { type: DataTypes.INTEGER, allowNull: false }
}, { tableName: "attachments" });

export const Notification = sequelize.define("Notification", {
  message: { type: DataTypes.STRING(500), allowNull: false },
  channel: {
    type: DataTypes.ENUM("in-app", "email", "sms"),
    allowNull: false,
    defaultValue: "in-app"
  },
  readAt: { type: DataTypes.DATE, allowNull: true }
}, { tableName: "notifications" });

export const Feedback = sequelize.define("Feedback", {
  rating: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1, max: 5 } },
  comment: { type: DataTypes.TEXT, allowNull: true }
}, { tableName: "feedback" });

User.hasMany(Complaint, { as: "submittedComplaints", foreignKey: { name: "customerId", allowNull: true } });
Complaint.belongsTo(User, { as: "customer", foreignKey: { name: "customerId", allowNull: true } });
Category.hasMany(Complaint, { foreignKey: { name: "categoryId", allowNull: false } });
Complaint.belongsTo(Category, { foreignKey: { name: "categoryId", allowNull: false } });

Complaint.hasMany(Assignment, { foreignKey: { name: "complaintId", allowNull: false } });
Assignment.belongsTo(Complaint, { foreignKey: { name: "complaintId", allowNull: false } });
User.hasMany(Assignment, { as: "staffAssignments", foreignKey: { name: "staffId", allowNull: false } });
Assignment.belongsTo(User, { as: "staff", foreignKey: { name: "staffId", allowNull: false } });
User.hasMany(Assignment, { as: "madeAssignments", foreignKey: { name: "assignedBy", allowNull: false } });
Assignment.belongsTo(User, { as: "assigner", foreignKey: { name: "assignedBy", allowNull: false } });

Complaint.hasMany(StatusLog, { foreignKey: { name: "complaintId", allowNull: false } });
StatusLog.belongsTo(Complaint, { foreignKey: { name: "complaintId", allowNull: false } });
User.hasMany(StatusLog, { foreignKey: { name: "changedBy", allowNull: true } });
StatusLog.belongsTo(User, { as: "actor", foreignKey: { name: "changedBy", allowNull: true } });

Complaint.hasMany(Comment, { foreignKey: { name: "complaintId", allowNull: false } });
Comment.belongsTo(Complaint, { foreignKey: { name: "complaintId", allowNull: false } });
User.hasMany(Comment, { foreignKey: { name: "authorId", allowNull: false } });
Comment.belongsTo(User, { as: "author", foreignKey: { name: "authorId", allowNull: false } });

Complaint.hasMany(Attachment, { foreignKey: { name: "complaintId", allowNull: false } });
Attachment.belongsTo(Complaint, { foreignKey: { name: "complaintId", allowNull: false } });
User.hasMany(Attachment, { foreignKey: { name: "uploadedBy", allowNull: true } });
Attachment.belongsTo(User, { as: "uploader", foreignKey: { name: "uploadedBy", allowNull: true } });

User.hasMany(Notification, { foreignKey: { name: "userId", allowNull: false } });
Notification.belongsTo(User, { foreignKey: { name: "userId", allowNull: false } });
Complaint.hasMany(Notification, { foreignKey: { name: "complaintId", allowNull: true } });
Notification.belongsTo(Complaint, { foreignKey: { name: "complaintId", allowNull: true } });

Complaint.hasOne(Feedback, { foreignKey: { name: "complaintId", allowNull: false, unique: true } });
Feedback.belongsTo(Complaint, { foreignKey: { name: "complaintId", allowNull: false, unique: true } });
User.hasMany(Feedback, { foreignKey: { name: "customerId", allowNull: false } });
Feedback.belongsTo(User, { as: "customer", foreignKey: { name: "customerId", allowNull: false } });

User.hasMany(PasswordResetCode, { foreignKey: { name: "userId", allowNull: false }, onDelete: "CASCADE" });
PasswordResetCode.belongsTo(User, { foreignKey: { name: "userId", allowNull: false } });

export {
  User, PasswordResetCode, ComplaintRef, ComplaintReferral, QualityFindingLink, sequelize
};
