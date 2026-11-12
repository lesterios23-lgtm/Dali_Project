import crypto from "node:crypto";
import bcrypt from "bcrypt";
import fs from "node:fs/promises";
import path from "node:path";
import { Op } from "sequelize";
import {
  Assignment, Attachment, Category, Comment, Complaint, Feedback, Notification,
  StatusLog, User, sequelize
} from "../models/daliModels.js";
import { uniqueUsername } from "../utils/username.js";

const activeStatuses = ["New", "Under Review", "Assigned", "Investigating", "Awaiting Customer"];
const closedStatuses = ["Resolved", "Closed"];
const allowedTransitions = {
  "Assigned": ["Investigating"],
  "Investigating": ["Awaiting Customer", "Resolved"],
  "Awaiting Customer": ["Investigating"]
};

const ticketIncludes = [
  { model: Category },
  { model: User, as: "customer", attributes: ["id", "name", "email"] }
];

const makeNotification = async (userId, complaintId, message, transaction) =>
  Notification.create({ userId, complaintId, message, channel: "in-app" }, { transaction });

const isValidEvidence = async (file) => {
  const handle = await fs.open(file.path, "r");
  try {
    const header = Buffer.alloc(8);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    const signature = header.subarray(0, bytesRead);
    if (file.mimetype === "image/jpeg") return signature.length >= 3 && signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff;
    if (file.mimetype === "image/png") return signature.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (file.mimetype === "application/pdf") return signature.subarray(0, 5).toString() === "%PDF-";
    return false;
  } finally {
    await handle.close();
  }
};

const removeUploadedFiles = async (files) => {
  await Promise.all((files || []).map(async (file) => {
    try {
      await fs.unlink(file.path);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }));
};

const cleanupAndForward = async (files, originalError, next) => {
  try {
    await removeUploadedFiles(files);
  } catch (cleanupError) {
    return next(new AggregateError(
      [originalError, cleanupError],
      "The request failed and its uploaded evidence could not be fully cleaned up."
    ));
  }
  next(originalError);
};

const saveAttachments = async (files, complaintId, userId, transaction) => {
  const records = files.map((file) => ({
    complaintId,
    uploadedBy: userId,
    fileName: path.posix.basename(file.originalname.replace(/\\/g, "/")).replace(/[\u0000-\u001f]/g, "_").slice(0, 255),
    filePath: path.relative(process.cwd(), file.path),
    mimeType: file.mimetype,
    sizeBytes: file.size
  }));
  await Attachment.bulkCreate(records, { transaction });
};

const canViewComplaint = async (user, complaint) => {
  if (!complaint) return false;
  if (user.role === "manager") return true;
  if (user.role === "customer") return complaint.customerId === user.id;
  return Boolean(await Assignment.findOne({
    where: { complaintId: complaint.id, staffId: user.id, active: true }
  }));
};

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
    order: [[StatusLog, "createdAt", "ASC"]]
  });
  if (!(await canViewComplaint(req.user, complaint))) {
    res.status(404).render("error", { title: "Ticket not found", message: "This ticket is unavailable." });
    return null;
  }
  if (req.user.role === "customer") {
    complaint.Comments = complaint.Comments.filter((comment) => !comment.isInternal);
  }
  return complaint;
};

const visibleComplaintWhere = async (user) => {
  if (user.role === "customer") return { customerId: user.id };
  if (user.role === "staff") {
    const assignments = await Assignment.findAll({
      attributes: ["complaintId"],
      where: { staffId: user.id, active: true }
    });
    return { id: { [Op.in]: assignments.map((assignment) => assignment.complaintId) } };
  }
  return {};
};

const changeStatus = async (complaint, status, userId, note, transaction) => {
  const previous = complaint.status;
  complaint.status = status;
  if (["Closed", "Rejected"].includes(status)) complaint.closedAt = new Date();
  if (status === "Investigating" && previous === "Resolved") complaint.closedAt = null;
  await complaint.save({ transaction });
  await StatusLog.create({
    complaintId: complaint.id,
    changedBy: userId,
    fromStatus: previous,
    toStatus: status,
    note: note || null
  }, { transaction });
};

