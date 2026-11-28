import crypto from "node:crypto";
import bcrypt from "bcrypt";
import fs from "node:fs/promises";
import path from "node:path";
import { Op } from "sequelize";
import {
  Assignment, Attachment, Category, Comment, Complaint, ComplaintRef, ComplaintReferral,
  Feedback, Notification, QualityFindingLink, StatusLog, User, sequelize
} from "../models/daliModels.js";
import { uniqueUsername } from "../utils/username.js";
import { integrationConfig } from "../utils/integrationConfig.js";
import { createReferral } from "../utils/daliCheckClient.js";
import { hashPayload } from "../utils/integrationPayload.js";
import { ensureComplaintRef } from "../utils/complaintRef.js";
import {
  ALL_STATUSES, PENDING_STATUSES, REJECTED_STATUSES, RESOLVED_STATUSES, statusCategoryFor
} from "../utils/statusHelper.js";

const activeStatuses = PENDING_STATUSES;
const closedStatuses = RESOLVED_STATUSES;
const allowedTransitions = {
  "Assigned": ["Investigating"],
  "Investigating": ["Awaiting Customer", "Resolved"],
  "Awaiting Customer": ["Investigating"]
};

const ticketIncludes = [
  { model: Category }
];

const makeNotification = async (userId, complaintId, message, transaction) =>
  Notification.create({ userId, complaintId, message, channel: "in-app" }, { transaction });

const canViewComplaint = async (user, complaint) =>
  Boolean(complaint && ["manager", "staff"].includes(user?.role));

const loadComplaint = async (req, res) => {
  const complaint = await Complaint.findByPk(req.params.id, {
    include: [
      ...ticketIncludes,
      { model: Comment, include: [{ model: User, as: "author", attributes: ["id", "name", "role"] }] },
      { model: StatusLog, include: [{ model: User, as: "actor", attributes: ["id", "name"] }] },
      { model: Assignment, include: [{ model: User, as: "staff", attributes: ["id", "name"] }] },
      { model: Attachment },
      { model: Feedback }
    ],
    order: [[StatusLog, "createdAt", "ASC"], [StatusLog, "id", "ASC"]]
  });
  if (!(await canViewComplaint(req.user, complaint))) {
    res.status(404).render("error", { title: "Ticket not found", message: "This ticket is unavailable." });
    return null;
  }
  return complaint;
};

const visibleComplaintWhere = async () => ({});

const changeStatus = async (complaint, status, actorUser, note, transaction) => {
  const previous = complaint.status;
  complaint.status = status;
  if (["Resolved", "Closed", "Rejected"].includes(status)) complaint.closedAt = new Date();
  if (PENDING_STATUSES.includes(status)) complaint.closedAt = null;
  await complaint.save({ transaction });
  await StatusLog.create({
    complaintId: complaint.id,
    ticketNo: complaint.ticketNo,
    changedBy: actorUser?.id || null,
    actorName: actorUser?.name || "System",
    fromStatus: previous,
    toStatus: status,
    statusCategory: statusCategoryFor(status),
    note: note || null
  }, { transaction });
};

const referralType = "quality-finding";
const activeReferralStates = ["pending", "acknowledged"];
const referralBranchPattern = /^[A-Za-z0-9._-]{1,40}$/;
const referralCodePattern = /^[A-Za-z0-9._:-]{1,64}$/;

const referralNotices = {
  sent: "Referral sent to DALICheck.",
  duplicate: "DALICheck already had this referral; the original result was kept.",
  pending: "The referral was recorded and stays pending until DALICheck is reachable.",
  rejected: "DALICheck rejected the referral. Review the reason, then send a corrected referral.",
  exists: "This complaint already has an active referral.",
  closed: "Closed and rejected complaints cannot be referred.",
  missing: "There is no referral to retry.",
  notpending: "Only a pending referral can be retried.",
  notconfigured: "DALICheck is not configured on this server."
};

const referralFailure = (message, status, code) =>
  Object.assign(new Error(message), { status, code });

