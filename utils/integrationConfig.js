import "dotenv/config";

const truthy = (value) => ["1", "true", "yes", "on"].includes(String(value || "").trim().toLowerCase());

const parseCategoryMap = (raw) => {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed)
        .filter(([name, code]) => typeof name === "string" && typeof code === "string" && code.trim())
        .map(([name, code]) => [name.trim().toLowerCase(), code.trim()])
    );
  } catch {
    console.warn("DALI_CATEGORY_CODE_MAP is not valid JSON; category codes will be omitted.");
    return {};
  }
};

export const integrationConfig = {
  get enabled() {
    return truthy(process.env.DALI_INTEGRATION_ENABLED);
  },
  get baseUrl() {
    return String(process.env.DALICHECK_BASE_URL || "").trim().replace(/\/+$/, "");
  },
  get outboundToken() {
    return String(
      process.env.DALICHECK_API_TOKEN ||
      process.env.DALICHECK_API_KEY ||
      process.env.RESOLVE_CHECK_API_KEY ||
      ""
    ).trim();
  },
  get inboundToken() {
    return String(
      process.env.DALI_RESOLVE_API_TOKEN ||
      process.env.RESOLVE_CHECK_API_KEY ||
      process.env.DALICHECK_API_KEY ||
      ""
    ).trim();
  },
  get stockBaseUrl() {
    return String(
      process.env.DALISTOCK_BASE_URL ||
      process.env.STOCK_API_BASE_URL ||
      ""
    ).trim().replace(/\/+$/, "");
  },
  get stockToken() {
    return String(process.env.STOCK_API_TOKEN || "").trim();
  },
  get stockBranchCode() {
    return String(process.env.STOCK_BRANCH_CODE || "BR-001").trim();
  },
  get timeoutMs() {
    const timeout = Number(process.env.DALICHECK_TIMEOUT_MS);
    return Number.isFinite(timeout) && timeout >= 500 && timeout <= 60000 ? timeout : 5000;
  },
  get categoryCodeMap() {
    return parseCategoryMap(process.env.DALI_CATEGORY_CODE_MAP);
  },
  categoryCodeFor(name) {
    return this.categoryCodeMap[String(name || "").trim().toLowerCase()] || null;
  },
  get outboundConfigured() {
    return this.enabled && Boolean(this.baseUrl) && Boolean(this.outboundToken);
  },
  get inboundConfigured() {
    return this.enabled && Boolean(this.inboundToken);
  }
};