export const dashboardPage = async (req, res, next) => {
  try {
    const where = await visibleComplaintWhere(req.user);
    const [total, open, resolved, overdue, recentComplaints, unreadNotifications] = await Promise.all([
      Complaint.count({ where }),
      Complaint.count({ where: { ...where, status: { [Op.in]: activeStatuses } } }),
      Complaint.count({ where: { ...where, status: { [Op.in]: ["Resolved", "Closed"] } } }),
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
        limit: 6
      }),
      Notification.count({ where: { userId: req.user.id, readAt: null } })
    ]);

    res.render("dashboard", {
      title: "Overview",
      total, open, resolved, overdue, recentComplaints, unreadNotifications,
      page: "dashboard",
      greeting: req.user.name.split(" ")[0]
    });
  } catch (error) {
    next(error);
  }
};

export const listComplaints = async (req, res, next) => {
  try {
    const history = req.query.history === "1";
    const where = await visibleComplaintWhere(req.user);
    const complaints = await Complaint.findAll({
      where: history
        ? { ...where, status: { [Op.in]: [...closedStatuses, "Rejected"] } }
        : where,
      include: ticketIncludes,
      order: [["createdAt", "DESC"]]
    });
    res.render("complaints", {
      title: history ? "Complaint history" : "Complaints",
      complaints,
      history,
      page: "complaints",
      success: req.query.created === "1" ? "Your complaint has been submitted." : null
    });
  } catch (error) {
    next(error);
  }
};

export const newComplaintPage = async (req, res, next) => {
  try {
    const categories = await Category.findAll({ where: { isActive: true }, order: [["name", "ASC"]] });
    res.render("complaint-new", { title: "File a complaint", categories, page: "complaints" });
  } catch (error) {
    next(error);
  }
};

