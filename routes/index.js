import express from "express";
import { homePage, submitPublicComplaint, trackTicketRedirect } from "../controllers/homeController.js";
import {
  loginPage, registerPage, forgotPasswordPage, loginUser, registerUser, logoutUser,
  sendPasswordReset, verifyCodePage, verifyResetCode, resendResetCode, resetPasswordPage, resetPassword
} from "../controllers/authController.js";
import {
  addComment, complaintDetail, dashboardPage, listComplaints,
  categoriesPage, createStaff, exportStatusRecordsCsv, managerDecision, notificationsPage, reportsPage,
  referComplaint, retryReferral,
  saveCategory,
  downloadAttachment, teamPage, ticketSearchPage, toggleUserStatus, updateComplaintStatus
} from "../controllers/complaintController.js";
import { requireAuth, requireRole, verifyCsrfToken } from "../middleware/auth.js";
import { uploadEvidence } from "../middleware/evidenceUpload.js";
import { uploadProfilePicture } from "../middleware/profileUpload.js";
import {
  changeProfilePassword, profilePage, serveProfilePicture, updateProfile, updateProfilePicture
} from "../controllers/profileController.js";

const router = express.Router();

// Public landing page, account-less complaint submission, and ticket status tracker
router.get("/", homePage);
router.get("/track", trackTicketRedirect);
router.post("/complaints/public", uploadEvidence, verifyCsrfToken, submitPublicComplaint);

router.get("/login", loginPage);
router.post("/login", verifyCsrfToken, loginUser);
router.get("/register", registerPage);
router.post("/register", registerUser);
router.get("/forgot-password", forgotPasswordPage);
router.post("/forgot-password", verifyCsrfToken, sendPasswordReset);
router.get("/verify-code", verifyCodePage);
router.post("/verify-code", verifyCsrfToken, verifyResetCode);
router.post("/verify-code/resend", verifyCsrfToken, resendResetCode);
router.get("/reset-password", resetPasswordPage);
router.post("/reset-password", verifyCsrfToken, resetPassword);

router.use(requireAuth);
router.get("/profile", profilePage);
router.get("/profile/avatar", serveProfilePicture);
router.post("/profile", verifyCsrfToken, updateProfile);
router.post("/profile/password", verifyCsrfToken, changeProfilePassword);
router.post("/profile/picture", uploadProfilePicture, verifyCsrfToken, updateProfilePicture);
router.get("/dashboard", dashboardPage);
router.get("/complaints", listComplaints);
router.get("/ticket-search", ticketSearchPage);
router.get("/ticket-search/export.csv", exportStatusRecordsCsv);
router.get("/complaints/:id", complaintDetail);
router.get("/attachments/:attachmentId", downloadAttachment);
router.post("/complaints/:id/decision", verifyCsrfToken, requireRole("manager"), managerDecision);
router.post("/complaints/:id/refer", verifyCsrfToken, requireRole("manager"), referComplaint);
router.post("/complaints/:id/refer/retry", verifyCsrfToken, requireRole("manager"), retryReferral);
router.post("/complaints/:id/status", verifyCsrfToken, requireRole("manager", "staff"), updateComplaintStatus);
router.post("/complaints/:id/comments", verifyCsrfToken, addComment);
router.get("/notifications", notificationsPage);
router.get("/reports", requireRole("manager"), reportsPage);
router.get("/team", requireRole("manager"), teamPage);
router.post("/team/:id/status", verifyCsrfToken, requireRole("manager"), toggleUserStatus);
router.get("/categories", requireRole("manager"), categoriesPage);
router.post("/categories", verifyCsrfToken, requireRole("manager"), saveCategory);
router.post("/categories/:id", verifyCsrfToken, requireRole("manager"), saveCategory);
router.post("/team", verifyCsrfToken, requireRole("manager"), createStaff);
router.post("/logout", verifyCsrfToken, logoutUser);

export default router;
