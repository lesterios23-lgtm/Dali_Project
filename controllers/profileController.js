import bcrypt from "bcrypt";
import fs from "node:fs/promises";
import path from "node:path";
import { Op } from "sequelize";
import {
  Assignment, Category, Complaint, StatusLog, User, sequelize
} from "../models/daliModels.js";
import { uniqueUsername } from "../utils/username.js";

const activeStatuses = ["New", "Under Review", "Assigned", "Investigating", "Awaiting Customer"];
const closedStatuses = ["Resolved", "Closed"];

const avatarsDirectory = path.join(process.cwd(), "uploads", "avatars");

const readHeader = async (filePath) => {
  const handle = await fs.open(filePath, "r");
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await handle.read(header, 0, 12, 0);
    return header.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
};

const isRealImage = (header) => {
  if (!header) return false;
  const jpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  const png = header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = header.subarray(0, 4).toString("ascii") === "RIFF"
    && header.subarray(8, 12).toString("ascii") === "WEBP";
  return jpeg || png || webp;
};

const removeFileQuietly = async (fileName) => {
  if (!fileName) return;
  try {
    await fs.unlink(path.join(avatarsDirectory, path.basename(fileName)));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
};

const roleLabel = (role) => ({
  customer: "Customer",
  staff: "Staff",
  manager: "Manager"
}[role] || "User");

const buildRoleStats = async (user) => {
  if (user.role === "customer") {
    const where = { customerId: user.id };
    const [total, active, resolved, recentComplaints] = await Promise.all([
      Complaint.count({ where }),
      Complaint.count({ where: { ...where, status: { [Op.in]: activeStatuses } } }),
      Complaint.count({ where: { ...where, status: { [Op.in]: closedStatuses } } }),
      Complaint.findAll({
        where,
        include: [{ model: Category, attributes: ["name"] }],
        order: [["createdAt", "DESC"]],
        limit: 5
      })
    ]);
    return { total, active, resolved, recentComplaints, hasOrders: false };
  }

  if (user.role === "staff") {
    const assignments = await Assignment.findAll({
      attributes: ["complaintId"],
      where: { staffId: user.id },
      raw: true
    });
    const complaintIds = [...new Set(assignments.map((row) => row.complaintId))];
    const [openAssigned, resolvedHandled, totalHandled, recentHandled] = await Promise.all([
      Assignment.count({ where: { staffId: user.id, active: true } }),
      Complaint.count({ where: { id: { [Op.in]: complaintIds }, status: { [Op.in]: closedStatuses } } }),
      Promise.resolve(complaintIds.length),
      Complaint.findAll({
        where: { id: { [Op.in]: complaintIds } },
        include: [
          { model: Category, attributes: ["name"] },
          { model: User, as: "customer", attributes: ["name"] }
        ],
        order: [["createdAt", "DESC"]],
        limit: 5
      })
    ]);
    return { openAssigned, resolvedHandled, totalHandled, recentHandled };
  }

  const [userCount, staffCount, activeStaff, recentAudit] = await Promise.all([
    User.count(),
    User.count({ where: { role: "staff" } }),
    User.count({ where: { role: "staff", isActive: true } }),
    StatusLog.findAll({
      include: [
        { model: User, as: "actor", attributes: ["name", "role"] },
        { model: Complaint, attributes: ["ticketNo", "subject"] }
      ],
      order: [["id", "DESC"]],
      limit: 8
    })
  ]);
  return { userCount, staffCount, activeStaff, recentAudit };
};

const profileData = async (req, extra = {}) => {
  const stats = await buildRoleStats(req.user);
  return {
    title: "My profile",
    page: "profile",
    profileUser: req.user,
    roleName: roleLabel(req.user.role),
    stats,
    updated: req.query.updated === "1",
    passwordChanged: req.query.password === "1",
    pictureChanged: req.query.picture === "1",
    message: req.query.error || null,
    ...extra
  };
};

export const profilePage = async (req, res, next) => {
  try {
    res.render("profile", await profileData(req));
  } catch (error) {
    next(error);
  }
};

export const updateProfile = async (req, res, next) => {
  const name = String(req.body.name || "").trim();
  const usernameInput = String(req.body.username || "").trim().toLowerCase();
  const phone = String(req.body.phone || "").trim();
  const deliveryAddress = String(req.body.deliveryAddress || "").trim();
  const employeeId = String(req.body.employeeId || "").trim();
  const department = String(req.body.department || "").trim();
  const position = String(req.body.position || "").trim();

  const fail = async (message, status = 422) => {
    res.status(status).render("profile", await profileData(req, { formError: message }));
  };

  if (name.length < 2 || name.length > 120) {
    return fail("Enter your full name (2–120 characters).");
  }
  if (usernameInput && !/^[a-z0-9._-]{3,40}$/.test(usernameInput)) {
    return fail("Usernames use 3–40 letters, numbers, dots, dashes, or underscores.");
  }
  if (phone && !/^[0-9+()\-.\s]{7,30}$/.test(phone)) {
    return fail("Enter a valid contact number, or leave it blank.");
  }
  if (deliveryAddress.length > 500) {
    return fail("Your delivery address must be 500 characters or fewer.");
  }
  if (employeeId.length > 40 || department.length > 80 || position.length > 80) {
    return fail("Employee details are too long. Use up to 40 characters for the ID and 80 for department or position.");
  }

  try {
    let username = req.user.username;
    if (usernameInput && usernameInput !== req.user.username) {
      const taken = await User.findOne({
        where: { username: usernameInput, id: { [Op.ne]: req.user.id } },
        attributes: ["id"]
      });
      if (taken) return fail("That username is already taken. Choose another one.", 409);
      username = usernameInput;
    } else if (!username) {
      username = await uniqueUsername(req.user.email.split("@")[0], { ignoreUserId: req.user.id });
    }

    const updates = { name, username, phone: phone || null };

    // Only customers maintain a delivery address, and only managers maintain
    // employee records. Staff employee details are read-only.
    if (req.user.role === "customer") {
      updates.deliveryAddress = deliveryAddress || null;
    }
    if (req.user.role === "manager") {
      updates.employeeId = employeeId || null;
      updates.department = department || null;
      updates.position = position || null;
    }

    // Role, access level, email, and account status are never accepted here.
    await req.user.update(updates);
    res.redirect("/profile?updated=1");
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      return fail("That username is already taken. Choose another one.", 409);
    }
    next(error);
  }
};

