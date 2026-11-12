
  /*
    MIT License
    
    Copyright (c) 2025 Christian I. Cabrera || XianFire Framework
    Mindoro State University - Philippines

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.
    */
    
import express from "express";
import { homePage } from "../controllers/homeController.js";
import {
  loginPage, registerPage, forgotPasswordPage, loginUser, registerUser, logoutUser,
  sendPasswordReset, verifyCodePage, verifyResetCode, resendResetCode, resetPasswordPage, resetPassword
} from "../controllers/authController.js";
import {
  addComment, complaintDetail, createComplaint, dashboardPage, listComplaints,
  categoriesPage, createStaff, managerDecision, newComplaintPage, notificationsPage, reportsPage,
  saveCategory,
  downloadAttachment, submitFeedback, teamPage, toggleUserStatus, updateComplaintStatus, uploadAttachments
} from "../controllers/complaintController.js";
import { requireAuth, requireRole, verifyCsrfToken } from "../middleware/auth.js";
import { uploadEvidence } from "../middleware/evidenceUpload.js";
import { uploadProfilePicture } from "../middleware/profileUpload.js";
import {
  changeProfilePassword, profilePage, serveProfilePicture, updateProfile, updateProfilePicture
} from "../controllers/profileController.js";

const router = express.Router();
router.get("/", homePage);

router.get("/login", loginPage);
router.post("/login", verifyCsrfToken, loginUser);
router.get("/register", registerPage);
router.post("/register", verifyCsrfToken, registerUser);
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
router.get("/complaints/new", requireRole("customer"), newComplaintPage);
router.post("/complaints", requireRole("customer"), uploadEvidence, verifyCsrfToken, createComplaint);
router.post("/complaints/:id/attachments", requireRole("customer"), uploadEvidence, verifyCsrfToken, uploadAttachments);
router.get("/complaints/:id", complaintDetail);
router.get("/attachments/:attachmentId", downloadAttachment);
router.post("/complaints/:id/decision", verifyCsrfToken, requireRole("manager"), managerDecision);
router.post("/complaints/:id/status", verifyCsrfToken, requireRole("staff"), updateComplaintStatus);
router.post("/complaints/:id/comments", verifyCsrfToken, addComment);
router.post("/complaints/:id/feedback", verifyCsrfToken, requireRole("customer"), submitFeedback);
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