// Sends stored referral intent. The eventId and payload are never rebuilt, so a
// retry is byte-for-byte the same logical event. A timeout leaves the referral
// pending because the remote outcome is unknown.
const deliverReferral = async (referral) => {
  let result;
  try {
    result = await createReferral(JSON.parse(referral.payload));
  } catch (error) {
    referral.attempts += 1;
    referral.lastAttemptAt = new Date();
    referral.errorCode = String(error.code || "dependency_unavailable").slice(0, 64);
    referral.errorMessage = String(error.message || "DALICheck could not be reached.").slice(0, 500);
    await referral.save();
    return "pending";
  }

  referral.attempts += 1;
  referral.lastAttemptAt = new Date();
  const body = result.body || {};

  if (result.ok && ["accepted", "duplicate"].includes(body.status)) {
    referral.state = "acknowledged";
    referral.findingRef = typeof body.findingRef === "string" ? body.findingRef.slice(0, 64) : null;
    referral.findingStatus = typeof body.findingStatus === "string" ? body.findingStatus.slice(0, 40) : null;
    referral.errorCode = null;
    referral.errorMessage = null;
    await referral.save();
    return body.status === "duplicate" ? "duplicate" : "sent";
  }

  if (result.ok && body.status === "rejected") {
    referral.state = "rejected";
    referral.errorCode = String(body.code || "rejected").slice(0, 64);
    referral.errorMessage = String(body.message || "DALICheck rejected the referral.").slice(0, 500);
    await referral.save();
    return "rejected";
  }

  if (result.status >= 500 || result.status === 429) {
    referral.errorCode = String(body.error || `http_${result.status}`).slice(0, 64);
    referral.errorMessage = String(body.message || "DALICheck is temporarily unavailable.").slice(0, 500);
    await referral.save();
    return "pending";
  }

  referral.state = "rejected";
  referral.errorCode = String(body.error || body.code || `http_${result.status}`).slice(0, 64);
  referral.errorMessage = String(body.message || "DALICheck rejected the referral.").slice(0, 500);
  await referral.save();
  return "rejected";
};

const sanitizeCsvCell = (value) => {
  const str = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
};

const buildStatusRecordsQuery = async (user, ticketNo, statusFilter) => {
  const scopeWhere = await visibleComplaintWhere(user);
  const logWhere = {};
  if (ticketNo) {
    logWhere.ticketNo = { [Op.like]: `%${ticketNo}%` };
  }
  if (statusFilter === "pending") logWhere.statusCategory = "Pending";
  if (statusFilter === "resolved") logWhere.statusCategory = "Resolved";
  if (statusFilter === "rejected") logWhere.statusCategory = "Rejected";

  if (scopeWhere.id) {
    const visibleIds = scopeWhere.id[Op.in] || [];
    logWhere.complaintId = { [Op.in]: visibleIds };
  }
  return logWhere;
};

export const dashboardPage = async (req, res, next) => {
  try {
    const where = await visibleComplaintWhere(req.user);
    const [total, open, resolved, overdue, recentComplaints, unreadNotifications] = await Promise.all([
      Complaint.count({ where }),
      Complaint.count({ where: { ...where, status: { [Op.in]: activeStatuses } } }),
      Complaint.count({ where: { ...where, status: { [Op.in]: closedStatuses } } }),
      Complaint.count({
        where: {
          ...where,
          status: { [Op.in]: activeStatuses },
          slaDueAt: { [Op.lt]: new Date() }
        }
      }),
      Complaint.findAll({
        where,
        include: ticketIncludes,
        order: [["createdAt", "DESC"]],
        limit: 8
      }),
      Notification.count({ where: { userId: req.user.id, readAt: null } })
    ]);

    res.render("dashboard", {
      title: "Dashboard",
      total, open, resolved, overdue, recentComplaints, unreadNotifications,
      page: "dashboard",
      greeting: req.user.name.split(" ")[0],
      updatedTicket: req.query.updated ? String(req.query.updated) : null
    });
  } catch (error) {
    next(error);
  }
};

