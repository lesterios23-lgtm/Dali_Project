import fs from "node:fs/promises";
import path from "node:path";
import { Attachment } from "../models/daliModels.js";

/**
 * Verifies file magic bytes match JPG, PNG, or PDF.
 */
export const isValidEvidence = async (file) => {
  const handle = await fs.open(file.path, "r");
  try {
    const header = Buffer.alloc(8);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    const signature = header.subarray(0, bytesRead);
    if (file.mimetype === "image/jpeg") {
      return signature.length >= 3 && signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff;
    }
    if (file.mimetype === "image/png") {
      return signature.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    }
    if (file.mimetype === "application/pdf") {
      return signature.subarray(0, 5).toString() === "%PDF-";
    }
    return false;
  } finally {
    await handle.close();
  }
};

/**
 * Removes temporary uploaded files from disk.
 */
export const removeUploadedFiles = async (files) => {
  await Promise.all((files || []).map(async (file) => {
    try {
      await fs.unlink(file.path);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }));
};

/**
 * Cleans up uploaded files after an error and forwards the error to Express.
 */
export const cleanupAndForward = async (files, originalError, next) => {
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

/**
 * Persists uploaded attachment metadata for a complaint, supporting guest uploads.
 */
export const saveAttachments = async (files, complaintId, userId, transaction) => {
  if (!files || !files.length) return;
  const records = files.map((file) => ({
    complaintId,
    uploadedBy: userId ?? null,
    fileName: path.posix.basename(file.originalname.replace(/\\/g, "/")).replace(/[\u0000-\u001f]/g, "_").slice(0, 255),
    filePath: path.relative(process.cwd(), file.path),
    mimeType: file.mimetype,
    sizeBytes: file.size
  }));
  await Attachment.bulkCreate(records, { transaction });
};
