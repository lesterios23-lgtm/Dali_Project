import {
  Complaint, ComplaintRef, QualityFindingLink
} from "../models/daliModels.js";
import { integrationConfig } from "../utils/integrationConfig.js";
import { hashPayload, isIsoTimestamp, isUuid } from "../utils/integrationPayload.js";

const reply = (res, status, payload) => res.status(status).json(payload);

const readLinkPayload = (body) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "invalid_payload", message: "A JSON object is required." };
  }
  if (body.schemaVersion !== 1) {
    return { error: "invalid_payload", message: "schemaVersion must be 1." };
  }
  if (!isUuid(body.eventId)) {
    return { error: "invalid_payload", message: "eventId must be a UUID." };
  }
  if (!isUuid(body.complaintRef)) {
    return { error: "invalid_payload", message: "complaintRef must be a UUID." };
  }
  if (typeof body.findingRef !== "string" || !/^[A-Za-z0-9._:-]{1,64}$/.test(body.findingRef)) {
    return { error: "invalid_payload", message: "findingRef must be 1-64 characters." };
  }
  if (typeof body.findingStatus !== "string" || !/^[A-Za-z0-9._:-]{1,40}$/.test(body.findingStatus)) {
    return { error: "invalid_payload", message: "findingStatus must be 1-40 characters." };
  }
  if (!isIsoTimestamp(body.occurredAt)) {
    return { error: "invalid_payload", message: "occurredAt must be an ISO-8601 UTC timestamp." };
  }

  // Whitelist: unknown fields are ignored and never enter the request hash.
  return {
    value: {
      schemaVersion: 1,
      eventId: body.eventId.toLowerCase(),
      complaintRef: body.complaintRef.toLowerCase(),
      findingRef: body.findingRef,
      findingStatus: body.findingStatus,
      occurredAt: new Date(body.occurredAt).toISOString()
    }
  };
};

const linkResponse = (link) => ({
  schemaVersion: 1,
  eventId: link.eventId,
  complaintRef: link.complaintRef,
  findingRef: link.findingRef,
  findingStatus: link.findingStatus,
  receivedAt: link.receivedAt
});

// Unauthenticated liveness probe. It exposes no ticket or credential data.
export const ping = (req, res) => reply(res, 200, {
  module: "DALIResolve",
  status: "ok",
  integrationEnabled: integrationConfig.enabled,
  time: new Date().toISOString()
});

// Records a DALICheck finding link. This endpoint never creates, approves, or
// reopens a finding and never changes complaint status.
export const receiveFindingLink = async (req, res, next) => {
  const parsed = readLinkPayload(req.body);
  if (parsed.error) return reply(res, 422, { error: parsed.error, message: parsed.message });
  const payload = parsed.value;
  const payloadHash = hashPayload(payload);
  const source = req.integrationSource || "DALICheck";

  const existing = await QualityFindingLink.findOne({ where: { eventId: payload.eventId } });
  if (existing) {
    if (existing.payloadHash !== payloadHash) {
      return reply(res, 409, {
        error: "duplicate_changed_payload",
        message: "This eventId was already recorded with a different payload."
      });
    }
    return reply(res, 200, {
      ...linkResponse(existing),
      status: "duplicate",
      duplicate: true
    });
  }

  try {
    const complaintRef = await ComplaintRef.findOne({ where: { ref: payload.complaintRef } });
    if (!complaintRef) {
      return reply(res, 404, {
        error: "unknown_complaint",
        message: "complaintRef does not match a complaint on this server."
      });
    }
    const complaint = await Complaint.findByPk(complaintRef.complaintId);
    if (!complaint) {
      return reply(res, 404, {
        error: "unknown_complaint",
        message: "complaintRef does not match a complaint on this server."
      });
    }

    const link = await QualityFindingLink.create({
      eventId: payload.eventId,
      complaintId: complaint.id,
      complaintRef: payload.complaintRef,
      findingRef: payload.findingRef,
      findingStatus: payload.findingStatus,
      source,
      payload: JSON.stringify(payload),
      payloadHash,
      occurredAt: new Date(payload.occurredAt)
    });

    return reply(res, 201, {
      ...linkResponse(link),
      ticketNo: complaint.ticketNo,
      status: "accepted",
      duplicate: false
    });
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      // Concurrent delivery of the same event: return the stored result.
      const raced = await QualityFindingLink.findOne({ where: { eventId: payload.eventId } });
      if (raced && raced.payloadHash === payloadHash) {
        return reply(res, 200, {
          ...linkResponse(raced),
          status: "duplicate",
          duplicate: true
        });
      }
      return reply(res, 409, {
        error: "duplicate_changed_payload",
        message: "This eventId was already recorded with a different payload."
      });
    }
    return next(error);
  }
};

export const getFindingLink = async (req, res) => {
  if (!isUuid(req.params.eventId)) {
    return reply(res, 422, { error: "invalid_event_id", message: "eventId must be a UUID." });
  }
  const link = await QualityFindingLink.findOne({
    where: { eventId: req.params.eventId.toLowerCase() }
  });
  if (!link) {
    return reply(res, 404, { error: "unknown_event", message: "No link exists for that eventId." });
  }
  return reply(res, 200, { schemaVersion: 1, status: "found", ...linkResponse(link) });
};