export const createComplaint = async (req, res, next) => {
  const files = req.files || [];
  const subject = String(req.body.subject || "").trim();
  const description = String(req.body.description || "").trim();
  const categoryId = Number(req.body.categoryId);
  const priority = ["Low", "Medium", "High", "Urgent"].includes(req.body.priority) ? req.body.priority : "Medium";

  if (subject.length < 5 || subject.length > 180 || description.length < 20 || description.length > 10000 ||
      !Number.isInteger(categoryId)) {
    try {
      await removeUploadedFiles(files);
    } catch (error) {
      return next(error);
    }
    return res.status(422).render("error", {
      title: "Check your complaint",
      message: "Add a subject (5–180 characters), a description (20–10,000 characters), and choose a category."
    });
  }

  try {
    for (const file of files) {
      if (!(await isValidEvidence(file))) {
        await removeUploadedFiles(files);
        return res.status(422).render("error", {
          title: "Evidence file is invalid",
          message: "Only genuine JPG, PNG, and PDF files can be attached."
        });
      }
    }
    const category = await Category.findOne({ where: { id: categoryId, isActive: true } });
    if (!category) {
      await removeUploadedFiles(files);
      return res.status(422).render("error", {
        title: "Category unavailable",
        message: "Please choose an active complaint category."
      });
    }

    const ticketNo = `DR-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const managers = await User.findAll({ where: { role: "manager", isActive: true }, attributes: ["id"] });
    await sequelize.transaction(async (transaction) => {
      const complaint = await Complaint.create({
        ticketNo, subject, description, priority,
        categoryId: category.id,
        customerId: req.user.id,
        slaDueAt: new Date(Date.now() + category.slaHours * 60 * 60 * 1000)
      }, { transaction });
      await StatusLog.create({
        complaintId: complaint.id,
        changedBy: req.user.id,
        toStatus: "New",
        note: "Complaint submitted"
      }, { transaction });
      await saveAttachments(files, complaint.id, req.user.id, transaction);
      await Promise.all(managers.map(({ id }) =>
        makeNotification(id, complaint.id, `New complaint ${ticketNo} is ready for review.`, transaction)
      ));
    });
    res.redirect("/complaints?created=1");
  } catch (error) {
    await cleanupAndForward(files, error, next);
  }
};

export const uploadAttachments = async (req, res, next) => {
  const files = req.files || [];
  try {
    const complaint = await Complaint.findByPk(req.params.id);
    if (!complaint || complaint.customerId !== req.user.id) {
      await removeUploadedFiles(files);
      return res.status(404).render("error", { title: "Ticket not found", message: "This ticket is unavailable." });
    }
    if (["Closed", "Rejected"].includes(complaint.status)) {
      await removeUploadedFiles(files);
      return res.status(409).render("error", { title: "Evidence upload unavailable", message: "Evidence cannot be added to a closed or rejected complaint." });
    }
    for (const file of files) {
      if (!(await isValidEvidence(file))) {
        await removeUploadedFiles(files);
        return res.status(422).render("error", {
          title: "Evidence file is invalid",
          message: "Only genuine JPG, PNG, and PDF files can be attached."
        });
      }
    }
    if (!files.length) {
      return res.status(422).render("error", {
        title: "Choose an evidence file",
        message: "Select at least one JPG, PNG, or PDF file to upload."
      });
    }
    await sequelize.transaction(async (transaction) => {
      await saveAttachments(files, complaint.id, req.user.id, transaction);
      const assignment = await Assignment.findOne({
        where: { complaintId: complaint.id, active: true },
        transaction
      });
      if (assignment) {
        await makeNotification(assignment.staffId, complaint.id, `New evidence was added to ${complaint.ticketNo}.`, transaction);
      }
    });
    res.redirect(`/complaints/${complaint.id}`);
  } catch (error) {
    await cleanupAndForward(files, error, next);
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
    res.render("complaint-detail", {
      title: complaint.ticketNo,
      complaint,
      staff,
      ownAssignment,
      page: "complaints",
      overdue: complaint.slaDueAt < new Date() && activeStatuses.includes(complaint.status),
      canReview: req.user.role === "manager" && activeStatuses.includes(complaint.status),
      canReject: req.user.role === "manager" && ["New", "Under Review"].includes(complaint.status),
      canUpdateStatus: req.user.role === "staff" && Boolean(ownAssignment) && statusOptions.length > 0,
      statusOptions,
      canGiveFeedback: req.user.role === "customer" && complaint.status === "Resolved",
      canUploadEvidence: req.user.role === "customer" && !["Closed", "Rejected"].includes(complaint.status)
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
    const pendingReview = complaint && ["New", "Under Review"].includes(complaint.status);
    if (!complaint || !activeStatuses.includes(complaint.status) || (action === "reject" && !pendingReview)) {
      return res.status(409).render("error", {
        title: "Ticket already updated",
        message: "This ticket is no longer waiting for a manager decision."
      });
    }

    await sequelize.transaction(async (transaction) => {
      if (action === "reject") {
        if (note.length < 5) throw new Error("Please include a reason of at least five characters.");
        if (complaint.status === "New") {
          await changeStatus(complaint, "Under Review", req.user.id, "Manager review started", transaction);
        }
        await changeStatus(complaint, "Rejected", req.user.id, note, transaction);
        await makeNotification(complaint.customerId, complaint.id, `Your complaint ${complaint.ticketNo} was rejected. See its case history for the reason.`, transaction);
        return;
      }

      const staffUser = await User.findOne({
        where: { id: staffId, role: "staff", isActive: true },
        transaction
      });
      if (action !== "assign" || !staffUser) throw new Error("Choose an active staff member to assign this ticket.");

      if (complaint.status === "New") {
        await changeStatus(complaint, "Under Review", req.user.id, "Manager review started", transaction);
      }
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
        await changeStatus(complaint, "Assigned", req.user.id, note || `Assigned to ${staffUser.name}`, transaction);
      } else {
        await StatusLog.create({
          complaintId: complaint.id,
          changedBy: req.user.id,
          fromStatus: complaint.status,
          toStatus: complaint.status,
          note: note || `Reassigned to ${staffUser.name}`
        }, { transaction });
      }
      await makeNotification(staffUser.id, complaint.id, `Complaint ${complaint.ticketNo} has been assigned to you.`, transaction);
      await makeNotification(complaint.customerId, complaint.id, `Your complaint ${complaint.ticketNo} has been assigned for investigation.`, transaction);
    });
    res.redirect(`/complaints/${req.params.id}`);
  } catch (error) {
    if (error.message.startsWith("Please include") || error.message.startsWith("Choose an active")) {
      return res.status(422).render("error", { title: "Decision required", message: error.message });
    }
    next(error);
  }
};

export const updateComplaintStatus = async (req, res, next) => {
  const status = String(req.body.status || "");
  const note = String(req.body.note || "").trim().slice(0, 2000);
  try {
    const complaint = await Complaint.findByPk(req.params.id);
    if (!(await canViewComplaint(req.user, complaint))) {
      return res.status(404).render("error", { title: "Ticket not found", message: "This ticket is unavailable." });
    }
    if (req.user.role !== "staff" || !allowedTransitions[complaint.status]?.includes(status)) {
      return res.status(409).render("error", { title: "Status cannot be changed", message: "That status transition is not available for this ticket." });
    }
    if (status === "Resolved" && note.length < 10) {
      return res.status(422).render("error", { title: "Resolution details required", message: "Please provide at least 10 characters describing the resolution." });
    }

    await sequelize.transaction(async (transaction) => {
      await changeStatus(complaint, status, req.user.id, note, transaction);
      const message = status === "Resolved"
        ? `Complaint ${complaint.ticketNo} is resolved. Please review the outcome.`
        : `Complaint ${complaint.ticketNo} is now ${status}.`;
      await makeNotification(complaint.customerId, complaint.id, message, transaction);
    });
    res.redirect(`/complaints/${complaint.id}`);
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
    const internal = req.user.role === "staff" && req.body.visibility === "internal";
    await sequelize.transaction(async (transaction) => {
      await Comment.create({
        complaintId: complaint.id,
        authorId: req.user.id,
        message,
        isInternal: internal
      }, { transaction });
      if (!internal) {
        const customerReplied = req.user.id === complaint.customerId;
        const assignment = await Assignment.findOne({
          where: { complaintId: complaint.id, active: true },
          transaction
        });
        if (customerReplied && complaint.status === "Awaiting Customer") {
          await changeStatus(complaint, "Investigating", req.user.id, "Customer replied; investigation resumed", transaction);
          if (assignment) {
            await makeNotification(assignment.staffId, complaint.id, `The customer replied to ${complaint.ticketNo}; investigation has resumed.`, transaction);
          }
        } else if (customerReplied && assignment) {
          await makeNotification(assignment.staffId, complaint.id, `There is a new reply on ${complaint.ticketNo}.`, transaction);
        } else if (!customerReplied) {
          await makeNotification(complaint.customerId, complaint.id, `There is a new reply on ${complaint.ticketNo}.`, transaction);
        }
      }
    });
    res.redirect(`/complaints/${complaint.id}`);
  } catch (error) {
    next(error);
  }
};

export const submitFeedback = async (req, res, next) => {
  const rating = Number(req.body.rating);
  const satisfied = req.body.satisfied === "yes";
  const comment = String(req.body.comment || "").trim().slice(0, 2000);
  try {
    const complaint = await Complaint.findByPk(req.params.id);
    if (!complaint || complaint.customerId !== req.user.id) {
      return res.status(404).render("error", { title: "Ticket not found", message: "This ticket is unavailable." });
    }
    if (complaint.status !== "Resolved" || !Number.isInteger(rating) || rating < 1 || rating > 5 ||
        !["yes", "no"].includes(req.body.satisfied)) {
      return res.status(409).render("error", { title: "Feedback unavailable", message: "Feedback is available once a complaint has been resolved. Choose a rating from 1 to 5." });
    }
    const assignments = await Assignment.findAll({ where: { complaintId: complaint.id, active: true } });
    const managers = await User.findAll({ where: { role: "manager", isActive: true }, attributes: ["id"] });
    await sequelize.transaction(async (transaction) => {
      const feedback = await Feedback.findOne({ where: { complaintId: complaint.id }, transaction });
      if (feedback) {
        await feedback.update({ rating, comment }, { transaction });
      } else {
        await Feedback.create({ complaintId: complaint.id, customerId: req.user.id, rating, comment }, { transaction });
      }
      const newStatus = satisfied ? "Closed" : "Investigating";
      await changeStatus(complaint, newStatus, req.user.id, satisfied ? "Customer confirmed resolution" : "Customer reopened the complaint", transaction);
      const recipients = satisfied
        ? assignments.map(({ staffId }) => staffId)
        : [...assignments.map(({ staffId }) => staffId), ...managers.map(({ id }) => id)];
      await Promise.all([...new Set(recipients)].map((userId) =>
        makeNotification(userId, complaint.id, satisfied
          ? `Complaint ${complaint.ticketNo} was confirmed and closed.`
          : `Complaint ${complaint.ticketNo} was reopened by the customer.`, transaction)
      ));
    });
    res.redirect(`/complaints/${complaint.id}`);
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      return res.status(409).render("error", { title: "Feedback already submitted", message: "This complaint already has customer feedback." });
    }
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
      where: { role: { [Op.in]: ["customer", "staff", "manager"] } },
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