export const changeProfilePassword = async (req, res, next) => {
  if (req.user.role === "staff") {
    return res.status(403).render("profile", await profileData(req, {
      formError: "Staff passwords are managed by your manager. Please contact your manager for password assistance."
    }));
  }

  const currentPassword = String(req.body.currentPassword || "");
  const password = String(req.body.password || "");
  const confirmPassword = String(req.body.confirmPassword || "");

  const fail = async (message, status = 422) => {
    res.status(status).render("profile", await profileData(req, { passwordError: message }));
  };

  if (!currentPassword) return fail("Enter your current password.");
  if (password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    return fail("Use a new password of at least 8 characters and no more than 72 UTF-8 bytes.");
  }
  if (password !== confirmPassword) return fail("The new password and confirmation do not match.");
  if (password === currentPassword) return fail("Choose a password that differs from your current one.");

  try {
    if (!(await bcrypt.compare(currentPassword, req.user.password))) {
      return fail("Your current password is incorrect.");
    }
    await req.user.update({ password: await bcrypt.hash(password, 12) });
    res.redirect("/profile?password=1");
  } catch (error) {
    next(error);
  }
};

export const updateProfilePicture = async (req, res, next) => {
  if (!req.file) {
    return res.redirect(`/profile?error=${encodeURIComponent("Choose an image to upload.")}`);
  }

  try {
    const header = await readHeader(req.file.path);
    if (!isRealImage(header)) {
      await removeFileQuietly(req.file.filename);
      return res.redirect(`/profile?error=${encodeURIComponent("That file is not a valid JPG, PNG, or WebP image.")}`);
    }

    const previous = req.user.profilePicture;
    await req.user.update({ profilePicture: path.basename(req.file.filename) });
    if (previous) await removeFileQuietly(previous);
    res.redirect("/profile?picture=1");
  } catch (error) {
    next(error);
  }
};

export const serveProfilePicture = async (req, res, next) => {
  try {
    const fileName = req.user.profilePicture;
    if (!fileName) {
      return res.status(404).render("error", {
        title: "No profile picture",
        message: "This account does not have a profile picture yet."
      });
    }

    const filePath = path.join(avatarsDirectory, path.basename(fileName));
    try {
      await fs.access(filePath);
    } catch {
      return res.status(404).render("error", {
        title: "Picture unavailable",
        message: "This profile picture could not be found."
      });
    }

    res.setHeader("Cache-Control", "private, max-age=3600");
    res.sendFile(filePath);
  } catch (error) {
    next(error);
  }
};
