import crypto from "node:crypto";
import fs from "node:fs";
import multer from "multer";
import path from "node:path";

const uploadsDirectory = path.join(process.cwd(), "uploads");
fs.mkdirSync(uploadsDirectory, { recursive: true });

const extensions = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "application/pdf": ".pdf"
};

const storage = multer.diskStorage({
  destination: uploadsDirectory,
  filename: (req, file, callback) => callback(null, `${crypto.randomUUID()}${extensions[file.mimetype]}`)
});

const uploader = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 5 },
  fileFilter: (req, file, callback) => {
    if (!extensions[file.mimetype]) {
      return callback(new Error("Evidence must be a JPG, PNG, or PDF file."));
    }
    callback(null, true);
  }
});

export const uploadEvidence = (req, res, next) => {
  uploader.array("evidence", 5)(req, res, (error) => {
    if (!error) return next();
    const message = error instanceof multer.MulterError
      ? error.code === "LIMIT_FILE_SIZE"
        ? "Each evidence file must be 5 MB or smaller."
        : "Upload no more than five evidence files."
      : error.message;
    const signedIn = Boolean(req.session?.userId);
    res.status(422).render("error", {
      title: "Evidence could not be uploaded",
      message,
      backUrl: signedIn ? "/dashboard" : "/",
      backLabel: signedIn ? "Back to dashboard" : "Back to home"
    });
  });
};
