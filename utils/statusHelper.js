export const PENDING_STATUSES = [
  "New",
  "Under Review",
  "Assigned",
  "Investigating",
  "Awaiting Customer"
];

export const RESOLVED_STATUSES = ["Resolved", "Closed"];
export const REJECTED_STATUSES = ["Rejected"];
export const ALL_STATUSES = [...PENDING_STATUSES, ...RESOLVED_STATUSES, ...REJECTED_STATUSES];

/**
 * Maps fine-grained workflow statuses into Pending, Resolved, or Rejected.
 */
export const statusCategoryFor = (status) => {
  if (RESOLVED_STATUSES.includes(status)) return "Resolved";
  if (REJECTED_STATUSES.includes(status)) return "Rejected";
  return "Pending";
};

/**
 * Returns the best display name for a complaint's submitter.
 */
export const customerNameFor = (complaint) =>
  complaint?.customerName || complaint?.customer?.name || "Anonymous Resident";

/**
 * Returns the best display name for a status log actor.
 */
export const actorNameFor = (log) =>
  log?.actorName || log?.actor?.name || "Resident";
