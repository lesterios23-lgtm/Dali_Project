import "dotenv/config";
import { Complaint, sequelize } from "../models/daliModels.js";
import { ComplaintRef } from "../models/integrationModels.js";
import { ensureComplaintRef } from "../utils/complaintRef.js";

// Idempotent backfill: every existing complaint gets one preserved UUID mapping.
await sequelize.authenticate();
await sequelize.sync();

const complaints = await Complaint.findAll({ attributes: ["id", "ticketNo"], order: [["id", "ASC"]] });
let created = 0;
let existing = 0;

for (const complaint of complaints) {
  const current = await ComplaintRef.findOne({ where: { complaintId: complaint.id } });
  if (current) {
    existing += 1;
    continue;
  }
  await sequelize.transaction(async (transaction) => {
    await ensureComplaintRef(complaint.id, transaction);
  });
  created += 1;
}

console.log(`Complaint references: ${complaints.length} complaints, ${created} created, ${existing} already mapped.`);
console.log("Open a ticket as a manager to see its complaint reference, or run the integration test.");

await sequelize.close();
