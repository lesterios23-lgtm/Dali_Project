import crypto from "node:crypto";
import fs from "node:fs/promises";
import { User } from "../models/userModel.js";

export const requireAuth = async (req, res, next) => {
  if (!req.session.userId) return res.redirect("/login");

  try {
    const user = await User.findByPk(req.session.userId);
    if (!user || !user.isActive || user.role === "customer") {
      const target = user?.role === "customer" ? "/" : "/login?error=inactive";
      return req.session.destroy((error) => {
        if (error) return next(error);
        res.clearCookie("dali.sid");
        res.redirect(target);
      });
    }
    req.user = user;
    res.locals.currentUser = user;
    res.locals.avatarUrl = user.profilePicture
      ? `/profile/avatar?v=${new Date(user.updatedAt).getTime()}`
      : null;
    res.locals.isStaff = user.role === "staff";
    res.locals.isManager = user.role === "manager";
    next();
  } catch (error) {
    next(error);
  }
};

export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) return res.status(403).render("error", {
    title: "Access denied",
    message: "Your account does not have permission to view this page."
  });
  next();
};

export const csrfToken = (req, res, next) => {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomUUID();
  }
  res.locals.csrfToken = req.session.csrfToken;
  next();
};

export const verifyCsrfToken = async (req, res, next) => {
  const token = req.body?._csrf;
  const expected = req.session.csrfToken;
  const valid = typeof token === "string" && typeof expected === "string" &&
    Buffer.byteLength(token) === Buffer.byteLength(expected) &&
    crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
  if (!valid) {
    try {
      await Promise.all([...(req.files || []), ...(req.file ? [req.file] : [])].map(async (file) => {
        try {
          await fs.unlink(file.path);
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }));
    } catch (error) {
      return next(error);
    }
    const signedIn = Boolean(req.session?.userId);
    return res.status(403).render("error", {
      title: "Request expired",
      message: "This form has expired. Go back, refresh the page, and try again.",
      backUrl: signedIn ? "/dashboard" : "/",
      backLabel: signedIn ? "Back to dashboard" : "Back to home"
    });
  }
  next();
};
