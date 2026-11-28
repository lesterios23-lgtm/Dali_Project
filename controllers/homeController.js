import crypto from "node:crypto";
import {
  Category, Complaint, Notification, StatusLog, User, sequelize
} from "../models/daliModels.js";
import {
  cleanupAndForward, isValidEvidence, removeUploadedFiles, saveAttachments
} from "../utils/evidenceHelper.js";
import { statusCategoryFor } from "../utils/statusHelper.js";

const checkSignedInAdmin = async (req) => {
  if (!req.session?.userId) return false;
  const user = await User.findByPk(req.session.userId, { attributes: ["id", "role", "isActive"] });
  return Boolean(user && user.isActive && ["manager", "staff"].includes(user.role));
};

const PRODUCT_ISSUE_MAP = {
  expired: "Expired",
  defect: "Defect",
  damage: "Damage"
};

const isProductQualityCategory = (name) =>
  String(name || "").trim().toLowerCase().includes("product quality");

const loadPublicTicket = async (ticketNo) => {
  if (!ticketNo) return null;
  const complaint = await Complaint.findOne({
    where: { ticketNo },
    include: [
      { model: Category, attributes: ["name"] },
      {
        model: StatusLog,
        attributes: ["toStatus", "statusCategory", "note", "createdAt"]
      }
    ],
    order: [[StatusLog, "createdAt", "ASC"], [StatusLog, "id", "ASC"]]
  });
  if (!complaint) return null;

  return {
    ticketNo: complaint.ticketNo,
    subject: complaint.subject,
    categoryName: complaint.Category?.name || "General",
    productIssueType: complaint.productIssueType || null,
    priority: complaint.priority,
    status: complaint.status,
    statusCategory: statusCategoryFor(complaint.status),
    createdAt: complaint.createdAt,
    updatedAt: complaint.updatedAt,
    slaDueAt: complaint.slaDueAt,
    statusLogs: (complaint.StatusLogs || []).map((log) => ({
      toStatus: log.toStatus,
      statusCategory: log.statusCategory || statusCategoryFor(log.toStatus),
      note: log.note,
      createdAt: log.createdAt
    }))
  };
};

export const homePage = async (req, res, next) => {
  try {
    const [categories, isSignedInAdmin] = await Promise.all([
      Category.findAll({ where: { isActive: true }, order: [["name", "ASC"]] }),
      checkSignedInAdmin(req)
    ]);

    const submittedNo = String(req.query.submitted || "").trim().toUpperCase();
    const trackQuery = String(req.query.track || "").trim().toUpperCase();

    const submittedComplaint = submittedNo ? await loadPublicTicket(submittedNo) : null;
    const trackedTicket = trackQuery ? await loadPublicTicket(trackQuery) : null;
    const trackNotFound = Boolean(trackQuery && !trackedTicket);

    res.render("home", {
      title: "DALI Everyday Grocery",
      categories,
      isSignedInAdmin,
      submittedComplaint,
      trackedTicket,
      trackNotFound,
      trackQuery
    });
  } catch (error) {
    next(error);
  }
};

export const trackTicketRedirect = (req, res) => {
  const raw = String(req.query.ticketNo || req.query.q || "").trim().toUpperCase();
  if (!raw) return res.redirect("/#track-ticket");
  return res.redirect(`/?track=${encodeURIComponent(raw)}#track-ticket`);
};

export const submitPublicComplaint = async (req, res, next) => {
  const files = req.files || [];
  const storeBranch = String(req.body.storeBranch || "").trim();
  const subject = String(req.body.subject || "").trim();
  const description = String(req.body.description || "").trim();
  const categoryId = Number(req.body.categoryId);
  const rawIssueType = String(req.body.productIssueType || "").trim().toLowerCase();
  const normalizedIssueType = PRODUCT_ISSUE_MAP[rawIssueType] || null;
  const priority = ["Low", "Medium", "High", "Urgent"].includes(req.body.priority)
    ? req.body.priority
    : "Medium";

  const formData = {
    storeBranch,
    subject,
    description,
    categoryId: Number.isInteger(categoryId) ? String(categoryId) : "",
    productIssueType: normalizedIssueType || "",
    priority
  };

  const fail = async (message, status = 422) => {
    await removeUploadedFiles(files);
    const [categories, isSignedInAdmin] = await Promise.all([
      Category.findAll({ where: { isActive: true }, order: [["name", "ASC"]] }),
      checkSignedInAdmin(req)
    ]);
    return res.status(status).render("home", {
      title: "DALI Everyday Grocery",
      categories,
      isSignedInAdmin,
      formError: message,
      formData
    });
  };

  try {
    if (storeBranch.length > 120) {
      return await fail("Store or branch name must be 120 characters or fewer.");
    }
    if (subject.length < 5 || subject.length > 180) {
      return await fail("Add a clear complaint subject (5–180 characters).");
    }
    if (!Number.isInteger(categoryId)) {
      return await fail("Please select a complaint category.");
    }
    if (description.length < 20 || description.length > 10000) {
      return await fail("Describe what happened in at least 20 characters (up to 10,000 characters).");
    }

    for (const file of files) {
      if (!(await isValidEvidence(file))) {
        return await fail("Only genuine JPG, PNG, and PDF files can be attached.");
      }
    }

    const category = await Category.findOne({ where: { id: categoryId, isActive: true } });
    if (!category) {
      return await fail("The selected complaint category is unavailable. Please choose another.");
    }

    const requiresProductIssue = isProductQualityCategory(category.name);
    if (requiresProductIssue && !normalizedIssueType) {
      return await fail("For Product quality complaints, please select whether the item is Expired, Defect, or Damage.");
    }
    const productIssueType = requiresProductIssue ? normalizedIssueType : null;

    const ticketNo = `DR-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const managers = await User.findAll({
      where: { role: "manager", isActive: true },
      attributes: ["id"]
    });

    await sequelize.transaction(async (transaction) => {
      const complaint = await Complaint.create({
        ticketNo,
        customerId: null,
        storeBranch: storeBranch || null,
        productIssueType,
        subject,
        description,
        priority,
        categoryId: category.id,
        status: "New",
        slaDueAt: new Date(Date.now() + category.slaHours * 60 * 60 * 1000)
      }, { transaction });

      const initialNote = productIssueType
        ? `Resident complaint submitted on landing page (Product quality: ${productIssueType})`
        : "Resident complaint submitted on landing page";

      await StatusLog.create({
        complaintId: complaint.id,
        ticketNo,
        changedBy: null,
        actorName: "Resident",
        fromStatus: null,
        toStatus: "New",
        statusCategory: "Pending",
        note: initialNote
      }, { transaction });

      await saveAttachments(files, complaint.id, null, transaction);

      const managerNotice = storeBranch
        ? `New resident complaint ${ticketNo}${productIssueType ? ` [${productIssueType}]` : ""} (${storeBranch}) is ready for review.`
        : `New resident complaint ${ticketNo}${productIssueType ? ` [${productIssueType}]` : ""} is ready for review.`;

      await Promise.all(managers.map(({ id }) =>
        Notification.create({
          userId: id,
          complaintId: complaint.id,
          message: managerNotice,
          channel: "in-app"
        }, { transaction })
      ));
    });

    res.redirect(`/?submitted=${encodeURIComponent(ticketNo)}#ticket-confirmation`);
  } catch (error) {
    await cleanupAndForward(files, error, next);
  }
};
