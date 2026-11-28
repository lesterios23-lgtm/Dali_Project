import "dotenv/config";
import http from "node:http";
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";

const readJson = (req) => new Promise((resolve, reject) => {
  let raw = "";
  req.on("data", (chunk) => {
    raw += chunk;
    if (raw.length > 100_000) {
      reject(new Error("Payload too large"));
      req.destroy();
    }
  });
  req.on("end", () => {
    try {
      resolve(raw ? JSON.parse(raw) : null);
    } catch {
      resolve(null);
    }
  });
  req.on("error", reject);
});

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

// Minimal in-memory stand-in for the DALICheck server. It implements only the
// two endpoints DALIResolve calls, with the same duplicate semantics.
export const startMockCheck = ({ port = 3002, token, host = "127.0.0.1" } = {}) => new Promise((resolve, reject) => {
  const expectedToken = token || process.env.DALICHECK_API_TOKEN || "local-mock-token";
  const events = new Map();
  const findings = new Map();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${host}:${port}`);

    if (req.method === "GET" && url.pathname === "/health") {
      return send(res, 200, { module: "DALICheckMock", status: "ok" });
    }

    const header = req.headers.authorization || "";
    if (header !== `Bearer ${expectedToken}`) {
      return send(res, 401, {
        error: "unauthenticated",
        message: "A valid DALI service credential is required."
      });
    }

    if (req.method === "POST" && url.pathname === "/api/integration/v1/complaint-referrals") {
      const body = await readJson(req);
      if (!body || typeof body !== "object" || !body.eventId || !body.complaintRef) {
        return send(res, 422, { error: "invalid_payload", message: "eventId and complaintRef are required." });
      }
      const existing = events.get(body.eventId);
      if (existing) {
        if (existing.requestHash !== JSON.stringify(body)) {
          return send(res, 409, {
            error: "duplicate_changed_payload",
            message: "This eventId was already recorded with a different payload."
          });
        }
        return send(res, 200, { ...existing.record, status: "duplicate", duplicate: true });
      }

      const findingRef = `QC-${String(findings.size + 1).padStart(4, "0")}`;
      const record = {
        schemaVersion: 1,
        eventId: body.eventId,
        status: "accepted",
        complaintRef: body.complaintRef,
        findingRef,
        findingStatus: "OPEN",
        receivedAt: new Date().toISOString(),
        duplicate: false
      };
      events.set(body.eventId, { requestHash: JSON.stringify(body), record });
      findings.set(findingRef, record);
      return send(res, 201, record);
    }

    if (req.method === "GET" && url.pathname.startsWith("/api/integration/v1/findings/")) {
      const findingRef = decodeURIComponent(url.pathname.split("/").pop());
      const finding = findings.get(findingRef);
      if (!finding) {
        return send(res, 404, { error: "unknown_finding", message: "No such finding." });
      }
      return send(res, 200, { schemaVersion: 1, status: "found", ...finding });
    }

    return send(res, 404, { error: "not_found", message: "Unknown mock route." });
  });

  server.on("error", reject);
  server.listen(port, host, () => resolve(server));
});

const entry = process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : "";
if (import.meta.url === entry) {
  const port = Number(process.env.DALICHECK_MOCK_PORT || 3002);
  startMockCheck({ port })
    .then(() => {
      console.log(`Mock DALICheck listening at http://127.0.0.1:${port}`);
      console.log("Routes: POST /api/integration/v1/complaint-referrals, GET /api/integration/v1/findings/:findingRef");
    })
    .catch((error) => {
      console.error("Mock DALICheck could not start:", error.message);
      process.exitCode = 1;
    });
}
