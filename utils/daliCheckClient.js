import { integrationConfig } from "./integrationConfig.js";

export class IntegrationRequestError extends Error {
  constructor(message, { code = "dependency_unavailable", timeout = false } = {}) {
    super(message);
    this.name = "IntegrationRequestError";
    this.code = code;
    this.timeout = timeout;
  }
}

const request = async (method, path, body, token) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), integrationConfig.timeoutMs);
  try {
    const response = await fetch(`${integrationConfig.baseUrl}${path}`, {
      method,
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
        "x-api-key": token,
        ...(body ? { "content-type": "application/json" } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });

    const text = await response.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { message: text.slice(0, 500) };
      }
    }
    return { ok: response.ok, status: response.status, body: parsed };
  } catch (error) {
    if (error.name === "AbortError") {
      throw new IntegrationRequestError(
        `DALICheck did not respond within ${integrationConfig.timeoutMs} ms.`,
        { code: "dependency_timeout", timeout: true }
      );
    }
    throw new IntegrationRequestError("DALICheck could not be reached.", {
      code: "dependency_unavailable"
    });
  } finally {
    clearTimeout(timer);
  }
};

// Outbound referral. The caller owns retry policy; this client never retries
// silently, because an unanswered request has an unknown outcome.
export const createReferral = async (payload) => {
  if (!integrationConfig.outboundConfigured) {
    throw new IntegrationRequestError("DALICheck is not configured on this server.", {
      code: "integration_not_configured"
    });
  }
  return request(
    "POST",
    "/api/integration/v1/complaint-referrals",
    payload,
    integrationConfig.outboundToken
  );
};

export const getFinding = async (findingRef) => {
  if (!integrationConfig.outboundConfigured) {
    throw new IntegrationRequestError("DALICheck is not configured on this server.", {
      code: "integration_not_configured"
    });
  }
  return request(
    "GET",
    `/api/integration/v1/findings/${encodeURIComponent(findingRef)}`,
    null,
    integrationConfig.outboundToken
  );
};