export const listComplaints = async (req, res, next) => {
  try {
    const history = req.query.history === "1";
    const statusFilter = history
      ? "resolved"
      : ["pending", "resolved", "rejected"].includes(req.query.status)
        ? req.query.status
        : "all";
    const searchQuery = String(req.query.q || "").trim();

    const baseWhere = await visibleComplaintWhere(req.user);
    const filterWhere = { ...baseWhere };

    if (statusFilter === "pending") {
      filterWhere.status = { [Op.in]: PENDING_STATUSES };
    } else if (statusFilter === "resolved") {
      filterWhere.status = { [Op.in]: RESOLVED_STATUSES };
    } else if (statusFilter === "rejected") {
      filterWhere.status = { [Op.in]: REJECTED_STATUSES };
    }

    if (searchQuery) {
      filterWhere[Op.or] = [
        { ticketNo: { [Op.like]: `%${searchQuery}%` } },
        { subject: { [Op.like]: `%${searchQuery}%` } },
        { storeBranch: { [Op.like]: `%${searchQuery}%` } },
        { productIssueType: { [Op.like]: `%${searchQuery}%` } }
      ];
    }

    const [complaints, allCount, pendingCount, resolvedCount, rejectedCount] = await Promise.all([
      Complaint.findAll({
        where: filterWhere,
        include: ticketIncludes,
        order: [["createdAt", "DESC"]]
      }),
      Complaint.count({ where: baseWhere }),
      Complaint.count({ where: { ...baseWhere, status: { [Op.in]: PENDING_STATUSES } } }),
      Complaint.count({ where: { ...baseWhere, status: { [Op.in]: RESOLVED_STATUSES } } }),
      Complaint.count({ where: { ...baseWhere, status: { [Op.in]: REJECTED_STATUSES } } })
    ]);

    res.render("complaints", {
      title: "Received Complaints",
      complaints,
      history,
      statusFilter,
      isAllFilter: statusFilter === "all",
      isPendingFilter: statusFilter === "pending",
      isResolvedFilter: statusFilter === "resolved",
      isRejectedFilter: statusFilter === "rejected",
      searchQuery,
      allCount,
      pendingCount,
      resolvedCount,
      rejectedCount,
      page: "complaints",
      updatedTicket: req.query.updated ? String(req.query.updated) : null
    });
  } catch (error) {
    next(error);
  }
};

export const ticketSearchPage = async (req, res, next) => {
  try {
    const ticketNo = String(req.query.ticketNo || "").trim().toUpperCase();
    const statusFilter = ["pending", "resolved", "rejected"].includes(req.query.statusFilter)
      ? req.query.statusFilter
      : "all";

    const scopeWhere = await visibleComplaintWhere(req.user);
    let matchedTicket = null;
    let partialMatches = [];
    let searchExecuted = Boolean(ticketNo);

    if (ticketNo) {
      matchedTicket = await Complaint.findOne({
        where: { ...scopeWhere, ticketNo },
        include: [
          ...ticketIncludes,
          { model: StatusLog, include: [{ model: User, as: "actor", attributes: ["id", "name", "role"] }] },
          { model: Assignment, include: [{ model: User, as: "staff", attributes: ["id", "name"] }] }
        ],
        order: [[StatusLog, "createdAt", "ASC"], [StatusLog, "id", "ASC"]]
      });

      if (!matchedTicket) {
        partialMatches = await Complaint.findAll({
          where: { ...scopeWhere, ticketNo: { [Op.like]: `%${ticketNo}%` } },
          include: ticketIncludes,
          order: [["createdAt", "DESC"]],
          limit: 20
        });
        if (partialMatches.length === 1) {
          matchedTicket = await Complaint.findByPk(partialMatches[0].id, {
            include: [
              ...ticketIncludes,
              { model: StatusLog, include: [{ model: User, as: "actor", attributes: ["id", "name", "role"] }] },
              { model: Assignment, include: [{ model: User, as: "staff", attributes: ["id", "name"] }] }
            ],
            order: [[StatusLog, "createdAt", "ASC"], [StatusLog, "id", "ASC"]]
          });
          partialMatches = [];
        }
      }
    }

    const logWhere = await buildStatusRecordsQuery(req.user, ticketNo, statusFilter);
    const baseLogWhere = await buildStatusRecordsQuery(req.user, ticketNo, "all");

    const [statusRecords, totalRecords, pendingRecords, resolvedRecords, rejectedRecords] = await Promise.all([
      StatusLog.findAll({
        where: logWhere,
        include: [
          { model: Complaint, attributes: ["id", "ticketNo", "subject", "status", "storeBranch"] },
          { model: User, as: "actor", attributes: ["id", "name", "role"] }
        ],
        order: [["createdAt", "DESC"], ["id", "DESC"]],
        limit: 100
      }),
      StatusLog.count({ where: baseLogWhere }),
      StatusLog.count({ where: { ...baseLogWhere, statusCategory: "Pending" } }),
      StatusLog.count({ where: { ...baseLogWhere, statusCategory: "Resolved" } }),
      StatusLog.count({ where: { ...baseLogWhere, statusCategory: "Rejected" } })
    ]);

    const managerStatusOptions = matchedTicket
      ? ALL_STATUSES.filter((s) => s !== matchedTicket.status)
      : [];

    res.render("ticket-search", {
      title: "Ticket Search & Status Records",
      page: "ticket-search",
      ticketNo,
      statusFilter,
      isAllStatus: statusFilter === "all",
      isPendingStatusFilter: statusFilter === "pending",
      isResolvedStatusFilter: statusFilter === "resolved",
      isRejectedStatusFilter: statusFilter === "rejected",
      searchExecuted,
      matchedTicket,
      partialMatches,
      statusRecords,
      totalRecords,
      pendingRecords,
      resolvedRecords,
      rejectedRecords,
      canManagerQuickUpdate: ["manager", "staff"].includes(req.user.role),
      managerStatusOptions,
      updated: req.query.updated === "1"
    });
  } catch (error) {
    next(error);
  }
};

