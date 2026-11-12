import bcrypt from "bcrypt";
import crypto from "node:crypto";
import { User } from "../models/userModel.js";
import { PasswordResetCode } from "../models/passwordResetModel.js";
import { sequelize } from "../models/db.js";
import { sendPasswordResetCode } from "../utils/mailer.js";
import { uniqueUsername } from "../utils/username.js";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CODE_TTL_MINUTES = Math.max(1, Number(process.env.RESET_CODE_TTL_MINUTES) || 5);
const CODE_MAX_ATTEMPTS = Math.max(1, Number(process.env.RESET_CODE_MAX_ATTEMPTS) || 5);
const REQUEST_COOLDOWN_SECONDS = Math.max(0, Number(process.env.RESET_REQUEST_COOLDOWN_SECONDS) || 60);

const normalizeEmail = (value) => String(value || "").trim().toLowerCase();

/* A 6-digit code from the CSPRNG, e.g. "042917". */
const generateCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");

const maskEmail = (email) => {
  const [local = "", domain = ""] = String(email || "").split("@");
  if (!domain) return "your email";
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${"*".repeat(Math.max(3, local.length - visible.length))}@${domain}`;
};

/* Loads the reset request bound to this session, or null when it is gone,
 * expired, already used, or no longer belongs to an active customer. */
const loadActiveRequest = async (req) => {
  const id = req.session?.passwordResetId;
  if (!id) return null;

  const request = await PasswordResetCode.findOne({
    where: { id },
    include: [{ model: User }]
  });

  if (!request || request.usedAt) return null;
  if (new Date(request.expiresAt) <= new Date()) return null;
  if (!request.User || !request.User.isActive) return null;
  if (request.User.role !== "customer") return null;

  return request;
};

const clearResetSession = (req) => {
  delete req.session.passwordResetId;
  delete req.session.passwordResetVerified;
};

const startSession = (req, userId, res, next) => {
  req.session.regenerate((error) => {
    if (error) return next(error);
    req.session.userId = userId;
    req.session.save((saveError) => {
      if (saveError) return next(saveError);
      res.redirect("/dashboard");
    });
  });
};

export const loginPage = (req, res) => {
  if (req.session.userId) return res.redirect("/dashboard");
  const errors = {
    invalid: "Email or password is incorrect.",
    inactive: "This account is unavailable. Please contact your manager."
  };
  const notices = {
    reset: "Your password has been updated. Sign in with your new password."
  };
  res.render("login", {
    title: "Sign in",
    error: errors[req.query.error],
    success: notices[req.query.reset]
  });
};

export const registerPage = (req, res) => {
  if (req.session.userId) return res.redirect("/dashboard");
  res.render("register", { title: "Create an account" });
};

export const forgotPasswordPage = (req, res) => {
  if (req.session.userId) return res.redirect("/dashboard");
  res.render("forgotpassword", {
    title: "Password help",
    warning: req.query.expired === "1"
      ? "Your verification code is no longer active. Please request a new one."
      : undefined
  });
};

export const sendPasswordReset = async (req, res, next) => {
  const email = normalizeEmail(req.body.email);
  const render = (status, data) => res.status(status).render("forgotpassword", {
    title: "Password help",
    ...data
  });

  if (!EMAIL_PATTERN.test(email) || email.length > 254) {
    return render(422, { error: "Enter the Gmail address registered to your account." });
  }

  try {
    const user = await User.findOne({ where: { email } });

    if (!user) {
      return render(200, {
        success: "If that Gmail address belongs to a customer account, a 6-digit verification code is on its way."
      });
    }

    if (user.role !== "customer") {
      return render(403, {
        warning: "Staff accounts cannot reset passwords by email. Please contact your manager for password assistance."
      });
    }

    if (!user.isActive) {
      return render(403, { error: "This account is unavailable. Please contact your manager." });
    }

    const recent = await PasswordResetCode.findOne({
      where: { userId: user.id, usedAt: null },
      order: [["createdAt", "DESC"]]
    });
    if (recent && new Date(recent.expiresAt) > new Date()) {
      const elapsed = (Date.now() - new Date(recent.updatedAt).getTime()) / 1000;
      if (elapsed < REQUEST_COOLDOWN_SECONDS) {
        return render(429, {
          warning: "A verification code was just sent. Please check your inbox, or try again in a minute."
        });
      }
    }

    // Every earlier code stops working the moment a new one is issued.
    await PasswordResetCode.update(
      { usedAt: new Date() },
      { where: { userId: user.id, usedAt: null } }
    );

    const code = generateCode();
    const expiresAt = new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000);

    const request = await PasswordResetCode.create({
      userId: user.id,
      codeHash: await bcrypt.hash(code, 10),
      expiresAt,
      requestedIp: req.ip || null
    });

    clearResetSession(req);
    req.session.passwordResetId = request.id;

    try {
      await sendPasswordResetCode({
        to: user.email,
        name: user.name,
        code,
        expiresMinutes: CODE_TTL_MINUTES,
        attemptsLeft: CODE_MAX_ATTEMPTS
      });

      return res.redirect("/verify-code?sent=1");
    } catch (mailError) {
      console.error("Password reset code failed:", mailError.message);
      await request.update({ usedAt: new Date() });
      clearResetSession(req);
      return render(502, {
        error: "We could not send the verification code right now. Please try again in a few minutes."
      });
    }
  } catch (error) {
    next(error);
  }
};

export const verifyCodePage = async (req, res, next) => {
  try {
    const request = await loadActiveRequest(req);

    if (!request) {
      clearResetSession(req);
      return res.redirect("/forgot-password?expired=1");
    }

    if (request.attempts >= CODE_MAX_ATTEMPTS) {
      await request.update({ usedAt: new Date() });
      clearResetSession(req);
      return res.redirect("/forgot-password?expired=1");
    }

    res.render("verifycode", {
      title: "Verify your email",
      email: maskEmail(request.User.email),
      sent: req.query.sent === "1",
      attemptsLeft: CODE_MAX_ATTEMPTS - request.attempts,
      maxAttempts: CODE_MAX_ATTEMPTS,
      expiresMinutes: CODE_TTL_MINUTES
    });
  } catch (error) {
    next(error);
  }
};

export const verifyResetCode = async (req, res, next) => {
  const code = String(req.body.code || "").replace(/\D/g, "");

  try {
    const request = await loadActiveRequest(req);

    if (!request) {
      clearResetSession(req);
      return res.redirect("/forgot-password?expired=1");
    }

    if (request.attempts >= CODE_MAX_ATTEMPTS) {
      await request.update({ usedAt: new Date() });
      clearResetSession(req);
      return res.status(429).render("verifycode", {
        title: "Verify your email",
        invalid: true,
        invalidReason: "Too many incorrect codes were entered. Please request a new code."
      });
    }

    const renderAttempt = (status, data) => res.status(status).render("verifycode", {
      title: "Verify your email",
      email: maskEmail(request.User.email),
      sent: false,
      attemptsLeft: CODE_MAX_ATTEMPTS - request.attempts,
      maxAttempts: CODE_MAX_ATTEMPTS,
      expiresMinutes: CODE_TTL_MINUTES,
      ...data
    });

    if (code.length !== 6) {
      return renderAttempt(422, { error: "Enter the 6-digit code from your email." });
    }

    if (!(await bcrypt.compare(code, request.codeHash))) {
      const attempts = request.attempts + 1;
      await request.update({ attempts });

      if (attempts >= CODE_MAX_ATTEMPTS) {
        await request.update({ usedAt: new Date() });
        clearResetSession(req);
        return res.status(429).render("verifycode", {
          title: "Verify your email",
          invalid: true,
          invalidReason: "Too many incorrect codes were entered. Please request a new code."
        });
      }

      return renderAttempt(401, {
        error: `That code is incorrect. ${CODE_MAX_ATTEMPTS - attempts} attempt(s) left.`
      });
    }

    await request.update({ verifiedAt: new Date() });
    req.session.passwordResetVerified = true;

    res.redirect("/reset-password");
  } catch (error) {
    next(error);
  }
};

export const resendResetCode = async (req, res, next) => {
  try {
    const request = await loadActiveRequest(req);

    if (!request) {
      clearResetSession(req);
      return res.redirect("/forgot-password?expired=1");
    }

    const elapsed = (Date.now() - new Date(request.updatedAt).getTime()) / 1000;
    if (elapsed < REQUEST_COOLDOWN_SECONDS) {
      return res.status(429).render("verifycode", {
        title: "Verify your email",
        email: maskEmail(request.User.email),
        sent: false,
        attemptsLeft: CODE_MAX_ATTEMPTS - request.attempts,
        maxAttempts: CODE_MAX_ATTEMPTS,
        expiresMinutes: CODE_TTL_MINUTES,
        warning: "Please wait a moment before requesting a new code."
      });
    }

    const code = generateCode();
    const expiresAt = new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000);

    await request.update({
      codeHash: await bcrypt.hash(code, 10),
      expiresAt,
      attempts: 0,
      verifiedAt: null
    });
    delete req.session.passwordResetVerified;

    try {
      await sendPasswordResetCode({
        to: request.User.email,
        name: request.User.name,
        code,
        expiresMinutes: CODE_TTL_MINUTES,
        attemptsLeft: CODE_MAX_ATTEMPTS
      });
    } catch (mailError) {
      console.error("Password reset code resend failed:", mailError.message);
      return res.status(502).render("verifycode", {
        title: "Verify your email",
        email: maskEmail(request.User.email),
        sent: false,
        attemptsLeft: CODE_MAX_ATTEMPTS - request.attempts,
        maxAttempts: CODE_MAX_ATTEMPTS,
        expiresMinutes: CODE_TTL_MINUTES,
        error: "We could not resend the verification code right now. Please try again in a few minutes."
      });
    }

    res.redirect("/verify-code?sent=1");
  } catch (error) {
    next(error);
  }
};

export const resetPasswordPage = async (req, res, next) => {
  try {
    if (!req.session?.passwordResetId || !req.session.passwordResetVerified) {
      return res.redirect("/verify-code");
    }

    const request = await loadActiveRequest(req);
    if (!request || !request.verifiedAt) {
      clearResetSession(req);
      return res.redirect("/forgot-password?expired=1");
    }

    res.render("resetpassword", {
      title: "Choose a new password",
      email: maskEmail(request.User.email)
    });
  } catch (error) {
    next(error);
  }
};

export const resetPassword = async (req, res, next) => {
  const password = String(req.body.password || "");
  const confirmPassword = String(req.body.confirmPassword || "");

  const renderForm = async (status, data) => {
    const request = await loadActiveRequest(req);
    if (!request || !request.verifiedAt) {
      clearResetSession(req);
      return res.redirect("/forgot-password?expired=1");
    }
    return res.status(status).render("resetpassword", {
      title: "Choose a new password",
      email: maskEmail(request.User.email),
      ...data
    });
  };

  if (!req.session?.passwordResetId || !req.session.passwordResetVerified) {
    return res.redirect("/verify-code");
  }

  const passwordProblem = password.length < 8 || Buffer.byteLength(password, "utf8") > 72
    ? "Use a password of at least 8 characters and no more than 72 UTF-8 bytes."
    : password !== confirmPassword
      ? "The two passwords do not match."
      : null;

  if (passwordProblem) {
    try {
      return await renderForm(422, { error: passwordProblem });
    } catch (error) {
      return next(error);
    }
  }

  try {
    const outcome = await sequelize.transaction(async (transaction) => {
      const request = await PasswordResetCode.findOne({
        where: { id: req.session.passwordResetId },
        include: [{ model: User }],
        transaction,
        lock: transaction.LOCK.UPDATE
      });

      if (!request || request.usedAt) {
        return { reason: "This reset request is no longer active. Please start again." };
      }
      if (!request.verifiedAt) {
        return { reason: "Please verify the 6-digit code before changing your password." };
      }
      if (new Date(request.expiresAt) <= new Date()) {
        return { reason: "Your verification code has expired. Please request a new one." };
      }
      if (!request.User || !request.User.isActive) {
        return { reason: "This account is unavailable. Please contact your manager." };
      }
      if (request.User.role !== "customer") {
        return { reason: "Staff accounts cannot reset passwords by email. Please contact your manager." };
      }

      await request.User.update({
        password: await bcrypt.hash(password, 12)
      }, { transaction });

      // Single use: this code and every older one stop working.
      await PasswordResetCode.update(
        { usedAt: new Date() },
        { where: { userId: request.userId, usedAt: null }, transaction }
      );

      return { ok: true };
    });

    if (!outcome.ok) {
      clearResetSession(req);
      return res.status(410).render("resetpassword", {
        title: "Reset link unavailable",
        invalid: true,
        invalidReason: outcome.reason
      });
    }

    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie("dali.sid");
      res.redirect("/login?reset=1");
    });
  } catch (error) {
    next(error);
  }
};

export const loginUser = async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const user = await User.findOne({ where: { email, isActive: true } });
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.redirect("/login?error=invalid");
    }
    startSession(req, user.id, res, next);
  } catch (error) {
    next(error);
  }
};

export const registerUser = async (req, res, next) => {
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  if (name.length < 2 || name.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(422).render("register", {
      title: "Create an account",
      error: "Enter a valid name and email. Use a password of at least 8 characters and no more than 72 UTF-8 bytes."
    });
  }

  try {
    const existing = await User.findOne({ where: { email } });
    if (existing) {
      return res.status(409).render("register", {
        title: "Create an account",
        error: "An account already uses this email. Please sign in instead."
      });
    }
    const user = await User.create({
      name,
      email,
      username: await uniqueUsername(email.split("@")[0]),
      password: await bcrypt.hash(password, 12),
      role: "customer"
    });
    startSession(req, user.id, res, next);
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      return res.status(409).render("register", {
        title: "Create an account",
        error: "An account already uses this email. Please sign in instead."
      });
    }
    next(error);
  }
};

export const logoutUser = (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie("dali.sid");
    res.redirect("/login");
  });
};
