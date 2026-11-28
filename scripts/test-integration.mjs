import "dotenv/config";
import crypto from "node:crypto";
import { startMockCheck } from "./mock-dalicheck.js";
import { integrationConfig } from "../utils/integrationConfig.js";
import { createReferral } from "../utils/daliCheckClient.js";
import { Complaint, ComplaintRef, sequelize } from "../models/daliModels.js";
import { ensureComplaintRef } from "../utils/complaintRef.js";

const baseUrl = String(process.env.DALI_RESOLVE_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/+$/, "");
const token = integrationConfig.inboundToken;
const results = [];

const check = (label, passed, detail = "") => {
  results.push({ label, passed, detail });
  console.log(`${passed ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
};

const call = async (path, options = {}) => {
  const response = await fetch(`${baseUrl}${path}`, options);
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text.slice(0, 200) };
  }
  return { status: response.status, ok: response.ok, body };
};

if (!token) {
  console.error("DALI_RESOLVE_API_TOKEN is not set. Add the integration keys to .env first.");
  process.exit(1);
}

let mock = null;
const mockPort = Number(new URL(integrationConfig.baseUrl || "http://127.0.0.1:3002").port || 3002);
try {
  mock = await startMockCheck({ port: mockPort, token: integrationConfig.outboundToken });
  console.log(`Mock DALICheck started on port ${mockPort}.`);
} catch (error) {
  console.warn(`Mock DALICheck not started (${error.code || error.message}). Assuming one is already running on port ${mockPort}.`);
}

try {
  const ping = await call("/api/integration/ping");
  check("Ping responds without a session", ping.status === 200 && ping.body?.module === "DALIResolve");
  if (ping.status !== 200) {
    console.error(`Start DALIResolve first: npm run xian-start (expected ${baseUrl}).`);
    throw new Error("DALIResolve is not reachable.");
  }

  const linkPath = "/api/integration/v1/quality-finding-links";
  const unknownRef = crypto.randomUUID();
  const sample = {
    schemaVersion: 1,
    eventId: crypto.randomUUID(),
    complaintRef: unknownRef,
    findingRef: "QC-TEST-1",
    findingStatus: "OPEN",
    occurredAt: new Date().toISOString()
  };
  const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };

  const noAuth = await call(linkPath, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sample) });
  check("Inbound link rejects a missing credential", noAuth.status === 401);

  const badAuth = await call(linkPath, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer wrong-token" },
    body: JSON.stringify(sample)
  });
  check("Inbound link rejects a wrong credential", badAuth.status === 401);

  const unknown = await call(linkPath, { method: "POST", headers, body: JSON.stringify(sample) });
  check("Unknown complaintRef is rejected", unknown.status === 404 && unknown.body?.error === "unknown_complaint");

  const missingEvent = await call(`${linkPath}/${crypto.randomUUID()}`, {
    headers: { authorization: `Bearer ${token}` }
  });
  check("Unknown eventId is not found", missingEvent.status === 404 && missingEvent.body?.error === "unknown_event");

  let complaintRef = (await ComplaintRef.findOne({ order: [["createdAt", "ASC"]] }))?.ref;
  if (!complaintRef) {
    const complaint = await Complaint.findOne({ order: [["id", "ASC"]] });
    if (complaint) {
      complaintRef = await sequelize.transaction((transaction) =>
        ensureComplaintRef(complaint.id, transaction));
      console.log(`Created a UUID reference for ${complaint.ticketNo} (backfill behaviour).`);
    }
  }

  if (complaintRef) {
    const link = { ...sample, complaintRef };
    const created = await call(linkPath, { method: "POST", headers, body: JSON.stringify(link) });
    check("New link is recorded once", created.status === 201 && created.body?.status === "accepted");

    const replay = await call(linkPath, { method: "POST", headers, body: JSON.stringify(link) });
    check("Identical replay returns duplicate", replay.status === 200 && replay.body?.status === "duplicate");

    const changed = await call(linkPath, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...link, findingStatus: "CLOSED" })
    });
    check("Changed payload under the same eventId conflicts",
      changed.status === 409 && changed.body?.error === "duplicate_changed_payload");

    const found = await call(`${linkPath}/${link.eventId}`, { headers: { authorization: `Bearer ${token}` } });
    check("Link can be read back by eventId", found.status === 200 && found.body?.findingRef === "QC-TEST-1");
  } else {
    console.warn("SKIP  Link persistence checks: no complaint exists yet.");
  }

  const referralPayload = {
    schemaVersion: 1,
    eventId: crypto.randomUUID(),
    complaintRef: complaintRef || crypto.randomUUID(),
    ticketNo: "DR-INTEGRATION-TEST",
    branchCode: "BR-001",
    sku: "DLI-001",
    categoryCode: "PRODUCT_QUALITY",
    summary: "Local integration self-test. No customer data.",
    occurredAt: new Date().toISOString()
  };
  const first = await createReferral(referralPayload);
  check("Outbound referral is accepted by the mock",
    first.status === 201 && first.body?.status === "accepted" && Boolean(first.body?.findingRef),
    first.body?.findingRef);

  const second = await createReferral(referralPayload);
  check("Outbound retry reuses the same event and is deduplicated",
    second.status === 200 && second.body?.status === "duplicate" &&
    second.body?.findingRef === first.body?.findingRef);
} catch (error) {
  console.error("Integration test could not finish:", error.message);
  process.exitCode = 1;
} finally {
  if (mock) await new Promise((resolve) => mock.close(resolve));
  await sequelize.close();
}

const failed = results.filter((result) => !result.passed).length;
console.log(`\n${results.length - failed}/${results.length} checks passed.`);
if (failed) process.exitCode = 1;