export const exportStatusRecordsCsv = async (req, res, next) => {
  try {
    const ticketNo = String(req.query.ticketNo || "").trim().toUpperCase();
    const statusFilter = ["pending", "resolved", "rejected"].includes(req.query.statusFilter)
      ? req.query.statusFilter
      : "all";

    const logWhere = await buildStatusRecordsQuery(req.user, ticketNo, statusFilter);
    const records = await StatusLog.findAll({
      where: logWhere,
      include: [
        { model: Complaint, attributes: ["ticketNo", "subject", "status", "storeBranch"] },
        { model: User, as: "actor", attributes: ["name", "role"] }
      ],
      order: [["createdAt", "DESC"], ["id", "DESC"]],
      limit: 500
    });

    const header = [
      "Ticket Number",
      "Status (Pending/Resolved)",
      "From Stage",
      "To Stage",
      "Store / Branch",
      "Recorded By",
      "Note",
      "Recorded At"
    ].map(sanitizeCsvCell).join(",");

    const lines = records.map((log) => [
      log.ticketNo || log.Complaint?.ticketNo || "",
      log.statusCategory || statusCategoryFor(log.toStatus),
      log.fromStatus || "Initial",
      log.toStatus,
      log.Complaint?.storeBranch || "",
      log.actorName || log.actor?.name || "Resident",
      log.note || "",
      log.createdAt ? new Date(log.createdAt).toISOString() : ""
    ].map(sanitizeCsvCell).join(","));

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="status-records-by-ticket.csv"');
    res.send([header, ...lines].join("\r\n"));
  } catch (error) {
    next(error);
  }
};

export const downloadAttachment = async (req, res, next) => {
  try {
    const attachment = await Attachment.findByPk(req.params.attachmentId);
    const complaint = attachment && await Complaint.findByPk(attachment.complaintId);
    if (!attachment || !(await canViewComplaint(req.user, complaint))) {
      return res.status(404).render("error", { title: "File not found", message: "This evidence file is unavailable." });
    }
    const uploadRoot = path.resolve(process.cwd(), "uploads");
    const filePath = path.resolve(process.cwd(), attachment.filePath);
    if (!filePath.startsWith(`${uploadRoot}${path.sep}`)) {
      return res.status(404).render("error", { title: "File not found", message: "This evidence file is unavailable." });
    }
    await fs.access(filePath);
    res.download(filePath, attachment.fileName);
  } catch (error) {
    if (error.code === "ENOENT") {
      return res.status(404).render("error", { title: "File not found", message: "This evidence file is no longer available." });
    }
    next(error);
  }
};

