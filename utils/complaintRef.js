import crypto from "node:crypto";
import { ComplaintRef } from "../models/integrationModels.js";

// Lazily assign an external UUID to an existing complaint the first time it is
// referred. The mapping is preserved, so the same complaint keeps one ref.
export const ensureComplaintRef = async (complaintId, transaction) => {
  const existing = await ComplaintRef.findOne({ where: { complaintId }, transaction });
  if (existing) return existing.ref;

  try {
    const created = await ComplaintRef.create(
      { complaintId, ref: crypto.randomUUID() },
      { transaction }
    );
    return created.ref;
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      const row = await ComplaintRef.findOne({ where: { complaintId }, transaction });
      if (row) return row.ref;
    }
    throw error;
  }
};
