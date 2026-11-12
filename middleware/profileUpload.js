import crypto from "node:crypto";
import fs from "node:fs";
import multer from "multer";
import path from "node:path";

const avatarsDirectory = path.join(process.cwd(), "uploads", "avatars");
fs.mkdirSync(avatarsDirectory, { recursive: true });

const extensions = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp"
};

const storage = multer.diskStorage({
  destination: avatarsDirectory,
  filename: (req, file, callback) => callback(null, `${crypto.randomUUID()}${extensions[file.mimetype]}`)
});

const uploader = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, callback) => {
    if (!extensions[file.mimetype]) {
      return callback(new Error("Your profile picture must be a JPG, PNG, or WebP image."));
    }
    callback(null, true);
  }
});

export const uploadProfilePicture = (req, res, next) => {
  uploader.single("profilePicture")(req, res, (error) => {
    if (!error) return next();
    const message = error instanceof multer.MulterError
      ? error.code === "LIMIT_FILE_SIZE"
        ? "Your profile picture must be 2 MB or smaller."
        : "Upload one profile picture at a time."
      : error.message;
    res.redirect(`/profile?error=${encodeURIComponent(message)}`);
  });
};