export const complaintDetail = async (req, res, next) => {
  try {
    const complaint = await loadComplaint(req, res);
    if (!complaint) return;
    const staff = req.user.role === "manager"
      ? await User.findAll({ where: { role: "staff", isActive: true }, attributes: ["id", "name"], order: [["name", "ASC"]] })
      : [];
    const ownAssignment = req.user.role === "staff" && await Assignment.findOne({
      where: { complaintId: complaint.id, staffId: req.user.id, active: true }
    });
    const statusOptions = allowedTransitions[complaint.status] || [];
    const showIntegration = ["manager", "staff"].includes(req.user.role);
    const referral = showIntegration
      ? await ComplaintReferral.findOne({
        where: { complaintId: complaint.id },
        order: [["createdAt", "DESC"]]
      })
      : null;
    const findingLinks = showIntegration
      ? await QualityFindingLink.findAll({
        where: { complaintId: complaint.id },
        order: [["receivedAt", "DESC"]]
      })
      : [];
    const noticeKey = typeof req.query.referral === "string" ? req.query.referral : null;
    const managerStatusOptions = ["manager", "staff"].includes(req.user.role)
      ? ALL_STATUSES.filter((s) => s !== complaint.status)
      : [];

    res.render("complaint-detail", {
      title: complaint.ticketNo,
      complaint,
      staff,
      ownAssignment,
      page: "complaints",
      overdue: complaint.slaDueAt < new Date() && activeStatuses.includes(complaint.status),
      canReview: req.user.role === "manager",
      canReject: req.user.role === "manager" && !["Rejected", "Closed"].includes(complaint.status),
      canUpdateStatus: false,
      canManagerUpdateStatus: ["manager", "staff"].includes(req.user.role),
      managerStatusOptions,
      statusOptions,
      updatedTicket: req.query.updated === "1",
      showIntegration,
      referral,
      findingLinks,
      integrationReady: integrationConfig.outboundConfigured,
      canRefer: req.user.role === "manager" &&
        !["Closed", "Rejected"].includes(complaint.status) &&
        !activeReferralStates.includes(referral?.state),
      canRetryReferral: req.user.role === "manager" && referral?.state === "pending",
      integrationNotice: noticeKey ? (referralNotices[noticeKey] || "The referral request could not be completed.") : null,
      integrationNoticeError: ["pending", "rejected", "exists", "closed", "missing", "notpending", "notconfigured"].includes(noticeKey)
    });
  } catch (error) {
    next(error);
  }
};

export const managerDecision = async (req, res, next) => {
  const action = req.body.action;
  const note = String(req.body.note || "").trim().slice(0, 2000);
  const staffId = Number(req.body.staffId);

  try {
    const complaint = await Complaint.findByPk(req.params.id);
    if (!complaint) {
      return res.status(404).render("error", {
        title: "Ticket not found",
        message: "This ticket is unavailable."
      });
    }

    await sequelize.transaction(async (transaction) => {
      if (action === "reject") {
        const rejectNote = note || "Marked as Rejected by manager";
        await changeStatus(complaint, "Rejected", req.user, rejectNote, transaction);
        if (complaint.customerId) {
          await makeNotification(complaint.customerId, complaint.id, `Your complaint ${complaint.ticketNo} was rejected.`, transaction);
        }
        return;
      }

      const staffUser = await User.findOne({
        where: { id: staffId, role: "staff", isActive: true },
        transaction
      });
      if (action !== "assign" || !staffUser) throw new Error("Choose an active staff member to assign this ticket.");

      await Assignment.update(
        { active: false },
        { where: { complaintId: complaint.id, active: true }, transaction }
      );
      await Assignment.create({
        complaintId: complaint.id,
        staffId: staffUser.id,
        assignedBy: req.user.id
      }, { transaction });
      if (complaint.status === "New" || complaint.status === "Under Review") {
        await changeStatus(complaint, "Assigned", req.user, note || `Assigned to ${staffUser.name}`, transaction);
      } else {
        await StatusLog.create({
          complaintId: complaint.id,
          ticketNo: complaint.ticketNo,
          changedBy: req.user.id,
          actorName: req.user.name,
          fromStatus: complaint.status,
          toStatus: complaint.status,
          statusCategory: statusCategoryFor(complaint.status),
          note: note || `Assigned to ${staffUser.name}`
        }, { transaction });
      }
      await makeNotification(staffUser.id, complaint.id, `Complaint ${complaint.ticketNo} has been assigned to you.`, transaction);
      if (complaint.customerId) {
        await makeNotification(complaint.customerId, complaint.id, `Your complaint ${complaint.ticketNo} has been assigned for investigation.`, transaction);
      }
    });
    res.redirect(`/complaints/${req.params.id}?updated=1`);
  } catch (error) {
    if (error.message.startsWith("Please include") || error.message.startsWith("Choose an active")) {
      return res.status(422).render("error", { title: "Decision required", message: error.message });
    }
    next(error);
  }
};

