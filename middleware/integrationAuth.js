import crypto from "node:crypto";
import { integrationConfig } from "../utils/integrationConfig.js";

const deny = (res, status, error, message) => res.status(status).json({ error, message });

const safeEqual = (left, right) => {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Server-to-server authentication only. Browser cookies, CSRF tokens, and
// session values are never accepted here.
export const requireIntegrationAuth = (req, res, next) => {
  if (!integrationConfig.enabled) {
    return deny(res, 503, "integration_disabled", "The DALI integration is disabled on this server.");
  }
  const expected = integrationConfig.inboundToken;
  if (!expected) {
    return deny(res, 503, "integration_not_configured", "DALI_RESOLVE_API_TOKEN is not set on this server.");
  }

  const header = req.get("authorization") || "";
  const [scheme, bearerToken] = header.split(" ");
  const apiKeyHeader = req.get("x-api-key") || "";
  const token = (scheme && scheme.toLowerCase() === "bearer" && bearerToken)
    ? bearerToken
    : apiKeyHeader;
  if (!token || !safeEqual(token, expected)) {
    return deny(res, 401, "unauthenticated", "A valid DALI service credential is required.");
  }

  req.integrationSource = "DALICheck";
  next();
};