export const referComplaint = async (req, res, next) => {
  const complaintId = Number(req.params.id);
  const branchCode = String(req.body.branchCode || "").trim();
  const sku = String(req.body.sku || "").trim();
  const summary = String(req.body.summary || "").trim().slice(0, 500);

  if (!integrationConfig.outboundConfigured) {
    return res.status(503).render("error", {
      title: "Integration unavailable",
      message: "DALICheck is not configured. Set DALI_INTEGRATION_ENABLED, DALICHECK_BASE_URL, and DALICHECK_API_TOKEN."
    });
  }
  if (!Number.isInteger(complaintId)) {
    return res.status(404).render("error", { title: "Ticket not found", message: "This ticket is unavailable." });
  }
  if (!referralBranchPattern.test(branchCode) || !referralCodePattern.test(sku)) {
    return res.status(422).render("error", {
      title: "Product context required",
      message: "Enter a branch code (1-40 characters) and a product SKU (1-64 characters) using letters, digits, dot, dash, colon, or underscore."
    });
  }

  try {
    let referral;
    try {
      referral = await sequelize.transaction(async (transaction) => {
        // Serialize manager decisions on this ticket so two clicks with
        // different event IDs cannot create two active referrals.
        const complaint = await Complaint.findByPk(complaintId, {
          transaction,
          lock: transaction.LOCK.UPDATE
        });
        if (!complaint) throw referralFailure("This ticket is unavailable.", 404, "not_found");
        if (["Closed", "Rejected"].includes(complaint.status)) {
          throw referralFailure("Closed and rejected complaints cannot be referred.", 409, "complaint_closed");
        }

        const active = await ComplaintReferral.findOne({
          where: { complaintId, referralType, state: activeReferralStates },
          transaction
        });
        if (active) {
          throw referralFailure("This complaint already has an active referral.", 409, "referral_already_active");
        }

        const category = await Category.findByPk(complaint.categoryId, { transaction });
        const complaintRef = await ensureComplaintRef(complaint.id, transaction);
        const eventId = crypto.randomUUID();
        const occurredAt = new Date().toISOString();
        const categoryCode = integrationConfig.categoryCodeFor(category?.name);
        const payload = {
          schemaVersion: 1,
          eventId,
          complaintRef,
          ticketNo: complaint.ticketNo,
          branchCode,
          sku,
          ...(categoryCode ? { categoryCode } : {}),
          summary: summary || complaint.subject.slice(0, 500),
          occurredAt
        };

        const created = await ComplaintReferral.create({
          complaintId: complaint.id,
          complaintRef,
          referralType,
          eventId,
          state: "pending",
          payload: JSON.stringify(payload),
          payloadHash: hashPayload(payload),
          approvedBy: req.user.id,
          approvedAt: new Date()
        }, { transaction });

        // The referral is an audit event, not a complaint status change.
        await StatusLog.create({
          complaintId: complaint.id,
          ticketNo: complaint.ticketNo,
          changedBy: req.user.id,
          actorName: req.user.name,
          fromStatus: complaint.status,
          toStatus: complaint.status,
          statusCategory: statusCategoryFor(complaint.status),
          note: `Quality referral ${eventId} approved for DALICheck`
        }, { transaction });

        return created;
      });
    } catch (error) {
      if (error.status === 404) {
        return res.status(404).render("error", { title: "Ticket not found", message: "This ticket is unavailable." });
      }
      if (error.code === "referral_already_active") {
        return res.redirect(`/complaints/${complaintId}?referral=exists`);
      }
      if (error.code === "complaint_closed") {
        return res.redirect(`/complaints/${complaintId}?referral=closed`);
      }
      throw error;
    }

    // Delivery happens after the local commit. A failed send never rolls back
    // the recorded intent.
    const outcome = await deliverReferral(referral);
    res.redirect(`/complaints/${complaintId}?referral=${outcome}`);
  } catch (error) {
    next(error);
  }
};

export const retryReferral = async (req, res, next) => {
  const complaintId = Number(req.params.id);
  if (!Number.isInteger(complaintId)) {
    return res.status(404).render("error", { title: "Ticket not found", message: "This ticket is unavailable." });
  }
  if (!integrationConfig.outboundConfigured) {
    return res.redirect(`/complaints/${complaintId}?referral=notconfigured`);
  }

  try {
    const referral = await ComplaintReferral.findOne({
      where: { complaintId },
      order: [["createdAt", "DESC"]]
    });
    if (!referral) return res.redirect(`/complaints/${complaintId}?referral=missing`);
    if (referral.state !== "pending") return res.redirect(`/complaints/${complaintId}?referral=notpending`);

    const outcome = await deliverReferral(referral);
    res.redirect(`/complaints/${complaintId}?referral=${outcome}`);
  } catch (error) {
    next(error);
  }
};

export const updateComplaintStatus = async (req, res, next) => {
  const status = String(req.body.status || "");
  const rawNote = String(req.body.note || "").trim().slice(0, 2000);
  const returnTo = ["ticket-search", "dashboard", "complaints"].includes(req.body.returnTo)
    ? req.body.returnTo
    : "detail";
  try {
    const complaint = await Complaint.findByPk(req.params.id);
    if (!(await canViewComplaint(req.user, complaint))) {
      return res.status(404).render("error", { title: "Ticket not found", message: "This ticket is unavailable." });
    }
    if (!ALL_STATUSES.includes(status)) {
      return res.status(422).render("error", { title: "Invalid status", message: "Please choose a valid ticket status." });
    }

    const note = rawNote || (
      status === "Resolved"
        ? "Marked as Resolved"
        : status === "Rejected"
          ? "Marked as Rejected"
          : `Status updated to ${status}`
    );

    if (status !== complaint.status || rawNote) {
      await sequelize.transaction(async (transaction) => {
        await changeStatus(complaint, status, req.user, note, transaction);
        if (complaint.customerId) {
          const message = status === "Resolved"
            ? `Complaint ${complaint.ticketNo} is resolved.`
            : `Complaint ${complaint.ticketNo} is now ${status}.`;
          await makeNotification(complaint.customerId, complaint.id, message, transaction);
        }
      });
    }

    if (returnTo === "ticket-search") {
      return res.redirect(`/ticket-search?ticketNo=${encodeURIComponent(complaint.ticketNo)}&updated=1`);
    }
    if (returnTo === "dashboard") {
      return res.redirect(`/dashboard?updated=${encodeURIComponent(complaint.ticketNo)}`);
    }
    if (returnTo === "complaints") {
      return res.redirect(`/complaints?updated=${encodeURIComponent(complaint.ticketNo)}`);
    }
    res.redirect(`/complaints/${complaint.id}?updated=1`);
  } catch (error) {
    next(error);
  }
};

export const addComment = async (req, res, next) => {
  const message = String(req.body.message || "").trim();
  try {
    const complaint = await Complaint.findByPk(req.params.id);
    if (!(await canViewComplaint(req.user, complaint))) {
      return res.status(404).render("error", { title: "Ticket not found", message: "This ticket is unavailable." });
    }
    if (["Closed", "Rejected"].includes(complaint.status)) {
      return res.status(409).render("error", {
        title: "Conversation closed",
        message: "This complaint is closed. No more messages can be added."
      });
    }
    if (message.length < 2 || message.length > 4000) {
      return res.status(422).render("error", { title: "Message required", message: "Your message must be between 2 and 4,000 characters." });
    }
    const internal = ["staff", "manager"].includes(req.user.role) && req.body.visibility === "internal";
    await sequelize.transaction(async (transaction) => {
      await Comment.create({
        complaintId: complaint.id,
        authorId: req.user.id,
        message,
        isInternal: internal
      }, { transaction });
      if (!internal && complaint.customerId) {
        await makeNotification(complaint.customerId, complaint.id, `There is a new reply on ${complaint.ticketNo}.`, transaction);
      }
    });
    res.redirect(`/complaints/${complaint.id}`);
  } catch (error) {
    next(error);
  }
};

export const reportsPage = async (req, res, next) => {
  try {
    const [statusResults, categories, total, overdue] = await Promise.all([
      Complaint.count({ group: ["status"] }),
      Category.findAll({ attributes: ["id", "name"], order: [["name", "ASC"]] }),
      Complaint.count(),
      Complaint.count({ where: { status: { [Op.in]: activeStatuses }, slaDueAt: { [Op.lt]: new Date() } } })
    ]);
    const statusCounts = statusResults.map(({ status, count }) => ({ status, count: Number(count) }));
    const categoryCounts = (await Promise.all(categories.map(async (category) => ({
      name: category.name,
      count: await Complaint.count({ where: { categoryId: category.id } })
    })))).filter((category) => category.count > 0);
    const maxStatusCount = Math.max(1, ...statusCounts.map((item) => item.count));
    const maxCategoryCount = Math.max(1, ...categoryCounts.map((item) => item.count));
    statusCounts.forEach((item) => { item.percent = Math.round(item.count / maxStatusCount * 100); });
    categoryCounts.forEach((item) => { item.percent = Math.round(item.count / maxCategoryCount * 100); });
    const activeCount = statusCounts
      .filter((item) => activeStatuses.includes(item.status))
      .reduce((sum, item) => sum + item.count, 0);
    const resolved = statusCounts
      .filter((item) => ["Resolved", "Closed"].includes(item.status))
      .reduce((sum, item) => sum + item.count, 0);
    const slaCompliance = activeCount ? Math.round((activeCount - overdue) / activeCount * 100) : null;
    res.render("reports", {
      title: "Reports",
      statusCounts,
      categoryCounts,
      total,
      open: activeCount,
      resolved,
      overdue,
      slaCompliance,
      hasActiveComplaints: activeCount > 0,
      page: "reports"
    });
  } catch (error) {
    next(error);
  }
};

export const teamPage = async (req, res, next) => {
  try {
    const users = await User.findAll({
      where: { role: { [Op.in]: ["staff", "manager"] } },
      attributes: ["id", "name", "email", "role", "isActive", "createdAt"],
      order: [["role", "ASC"], ["name", "ASC"]]
    });
    res.render("team", {
      title: "Team", users, page: "team",
      created: req.query.created === "1",
      updated: req.query.updated === "1"
    });
  } catch (error) {
    next(error);
  }
};

export const toggleUserStatus = async (req, res, next) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user || user.role === "manager" || user.id === req.user.id) {
      return res.status(404).render("error", {
        title: "Account unavailable",
        message: "This account cannot be changed from the team page."
      });
    }
    await sequelize.transaction(async (transaction) => {
      user.isActive = !user.isActive;
      await user.save({ transaction });
      if (!user.isActive && user.role === "staff") {
        await Assignment.update(
          { active: false },
          { where: { staffId: user.id, active: true }, transaction }
        );
      }
    });
    res.redirect("/team?updated=1");
  } catch (error) {
    next(error);
  }
};

export const categoriesPage = async (req, res, next) => {
  try {
    const categories = await Category.findAll({ order: [["name", "ASC"]] });
    res.render("categories", {
      title: "Categories",
      categories,
      page: "categories",
      created: req.query.created === "1",
      updated: req.query.updated === "1"
    });
  } catch (error) {
    next(error);
  }
};

export const saveCategory = async (req, res, next) => {
  const name = String(req.body.name || "").trim();
  const description = String(req.body.description || "").trim().slice(0, 1000);
  const slaHours = Number(req.body.slaHours);
  if (name.length < 2 || name.length > 100 || !Number.isInteger(slaHours) || slaHours < 1 || slaHours > 720) {
    return res.status(422).render("error", {
      title: "Check category details",
      message: "Category names must be 2–100 characters and service targets must be between 1 and 720 hours."
    });
  }
  try {
    const isActive = req.body.isActive === "on";
    if (req.params.id) {
      const category = await Category.findByPk(req.params.id);
      if (!category) {
        return res.status(404).render("error", { title: "Category not found", message: "This category is unavailable." });
      }
      await category.update({ name, description: description || null, slaHours, isActive });
      return res.redirect("/categories?updated=1");
    }
    await Category.create({ name, description: description || null, slaHours, isActive });
    res.redirect("/categories?created=1");
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      return res.status(409).render("error", { title: "Category already exists", message: "Choose a unique category name." });
    }
    next(error);
  }
};

export const createStaff = async (req, res, next) => {
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  if (name.length < 2 || name.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(422).render("error", {
      title: "Check staff details",
      message: "Enter a valid name and email. The temporary password must be at least 8 characters and no more than 72 UTF-8 bytes."
    });
  }
  try {
    await User.create({
      name, email, username: await uniqueUsername(email.split("@")[0]), password: await bcrypt.hash(password, 12), role: "staff"
    });
    res.redirect("/team?created=1");
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      return res.status(409).render("error", {
        title: "Email already registered",
        message: "A user account already exists for that email address."
      });
    }
    next(error);
  }
};

export const notificationsPage = async (req, res, next) => {
  try {
    const notifications = await Notification.findAll({
      where: { userId: req.user.id },
      include: [{ model: Complaint, attributes: ["ticketNo", "subject"] }],
      order: [["createdAt", "DESC"]],
      limit: 50
    });
    await Notification.update(
      { readAt: new Date() },
      { where: { userId: req.user.id, readAt: null } }
    );
    res.render("notifications", { title: "Notifications", notifications, page: "notifications" });
  } catch (error) {
    next(error);
  }
};
