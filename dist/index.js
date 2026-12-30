// src/transport.ts
import { randomUUID } from "crypto";

// src/errors.ts
var RelloError = class extends Error {
  constructor(message, statusCode, path, requestId, body) {
    super(message);
    this.name = "RelloError";
    this.statusCode = statusCode;
    this.path = path;
    this.requestId = requestId;
    this.body = body;
  }
};
var RelloNotFoundError = class extends RelloError {
  constructor(path, requestId, body) {
    super(`Not found: ${path}`, 404, path, requestId, body);
    this.name = "RelloNotFoundError";
  }
};
var RelloAuthError = class extends RelloError {
  constructor(path, requestId, body) {
    super(`Unauthorized: ${path}`, 401, path, requestId, body);
    this.name = "RelloAuthError";
  }
};
var RelloForbiddenError = class extends RelloError {
  constructor(path, requestId, body) {
    super(`Forbidden: ${path}`, 403, path, requestId, body);
    this.name = "RelloForbiddenError";
  }
};
var RelloValidationError = class extends RelloError {
  constructor(path, requestId, body, details) {
    super(`Validation error: ${path}`, 400, path, requestId, body);
    this.name = "RelloValidationError";
    this.details = details ?? body?.details;
  }
};
var RelloRateLimitError = class extends RelloError {
  constructor(path, requestId, body, retryAfter) {
    super(`Rate limited: ${path} (retry after ${retryAfter}s)`, 429, path, requestId, body);
    this.name = "RelloRateLimitError";
    this.retryAfter = retryAfter;
  }
};
var RelloUnavailableError = class extends RelloError {
  constructor(message, retryAfter) {
    super(message, 503, "", null, null);
    this.name = "RelloUnavailableError";
    this.retryAfter = retryAfter;
  }
};
var PlanSwitchApiError = class extends RelloError {
  constructor(cause, body) {
    const code = body ? ` ${body.error}` : "";
    super(`Plan switch refused (${cause.statusCode}${code}): ${cause.path}`, cause.statusCode, cause.path, cause.requestId, body);
    this.name = "PlanSwitchApiError";
    this.status = cause.statusCode;
    this.raw = cause.body;
    this.cause = cause;
  }
};

// src/retry.ts
async function withRetry(fn, maxAttempts = 3, delays = [0, 1e3, 3e3]) {
  let lastError;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (isClientError(error)) {
        throw error;
      }
      if (attempt === maxAttempts - 1) {
        break;
      }
      const delay = delays[attempt] ?? delays[delays.length - 1];
      if (delay > 0) {
        await sleep(delay);
      }
    }
  }
  throw lastError;
}
function isClientError(error) {
  if (error && typeof error === "object" && "statusCode" in error) {
    const code = error.statusCode;
    return code >= 400 && code < 500;
  }
  return false;
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// src/circuit-breaker.ts
var CircuitBreaker = class {
  constructor(failureThreshold = 5, cooldownMs = 3e4) {
    this.failureThreshold = failureThreshold;
    this.cooldownMs = cooldownMs;
    this.state = "CLOSED";
    this.failureCount = 0;
    this.lastFailureTime = 0;
  }
  /**
   * Execute a function through the circuit breaker.
   * Throws RelloUnavailableError if the circuit is open.
   */
  async execute(fn) {
    if (this.state === "OPEN") {
      const elapsed = Date.now() - this.lastFailureTime;
      if (elapsed < this.cooldownMs) {
        const retryAfter = Math.ceil((this.cooldownMs - elapsed) / 1e3);
        throw new RelloUnavailableError(
          "Rello is unavailable (circuit breaker open)",
          retryAfter
        );
      }
      this.state = "HALF_OPEN";
    }
    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (error) {
      if (this.isServerError(error)) {
        this.onFailure();
      } else {
        this.onSuccess();
      }
      throw error;
    }
  }
  onSuccess() {
    this.failureCount = 0;
    this.state = "CLOSED";
  }
  onFailure() {
    this.failureCount++;
    this.lastFailureTime = Date.now();
    if (this.state === "HALF_OPEN") {
      this.state = "OPEN";
    } else if (this.failureCount >= this.failureThreshold) {
      this.state = "OPEN";
    }
  }
  /**
   * Returns true for errors that indicate the server is unhealthy:
   * 5xx status codes, network failures, and timeouts.
   * Returns false for 4xx client errors (the server is fine, the request was bad).
   */
  isServerError(error) {
    if (error && typeof error === "object" && "statusCode" in error) {
      const code = error.statusCode;
      return code >= 500;
    }
    return true;
  }
  getState() {
    return this.state;
  }
};

// src/transport.ts
var DEFAULT_TIMEOUTS = {
  default: 1e4,
  read: 1e4,
  write: 15e3,
  long: 3e4
};
var Transport = class {
  constructor(config) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiKey = config.apiKey;
    this.appSlug = config.appSlug;
    this.timeouts = { ...DEFAULT_TIMEOUTS, ...config.timeouts };
    this.retryAttempts = config.retryAttempts ?? 3;
    this.circuitBreaker = new CircuitBreaker(
      config.circuitBreakerThreshold ?? 5,
      config.circuitBreakerCooldownMs ?? 3e4
    );
  }
  /** Returns the app slug used for X-App-Slug header and signal source attribution. */
  getAppSlug() {
    return this.appSlug;
  }
  /** Returns the API key used for Authorization headers. Used by PlatformResource to create ServiceClients. */
  getApiKey() {
    return this.apiKey;
  }
  /**
   * Make an authenticated request to Rello.
   */
  async request(method, path, options) {
    const requestId = randomUUID();
    const timeoutMs = this.timeouts[options.timeout ?? "default"];
    let url = `${this.baseUrl}${options.apiPrefix ?? "/api/v1"}${path}`;
    if (options.query) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== void 0) {
          params.set(key, value);
        }
      }
      const qs = params.toString();
      if (qs) url += `?${qs}`;
    }
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.apiKey}`,
      "X-App-Slug": this.appSlug,
      "X-Tenant-Id": options.tenantId,
      "X-API-Version": "v1",
      "X-Request-Id": requestId,
      ...options.headers
    };
    const fetchOptions = {
      method,
      headers,
      signal: AbortSignal.timeout(timeoutMs)
    };
    if (options.body !== void 0) {
      fetchOptions.body = JSON.stringify(options.body);
    }
    return this.circuitBreaker.execute(
      () => withRetry(
        () => this.doFetch(url, fetchOptions, path, requestId),
        this.retryAttempts
      )
    );
  }
  async doFetch(url, fetchOptions, path, requestId) {
    let res;
    try {
      res = await fetch(url, fetchOptions);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new RelloUnavailableError(
          `Request timed out: ${path}`,
          5
        );
      }
      throw new RelloUnavailableError(
        `Network error: ${error instanceof Error ? error.message : "fetch failed"}`,
        5
      );
    }
    if (res.ok) {
      if (res.status === 204) {
        return void 0;
      }
      return res.json();
    }
    let body = null;
    const text = await res.text().catch(() => null);
    if (text !== null && text !== "") {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    const responseRequestId = res.headers.get("X-Request-Id") ?? requestId;
    switch (res.status) {
      case 400:
        throw new RelloValidationError(path, responseRequestId, body);
      case 401:
        throw new RelloAuthError(path, responseRequestId, body);
      case 403:
        throw new RelloForbiddenError(path, responseRequestId, body);
      case 404:
        throw new RelloNotFoundError(path, responseRequestId, body);
      case 429: {
        const retryAfter = parseInt(res.headers.get("Retry-After") ?? "60", 10);
        throw new RelloRateLimitError(path, responseRequestId, body, retryAfter);
      }
      default:
        throw new RelloError(
          `Rello API error ${res.status}: ${path}`,
          res.status,
          path,
          responseRequestId,
          body
        );
    }
  }
  // Convenience methods
  async get(path, tenantId, query2, timeout) {
    return this.request("GET", path, { tenantId, query: query2, timeout });
  }
  async post(path, tenantId, body, timeout) {
    return this.request("POST", path, { tenantId, body, timeout: timeout ?? "write" });
  }
  async patch(path, tenantId, body, timeout) {
    return this.request("PATCH", path, { tenantId, body, timeout: timeout ?? "write" });
  }
  async delete(path, tenantId, timeout) {
    return this.request("DELETE", path, { tenantId, timeout: timeout ?? "write" });
  }
  /**
   * GET a non-v1 route (uses `/api` prefix instead of `/api/v1`).
   */
  async getRaw(path, tenantId, query2, timeout) {
    return this.request("GET", path, { tenantId, query: query2, timeout, apiPrefix: "/api" });
  }
  /**
   * POST to a non-v1 route (uses `/api` prefix instead of `/api/v1`).
   */
  async postRaw(path, tenantId, body, timeout) {
    return this.request("POST", path, { tenantId, body, timeout, apiPrefix: "/api" });
  }
};

// src/resources/leads.ts
import { z } from "zod";
function unwrapData(res) {
  return res && typeof res === "object" && "success" in res && "data" in res ? res.data : res;
}
function unwrapLead(res) {
  const payload = unwrapData(res);
  return payload && typeof payload === "object" && "lead" in payload ? payload.lead : payload;
}
var EMAIL_CHANGE = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("kept"),
    reason: z.enum(["bounced", "undeliverable", "suppressed", "replaced", "proven"]),
    email: z.string(),
    stillWritingTo: z.string().nullable(),
    message: z.string()
  }),
  z.object({
    outcome: z.literal("put_back"),
    reason: z.enum(["bounced", "undeliverable", "suppressed"]),
    email: z.string(),
    replaced: z.string().nullable(),
    message: z.string()
  })
]);
function readUpdateMeta(res) {
  const meta = res && typeof res === "object" && "success" in res && "data" in res ? res.meta : void 0;
  const said = meta && typeof meta === "object" ? EMAIL_CHANGE.safeParse(meta.emailChange) : void 0;
  return said?.success ? { emailChange: said.data } : void 0;
}
function refusal(statusCode, code, message) {
  return new RelloError(message, statusCode, "/leads", null, { success: false, error: message, code });
}
function withoutExistingLeadId(error) {
  const body = error.body;
  if (!body?.details || typeof body.details !== "object" || !("existingLeadId" in body.details)) return error;
  const { existingLeadId: _dropped, ...details } = body.details;
  return new RelloError(error.message, error.statusCode, error.path, error.requestId, { ...body, details });
}
function withoutOtherLeads(lead) {
  const { _forkedFrom: _forks, _duplicates: _matches, ...own } = lead;
  return own;
}
var LeadsResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  async create(tenantId, data) {
    const res = await this.transport.post("/leads", tenantId, data);
    return unwrapLead(res);
  }
  async get(tenantId, id) {
    const res = await this.transport.get(`/leads/${id}`, tenantId);
    return unwrapLead(res);
  }
  async update(tenantId, id, data) {
    const res = await this.transport.patch(`/leads/${id}`, tenantId, data);
    return unwrapLead(res);
  }
  /**
   * `update()`, with what Rello says about it beside the lead: the same request, retries and errors.
   *
   * For an app whose user corrects an email. `meta.emailChange` is there when the address that was sent didn't become the
   * lead's (`kept`, with the reason), or when it did and no email goes to it (`put_back`). With no `meta`, compare
   * `lead.email` with the address that was sent: a reason this version doesn't know also arrives as no `meta`.
   *
   * @example
   *   const { lead, meta } = await rello.leads.updateWithMeta(tenantId, leadId, { email: typed, emailWas: shown });
   *   if (meta?.emailChange?.outcome === "kept") tellTheUser(meta.emailChange);
   */
  async updateWithMeta(tenantId, id, data) {
    const res = await this.transport.patch(`/leads/${id}`, tenantId, data);
    const meta = readUpdateMeta(res);
    return { lead: unwrapLead(res), ...meta ? { meta } : {} };
  }
  /**
   * Find a lead by exact email match within a tenant.
   *
   * Calls `GET /api/v1/leads?email={email}&search={email}` — sends BOTH the
   * new dedicated `email` query param AND the legacy `search` param so the
   * lookup works against both new and old Rello servers without coordinated
   * deployment:
   *   - New Rello (with `?email=` support): the server applies a
   *     case-insensitive exact match against the unique `(tenantId, email)`
   *     index and returns 0 or 1 lead. The redundant `search` filter is
   *     AND'd in but is a no-op once the email match has constrained the
   *     result to a single row.
   *   - Old Rello (pre Spoke App Integration Standard): the server silently
   *     strips the unknown `email` param and falls back to the legacy
   *     fuzzy `search` behavior — case-insensitive `contains` across
   *     firstName/lastName/email. The client-side exact-match filter below
   *     then validates the result for dedup safety.
   *
   * The dual-param send is a transition aid. It can be reduced to
   * `{ email }` once every Rello deployment has shipped the new query param
   * (target: after the v1.x.y rollout completes).
   *
   * Returns null when no lead with that exact email exists.
   */
  async findByEmail(tenantId, email) {
    if (!email) return null;
    try {
      const res = await this.transport.get(
        "/leads",
        tenantId,
        { email, search: email, limit: "25" }
      );
      const leads = Array.isArray(res) ? res : res.data ?? res.leads ?? [];
      const normalizedEmail = email.toLowerCase().trim();
      return leads.find(
        (l) => typeof l.email === "string" && l.email.toLowerCase().trim() === normalizedEmail
      ) ?? null;
    } catch (error) {
      if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 404) {
        return null;
      }
      throw error;
    }
  }
  /**
   * Find a lead, or create one. What that means depends on `options`.
   *
   * ## Without `matchWithin`
   *
   * With an email in `data`, it is looked up across the whole account (exact
   * match, any letter case), and a lookup hit is returned with
   * `created: false`. On a miss, or without an email, `data` is POSTed. With an
   * email, a POST that fails with a 409 or a 400 is followed by one more
   * lookup. A failure the lookup doesn't answer is thrown.
   *
   * `created: true` means only that the POST succeeded: Rello may have
   * answered it with a lead it already had.
   *
   * ## `{ matchWithin: "owner" }`: does THIS agent already have the person?
   *
   * Pass it to ask for this agent's lead. Without it the search is across the
   * account, so an agent can be handed a coworker's lead. Use it when the agent
   * (or someone for them) loaded, bought or typed the person. Don't use it when
   * the person chose the agent themselves (an open house sign-in, an
   * application): leave the option out.
   *
   * - The client sends one `POST /leads` with `matchWithin: "owner"` and your
   *   `data.ownerId`, with no lookup first. A request that fails may be sent
   *   again.
   * - Rello decides whether the agent already has the person. It may match by
   *   the Harvest Home row, a company or trust name, an email, or a phone
   *   together with the name. Leaving out the email doesn't force a new lead.
   * - `created` is what Rello answered. If the request had to be sent again,
   *   `created: false` can be the lead an earlier try of this same call made.
   * - `data.ownerId` is required: give the agent's Rello **User** id. If you
   *   give a linked Agent id that resolves to a different User id, even a
   *   successful insert or existing match is rejected with 422
   *   `OWNER_MISMATCH`.
   * - A lead whose `ownerId` isn't the one you gave is never returned.
   * - The lead returned leaves off `_forkedFrom` and `_duplicates`, which can
   *   name other leads.
   * - After a 409, if the email that was sent isn't blank, the client looks at
   *   the first page (up to 25 results) for that owner and email, and returns a
   *   match with `created: false`. With no match, or no email, it throws the
   *   409 without `details.existingLeadId`. A failed lookup throws its own
   *   error.
   * - A 400 from Rello is thrown as it came (`body.code`: `OWNER_REQUIRED`,
   *   `PERSON_REQUIRED`, `MATCH_WITHIN_CONFLICT`, `MATCH_WITHIN_NOT_ALLOWED`, …).
   * - The client's own refusals are a `RelloError` whose `body.code` says why:
   *   400 `OWNER_REQUIRED` or `MATCH_WITHIN_UNKNOWN` (nothing was sent); 422
   *   `OWNER_MISMATCH`, or `CREATE_ANSWER_UNREADABLE` (the answer had no lead,
   *   no string `id`, or no true-or-false `created`). Check what you send and
   *   what Rello answers before you try a refused call again: an unreadable
   *   answer can follow a write that went through.
   * - A missing or `undefined` `matchWithin` is the account-wide search, even
   *   if the third argument is the text `"owner"` (the types forbid that;
   *   plain JavaScript doesn't).
   * - A Rello without `matchWithin` ignores it and runs its ordinary create:
   *   it may answer a lead of another owner, or none of them (refused here), or
   *   make this agent a lead and stop the other agent's follow-up.
   *
   * @returns The lead and the `created` flag described above.
   *
   * @example
   *   const { lead, created } = await rello.leads.createOrFind(tenantId, {
   *     email: "buyer@example.com",
   *     firstName: "Jane",
   *     source: "the-home-scout",
   *   });
   *   if (!created) console.log("Lookup hit:", lead.id);
   */
  async createOrFind(tenantId, data, options) {
    if (options?.matchWithin !== void 0) {
      return this.createOrFindForOwner(tenantId, data, options.matchWithin);
    }
    if (data.email) {
      const existing = await this.findByEmail(tenantId, data.email);
      if (existing) {
        return { lead: existing, created: false };
      }
    }
    try {
      const lead = await this.create(tenantId, data);
      return { lead, created: true };
    } catch (error) {
      if (data.email && error && typeof error === "object" && "statusCode" in error) {
        const code = error.statusCode;
        if (code === 409 || code === 400) {
          const retryFind = await this.findByEmail(tenantId, data.email);
          if (retryFind) {
            return { lead: retryFind, created: false };
          }
        }
      }
      throw error;
    }
  }
  async createOrFindForOwner(tenantId, data, matchWithin) {
    if (matchWithin !== "owner") {
      throw refusal(400, "MATCH_WITHIN_UNKNOWN", 'createOrFind: matchWithin can only be "owner". Nothing was sent.');
    }
    const sent = { ...data, matchWithin };
    const ownerId = typeof sent.ownerId === "string" ? sent.ownerId.trim() : "";
    if (!ownerId) {
      throw refusal(400, "OWNER_REQUIRED", 'createOrFind: matchWithin "owner" needs data.ownerId, the agent the lead is for. Nothing was sent.');
    }
    let res;
    try {
      res = await this.transport.post("/leads", tenantId, sent);
    } catch (error) {
      if (!(error instanceof RelloError) || error.statusCode !== 409) throw error;
      const email = typeof sent.email === "string" && sent.email.trim() ? sent.email : null;
      const mine = email ? await this.findByEmailAndOwner(tenantId, email, ownerId) : null;
      if (mine) return { lead: withoutOtherLeads(mine), created: false };
      throw withoutExistingLeadId(error);
    }
    const payload = unwrapData(res);
    const lead = payload?.lead;
    const created = payload?.created;
    if (!lead || typeof lead.id !== "string" || typeof created !== "boolean") {
      throw refusal(422, "CREATE_ANSWER_UNREADABLE", "createOrFind: Rello's answer didn't say which lead it is and whether it was created.");
    }
    if (lead.ownerId !== ownerId) {
      throw refusal(422, "OWNER_MISMATCH", "createOrFind: Rello answered a lead that isn't owned by data.ownerId. It is not returned.");
    }
    return { lead: withoutOtherLeads(lead), created };
  }
  /** The lead with this exact email (any letter case) that this agent owns, or null. */
  async findByEmailAndOwner(tenantId, email, ownerId) {
    const { leads } = await this.listWithPagination(tenantId, { email, ownerId, limit: 25 });
    const wanted = email.toLowerCase().trim();
    return leads.find(
      (l) => l.ownerId === ownerId && typeof l.email === "string" && l.email.toLowerCase().trim() === wanted
    ) ?? null;
  }
  async list(tenantId, params = {}) {
    const res = await this.listWithPagination(tenantId, params);
    return res.leads;
  }
  /**
   * List leads with the full pagination envelope.
   *
   * GET /api/v1/leads
   *
   * Unlike list() which returns Lead[], this preserves { leads, total, page, totalPages }
   * for callers that need pagination metadata (e.g., Newsletter Studio's lead browser).
   */
  async listWithPagination(tenantId, params = {}) {
    const query2 = {};
    if (params.limit !== void 0) query2.limit = String(params.limit);
    if (params.offset !== void 0) query2.offset = String(params.offset);
    if (params.page !== void 0) query2.page = String(params.page);
    if (params.tags?.length) query2.tags = params.tags.join(",");
    if (params.stage) query2.stage = params.stage;
    if (params.sortBy) query2.sortBy = params.sortBy;
    if (params.sortOrder) query2.sortOrder = params.sortOrder;
    const ownerFilter = params.ownerId ?? params.agentId;
    if (ownerFilter) query2.ownerId = ownerFilter;
    if (params.source) query2.source = params.source;
    if (params.email) query2.email = params.email;
    if (params.search) {
      query2.search = params.search;
    } else if (params.email) {
      query2.search = params.email;
    }
    const res = await this.transport.get("/leads", tenantId, query2);
    const leads = res.data ?? res.leads ?? [];
    return {
      leads,
      total: res.meta?.total ?? res.total ?? leads.length,
      page: res.meta?.page ?? res.page ?? 1,
      totalPages: res.meta?.totalPages ?? res.totalPages ?? 1
    };
  }
  async applyTags(tenantId, id, tags) {
    await this.transport.post(`/leads/${id}/tags`, tenantId, { tags });
  }
  async setCustomFields(tenantId, id, fields) {
    await this.transport.patch(`/leads/${id}/custom-fields`, tenantId, { customFields: fields });
  }
  async getConversionScore(tenantId, id) {
    const res = await this.transport.get(
      `/leads/${id}/conversion-score`,
      tenantId
    );
    return unwrapData(res);
  }
  /**
   * Fetch the lead's Rello-platform-closed loans from the
   * `ClosingTransaction` model.
   *
   * GET /api/leads/:id/closed-loans (non-v1 route — uses `getRaw`)
   *
   * Server query: `status: "CLOSING_COMPLETED"`, ordered by `closedAt` desc
   * with `actualClosingDate` desc fallback. Returns null when no closed-loan
   * row exists for the lead (Hub then falls back to Flueid `hh_lien1_*`
   * customFields or the "unavailable" empty-state).
   *
   * Used by HS Hub data-assembly (`fetchMortgageBlock`) per HHUB B-04
   * amended lock — ClosingTransaction is highest-fidelity mortgage source
   * (real ARIVE LOS data); Flueid is secondary public-records fallback.
   */
  async getClosedLoans(tenantId, id) {
    const res = await this.transport.getRaw(
      `/leads/${id}/closed-loans`,
      tenantId
    );
    const payload = unwrapData(res);
    return payload?.closedLoans ?? null;
  }
  /**
   * Remove tags from a lead by tag name.
   *
   * DELETE /api/v1/leads/:id/tags
   *
   * Sends tag names in the request body. The v1 handler resolves names to IDs
   * and removes each matching tag from the lead.
   */
  async removeTags(tenantId, id, tags) {
    await this.transport.request("DELETE", `/leads/${id}/tags`, {
      tenantId,
      body: { tags },
      timeout: "write"
    });
  }
  /**
   * Fetch recent Milo nurture decisions for a lead.
   *
   * GET /api/v1/leads/:id/nurture-decisions
   *
   * Used by Newsletter Studio's editorial pass (C3) to provide decision history
   * context to Milo when generating personalized content.
   * Returns empty array on 404 (lead has no decisions yet).
   */
  async getNurtureDecisions(tenantId, id, params = {}) {
    const query2 = {};
    if (params.limit !== void 0) query2.limit = String(params.limit);
    if (params.action) query2.action = params.action;
    const res = await this.transport.get(
      `/leads/${id}/nurture-decisions`,
      tenantId,
      query2
    );
    const payload = unwrapData(res);
    return Array.isArray(payload) ? payload : payload?.decisions ?? [];
  }
  /**
   * Query leads by tag combinations (AND/OR with optional exclusions).
   *
   * POST /api/v1/leads/by-tags
   *
   * Used for audience segmentation in Newsletter Studio's smart content matching.
   */
  async findByTags(tenantId, input) {
    const res = await this.transport.post(
      "/leads/by-tags",
      tenantId,
      input
    );
    if (res && typeof res === "object" && "success" in res && "data" in res) {
      const env = res;
      const leads = env.data ?? [];
      return { leads, total: env.meta?.total ?? leads.length };
    }
    const legacy = res ?? {};
    return { leads: legacy.leads ?? [], total: legacy.total ?? legacy.leads?.length ?? 0 };
  }
  /**
   * Fetch tags for multiple leads in a single call.
   *
   * PUT /api/v1/leads/batch/tags
   *
   * Returns a map of leadId → Tag[] for all found leads.
   * Leads not found are silently omitted from the result.
   * Uses PUT (not GET) because the leadIds array can exceed URL length limits.
   */
  async getBatchTags(tenantId, leadIds) {
    const res = await this.transport.request("PUT", "/leads/batch/tags", {
      tenantId,
      body: { leadIds },
      timeout: "read"
    });
    return res.data;
  }
  /**
   * Get the pre-computed context cache narrative for a lead.
   *
   * GET /api/leads/[id]/context-cache (non-v1 route)
   *
   * Returns the Haiku-polished narrative, emotional state, data source counts,
   * and freshness info. Used by the LeadStoryCard on the lead detail Overview tab.
   */
  async getContextCache(tenantId, leadId) {
    const res = await this.transport.getRaw(`/leads/${leadId}/context-cache`, tenantId);
    return unwrapData(res);
  }
  /**
   * Record an offline interaction for a lead.
   *
   * POST /api/v1/leads/:id/offline-interactions
   *
   * Used by spoke apps to record phone calls, meetings, showings, open house
   * interactions, and notes that occurred outside the platform.
   */
  async recordOfflineInteraction(tenantId, leadId, data) {
    return this.transport.post(
      `/leads/${leadId}/offline-interactions`,
      tenantId,
      data
    );
  }
};

// src/resources/signals.ts
var MAX_BATCH_SIZE = 200;
var SignalsResource = class {
  constructor(transport, signalKey) {
    this.transport = transport;
    this.signalKey = signalKey;
  }
  /**
   * Emit a single signal to Rello's signal router.
   *
   * Uses the standard v1 API key auth (same as leads, events, etc.).
   * The `source` field defaults to the client's appSlug if not provided.
   * If `customFields` is provided, it is embedded inside `payload.customFields`.
   *
   * @throws {Error} If signalType or leadId is missing (validates locally before sending).
   *
   * @example
   *   await rello.signals.emit(tenantId, {
   *     signalType: "homeready.assessment_completed",
   *     leadId: "lead_abc123",
   *     payload: { score: 72 },
   *     customFields: { hr_score: 72 },
   *   });
   */
  async emit(tenantId, signal) {
    if (!signal.signalType) {
      throw new Error(
        "@rello-platform/api-client: signals.emit() requires signalType"
      );
    }
    if (!signal.leadId) {
      throw new Error(
        "@rello-platform/api-client: signals.emit() requires leadId"
      );
    }
    const source = signal.source || this.transport.getAppSlug();
    if (!source) {
      throw new Error(
        "@rello-platform/api-client: signals.emit() requires source (set appSlug in client config or source in the signal)"
      );
    }
    let payload;
    if (signal.customFields) {
      payload = { ...signal.payload ?? {}, customFields: signal.customFields };
    } else {
      payload = signal.payload ?? {};
    }
    await this.transport.post("/signals", tenantId, {
      leadId: signal.leadId,
      source,
      signalType: signal.signalType,
      payload
    });
  }
  /**
   * Emit multiple signals in a single HTTP call.
   *
   * Requires `signalKey` in the client config (or RELLO_SIGNAL_KEY / SIGNAL_ROUTER_SECRET
   * env var). The batch endpoint uses a different auth credential than the standard v1 API.
   *
   * If no signalKey is configured, falls back to sequential single-signal calls
   * using the standard v1 auth. This is slower (N HTTP calls) but works without
   * the separate credential.
   *
   * Maximum 200 signals per call (enforced by Rello's batch endpoint). For larger
   * batches, call emitBatch multiple times.
   *
   * @example
   *   const result = await rello.signals.emitBatch(tenantId, [
   *     { signalType: "email_opened", leadId: "lead_1", payload: { articleId: "a1" } },
   *     { signalType: "email_clicked", leadId: "lead_2", payload: { url: "..." } },
   *   ]);
   *   console.log(result); // { processed: 2, failed: 0, total: 2 }
   */
  async emitBatch(tenantId, signals) {
    if (signals.length === 0) {
      return { processed: 0, failed: 0, total: 0 };
    }
    if (signals.length > MAX_BATCH_SIZE) {
      throw new Error(
        `@rello-platform/api-client: emitBatch() accepts at most ${MAX_BATCH_SIZE} signals (received ${signals.length}). Split into multiple calls.`
      );
    }
    if (this.signalKey) {
      return this.emitBatchDirect(tenantId, signals);
    }
    return this.emitBatchFallback(tenantId, signals);
  }
  /**
   * Batch endpoint: POST /api/v1/signals/batch
   * Auth: Bearer {signalKey} (SIGNAL_ROUTER_SECRET, NOT the standard API key)
   */
  async emitBatchDirect(tenantId, signals) {
    const appSlug = this.transport.getAppSlug();
    const batchPayload = signals.map((s) => {
      let payload;
      if (s.customFields) {
        payload = { ...s.payload ?? {}, customFields: s.customFields };
      } else {
        payload = s.payload ?? {};
      }
      return {
        tenantId,
        leadId: s.leadId,
        signalType: s.signalType,
        priority: s.priority,
        sourceApp: s.source || appSlug,
        payload,
        timestamp: s.timestamp ?? (/* @__PURE__ */ new Date()).toISOString()
      };
    });
    return this.transport.request(
      "POST",
      "/signals/batch",
      {
        tenantId,
        body: { signals: batchPayload },
        timeout: "long",
        headers: {
          Authorization: `Bearer ${this.signalKey}`,
          "X-Source-App": appSlug
        }
      }
    );
  }
  /**
   * Fallback: send each signal individually via the single-signal endpoint.
   * Slower (N HTTP calls) but works with standard v1 API key auth.
   *
   * Collects per-signal errors so callers can build dead-letter queues.
   */
  async emitBatchFallback(tenantId, signals) {
    let processed = 0;
    let failed = 0;
    const errors = [];
    for (const signal of signals) {
      try {
        await this.emit(tenantId, signal);
        processed++;
      } catch (err) {
        failed++;
        errors.push({
          signalType: signal.signalType,
          leadId: signal.leadId,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
    const result = { processed, failed, total: signals.length };
    if (errors.length > 0) {
      result.errors = errors;
    }
    return result;
  }
};

// src/resources/events.ts
var EventsResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  async create(tenantId, event) {
    const res = await this.transport.post(
      "/events",
      tenantId,
      event
    );
    return res.event;
  }
};

// src/resources/activities.ts
var ActivitiesResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  async create(tenantId, activity) {
    const res = await this.transport.post(
      "/activities",
      tenantId,
      activity
    );
    return res.event;
  }
};

// src/resources/flows.ts
var FlowsResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  async enroll(tenantId, leadId, flowSlug, context) {
    const input = { leadId, flowSlug, context };
    const res = await this.transport.post(
      "/flows/enroll",
      tenantId,
      input
    );
    return res.enrollment;
  }
};
var JourneysResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  /**
   * List available journeys for a tenant.
   *
   * GET /api/v1/journeys
   *
   * For API key callers, returns JourneyTemplate objects (platform-wide templates
   * available to the tenant). For session callers, returns tenant-specific journeys.
   */
  async list(tenantId, params = {}) {
    const query2 = {};
    if (params.isActive !== void 0) query2.isActive = String(params.isActive);
    if (params.includeArchived) query2.includeArchived = "true";
    if (params.search) query2.search = params.search;
    const res = await this.transport.get(
      "/journeys",
      tenantId,
      query2
    );
    return Array.isArray(res) ? res : res.journeys;
  }
  /**
   * Enroll a lead into a journey by slug.
   *
   * POST /api/v1/journeys/enroll
   *
   * The server resolves the slug to the tenant's journey instance
   * (or a cloned platform template).
   */
  async enroll(tenantId, leadId, journeySlug, context, goalContext) {
    const input = { leadId, journeySlug, context, goalContext };
    const res = await this.transport.post(
      "/journeys/enroll",
      tenantId,
      input
    );
    return res.enrollment;
  }
  /**
   * Enroll a lead into a journey by database ID.
   *
   * POST /api/v1/journeys/enroll
   *
   * Use this when you have the journey's database ID (e.g., from a previous
   * journeys.list() call). The server verifies the journey belongs to the
   * tenant and is active.
   */
  async enrollById(tenantId, leadId, journeyId, context) {
    const res = await this.transport.post(
      "/journeys/enroll",
      tenantId,
      { leadId, journeyId, context }
    );
    return res.enrollment;
  }
};

// src/resources/settings.ts
var SettingsResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  async getEffective(tenantId, keys) {
    const res = await this.transport.get(
      "/settings/effective",
      tenantId,
      { keys: keys.join(",") }
    );
    return res.settings;
  }
};

// src/types/billing-switch.ts
import { z as z2 } from "zod";
var PLAN_SWITCH_INTERVALS = ["month", "year"];
var intervalField = z2.enum(PLAN_SWITCH_INTERVALS);
var PLAN_SWITCH_KEEP_ADDONS = ["refi-radar"];
var keepAddOnField = z2.enum(PLAN_SWITCH_KEEP_ADDONS);
var PLAN_SWITCH_PROMOTION_CODE_MAX_LENGTH = 200;
var promotionCodeField = z2.preprocess(
  (raw) => typeof raw === "string" ? raw.trim().length === 0 ? void 0 : raw.trim() : raw,
  z2.string().min(1).max(PLAN_SWITCH_PROMOTION_CODE_MAX_LENGTH).optional()
);
var planSwitchPreviewQuerySchema = z2.object({
  targetPlanSlug: z2.string().trim().min(1),
  interval: intervalField.optional(),
  keepAddOns: keepAddOnField.optional(),
  /** v2.48.0: the discount code to quote with. The POST must send the same code with this preview's id. */
  promotionCode: promotionCodeField
}).strict();
var planSwitchRequestSchema = z2.object({
  targetPlanSlug: z2.string().min(1),
  /** Absent = the current interval. */
  interval: intervalField.optional(),
  idempotencyKey: z2.string().min(8).max(200),
  previewId: z2.string().min(1).optional(),
  confirmedChargeChange: z2.unknown().optional(),
  /** v2.42.0 (K1): keep Refi Radar through a Pro/Team -> Starter/Rates switch. Absent = drop. */
  keepAddOns: z2.array(keepAddOnField).max(1).optional(),
  /** v2.48.0: the code the preview named by `previewId` was quoted with. Needs `previewId`. */
  promotionCode: promotionCodeField
}).strict();
var PLAN_SWITCH_ERROR_CODES = [
  "invalid_body",
  "idempotency_key_reused",
  "switch_not_allowed",
  "contact_sales",
  "members_exceed_target",
  "addon_price_not_configured",
  "billing_mode_classic",
  "already_on_plan",
  "confirmation_required",
  "preview_stale",
  "preview_consumed",
  "stale_switch",
  "switch_in_progress",
  "payment_failed",
  "provider_unreadable",
  "not_armed",
  "use_plan_switch",
  "operation_not_found",
  "addon_not_offered",
  "no_plan_subscription",
  "code_not_found",
  "code_expired",
  "code_inactive",
  "code_used_up",
  "code_not_for_plan",
  "code_not_for_account",
  "code_not_applicable",
  "promotion_code_requires_preview"
];
var PREVIEW_STALE_REASONS = ["inputs_changed", "provider_changed", "expired", "promotion_code_changed"];
var previewStaleErrorSchema = z2.object({
  error: z2.literal("preview_stale"),
  reason: z2.string().optional()
});
var membersExceedTargetErrorSchema = z2.object({
  error: z2.literal("members_exceed_target"),
  activeMembers: z2.number().int().nonnegative(),
  targetLimit: z2.number().int().nonnegative(),
  /** For a person, as on every other plan-switch refusal. */
  message: z2.string().optional()
}).strict();
var isoInstant = z2.string().min(1);
var minorAmount = z2.number().int();
var planSwitchPreviewLineSchema = z2.object({
  description: z2.string(),
  amount: minorAmount,
  currency: z2.string().min(1),
  period: z2.object({ start: isoInstant, end: isoInstant }),
  proration: z2.boolean()
});
var planSwitchPreviewSubscriptionSchema = z2.object({
  kind: z2.enum(["plan", "addon"]),
  lines: z2.array(planSwitchPreviewLineSchema),
  total: minorAmount
});
var planSwitchPreviewResponseSchema = z2.object({
  previewId: z2.string().min(1),
  expiresAt: isoInstant,
  prorationDate: isoInstant,
  requiresConfirmation: z2.boolean(),
  subscriptions: z2.array(planSwitchPreviewSubscriptionSchema),
  planChange: z2.object({
    from: z2.string().min(1),
    to: z2.string().min(1),
    fromInterval: intervalField,
    toInterval: intervalField
  }),
  chargeChange: z2.object({ carriedCheckYourRateSeat: z2.boolean(), refiRadarDrops: z2.boolean(), refiRadarKept: z2.boolean().optional() }),
  /** v2.45.0: optional; absent stays absent. */
  apps: z2.object({ kept: z2.array(z2.string().min(1)), added: z2.array(z2.string().min(1)), dropped: z2.array(z2.string().min(1)) }).optional(),
  /** v2.45.0: optional; absent stays absent. */
  amountDueNow: minorAmount.optional(),
  /** v2.48.0: optional; absent = no code was asked (or an older Rello). */
  promotion: z2.object({
    code: z2.string().min(1),
    discountAmount: minorAmount,
    coupon: z2.object({
      name: z2.string().nullable(),
      percentOff: z2.number().nullable(),
      amountOff: minorAmount.nullable(),
      currency: z2.string().nullable(),
      duration: z2.enum(["once", "repeating", "forever"]),
      durationInMonths: z2.number().int().nullable()
    })
  }).optional()
});
var planSwitchStepSchema = z2.object({
  index: z2.number().int().nonnegative(),
  kind: z2.string().min(1),
  state: z2.enum(["PENDING", "IN_FLIGHT", "DONE"])
});
var planSwitchAppliedResponseSchema = z2.object({
  operationId: z2.string().min(1),
  status: z2.literal("APPLIED"),
  steps: z2.array(planSwitchStepSchema),
  planSlug: z2.string().min(1),
  interval: intervalField,
  invoiceIds: z2.array(z2.string()),
  /** v2.45.0 (§D7): optional; absent stays absent. */
  relloUrl: z2.string().min(1).nullable().optional()
});
var planSwitchOpenResponseSchema = z2.object({
  operationId: z2.string().min(1),
  status: z2.literal("OPEN")
});
var planSwitchResponseSchema = z2.discriminatedUnion("status", [
  planSwitchAppliedResponseSchema,
  planSwitchOpenResponseSchema
]);
var planSwitchOperationResponseSchema = z2.object({
  operationId: z2.string().min(1),
  status: z2.enum(["OPEN", "APPLIED", "FAILED", "COMPENSATED"]),
  steps: z2.array(planSwitchStepSchema),
  previewId: z2.string().min(1).nullable(),
  invoiceIds: z2.array(z2.string()),
  resolutionNeeded: z2.boolean(),
  unknownSince: isoInstant.nullable(),
  /** v2.45.0 (§D7): optional; absent stays absent. */
  relloUrl: z2.string().min(1).nullable().optional()
});
var switchInProgressErrorSchema = z2.object({
  error: z2.literal("switch_in_progress"),
  operationId: z2.string().min(1)
});
var PLAN_SWITCH_DEDICATED_ERROR_CODES = ["members_exceed_target", "preview_stale", "switch_in_progress"];
var DEDICATED_CODES = new Set(PLAN_SWITCH_DEDICATED_ERROR_CODES);
var planSwitchOtherErrorSchema = z2.object({
  error: z2.string().min(1).refine((code) => !DEDICATED_CODES.has(code), { message: "this code has its own schema" }),
  message: z2.string().optional()
}).loose();
var PLAN_SWITCH_UNIT_B_ERROR_CODES = ["addon_not_usable_on_plan", "plan_trial_active"];
var addOnNotUsableOnPlanErrorSchema = z2.object({
  error: z2.literal("addon_not_usable_on_plan"),
  message: z2.string().min(1),
  addOn: z2.string().min(1),
  needs: z2.string().min(1)
}).loose();
var planTrialActiveErrorSchema = z2.object({
  error: z2.literal("plan_trial_active"),
  message: z2.string().min(1)
}).loose();
var planSwitchErrorSchema = z2.union([
  membersExceedTargetErrorSchema,
  previewStaleErrorSchema,
  switchInProgressErrorSchema,
  addOnNotUsableOnPlanErrorSchema,
  planTrialActiveErrorSchema,
  planSwitchOtherErrorSchema
]);
function isMembersExceedTargetError(e) {
  return membersExceedTargetErrorSchema.safeParse(e).success;
}
function isAddOnNotUsableOnPlanError(e) {
  return addOnNotUsableOnPlanErrorSchema.safeParse(e).success;
}
function isPlanTrialActiveError(e) {
  return planTrialActiveErrorSchema.safeParse(e).success;
}
var ADDON_QUANTITY_IDEMPOTENCY_HEADER = "X-Idempotency-Key";
var ADDON_QUANTITY_IDEMPOTENCY_KEY_LENGTH = Object.freeze({ min: 8, max: 128 });
var addOnQuantityRequestSchema = z2.object({
  quantity: z2.number().int().nonnegative(),
  quantityRev: z2.union([z2.number().int().nonnegative(), z2.string().regex(/^\d{1,18}$/)])
}).strict();
var addOnQuantityResponseSchema = z2.object({
  tenantAddOnId: z2.string(),
  /** The quantity this revision asked for. */
  quantity: z2.number().int().nonnegative(),
  /** The revision, as a decimal string. */
  quantityRev: z2.string(),
  /** What Stripe bills now. */
  billedQuantity: z2.number().int().nonnegative(),
  /** A newer revision already superseded this one; Stripe converges on the newest. */
  superseded: z2.boolean(),
  /** X1: the TenantAddOn status after the change (ACTIVE, TRIALING, PAST_DUE, CANCELED). Absent from R1. */
  status: z2.string().optional(),
  /** X1: true when quantity 0 ended the add-on's own subscription. Absent from R1. */
  subscriptionCanceled: z2.boolean().optional()
});
var ADDON_QUANTITY_ERROR_CODES = [
  "members_exceed_quantity",
  "extra_mlos_exceed_quantity",
  "stale_quantity_rev",
  "contact_sales",
  "included_in_plan",
  "addon_price_not_configured",
  "addon_not_found",
  "addon_not_active",
  "addon_state_unknown",
  "quantity_not_supported",
  "payment_method_required",
  "stripe_failed"
];
var ADDON_QUANTITY_IDEMPOTENCY_ERROR_CODES = [
  "IDEMPOTENCY_KEY_REQUIRED",
  "IDEMPOTENCY_KEY_INVALID",
  "IDEMPOTENCY_KEY_CONFLICT"
];
var extraMlosExceedQuantityErrorSchema = z2.object({
  success: z2.literal(false),
  error: z2.string(),
  code: z2.literal("extra_mlos_exceed_quantity"),
  activeLoginless: z2.number().int().nonnegative(),
  quantity: z2.number().int().nonnegative()
});
var membersExceedQuantityErrorSchema = z2.object({
  success: z2.literal(false),
  error: z2.string(),
  code: z2.literal("members_exceed_quantity"),
  activeMembers: z2.number().int().nonnegative(),
  quantity: z2.number().int().nonnegative()
});
var addOnQuantityOtherErrorSchema = z2.object({
  success: z2.literal(false).optional(),
  /** Human-readable. */
  error: z2.string(),
  code: z2.string().optional()
}).loose();
var addOnQuantityErrorSchema = z2.union([
  extraMlosExceedQuantityErrorSchema,
  membersExceedQuantityErrorSchema,
  addOnQuantityOtherErrorSchema
]);
function isExtraMlosExceedQuantityError(e) {
  return extraMlosExceedQuantityErrorSchema.safeParse(e).success;
}
function isMembersExceedQuantityError(e) {
  return membersExceedQuantityErrorSchema.safeParse(e).success;
}

// src/types/addon-charge-once.ts
import { z as z3 } from "zod";
var ADD_ON_CHARGE_ONCE_IDEMPOTENCY_HEADER = "X-Idempotency-Key";
var ADD_ON_CHARGE_ONCE_IDEMPOTENCY_HEADER_ALIAS = "Idempotency-Key";
var addOnChargeOnceRequestIdSchema = z3.string().trim().min(8).max(128);
var addOnChargeOnceRequestSchema = z3.object({
  addOnId: z3.string().min(1),
  /** The one-time price the caller showed, integer cents (>= 0). Never charged; only compared. */
  quoteCents: z3.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
}).strict();
var addOnChargeOnceQuerySchema = z3.object({ requestId: addOnChargeOnceRequestIdSchema }).strict();
var cents = z3.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
var addOnChargeOnceChargedSchema = z3.object({
  status: z3.literal("charged"),
  chargeId: z3.string().min(1),
  amountCents: cents,
  paidAt: z3.string().datetime({ offset: true })
});
var addOnChargeOnceDeclinedSchema = z3.object({
  status: z3.literal("declined"),
  message: z3.string()
});
var addOnChargeOnceUnknownSchema = z3.object({
  status: z3.literal("unknown"),
  chargeId: z3.string().min(1)
});
var ADD_ON_CHARGE_ONCE_MANUAL_REASONS = ["no_stripe_customer", "no_payment_method"];
var addOnChargeOnceManualSchema = z3.object({
  status: z3.literal("manual"),
  reason: z3.enum(ADD_ON_CHARGE_ONCE_MANUAL_REASONS)
});
var addOnChargeOnceAnswerSchema = z3.discriminatedUnion("status", [
  addOnChargeOnceChargedSchema,
  addOnChargeOnceDeclinedSchema,
  addOnChargeOnceUnknownSchema,
  addOnChargeOnceManualSchema
]);
var ADD_ON_CHARGE_ONCE_ERROR_CODES = [
  "price_changed",
  "add_on_not_one_time",
  "add_on_not_found",
  "request_id_in_use",
  "request_id_ambiguous",
  "billing_unavailable",
  "add_on_not_priced"
];
var addOnChargeOnceErrorSchema = z3.object({ error: z3.string().min(1) }).loose();

// src/resources/billing.ts
var BillingResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  async createCheckout(tenantId, input) {
    return this.transport.post(
      "/billing/checkout",
      tenantId,
      input
    );
  }
  async getStatus(tenantId) {
    return this.transport.get("/billing/status", tenantId);
  }
  async reportUsage(tenantId, metric, quantity, metadata) {
    const input = {
      metric,
      quantity,
      metadata,
      tenantId
    };
    await this.transport.post("/billing/usage", tenantId, input);
  }
  async checkEntitlement(tenantId, appSlug) {
    return this.transport.get(
      "/entitlements/check",
      tenantId,
      { app: appSlug }
    );
  }
  /**
   * Charge ONE one-time add-on to the tenant's saved card, once per `requestId` (PFP Gateway "Match
   * my design"; contract and answers in ../types/addon-charge-once.ts).
   *
   * Resolves with the answer: `charged` (200), `manual` (200), `unknown` (202) or `declined` (402; an
   * answer, not an error). Throws on everything else: RelloError 409 (`price_changed` |
   * `add_on_not_one_time`; parse `err.body` with addOnChargeOnceErrorSchema), RelloNotFoundError 404
   * (`add_on_not_found`), RelloValidationError / RelloAuthError / RelloForbiddenError, and
   * RelloUnavailableError or RelloError 5xx when the request failed in flight.
   *
   * ⚠ A throw from a request that left the process (timeout, network, 5xx) is NOT "not charged":
   * Rello may have taken the money. Call getOneTimeAddOnCharge with the same `requestId` and never
   * charge under a new one. A 200/202/402 body this client cannot read is thrown as a RelloError
   * carrying that status, never returned as an answer.
   *
   * The same `requestId` is sent on every transport retry, so a retried POST is the same charge.
   */
  async chargeOneTimeAddOn(tenantId, input, requestId) {
    const path = "/billing/add-on/charge-once";
    const body = addOnChargeOnceRequestSchema.safeParse(input);
    const key = addOnChargeOnceRequestIdSchema.safeParse(requestId);
    if (!body.success || !key.success) {
      throw new RelloValidationError(path, null, {
        error: "invalid_request",
        issues: [...body.success ? [] : body.error.issues, ...key.success ? [] : key.error.issues]
      });
    }
    let raw;
    try {
      raw = await this.transport.request("POST", path, {
        tenantId,
        body: body.data,
        timeout: "write",
        headers: {
          [ADD_ON_CHARGE_ONCE_IDEMPOTENCY_HEADER]: key.data,
          [ADD_ON_CHARGE_ONCE_IDEMPOTENCY_HEADER_ALIAS]: key.data
        }
      });
    } catch (err) {
      if (err instanceof RelloError && err.statusCode === 402) {
        const declined = addOnChargeOnceDeclinedSchema.safeParse(err.body);
        if (declined.success) return declined.data;
      }
      throw err;
    }
    return parseAnswer(raw, path, 200);
  }
  /**
   * The state of a charge by the request id it was made under. Resolves with the same answers as
   * chargeOneTimeAddOn (a 402 `declined` included). Throws RelloNotFoundError (404) when the
   * caller's tenant has no charge under that request id.
   */
  async getOneTimeAddOnCharge(tenantId, requestId) {
    const path = "/billing/add-on/charge-once";
    const query2 = addOnChargeOnceQuerySchema.safeParse({ requestId });
    if (!query2.success) {
      throw new RelloValidationError(path, null, { error: "invalid_request", issues: query2.error.issues });
    }
    let raw;
    try {
      raw = await this.transport.get(path, tenantId, { requestId: query2.data.requestId });
    } catch (err) {
      if (err instanceof RelloError && err.statusCode === 402) {
        const declined = addOnChargeOnceDeclinedSchema.safeParse(err.body);
        if (declined.success) return declined.data;
      }
      throw err;
    }
    return parseAnswer(raw, path, 200);
  }
  // ─── Plan switch (UPGRADE-TO-RELLO §D6, v2.45.0; contract in ../types/billing-switch.ts) ──────────────
  //
  // The caller's platform ApiKey (it needs `billing:plan-switch:write`) and `tenantId` as X-Tenant-Id, like
  // every method here. A 4xx/5xx answer throws PlanSwitchApiError (status, parsed body or null, raw). A
  // request that got no answer throws RelloUnavailableError. A 2xx body this client cannot read throws a
  // RelloError carrying the body, never returned as an answer.
  /** `GET /api/v1/billing/plan-switch/preview`: Stripe's own numbers for the switch, and a `previewId` to confirm with. */
  async previewPlanSwitch(tenantId, q) {
    const path = "/billing/plan-switch/preview";
    const query2 = planSwitchPreviewQuerySchema.safeParse(q);
    if (!query2.success) {
      throw new RelloValidationError(path, null, { error: "invalid_request", issues: query2.error.issues });
    }
    const { targetPlanSlug, interval, keepAddOns, promotionCode } = query2.data;
    const raw = await planSwitchCall(
      () => this.transport.get(path, tenantId, { targetPlanSlug, interval, keepAddOns, promotionCode }, "long")
    );
    return parsePlanSwitchAnswer(planSwitchPreviewResponseSchema, raw, path);
  }
  /**
   * `POST /api/v1/billing/plan-switch`. Resolves with APPLIED (200, finished inside the request) or OPEN (202:
   * poll {@link getPlanSwitch}). The body is checked against the strict request schema first; a body it
   * refuses sends nothing. Every transport retry sends the same `idempotencyKey`, so a retried POST is the
   * same switch. ⚠ A RelloUnavailableError (timeout, network) is not "not switched": send the same key again.
   * An unreadable 2xx body is thrown with statusCode 200 (this client cannot tell a 200 from a 202 there).
   */
  async switchPlan(tenantId, body) {
    const path = "/billing/plan-switch";
    const parsed = planSwitchRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new RelloValidationError(path, null, { error: "invalid_request", issues: parsed.error.issues });
    }
    const raw = await planSwitchCall(
      () => this.transport.request("POST", path, { tenantId, body: parsed.data, timeout: "long" })
    );
    return parsePlanSwitchAnswer(planSwitchResponseSchema, raw, path);
  }
  /** `GET /api/v1/billing/plan-switch/[operationId]`. Another tenant's id answers 404 `operation_not_found`. */
  async getPlanSwitch(tenantId, operationId) {
    const base = "/billing/plan-switch/";
    if (typeof operationId !== "string" || operationId.length === 0) {
      throw new RelloValidationError(base, null, { error: "invalid_request", message: "operationId is required" });
    }
    const path = base + encodeURIComponent(operationId);
    const raw = await planSwitchCall(() => this.transport.get(path, tenantId));
    return parsePlanSwitchAnswer(planSwitchOperationResponseSchema, raw, path);
  }
};
async function planSwitchCall(send) {
  try {
    return await send();
  } catch (err) {
    if (err instanceof RelloError && !(err instanceof RelloUnavailableError)) {
      const parsed = planSwitchErrorSchema.safeParse(err.body);
      throw new PlanSwitchApiError(err, parsed.success ? parsed.data : null);
    }
    throw err;
  }
}
function parsePlanSwitchAnswer(schema, raw, path) {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  throw new RelloError(`Unreadable plan-switch answer: ${path}`, 200, path, null, raw);
}
function parseAnswer(raw, path, status) {
  const parsed = addOnChargeOnceAnswerSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  throw new RelloError(`Unreadable charge-once answer: ${path}`, status, path, null, raw);
}

// src/resources/communications.ts
var CommunicationsResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  async canSend(tenantId, input) {
    return this.transport.post(
      "/communications/can-send",
      tenantId,
      input
    );
  }
};

// src/resources/prompts.ts
var PromptsResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  async get(slug, tenantId = "") {
    try {
      return await this.transport.get(
        "/prompts",
        tenantId,
        { slug }
      );
    } catch (error) {
      if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 404) {
        return null;
      }
      throw error;
    }
  }
};

// src/resources/webhooks.ts
var WebhooksResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  async documentUpload(tenantId, payload) {
    await this.transport.post(
      "/webhooks/document-upload",
      tenantId,
      payload,
      "long"
    );
  }
};

// src/service-client.ts
import { randomUUID as randomUUID3 } from "crypto";

// src/get-property-engine-headers.ts
function getPropertyEngineHeaders(apiKey) {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json"
  };
}

// src/property-engine-listings.ts
import { randomUUID as randomUUID2 } from "crypto";

// src/types/property-engine-listings.ts
var LISTING_STATUSES = [
  "COMING_SOON",
  "ACTIVE",
  "PENDING",
  "SOLD",
  "WITHDRAWN",
  "EXPIRED",
  "OFF_MARKET"
];
var LISTING_FACT_FIELDS = [
  "streetAddress",
  "unit",
  "city",
  "state",
  "zipCode",
  "propertyType",
  "listPrice",
  "soldPrice",
  "soldDate",
  "bedrooms",
  "bathrooms",
  "squareFeet",
  "yearBuilt",
  "lotSizeAcres",
  "publicRemarks"
];
var LISTING_CREATE_FIELDS = ["tenantId", "agentId", "requestKey", "mlsNumber", "status", ...LISTING_FACT_FIELDS];
var LISTING_PATCH_FIELDS = ["tenantId", "agentId", "rowVersion", "mlsNumber", "status", ...LISTING_FACT_FIELDS];
var LISTING_PHOTO_PATCH_FIELDS = ["tenantId", "agentId", "position", "roomLabel", "isPrimary"];
var LISTING_REQUEST_KEY_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;
var LISTING_LIST_MAX_LIMIT = 100;

// src/property-engine-listings.ts
var ListingInputError = class extends Error {
  constructor(field, message) {
    super(message);
    this.name = "ListingInputError";
    this.field = field;
  }
};
function newListingRequestKey() {
  return randomUUID2();
}
var isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var isStringList = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
function requireText(value, field) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ListingInputError(field, `${field} is required (a non-empty string)`);
  }
  return value;
}
function optionalText(value, field) {
  if (value === void 0 || value === null) return void 0;
  return requireText(value, field);
}
function query(params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== void 0) q.set(k, String(v));
  return q.toString();
}
function unexpected(status, path, body) {
  return new RelloError(`Property Engine answered ${path} with a body that is not the route's answer`, status, path, null, body);
}
var isListing = (v) => isObject(v) && typeof v.id === "string" && typeof v.rowVersion === "number";
var PropertyEngineListings = class {
  constructor(send) {
    this.send = send;
  }
  /** GET /api/listings: the tenant's (or `agentId`'s) listings, newest change first, one page. */
  async list(q) {
    const tenantId = requireText(q?.tenantId, "tenantId");
    const agentId = optionalText(q.agentId, "agentId");
    if (q.status !== void 0 && !LISTING_STATUSES.includes(q.status)) {
      throw new ListingInputError("status", `status must be one of ${LISTING_STATUSES.join(", ")}`);
    }
    if (q.limit !== void 0 && (!Number.isInteger(q.limit) || q.limit < 1 || q.limit > LISTING_LIST_MAX_LIMIT)) {
      throw new ListingInputError("limit", `limit must be a whole number from 1 to ${LISTING_LIST_MAX_LIMIT}`);
    }
    const cursor = optionalText(q.cursor, "cursor");
    const path = `/api/listings?${query({ tenantId, agentId, status: q.status, cursor, limit: q.limit })}`;
    return (await this.send("GET", path)).body;
  }
  /** GET /api/listings/{id}: one listing with its photos. RelloNotFoundError = not found or not this tenant's (agent's). */
  async get(id, scope) {
    const path = `${this.listingPath(id)}?${this.scopeQuery(scope)}`;
    return (await this.send("GET", path)).body;
  }
  /**
   * POST /api/listings: a hand entry. Always sends a requestKey (the caller's, or a new one), returned in every
   * outcome. A thrown error carries it as `listingRequestKey` (ListingRequestKeyCarrier): send the same entry with it
   * again, and PE answers `replayed` without writing twice.
   */
  async create(input) {
    requireText(input?.tenantId, "tenantId");
    requireText(input.agentId, "agentId");
    let requestKey;
    if (input.requestKey === void 0) {
      requestKey = newListingRequestKey();
    } else if (typeof input.requestKey === "string" && LISTING_REQUEST_KEY_PATTERN.test(input.requestKey)) {
      requestKey = input.requestKey;
    } else {
      throw new ListingInputError("requestKey", "requestKey must be 8 to 100 characters of A-Z, a-z, 0-9, _ or -");
    }
    const path = "/api/listings";
    let status;
    let answer;
    try {
      ({ status, body: answer } = await this.send("POST", path, { ...input, requestKey }));
    } catch (err) {
      if (err instanceof RelloError && err.statusCode === 409 && isObject(err.body) && err.body.code === "REQUEST_KEY_REUSED") {
        return { outcome: "request_key_reused", requestKey, code: "REQUEST_KEY_REUSED", error: String(err.body.error ?? "") };
      }
      if (isObject(err)) Object.defineProperty(err, "listingRequestKey", { value: requestKey, enumerable: true });
      throw err;
    }
    if (!isObject(answer) || !isListing(answer.listing) || typeof answer.created !== "boolean" || typeof answer.replayed !== "boolean" || !isStringList(answer.notApplied)) {
      const e = unexpected(status, path, answer);
      Object.defineProperty(e, "listingRequestKey", { value: requestKey, enumerable: true });
      throw e;
    }
    const { listing, created, notApplied } = answer;
    if (answer.replayed) return { outcome: "replayed", requestKey, listing, created, replayed: true, notApplied };
    if (created) return { outcome: "created", requestKey, listing, created: true, replayed: false, notApplied };
    return { outcome: "joined", requestKey, listing, created: false, replayed: false, notApplied };
  }
  /** PATCH /api/listings/{id} with the `rowVersion` last read. A conflict is an outcome carrying the current listing. */
  async update(id, input) {
    const path = this.listingPath(id);
    requireText(input?.tenantId, "tenantId");
    if (typeof input.rowVersion !== "number" || !Number.isInteger(input.rowVersion) || input.rowVersion < 1) {
      throw new ListingInputError("rowVersion", "rowVersion must be the listing's rowVersion as last read (a whole number of at least 1)");
    }
    let status;
    let answer;
    try {
      ({ status, body: answer } = await this.send("PATCH", path, input));
    } catch (err) {
      if (err instanceof RelloError && err.statusCode === 409 && isObject(err.body) && isListing(err.body.listing)) {
        const { code, listing: listing2 } = err.body;
        const error = String(err.body.error ?? "");
        if (code === "ROW_VERSION_CONFLICT") return { outcome: "row_version_conflict", code, error, listing: listing2 };
        if (code === "REKEY_CONFLICT") return { outcome: "rekey_conflict", code, error, listing: listing2 };
      }
      throw err;
    }
    if (!isObject(answer) || !isListing(answer.listing) || typeof answer.merged !== "boolean" || !isStringList(answer.notApplied)) {
      throw unexpected(status, path, answer);
    }
    const { listing, notApplied } = answer;
    return answer.merged ? { outcome: "merged", listing, merged: true, notApplied } : { outcome: "updated", listing, merged: false, notApplied };
  }
  /** POST /api/listings/{id}/photos (multipart: `photo`, optional `roomLabel`). The same file again answers 200
   *  `duplicate: true` with the first photo. A refusal throws the package's error class with PE's body, typed
   *  `ListingPhotoUploadErrorResponse`: a 503 `PHOTO_STORE_FAILED` carries `retryable: true` (send the same file again). */
  async uploadPhoto(id, input) {
    const path = `${this.listingPath(id)}/photos?${this.scopeQuery(input)}`;
    if (typeof Blob === "undefined" || !(input.photo instanceof Blob)) {
      throw new ListingInputError("photo", "photo must be a Blob or File (one JPEG, PNG or WebP of at most 15 MB)");
    }
    const form = new FormData();
    form.append("photo", input.photo, optionalText(input.fileName, "fileName") ?? "photo");
    if (input.roomLabel !== void 0 && input.roomLabel !== null) form.append("roomLabel", input.roomLabel);
    return (await this.send("POST", path, form, { multipart: true })).body;
  }
  /** PATCH /api/listings/{id}/photos/{photoId}: position, room label, or primary. Answers the listing's photo list. */
  async updatePhoto(id, photoId, input) {
    const path = `${this.listingPath(id)}/photos/${encodeURIComponent(requireText(photoId, "photoId"))}`;
    requireText(input?.tenantId, "tenantId");
    return (await this.send("PATCH", path, input)).body;
  }
  /** DELETE /api/listings/{id}/owner: takes the listing off THIS agent's list (their owner row). The listing, its
   *  photos and every other owner stay. Again answers 200 `alreadyRemoved: true`. */
  async removeFromMyList(id, scope) {
    const listing = this.listingPath(id);
    const tenantId = requireText(scope?.tenantId, "tenantId");
    const agentId = requireText(scope.agentId, "agentId");
    return (await this.send("DELETE", `${listing}/owner?${query({ tenantId, agentId })}`)).body;
  }
  listingPath(id) {
    return `/api/listings/${encodeURIComponent(requireText(id, "id"))}`;
  }
  scopeQuery(scope) {
    const tenantId = requireText(scope?.tenantId, "tenantId");
    return query({ tenantId, agentId: optionalText(scope.agentId, "agentId") });
  }
};

// src/property-engine-farm-areas.ts
var FARM_AREA_MAX_STREETS = 1e3;
var FARM_AREA_MIN_STREETS = 1;
var FARM_AREA_MAX_STREET_KEY_LENGTH = 200;
var FARM_AREA_MAX_BODY_BYTES = 256 * 1024;
var FARM_AREA_MAX_HOMES_PER_PAGE = 500;
var FARM_AREA_MAX_SEARCH_ZIPS = 30;
var FARM_AREA_MAX_QUERY_LENGTH = 100;
var FARM_AREA_MAX_CURSOR_LENGTH = 1e3;
var FARM_AREA_RETRY_AFTER_SECONDS = 30;
var ZIP = /^\d{5}$/;
var CITY = /^[A-Za-z][A-Za-z .'-]*$/;
var FARM_AREA_ERROR_CODES = [
  "BAD_JSON",
  "PAYLOAD_TOO_LARGE",
  "VALIDATION_ERROR",
  "DATA_UNAVAILABLE",
  "INTERNAL_ERROR"
];
var FarmAreaLimitError = class extends Error {
  constructor(message, field, limit = null, actual = null) {
    super(message);
    this.name = "FarmAreaLimitError";
    this.field = field;
    this.limit = limit;
    this.actual = actual;
  }
};
var FarmAreaApiError = class extends RelloError {
  constructor(path, status, body, cause, message) {
    const parsed = status >= 200 && status < 300 ? { code: null, field: null } : readErrorBody(body);
    const codeText = parsed.code ? ` ${parsed.code}` : "";
    super(
      message ?? `Property Engine farm-area request refused (${status}${codeText}): ${path}`,
      status,
      path,
      cause?.requestId ?? null,
      body
    );
    this.name = "FarmAreaApiError";
    this.status = status;
    this.code = parsed.code;
    this.field = parsed.field;
    this.cause = cause;
  }
};
function readErrorBody(body) {
  if (!body || typeof body !== "object") return { code: null, field: null };
  const b = body;
  const code = typeof b.code === "string" && b.code !== "" ? b.code : null;
  const field = typeof b.field === "string" && b.field !== "" ? b.field : null;
  return { code, field };
}
function farmAreaSearchIsPartial(res) {
  return typeof res.zipsMatched === "number" && res.zipsMatched > res.results.length;
}
function assertFarmAreaQuery(q) {
  if (typeof q !== "string") throw new FarmAreaLimitError("q must be a string", "q");
  const t = q.trim();
  if (t.length === 0) throw new FarmAreaLimitError("q is required", "q");
  if (t.length > FARM_AREA_MAX_QUERY_LENGTH) {
    throw new FarmAreaLimitError(`q is at most ${FARM_AREA_MAX_QUERY_LENGTH} characters`, "q", FARM_AREA_MAX_QUERY_LENGTH, t.length);
  }
  if (!ZIP.test(t) && !CITY.test(t)) throw new FarmAreaLimitError("q must be a 5-digit ZIP or a city name", "q");
  return t;
}
function assertFarmAreaZip(zip) {
  if (typeof zip !== "string" || !ZIP.test(zip.trim())) throw new FarmAreaLimitError("zip must be a 5-digit ZIP", "zip");
  return zip.trim();
}
function assertFarmAreaStreetKeys(streetKeys) {
  if (!Array.isArray(streetKeys)) throw new FarmAreaLimitError("streetKeys must be an array", "streetKeys");
  if (streetKeys.length < FARM_AREA_MIN_STREETS) {
    throw new FarmAreaLimitError("name at least one street", "streetKeys", FARM_AREA_MIN_STREETS, streetKeys.length);
  }
  if (streetKeys.length > FARM_AREA_MAX_STREETS) {
    throw new FarmAreaLimitError(
      `at most ${FARM_AREA_MAX_STREETS} streets (Property Engine's MAX_STREETS); split the request`,
      "streetKeys",
      FARM_AREA_MAX_STREETS,
      streetKeys.length
    );
  }
  for (let i = 0; i < streetKeys.length; i++) {
    const k = streetKeys[i];
    if (typeof k !== "string" || k.length === 0 || k.length > FARM_AREA_MAX_STREET_KEY_LENGTH) {
      throw new FarmAreaLimitError(
        `streetKeys[${i}] must be a street key of 1 to ${FARM_AREA_MAX_STREET_KEY_LENGTH} characters`,
        `streetKeys.${i}`,
        FARM_AREA_MAX_STREET_KEY_LENGTH,
        typeof k === "string" ? k.length : null
      );
    }
  }
  return streetKeys;
}
function assertCursor(cursor) {
  if (cursor === void 0 || cursor === null) return null;
  if (typeof cursor !== "string" || cursor.length === 0 || cursor.length > FARM_AREA_MAX_CURSOR_LENGTH) {
    throw new FarmAreaLimitError(
      `cursor must be the previous page's nextCursor (1 to ${FARM_AREA_MAX_CURSOR_LENGTH} characters)`,
      "cursor",
      FARM_AREA_MAX_CURSOR_LENGTH,
      typeof cursor === "string" ? cursor.length : null
    );
  }
  return cursor;
}
function assertBodySize(body) {
  const bytes = new TextEncoder().encode(JSON.stringify(body)).length;
  if (bytes > FARM_AREA_MAX_BODY_BYTES) {
    throw new FarmAreaLimitError(
      `request body is ${bytes} bytes; Property Engine reads at most ${FARM_AREA_MAX_BODY_BYTES}`,
      "body",
      FARM_AREA_MAX_BODY_BYTES,
      bytes
    );
  }
}
function farmAreaSummaryBody(input) {
  const body = { zip: assertFarmAreaZip(input?.zip), streetKeys: assertFarmAreaStreetKeys(input?.streetKeys) };
  assertBodySize(body);
  return body;
}
function farmAreaHomesBody(input) {
  const cursor = assertCursor(input?.cursor);
  const body = {
    zip: assertFarmAreaZip(input?.zip),
    streetKeys: assertFarmAreaStreetKeys(input?.streetKeys),
    ...cursor !== null ? { cursor } : {}
  };
  assertBodySize(body);
  return body;
}
function toFarmAreaError(err, path) {
  if (err instanceof SyntaxError) {
    return new FarmAreaApiError(path, 200, null, null, `Property Engine farm-area answer unreadable (not JSON): ${path}`);
  }
  if (err instanceof RelloError && !(err instanceof RelloUnavailableError) && !(err instanceof FarmAreaApiError)) {
    return new FarmAreaApiError(path, err.statusCode, err.body, err);
  }
  return err;
}
function isObject2(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
var AnswerShapeError = class extends Error {
};
function bad(at, expected) {
  throw new AnswerShapeError(`${at} is not ${expected}`);
}
function obj(v, at) {
  if (!isObject2(v)) bad(at, "an object");
  return v;
}
function str(v, at) {
  if (typeof v !== "string") bad(at, "a string");
  return v;
}
function num(v, at) {
  if (typeof v !== "number" || !Number.isFinite(v)) bad(at, "a number");
  return v;
}
function lit(v, want, at) {
  if (v !== want) bad(at, JSON.stringify(want));
}
function list(v, at, each) {
  if (!Array.isArray(v)) bad(at, "a list");
  for (let i = 0; i < v.length; i++) each(v[i], `${at}[${i}]`);
  return v;
}
function emptyList(v, at) {
  if (!Array.isArray(v) || v.length !== 0) bad(at, "an empty list");
}
function opt(o, key, at, check) {
  if (o[key] !== void 0) check(o[key], `${at}.${key}`);
}
function answerHead(value) {
  const o = obj(value, "answer");
  lit(o.success, true, "success");
  return o;
}
function checkSearch(value) {
  const o = answerHead(value);
  const q = obj(o.query, "query");
  if (q.kind !== "zip" && q.kind !== "city") bad("query.kind", '"zip" or "city"');
  str(q.value, "query.value");
  if (o.coverage !== "loaded" && o.coverage !== "not_loaded") bad("coverage", '"loaded" or "not_loaded"');
  list(o.results, "results", (m, at) => {
    const r = obj(m, at);
    str(r.zip, `${at}.zip`);
    if (r.coverage === "not_loaded") {
      lit(r.homes, 0, `${at}.homes`);
    } else if (r.coverage === "loaded") {
      str(r.label, `${at}.label`);
      num(r.homes, `${at}.homes`);
      num(r.ownerNamesOnRecord, `${at}.ownerNamesOnRecord`);
    } else {
      bad(`${at}.coverage`, '"loaded" or "not_loaded"');
    }
  });
  opt(o, "zipsMatched", "answer", num);
}
function checkStreets(value) {
  const o = answerHead(value);
  str(o.zip, "zip");
  if (o.coverage === "not_loaded") {
    lit(o.homes, 0, "homes");
    emptyList(o.streets, "streets");
    return;
  }
  if (o.coverage !== "loaded") bad("coverage", '"loaded" or "not_loaded"');
  num(o.homes, "homes");
  num(o.ownerNamesOnRecord, "ownerNamesOnRecord");
  list(o.streets, "streets", (m, at) => {
    const s = obj(m, at);
    str(s.streetKey, `${at}.streetKey`);
    str(s.name, `${at}.name`);
    num(s.homes, `${at}.homes`);
    num(s.ownerNamesOnRecord, `${at}.ownerNamesOnRecord`);
  });
}
function countBlock(v, at, extra) {
  const b = obj(v, at);
  num(b.n, `${at}.n`);
  opt(b, extra, at, extra === "year" ? num : str);
}
function checkSummary(value) {
  const o = answerHead(value);
  str(o.zip, "zip");
  if (o.coverage === "not_loaded") {
    lit(o.homes, 0, "homes");
    return;
  }
  const c = obj(o.coverage, "coverage");
  countBlock(c.propertyTax, "coverage.propertyTax", "year");
  countBlock(c.ownerNameAndMailing, "coverage.ownerNameAndMailing", "asOf");
  countBlock(c.value, "coverage.value", "asOf");
  num(o.homes, "homes");
  list(o.reasons, "reasons", (m, at) => {
    const r = obj(m, at);
    str(r.key, `${at}.key`);
    num(r.checkable, `${at}.checkable`);
    num(r.count, `${at}.count`);
    opt(r, "asOf", at, str);
  });
  const z13 = obj(o.zipMarket, "zipMarket");
  opt(z13, "medianSale", "zipMarket", num);
  opt(z13, "daysOnMarket", "zipMarket", num);
  opt(z13, "asOf", "zipMarket", str);
  opt(o, "medianValue", "answer", (v, at) => {
    const mv = obj(v, at);
    num(mv.value, `${at}.value`);
    opt(mv, "asOf", at, str);
  });
  list(o.unknownStreetKeys, "unknownStreetKeys", str);
}
function farmAddress(v, at) {
  const a = obj(v, at);
  str(a.street, `${at}.street`);
  opt(a, "unit", at, str);
  str(a.city, `${at}.city`);
  str(a.state, `${at}.state`);
  str(a.zip, `${at}.zip`);
}
function farmHome(v, at) {
  const h = obj(v, at);
  str(h.parcelKey, `${at}.parcelKey`);
  farmAddress(h.address, `${at}.address`);
  opt(h, "ownerName", at, str);
  opt(h, "mailing", at, farmAddress);
  opt(h, "value", at, (x, a) => {
    const val = obj(x, a);
    num(val.amount, `${a}.amount`);
    opt(val, "asOf", a, str);
  });
  opt(h, "tax", at, (x, a) => {
    const t = obj(x, a);
    num(t.amount, `${a}.amount`);
    num(t.year, `${a}.year`);
  });
  opt(h, "ownedSince", at, (x, a) => {
    const os = obj(x, a);
    num(os.year, `${a}.year`);
    str(os.source, `${a}.source`);
  });
  str(h.streetKey, `${at}.streetKey`);
}
function checkHomes(value) {
  const o = answerHead(value);
  str(o.zip, "zip");
  if (o.coverage === "not_loaded") {
    emptyList(o.homes, "homes");
    lit(o.nextCursor, null, "nextCursor");
    return;
  }
  if (o.coverage !== "loaded") bad("coverage", '"loaded" or "not_loaded"');
  if (Array.isArray(o.homes) && o.homes.length > FARM_AREA_MAX_HOMES_PER_PAGE) {
    throw new AnswerShapeError(`homes holds ${o.homes.length}, more than one page (${FARM_AREA_MAX_HOMES_PER_PAGE})`);
  }
  list(o.homes, "homes", farmHome);
  if (o.nextCursor !== null) str(o.nextCursor, "nextCursor");
  list(o.unknownStreetKeys, "unknownStreetKeys", str);
}
function assertFarmAreaAnswer(value, path, listField) {
  try {
    if (listField === "results") checkSearch(value);
    else if (listField === "streets") checkStreets(value);
    else if (listField === "homes") checkHomes(value);
    else checkSummary(value);
  } catch (err) {
    if (!(err instanceof AnswerShapeError)) throw err;
    throw new FarmAreaApiError(path, 200, value, null, `Property Engine farm-area answer unreadable (${err.message}): ${path}`);
  }
  return value;
}

// src/service-client.ts
var ServiceClient = class {
  constructor(config) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiKey = config.apiKey;
    this.appSlug = config.appSlug;
    this.timeoutMs = config.timeoutMs ?? 1e4;
    this.retryAttempts = config.retryAttempts ?? 3;
    this.circuitBreaker = new CircuitBreaker();
  }
  async post(path, body, tenantId) {
    return this.request("POST", path, body, tenantId);
  }
  async get(path, tenantId) {
    return this.request("GET", path, void 0, tenantId);
  }
  async patch(path, body, tenantId) {
    return this.request("PATCH", path, body, tenantId);
  }
  async delete(path, tenantId) {
    return this.request("DELETE", path, void 0, tenantId);
  }
  /**
   * SL-4 — Property Engine's listings routes (bind this client to PE: `rello.service("property-engine")`, or
   * `createServiceClient({ baseUrl: getPropertyEngineBaseUrl(), apiKey, appSlug })`): `list`, `get`, `create`,
   * `update`, `uploadPhoto`, `updatePhoto`, `removeFromMyList`. Sent with `getPropertyEngineHeaders(apiKey)` through
   * this client's retry, circuit breaker and error classes. See src/property-engine-listings.ts for the outcomes and
   * errors. Other targets will 404.
   */
  get listings() {
    this.listingsClient ?? (this.listingsClient = new PropertyEngineListings(
      (method, path, body, options) => this.send(method, path, body, void 0, getPropertyEngineHeaders(this.apiKey), options?.multipart === true)
    ));
    return this.listingsClient;
  }
  /**
   * SPEC-PE-ADDRESS-NORMALIZE — canonical address normalization +
   * platform-shared Parcel resolution + FipsMapping FIPS lookup.
   *
   * Only meaningful when this `ServiceClient` is bound to Property Engine
   * (e.g. via `rello.service("property-engine")`). Other targets will 404.
   *
   * `tenantId` is REQUIRED — Property Engine returns 400 if the
   * `X-Tenant-Id` header is absent. It does NOT narrow the Parcel result;
   * Parcel is a platform-shared registry. Use `tenantId` for the audit
   * trail dimension and to pass the receiver's auth gate.
   */
  async addressNormalize(input, tenantId) {
    return this.post(
      "/api/address-normalize",
      input,
      tenantId
    );
  }
  /**
   * SPEC-PE-PFP-PROPERTY-AUTOFILL — unified address-normalize + MLS lookup +
   * (optional) ATTOM enrichment with caller-declared selected-fields cache.
   *
   * Only meaningful when this `ServiceClient` is bound to Property Engine
   * (e.g. via `rello.service("property-engine")`). Other targets will 404.
   *
   * `tenantId` is REQUIRED — Property Engine returns 400 if the
   * `X-Tenant-Id` header is absent. Property data (parcel + listing + ATTOM)
   * is platform-shared / external-keyed; `tenantId` is for the audit trail
   * dimension and to pass the receiver's auth gate (lookups:read permission).
   *
   * TRID guardrail per Design Call #2: response describes borrower's
   * CURRENT RESIDENCE only — never implies subject-property speculation.
   */
  async propertyAutofill(input, tenantId) {
    return this.post(
      "/api/property-autofill",
      input,
      tenantId
    );
  }
  /**
   * FARMS F-04 — `GET /api/farm-areas/search?q=` on Property Engine (bind this client to PE). `q` is a 5-digit ZIP
   * or a city (at most FARM_AREA_MAX_QUERY_LENGTH characters); anything else throws FarmAreaLimitError before any
   * fetch. No tenant is sent: PE reads platform-wide public records for a key holding `farm-areas:read`.
   *
   * GD-4829: a city spanning more than FARM_AREA_MAX_SEARCH_ZIPS ZIPs answers 200 with the first 30, and
   * `zipsMatched` carries the true count. Check `farmAreaSearchIsPartial(answer)` and say the list is partial.
   *
   * A non-2xx answer throws FarmAreaApiError (`status`, PE's `code`); no HTTP answer throws RelloUnavailableError.
   */
  async farmAreaSearch(q) {
    const query2 = assertFarmAreaQuery(q);
    const path = `/api/farm-areas/search?q=${encodeURIComponent(query2)}`;
    const answer = await this.get(path).catch((err) => {
      throw toFarmAreaError(err, path);
    });
    return assertFarmAreaAnswer(answer, path, "results");
  }
  /**
   * FARMS F-04 — `GET /api/farm-areas/streets?zip=` on Property Engine: the ZIP's streets with their shown homes.
   * One 5-digit ZIP; anything else throws FarmAreaLimitError before any fetch. Errors as `farmAreaSearch`.
   */
  async farmAreaStreets(zip) {
    const z13 = assertFarmAreaZip(zip);
    const path = `/api/farm-areas/streets?zip=${encodeURIComponent(z13)}`;
    const answer = await this.get(path).catch((err) => {
      throw toFarmAreaError(err, path);
    });
    return assertFarmAreaAnswer(answer, path, "streets");
  }
  /**
   * FARMS F-04 — `POST /api/farm-areas/summary` on Property Engine: what the selected streets hold.
   * `streetKeys`: FARM_AREA_MIN_STREETS..FARM_AREA_MAX_STREETS keys of at most FARM_AREA_MAX_STREET_KEY_LENGTH
   * characters, the body at most FARM_AREA_MAX_BODY_BYTES: outside those throws FarmAreaLimitError before any
   * fetch (split a larger selection). Errors as `farmAreaSearch`.
   */
  async farmAreaSummary(input) {
    const body = farmAreaSummaryBody(input);
    const path = "/api/farm-areas/summary";
    const answer = await this.post(path, body).catch((err) => {
      throw toFarmAreaError(err, path);
    });
    return assertFarmAreaAnswer(answer, path, null);
  }
  /**
   * FARMS F-04 — `POST /api/farm-areas/homes` on Property Engine: one page of the selected streets' shown homes,
   * at most FARM_AREA_MAX_HOMES_PER_PAGE, ordered by parcelKey. Page on with the answer's `nextCursor` (null on the
   * last page); a cursor belongs to its own ZIP and street selection (PE answers 400 otherwise). Street and body
   * limits as `farmAreaSummary`, checked before any fetch. Errors as `farmAreaSearch`.
   */
  async farmAreaHomes(input) {
    const body = farmAreaHomesBody(input);
    const path = "/api/farm-areas/homes";
    const answer = await this.post(path, body).catch((err) => {
      throw toFarmAreaError(err, path);
    });
    return assertFarmAreaAnswer(answer, path, "homes");
  }
  async request(method, path, body, tenantId) {
    return (await this.send(method, path, body, tenantId)).body;
  }
  /**
   * One request: a 2xx answers its status and parsed body (undefined for 204); anything else throws the error class for
   * its status. `baseHeaders` replaces the default Content-Type and Authorization pair (the listings client passes
   * getPropertyEngineHeaders). `multipart` (the listings photo upload only, never post/patch: PLATFORM AUDIT 464
   * GD-8234) sends a FormData body as multipart, with no Content-Type of ours (fetch sets the boundary); without it every
   * body is JSON.stringify'd with application/json, as main sent it.
   */
  async send(method, path, body, tenantId, baseHeaders, multipartBody = false) {
    const requestId = randomUUID3();
    const url = `${this.baseUrl}${path}`;
    const multipart = multipartBody && typeof FormData !== "undefined" && body instanceof FormData;
    const headers = {
      ...baseHeaders ?? {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`
      },
      "X-App-Slug": this.appSlug,
      "X-Request-Id": requestId
    };
    if (multipart) delete headers["Content-Type"];
    if (tenantId) {
      headers["X-Tenant-Id"] = tenantId;
    }
    const fetchOptions = {
      method,
      headers,
      signal: AbortSignal.timeout(this.timeoutMs)
    };
    if (body !== void 0) {
      fetchOptions.body = multipart ? body : JSON.stringify(body);
    }
    return this.circuitBreaker.execute(
      () => withRetry(async () => {
        let res;
        try {
          res = await fetch(url, fetchOptions);
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            throw new RelloUnavailableError(`Request timed out: ${path}`, 5);
          }
          throw new RelloUnavailableError(
            `Network error: ${error instanceof Error ? error.message : "fetch failed"}`,
            5
          );
        }
        if (res.ok) {
          if (res.status === 204) return { status: 204, body: void 0 };
          return { status: res.status, body: await res.json() };
        }
        let errorBody;
        try {
          errorBody = await res.json();
        } catch {
          errorBody = await res.text().catch(() => null);
        }
        switch (res.status) {
          case 400:
            throw new RelloValidationError(path, requestId, errorBody);
          case 401:
            throw new RelloAuthError(path, requestId, errorBody);
          case 403:
            throw new RelloForbiddenError(path, requestId, errorBody);
          case 404:
            throw new RelloNotFoundError(path, requestId, errorBody);
          case 429: {
            const ra = parseInt(res.headers.get("Retry-After") ?? "60", 10);
            throw new RelloRateLimitError(path, requestId, errorBody, ra);
          }
          default:
            throw new RelloError(
              `Service error ${res.status}: ${path}`,
              res.status,
              path,
              requestId,
              errorBody
            );
        }
      }, this.retryAttempts)
    );
  }
};

// src/resources/platform.ts
var CACHE_TTL_MS = 5 * 60 * 1e3;
var PlatformResource = class {
  constructor(transport) {
    this.transport = transport;
    /** In-memory cache: slug → { app, expiresAt }. */
    this.appCache = /* @__PURE__ */ new Map();
    /**
     * Cached ServiceClient instances keyed by slug. Invalidated when the
     * corresponding AppInfo cache expires (baseUrl might have changed).
     * Sharing a ServiceClient per slug means the circuit breaker state
     * persists across calls — if a service goes down, all callers see
     * the open breaker instead of each getting a fresh one.
     */
    this.serviceCache = /* @__PURE__ */ new Map();
  }
  /**
   * Look up a registered platform app by slug.
   *
   * Calls `GET /api/v1/platform/apps/{slug}` on cache miss or stale.
   * Only returns STABLE and BETA apps — DEVELOPMENT/DEPRECATED/RETIRED
   * return RelloNotFoundError (404).
   *
   * @throws {RelloNotFoundError} If the app doesn't exist or isn't production-ready.
   *
   * @example
   *   const pe = await rello.platform.getApp("property-engine");
   *   console.log(pe.baseUrl); // "https://property-engine-production.up.railway.app"
   */
  async getApp(slug) {
    const cached = this.appCache.get(slug);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.app;
    }
    const res = await this.transport.get(
      `/platform/apps/${slug}`,
      ""
    );
    const app = res.app;
    this.appCache.set(slug, {
      app,
      expiresAt: Date.now() + CACHE_TTL_MS
    });
    this.serviceCache.delete(slug);
    return app;
  }
  /**
   * Resolve a ServiceClient for a registered platform app.
   *
   * Looks up the app's baseUrl from the registry and creates a ServiceClient
   * with retry + circuit breaker. The ServiceClient uses the same API key
   * as the RelloClient — spoke-to-spoke auth is validated by the receiving
   * app (which fetches authorized key hashes from Rello's service-keys endpoint).
   *
   * @throws {Error} If the app has no baseUrl configured.
   * @throws {RelloNotFoundError} If the app doesn't exist or isn't production-ready.
   *
   * @example
   *   const pe = await rello.platform.resolveService("property-engine");
   *   const data = await pe.get("/api/lookups/123");
   */
  async resolveService(slug) {
    const cachedApp = this.appCache.get(slug);
    const cachedService = this.serviceCache.get(slug);
    if (cachedApp && cachedApp.expiresAt > Date.now() && cachedService) {
      return cachedService;
    }
    const app = await this.getApp(slug);
    if (!app.baseUrl) {
      throw new Error(
        `@rello-platform/api-client: App '${slug}' has no baseUrl configured in the registry`
      );
    }
    const client = new ServiceClient({
      baseUrl: app.baseUrl,
      apiKey: this.transport.getApiKey(),
      appSlug: this.transport.getAppSlug()
    });
    this.serviceCache.set(slug, client);
    return client;
  }
};

// src/resources/agents.ts
var AgentsResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  /**
   * Update an agent's profile in Rello.
   *
   * PATCH /api/v1/agents/:agentId
   *
   * Used by spoke apps to push local profile changes back to the hub
   * (e.g., Newsletter Studio syncing agent bios, Home Scout syncing photos).
   */
  async update(tenantId, agentId, data) {
    const res = await this.transport.patch(
      `/agents/${agentId}`,
      tenantId,
      data
    );
    return res.data;
  }
};

// src/resources/tags.ts
var TagsResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  /**
   * List all tags for a tenant.
   *
   * GET /api/v1/tags
   */
  async list(tenantId, params = {}) {
    const query2 = {};
    if (params.category) query2.category = params.category;
    if (params.search) query2.search = params.search;
    if (params.includeArchived) query2.includeArchived = "true";
    const res = await this.transport.get(
      "/tags",
      tenantId,
      query2
    );
    return Array.isArray(res) ? res : res.tags;
  }
  /**
   * Search tags by name with lead counts.
   *
   * GET /api/v1/tags/search
   *
   * Performs fuzzy matching on tag name and slug.
   */
  async search(tenantId, params = {}) {
    const query2 = {};
    if (params.query) query2.q = params.query;
    if (params.category) query2.category = params.category;
    if (params.limit !== void 0) query2.limit = String(params.limit);
    const res = await this.transport.get(
      "/tags/search",
      tenantId,
      query2
    );
    return Array.isArray(res) ? res : res.tags;
  }
};

// src/resources/segments.ts
var SegmentsResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  /**
   * List saved segments for a tenant.
   *
   * GET /api/v1/segments
   */
  async list(tenantId) {
    const res = await this.transport.get(
      "/segments",
      tenantId
    );
    return Array.isArray(res) ? res : res.segments;
  }
  /**
   * Create a new saved segment.
   *
   * POST /api/v1/segments
   */
  async create(tenantId, data) {
    const res = await this.transport.post(
      "/segments",
      tenantId,
      data
    );
    return "segment" in res ? res.segment : res;
  }
};

// src/resources/milo.ts
var MiloResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  /**
   * Get AI optimization suggestions for a newsletter.
   *
   * POST /api/v1/milo/optimize-newsletter
   *
   * Returns subject line suggestions, optimal send time,
   * content recommendations, and estimated open rate.
   */
  async optimizeNewsletter(tenantId, data) {
    return this.transport.post(
      "/milo/optimize-newsletter",
      tenantId,
      data,
      "long"
    );
  }
  /**
   * Get AI content selection for per-lead newsletter personalization.
   *
   * POST /api/v1/milo/select-content
   *
   * Given a lead and a set of available articles, returns which articles
   * are most relevant to the lead along with reasoning.
   */
  async selectContent(tenantId, data) {
    return this.transport.post(
      "/milo/select-content",
      tenantId,
      data,
      "long"
    );
  }
};

// src/resources/lead-shares.ts
var LeadSharesResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  /**
   * List lead shares for a tenant.
   *
   * GET /api/v1/lead-shares
   *
   * Supports filtering by guest MLO, permission level, and newsletter opt-in.
   * Returns shares with nested lead and sharedBy data.
   */
  async list(tenantId, params = {}) {
    const query2 = {};
    if (params.guestMLOId) query2.guestMLOId = params.guestMLOId;
    if (params.permission) query2.permission = params.permission;
    if (params.allowMLONewsletters !== void 0) {
      query2.allowMLONewsletters = String(params.allowMLONewsletters);
    }
    if (params.includeRevoked) query2.includeRevoked = "true";
    if (params.limit !== void 0) query2.limit = String(params.limit);
    if (params.offset !== void 0) query2.offset = String(params.offset);
    const res = await this.transport.get("/lead-shares", tenantId, query2);
    return res.data;
  }
};

// src/resources/team.ts
var TeamResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  /**
   * List all agents in the tenant's team.
   *
   * GET /api/v1/team/agents
   */
  async listAgents(tenantId) {
    const res = await this.transport.get("/team/agents", tenantId);
    return res.data.agents;
  }
  /**
   * Get a single team agent by ID.
   *
   * GET /api/v1/team/agents/:agentId
   */
  async getAgent(tenantId, agentId) {
    const res = await this.transport.get(`/team/agents/${agentId}`, tenantId);
    return res.data;
  }
  /**
   * Get aggregated team statistics.
   *
   * GET /api/v1/team/stats
   */
  async getStats(tenantId) {
    const res = await this.transport.get("/team/stats", tenantId);
    return res.data;
  }
};

// src/resources/reports.ts
var ReportsResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  /**
   * Ingest a report (daily stats, etc.) into Rello.
   *
   * POST /api/v1/reports/ingest
   *
   * Fire-and-forget from the caller's perspective — the report is
   * stored for dashboard display and trend analysis.
   */
  async ingest(tenantId, data) {
    await this.transport.post("/reports/ingest", tenantId, {
      tenantId,
      ...data
    });
  }
};

// src/resources/auth.ts
var AuthResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  /**
   * Validate a rello_session token for spoke apps.
   *
   * POST /api/auth/validate (non-v1 route)
   *
   * Spoke apps (The Oven, Home Scout, etc.) forward the session cookie and
   * receive the user/tenant context. Returns the user profile including
   * tenantId, role, and tenant metadata.
   *
   * @throws RelloAuthError if the token is invalid or expired.
   */
  async validate(tenantId, input) {
    return this.transport.postRaw(
      "/auth/validate",
      tenantId,
      input
    );
  }
};

// src/resources/admin.ts
var AdminResource = class {
  constructor(transport) {
    this.transport = transport;
  }
  /**
   * Log AI usage for cost tracking and cap enforcement.
   *
   * POST /api/admin/ai/usage-log (non-v1 route)
   *
   * Called by spoke apps (Home Stretch, Milo Engine, etc.) to record AI
   * inference calls. Rello aggregates costs and enforces daily/monthly caps.
   * Returns current cost totals and whether the cap has been exceeded.
   */
  async logAiUsage(tenantId, data) {
    return this.transport.postRaw(
      "/admin/ai/usage-log",
      tenantId,
      data
    );
  }
};

// src/implicit-apikey-telemetry.ts
var uses = /* @__PURE__ */ new Map();
function recordImplicitApiKey(site) {
  const existing = uses.get(site);
  if (existing) {
    existing.count += 1;
    return;
  }
  uses.set(site, { site, count: 1, firstSeenAt: Date.now() });
}
function getImplicitApiKeyUses() {
  return [...uses.values()].sort((a, b) => b.count - a.count);
}
function getImplicitApiKeyCount() {
  return uses.size;
}
function resetImplicitApiKeyUses() {
  uses.clear();
}
function callerSite() {
  const err = new Error();
  const stack = err.stack;
  if (!stack) return "<unknown: no stack available>";
  const lines = stack.split("\n");
  for (const line of lines) {
    if (!line.includes("at ")) continue;
    if (line.includes("implicit-apikey-telemetry")) continue;
    if (line.includes("client.ts") || line.includes("client.js")) continue;
    if (line.includes("/@rello-platform/api-client/")) continue;
    if (line.includes("node:internal")) continue;
    const m = /\(?([^()\s]+:\d+:\d+)\)?\s*$/.exec(line.trim());
    if (m) return m[1];
  }
  return "<unknown: no caller frame outside the package>";
}

// src/client.ts
var RelloClient = class {
  constructor(config = {}) {
    const baseUrl = config.baseUrl ?? process.env.RELLO_API_URL ?? "";
    const apiKeyWasExplicit = config.apiKey !== void 0 && config.apiKey !== "";
    const apiKey = config.apiKey ?? process.env.RELLO_API_KEY ?? "";
    const appSlug = config.appSlug ?? process.env.APP_SLUG ?? process.env.RELLO_APP_SLUG ?? "";
    if (!baseUrl) {
      throw new Error(
        "@rello-platform/api-client: baseUrl is required. Set RELLO_API_URL env var or pass baseUrl in config."
      );
    }
    if (!apiKey) {
      throw new Error(
        "@rello-platform/api-client: apiKey is required. Set RELLO_API_KEY env var or pass apiKey in config."
      );
    }
    if (!apiKeyWasExplicit) {
      const site = callerSite();
      if (config.requireExplicitApiKey) {
        throw new Error(
          `@rello-platform/api-client: apiKey must be passed explicitly (requireExplicitApiKey: true), but it was resolved from the RELLO_API_KEY env var instead.
  constructed at: ${site}
  A spoke that means to use its own <SPOKE>_TO_RELLO_API_KEY and omits it silently authenticates as whatever RELLO_API_KEY holds \u2014 which fails later as a 401, far from this line.`
        );
      }
      recordImplicitApiKey(site);
      console.warn(
        `[@rello-platform/api-client] DEPRECATED: apiKey resolved from the RELLO_API_KEY env var rather than passed explicitly.
  constructed at: ${site}
  Pass the key this caller actually intends. The fallback is removed in v3.0.0, and until then it silently substitutes RELLO_API_KEY for a key you may not have meant.`
      );
    }
    const rawSignalKey = config.signalKey || process.env.RELLO_SIGNAL_KEY || process.env.SIGNAL_ROUTER_SECRET || "";
    const signalKey = rawSignalKey.trim() || void 0;
    const normalizedBaseUrl = baseUrl.replace(/\/api\/?$/, "");
    const transport = new Transport({
      baseUrl: normalizedBaseUrl,
      apiKey,
      appSlug,
      timeouts: config.timeouts,
      retryAttempts: config.retryAttempts,
      circuitBreakerThreshold: config.circuitBreakerThreshold,
      circuitBreakerCooldownMs: config.circuitBreakerCooldownMs
    });
    this.leads = new LeadsResource(transport);
    this.signals = new SignalsResource(transport, signalKey);
    this.events = new EventsResource(transport);
    this.activities = new ActivitiesResource(transport);
    this.flows = new FlowsResource(transport);
    this.journeys = new JourneysResource(transport);
    this.settings = new SettingsResource(transport);
    this.billing = new BillingResource(transport);
    this.communications = new CommunicationsResource(transport);
    this.prompts = new PromptsResource(transport);
    this.webhooks = new WebhooksResource(transport);
    this.platform = new PlatformResource(transport);
    this.agents = new AgentsResource(transport);
    this.tags = new TagsResource(transport);
    this.segments = new SegmentsResource(transport);
    this.milo = new MiloResource(transport);
    this.leadShares = new LeadSharesResource(transport);
    this.team = new TeamResource(transport);
    this.reports = new ReportsResource(transport);
    this.auth = new AuthResource(transport);
    this.admin = new AdminResource(transport);
  }
  /**
   * Resolve a ServiceClient for another platform app by slug.
   *
   * Looks up the app's URL from Rello's registry (cached 5 min) and returns
   * a ServiceClient with retry + circuit breaker. Eliminates the need for
   * per-service URL env vars.
   *
   * @example
   *   const pe = await rello.service("property-engine");
   *   const data = await pe.get("/api/lookups/123");
   */
  async service(slug) {
    return this.platform.resolveService(slug);
  }
};

// src/get-rello-base-url.ts
function getRelloBaseUrl(fallback = "") {
  const raw = (process.env.RELLO_API_URL || fallback).trim();
  return raw.replace(/\/api\/?$/, "").replace(/\/+$/, "");
}

// src/get-milo-base-url.ts
function getMiloBaseUrl(fallback = "") {
  const raw = (process.env.MILO_API_URL || fallback).trim();
  return raw.replace(/\/api\/?$/, "").replace(/\/+$/, "");
}

// src/get-harvest-home-base-url.ts
function getHarvestHomeBaseUrl(fallback = "") {
  const raw = (process.env.HH_INTAKE_URL || fallback).trim();
  return raw.replace(/\/api\/?$/, "").replace(/\/+$/, "");
}

// src/get-pathfinder-pro-base-url.ts
function getPathfinderProBaseUrl(fallback = "") {
  const raw = (process.env.PATHFINDER_PRO_API_URL || fallback).trim();
  return raw.replace(/\/api\/?$/, "").replace(/\/+$/, "");
}

// src/get-oven-base-url.ts
function getOvenBaseUrl(fallback = "") {
  const raw = (process.env.THE_OVEN_API_URL || fallback).trim();
  return raw.replace(/\/api\/?$/, "").replace(/\/+$/, "");
}

// src/get-property-engine-base-url.ts
function getPropertyEngineBaseUrl(fallback = "") {
  const raw = (process.env.PROPERTY_ENGINE_API_URL || fallback).trim();
  return raw.replace(/\/api\/?$/, "").replace(/\/+$/, "");
}

// src/has-property-engine-credentials.ts
function hasPropertyEngineCredentials(apiKey) {
  return typeof apiKey === "string" && apiKey.length > 0;
}

// src/platform-key-validator.ts
import { createHash } from "crypto";
var TOUCH_BATCH_MAX_ENTRIES = 500;
var TOUCH_BATCH_MAX_COUNT = 1e6;
var USAGE_MAX_PENDING_KEYS = 1e4;
function isInAnchorWindow(epochMs) {
  return new Date(epochMs).getUTCMinutes() % 15 < 5;
}
function callerTenantScope(caller) {
  if (typeof caller.tenantId === "string") return { kind: "tenant", tenantId: caller.tenantId };
  if (caller.tenantId === null) return { kind: "platform" };
  return { kind: "unknown" };
}
function readTenantId(entry) {
  if (!Object.prototype.hasOwnProperty.call(entry, "tenantId")) return void 0;
  const v = entry.tenantId;
  if (v === null) return null;
  if (typeof v === "string" && v.length > 0) return v;
  return void 0;
}
function createPlatformKeyValidator(config) {
  const baseUrl = config.relloApiUrl.replace(/\/+$/, "").replace(/\/api\/?$/, "");
  const targetApp = config.ownAppSlug.toUpperCase().replace(/-/g, "_");
  const cacheTtlMs = config.cacheTtlMs ?? 5 * 60 * 1e3;
  const staleServeMaxMs = config.staleServeMaxMs ?? 30 * 60 * 1e3;
  const batched = config.usage?.mode === "batched";
  const usageWindowMs = config.usage?.windowMs ?? 15 * 60 * 1e3;
  const alignToAnchor = batched && (config.usage?.alignToAnchorWindows ?? true);
  const configDefer = config.usage?.defer;
  const pendingUsage = /* @__PURE__ */ new Map();
  let notRecordedSinceFlush = 0;
  const inFlightIds = /* @__PURE__ */ new Set();
  let lastFlushAttemptAt = Date.now();
  let flushInProgress = null;
  let keyCache = [];
  let lastFetchTime = 0;
  let lastSuccessTime = 0;
  let lastFetchStatus = "init";
  let lastFetchHttpStatus = null;
  let staleServeWarningEmitted = false;
  let capExceedWarningEmitted = false;
  let fetchInProgress = null;
  async function refreshCache() {
    const url = `${baseUrl}/api/v1/platform/service-keys?targetApp=${encodeURIComponent(targetApp)}`;
    try {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${config.relloApiKey}`,
          "Content-Type": "application/json"
        },
        signal: AbortSignal.timeout(1e4)
      });
      lastFetchTime = Date.now();
      if (!res.ok) {
        lastFetchHttpStatus = res.status;
        if (res.status >= 500) {
          lastFetchStatus = "5xx";
          console.warn(
            `[platform-key-validator] Failed to fetch service keys: ${res.status} ${res.statusText} (will stale-serve if cache populated)`
          );
        } else if (res.status === 401 || res.status === 403) {
          lastFetchStatus = "auth-refused";
          console.warn(
            `[platform-key-validator] Failed to fetch service keys: ${res.status} ${res.statusText} (4xx auth refusal \u2014 fail-closed; check RELLO_API_KEY for credential drift)`
          );
        } else {
          lastFetchStatus = "4xx-other";
          console.warn(
            `[platform-key-validator] Failed to fetch service keys: ${res.status} ${res.statusText} (4xx, not an answer about our credential \u2014 will stale-serve if cache populated)`
          );
        }
        return;
      }
      const data = await res.json();
      const keys = data.keys;
      if (!Array.isArray(keys)) {
        lastFetchStatus = "5xx";
        lastFetchHttpStatus = null;
        console.warn("[platform-key-validator] Invalid response: keys is not an array (treating as 5xx)");
        return;
      }
      keyCache = keys.map((k) => {
        const entry = k;
        return {
          id: String(entry.id ?? ""),
          appSource: String(entry.appSource ?? ""),
          keyHash: String(entry.keyHash ?? ""),
          permissions: Array.isArray(entry.permissions) ? entry.permissions.map(String) : [],
          tenantId: readTenantId(entry)
        };
      });
      lastSuccessTime = lastFetchTime;
      lastFetchStatus = "ok";
      lastFetchHttpStatus = null;
      staleServeWarningEmitted = false;
      capExceedWarningEmitted = false;
    } catch (error) {
      lastFetchTime = Date.now();
      lastFetchHttpStatus = null;
      if (error instanceof DOMException && error.name === "AbortError") {
        lastFetchStatus = "timeout";
        console.warn("[platform-key-validator] Rello request timed out (will stale-serve if cache populated)");
      } else {
        lastFetchStatus = "network";
        console.warn(
          "[platform-key-validator] Rello unreachable (will stale-serve if cache populated):",
          error instanceof Error ? error.message : "unknown error"
        );
      }
    }
  }
  async function ensureFreshCache() {
    const now = Date.now();
    if (now - lastFetchTime < cacheTtlMs) return;
    if (alignToAnchor && lastSuccessTime !== 0 && !isInAnchorWindow(now)) return;
    if (!fetchInProgress) {
      fetchInProgress = refreshCache().finally(() => {
        fetchInProgress = null;
      });
    }
    await fetchInProgress;
  }
  const nullReasons = /* @__PURE__ */ new WeakMap();
  function refuse(request, reason, withStatus) {
    nullReasons.set(request, { reason, httpStatus: withStatus ? lastFetchHttpStatus : null });
    return null;
  }
  async function sendPendingUsage() {
    const notRecorded = notRecordedSinceFlush;
    if (notRecorded > 0) {
      notRecordedSinceFlush = 0;
      console.warn(
        `[platform-key-validator] ${notRecorded} use(s) not recorded since the last flush: ${USAGE_MAX_PENDING_KEYS} distinct key ids were already pending (Rello has refused the flushes that would empty them)`
      );
    }
    if (pendingUsage.size === 0) {
      return { outcome: "empty", entries: 0, total: 0, httpStatus: null, notRecorded };
    }
    const entries = [];
    for (const [keyId, count] of pendingUsage) {
      if (entries.length >= TOUCH_BATCH_MAX_ENTRIES) break;
      const sent = Math.min(count, TOUCH_BATCH_MAX_COUNT);
      entries.push({ keyId, count: sent });
      if (count > sent) pendingUsage.set(keyId, count - sent);
      else pendingUsage.delete(keyId);
    }
    for (const e of entries) inFlightIds.add(e.keyId);
    const total = entries.reduce((sum, e) => sum + e.count, 0);
    const putBack = () => {
      for (const e of entries) pendingUsage.set(e.keyId, (pendingUsage.get(e.keyId) ?? 0) + e.count);
      inFlightIds.clear();
    };
    try {
      const res = await fetch(`${baseUrl}/api/v1/platform/service-keys/touch-batch`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.relloApiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ entries }),
        signal: AbortSignal.timeout(1e4)
      });
      if (!res.ok) {
        putBack();
        console.warn(
          `[platform-key-validator] usage flush refused: ${res.status} \u2014 kept ${entries.length} key(s), count=${total}, for the next window`
        );
        return { outcome: "failed", entries: entries.length, total, httpStatus: res.status, notRecorded };
      }
      inFlightIds.clear();
      return { outcome: "sent", entries: entries.length, total, httpStatus: res.status, notRecorded };
    } catch (error) {
      putBack();
      console.warn(
        `[platform-key-validator] usage flush got no answer \u2014 kept ${entries.length} key(s), count=${total}, for the next window:`,
        error instanceof Error ? error.message : "unknown error"
      );
      return { outcome: "failed", entries: entries.length, total, httpStatus: null, notRecorded };
    }
  }
  function distinctUnacknowledged() {
    if (pendingUsage.size + inFlightIds.size < USAGE_MAX_PENDING_KEYS) return pendingUsage.size + inFlightIds.size;
    let n = pendingUsage.size;
    for (const keyId of inFlightIds) if (!pendingUsage.has(keyId)) n += 1;
    return n;
  }
  function flushUsage() {
    if (!batched) {
      return Promise.resolve({ outcome: "disabled", entries: 0, total: 0, httpStatus: null, notRecorded: 0 });
    }
    if (!flushInProgress) {
      flushInProgress = sendPendingUsage().finally(() => {
        flushInProgress = null;
      });
    }
    return flushInProgress;
  }
  function maybeStartFlush(defer) {
    const now = Date.now();
    if (now - lastFlushAttemptAt < usageWindowMs) return;
    if (alignToAnchor && !isInAnchorWindow(now)) return;
    if (flushInProgress) return;
    lastFlushAttemptAt = now;
    const p = flushUsage();
    if (!defer) return;
    try {
      defer(p);
    } catch (error) {
      console.warn(
        "[platform-key-validator] defer threw; the usage flush runs without it:",
        error instanceof Error ? error.message : "unknown error"
      );
    }
  }
  const validatePlatformCaller = async function validatePlatformCaller2(request, options) {
    nullReasons.delete(request);
    const authHeader = request.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return refuse(request, "no-bearer", false);
    const token = authHeader.slice(7);
    if (!token) return refuse(request, "no-bearer", false);
    const tokenHash = createHash("sha256").update(token).digest("hex");
    await ensureFreshCache();
    if (lastSuccessTime === 0) return refuse(request, "no-cache", true);
    if (lastFetchStatus === "auth-refused") return refuse(request, "auth-refused", true);
    if (lastFetchStatus === "5xx" || lastFetchStatus === "4xx-other" || lastFetchStatus === "network" || lastFetchStatus === "timeout") {
      const staleAgeMs = Date.now() - lastSuccessTime;
      const capMs = cacheTtlMs + staleServeMaxMs;
      const statusPart = lastFetchHttpStatus === null ? "" : ` status=${lastFetchHttpStatus}`;
      if (staleAgeMs > capMs) {
        if (!capExceedWarningEmitted) {
          console.warn(
            `[platform-key-validator] WARN cache exceeded stale-serve cap age_ms=${staleAgeMs} capMs=${capMs} reason=upstream-${lastFetchStatus}${statusPart} \u2014 fail-closed until next successful refresh`
          );
          capExceedWarningEmitted = true;
        }
        return refuse(request, "stale-cap-exceeded", true);
      }
      if (!staleServeWarningEmitted) {
        console.warn(
          `[platform-key-validator] WARN serving stale cache age_ms=${staleAgeMs} reason=upstream-${lastFetchStatus}${statusPart}`
        );
        staleServeWarningEmitted = true;
      }
    }
    const match = keyCache.find((k) => k.keyHash === tokenHash);
    if (!match) return refuse(request, "no-key-match", false);
    const caller = {
      appSource: match.appSource,
      keyId: match.id,
      permissions: match.permissions,
      tenantId: match.tenantId
    };
    if (batched) {
      const held = pendingUsage.get(match.id);
      if (held !== void 0 || inFlightIds.has(match.id)) pendingUsage.set(match.id, (held ?? 0) + 1);
      else if (distinctUnacknowledged() < USAGE_MAX_PENDING_KEYS) pendingUsage.set(match.id, 1);
      else notRecordedSinceFlush += 1;
      maybeStartFlush(options?.defer ?? configDefer);
      return caller;
    }
    void (async () => {
      try {
        await fetch(`${baseUrl}/api/v1/platform/service-keys/touch`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.relloApiKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ keyId: match.id }),
          signal: AbortSignal.timeout(5e3)
        });
      } catch (error) {
        console.warn(
          "[PlatformKeyValidator] Failed to record key touch:",
          error instanceof Error ? error.message : "unknown error"
        );
      }
    })();
    return caller;
  };
  return Object.assign(validatePlatformCaller, {
    reasonFor: (request) => nullReasons.get(request),
    flushUsage
  });
}
function callerHasPermission(caller, required) {
  if (caller.permissions.includes("*")) return true;
  return caller.permissions.includes(required);
}
var KEY_STORE_RETRY_AFTER_SECONDS = 60;
var NULL_REASON_MEANS = {
  "no-bearer": "token",
  "no-key-match": "token",
  "no-cache": "store",
  "auth-refused": "store",
  "stale-cap-exceeded": "store"
};
function storeReasonFor(validator, request) {
  const reasonFor = validator.reasonFor;
  if (typeof reasonFor !== "function") return void 0;
  let report;
  try {
    report = reasonFor.call(validator, request);
  } catch (err) {
    console.error(
      // The class name only, never the thrown text (DISCOVERED-API-CLIENT-PLATFORM-KEY-VALIDATOR-LOGS-RAW-THROWN-MESSAGES-261109).
      `[platform-key-validator] reasonFor threw on ${request.method} ${safePath(request)}; read as no reason:`,
      err instanceof Error ? err.name : "unknown error"
    );
    return void 0;
  }
  const reason = report?.reason;
  if (typeof reason !== "string" || !Object.prototype.hasOwnProperty.call(NULL_REASON_MEANS, reason)) return void 0;
  if (NULL_REASON_MEANS[reason] !== "store") return void 0;
  return report;
}
function keyStoreUnavailable(legacyCode) {
  return new Response(
    JSON.stringify({
      success: false,
      error: "The service key could not be checked right now. Retry later; the key was not refused.",
      code: "KEY_STORE_UNAVAILABLE",
      legacyCode
    }),
    {
      status: 503,
      headers: { "content-type": "application/json", "retry-after": String(KEY_STORE_RETRY_AFTER_SECONDS) }
    }
  );
}
function createServiceBearerGuard(config) {
  return async function requireServiceBearer(request, opts) {
    const authHeader = request.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonResponse(
        { success: false, error: "Missing Bearer token", code: "BEARER_MISSING" },
        401
      );
    }
    const validator = config.getValidator();
    if (!validator) {
      console.error(
        `[platform-key-validator] No validator for service Bearer on ${request.method} ${safePath(request)} (RELLO_API_URL or the Rello key unset?) \u2014 503 KEY_STORE_UNAVAILABLE`
      );
      return keyStoreUnavailable("BEARER_UNAVAILABLE");
    }
    let caller;
    try {
      caller = await validator(request);
    } catch (err) {
      const path = safePath(request);
      console.error(
        `[platform-key-validator] Validator threw while resolving service Bearer on ${request.method} ${path} \u2014 503 KEY_STORE_UNAVAILABLE:`,
        err
      );
      return keyStoreUnavailable("BEARER_VALIDATION_ERROR");
    }
    if (!caller) {
      const store = storeReasonFor(validator, request);
      if (store) {
        console.error(
          `[platform-key-validator] Key registry unreadable for service Bearer on ${request.method} ${safePath(request)} (reason=${store.reason}, status=${store.httpStatus ?? "none"}) \u2014 503 KEY_STORE_UNAVAILABLE`
        );
        return keyStoreUnavailable("BEARER_INVALID");
      }
      return jsonResponse(
        {
          success: false,
          error: "Invalid or expired Bearer token.",
          code: "BEARER_INVALID"
        },
        401
      );
    }
    if (!callerHasPermission(caller, opts.permission)) {
      const path = safePath(request);
      console.warn(
        `[platform-key-validator] Caller ${caller.appSource} (key ${caller.keyId}) lacks "${opts.permission}" on ${request.method} ${path}. Held permissions: ${caller.permissions.join(", ") || "(none)"}.`
      );
      return jsonResponse(
        {
          success: false,
          error: `Missing required permission: ${opts.permission}`,
          code: "PERMISSION_DENIED"
        },
        403
      );
    }
    return caller;
  };
}
function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}
function safePath(request) {
  try {
    return new URL(request.url).pathname;
  } catch {
    return "(unknown)";
  }
}

// src/rello-permission-selfcheck.ts
function toUpperSnake(raw) {
  return raw.toUpperCase().replace(/-/g, "_");
}
async function runRelloPermissionSelfCheck(config) {
  const baseUrl = config.relloApiUrl.replace(/\/+$/, "").replace(/\/api\/?$/, "");
  const url = `${baseUrl}/api/v1/platform/service-keys/self`;
  const timeoutMs = config.timeoutMs ?? 1e4;
  if (!config.relloApiKey) {
    return { ok: false, class: "invalid-key" };
  }
  let res;
  try {
    res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${config.relloApiKey}`,
        "Content-Type": "application/json"
      },
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return { ok: false, class: "rello-unreachable", status: "timeout" };
    }
    return { ok: false, class: "rello-unreachable", status: "network" };
  }
  if (!res.ok) {
    if (res.status === 401) {
      return { ok: false, class: "invalid-key" };
    }
    return { ok: false, class: "rello-unreachable", status: res.status };
  }
  let body;
  try {
    body = await res.json();
  } catch {
    return { ok: false, class: "rello-unreachable", status: res.status };
  }
  if (typeof body?.keyId !== "string" || typeof body?.appSource !== "string") {
    return { ok: false, class: "rello-unreachable", status: res.status };
  }
  const expected = toUpperSnake(config.ownAppSource);
  const actual = toUpperSnake(body.appSource);
  if (expected !== actual) {
    return { ok: false, class: "wrong-pair", expected, actual };
  }
  const returned = body.permissions ?? [];
  const hasWildcard = returned.includes("*");
  const missing = config.requiredPermissions.filter(
    (p) => !hasWildcard && !returned.includes(p)
  );
  if (missing.length > 0) {
    return { ok: false, class: "missing-permissions", keyId: body.keyId, missing: [...missing] };
  }
  return {
    ok: true,
    keyId: body.keyId,
    appSource: body.appSource,
    permissions: returned
  };
}
function createRelloPermissionSelfCheck(config) {
  return () => runRelloPermissionSelfCheck(config);
}

// src/types/property-autofill.ts
var PROPERTY_AUTOFILL_FIELD_KEYS = [
  "beds",
  "baths",
  "sqft",
  "yearBuilt",
  "lotSizeSqft",
  "propertyType",
  "estimatedValue",
  "lastSaleDate",
  "lastSalePrice"
];

// src/types/provisioning.ts
import { z as z5 } from "zod";
import { HUB_DOMAINS } from "@rello-platform/slugs";

// src/types/plan-trial.ts
import { z as z4 } from "zod";
var trialTime = z4.string().datetime({ offset: true });
var planTrialStateSchema = z4.object({
  planSlug: z4.string().min(1),
  startedAt: trialTime,
  endsAt: trialTime
});
var planTrialStartRequestSchema = z4.object({
  trialPlanSlug: z4.string().min(1).max(100).optional()
}).strict();
var planTrialStartResponseSchema = z4.object({
  trialId: z4.string().min(1),
  trialPlanSlug: z4.string().min(1),
  startedAt: trialTime,
  endsAt: trialTime,
  rev: z4.number().int().nonnegative()
});
var PLAN_TRIAL_START_ERROR_CODES = [
  "trial_already_used",
  "already_entitled",
  "not_gateway_tenant",
  "switch_in_progress",
  "switch_not_allowed",
  "unknown_trial_plan",
  "trial_plan_unknown",
  "invalid_body",
  "plan_trial_unavailable"
];
var planTrialStartErrorSchema = z4.object({
  error: z4.string().min(1),
  trial: planTrialStateSchema.extend({ status: z4.string() }).optional()
}).loose();

// src/types/provisioning.ts
var provisionedAgentSchema = z5.object({
  relloAgentId: z5.string(),
  email: z5.string().email(),
  firstName: z5.string(),
  lastName: z5.string(),
  slug: z5.string(),
  role: z5.string(),
  // "MLO" | "BROKER" | "AGENT" — kept as string for forward-compat
  // Rello omits an empty phone on the enable push (PFP Gateway A-195); other
  // senders still send null. Accept all three.
  phone: z5.string().nullable().optional(),
  // Optional profile fields — present when the agent has filled them in
  photoUrl: z5.string().optional(),
  bio: z5.string().optional(),
  title: z5.string().optional(),
  tagline: z5.string().optional(),
  brokerageName: z5.string().optional(),
  brokerageLogoUrl: z5.string().optional(),
  brokerageLicenseNumber: z5.string().optional(),
  licenseNumber: z5.string().optional(),
  licenseState: z5.string().optional(),
  nmlsNumber: z5.string().optional(),
  websiteUrl: z5.string().optional(),
  applicationUrl: z5.string().optional(),
  social: z5.unknown().optional(),
  // Tenant-owner MLO info — applied to ALL agents in the tenant-enable payload.
  // For solo MLOs this is the agent's own NMLS; for brokerages it's the owner's.
  mloName: z5.string().optional(),
  mloNmls: z5.string().optional(),
  // PTA-013 F-06: Milo profile + wizard answers per agent in tenant-enable payloads.
  // Present when agent has completed the Rello Start Wizard. Only sent in
  // tenant-enable (bulk) — per-agent provision carries these at the top level.
  agentProfile: z5.lazy(() => agentProfileSchema).optional(),
  wizardAnswers: z5.array(z5.lazy(() => wizardAnswerSchema)).optional(),
  // PFP Gateway G-6a-pre (spec §G-8 (a) [B8, K-178]; KA prompts 1105/1106).
  // Optional: absent means the sender did not say, never false.
  // hasLinkedUser — the Rello Agent has a linked User (Agent.userId set).
  //   Home Scout's page editor uses it to say a loan officer needs a Rello
  //   login before their page can own leads. A setup message, never a hold.
  hasLinkedUser: z5.boolean().optional(),
  // isTenantOwner — the agent's linked User holds an owner role. PathfinderPro
  //   uses it to pick the account's shared rate source at write time.
  isTenantOwner: z5.boolean().optional(),
  // PFP Gateway X2a (spec rev 10.30 §6 [D30]; KA prompts 1153/1155).
  // loginless — a D30 extra-signature loan officer: a Rello Agent that never has
  //   a login (Agent.loginless, CHECK-guarded to userId NULL). Rello always sends
  //   it, true or false; absent (an older Rello) is UNKNOWN, never "has a login".
  loginless: z5.boolean().optional()
});
var tenantEnablePayloadSchema = z5.object({
  action: z5.literal("enable"),
  relloTenantId: z5.string(),
  tenant: z5.object({
    name: z5.string(),
    slug: z5.string(),
    // Omitted on Rello's enable push when the tenant has no logo (A-195).
    logoUrl: z5.string().nullable().optional(),
    primaryColor: z5.string().nullable(),
    physicalAddress: z5.string().nullable(),
    applicationUrl: z5.string().nullable(),
    type: z5.string(),
    // Rello TenantType enum
    plan: z5.string(),
    // Rello Plan enum
    // PFP Gateway §4.2 (G-2): "pfp-gateway" for a tenant created by a PFP
    // gateway checkout; null for every other tenant. Sticky once set.
    billingOrigin: z5.string().nullable().optional(),
    // Home Insight HI-21 (spec RELLO-HOME-INSIGHT §9, X-34, L-2): the account's
    // hub domain, Rello `Tenant.hubDomain`, one of HUB_DOMAINS from
    // @rello-platform/slugs. Set once at Home Insight sign-up and never
    // cleared. Absent = an older Rello (unknown, never a default domain); a
    // value outside HUB_DOMAINS is refused. Before v2.49.0 this plain z.object
    // stripped the key, so it never left Rello.
    hubDomain: z5.enum(HUB_DOMAINS).optional()
  }),
  agents: z5.array(provisionedAgentSchema),
  // PFP Gateway §4.2 (G-2): the tenant's plan grants, from Rello's
  // TenantPlanGrantState. null when the tenant has no grant state. A receiver
  // applies it only when `rev` is newer than the one it holds.
  planGrants: z5.lazy(() => tenantPlanGrantsSchema).nullable().optional(),
  // PFP Gateway §4.2 / §4.3 [A-14] (G-2): the effective Check Your Rate record,
  // the same fields as `billing.addon_changed`. null when the tenant never
  // held it. A receiver applies it only when strictly newer (seq, else occurredAt).
  cyr: z5.lazy(() => tenantCyrStateSchema).nullable().optional(),
  // PFP Gateway G-EXTRAS (PKG-2): every add-on state record the tenant holds
  // (Check Your Rate, Refi Radar, ...), one per featureSlug, same shape as `cyr`.
  // Absent = an older Rello (unknown, never "no add-ons"); none held = [].
  addOns: z5.array(z5.lazy(() => tenantCyrStateSchema)).optional(),
  // HH-specific: initial credit grant for new tenants. Optional — only
  // sent when the spoke app has a credit system (currently only HH).
  // Spokes without credits ignore this field.
  creditAllocation: z5.object({
    initialBalance: z5.number().optional(),
    poolSize: z5.number().nullable().optional()
  }).optional()
});
var tenantPlanGrantsSchema = z5.object({
  /** Strictly increasing per tenant; Rello's TenantPlanGrantState.rev. */
  rev: z5.number().int().nonnegative(),
  grants: z5.array(z5.string()),
  // Null for a tenant with no plan (a cancelled tenant: grants [] and planSlug
  // null; KA ruling G-15). Still a required key.
  planSlug: z5.string().nullable(),
  // KA amendment 1109. plan_change = this grant set replaces another because of
  // a plan switch; absent = any other change. A plain string, never an enum, so
  // a later cause value never makes an older receiver refuse the push.
  cause: z5.string().optional(),
  // PFP Gateway G-10R-2t-A (v2.43.0): the tenant's Full PFP plan trial. null = no trial;
  // ABSENT = an older Rello that does not say (unknown). Never defaulted to null.
  trial: planTrialStateSchema.nullable().optional(),
  // UPGRADE-TO-RELLO (v2.45.0, ./plan-class.ts): "rello" | "app" today. A plain string like `cause`, so a
  // later class never refuses the push; compare with isPlanClass(). ABSENT = an older Rello (today's meaning).
  planClass: z5.string().min(1).optional()
});
var tenantCyrStateSchema = z5.object({
  /** The feature this record is for (a `FEATURE_SLUGS` value, e.g. "check-your-rate"); a plain string so an older slugs release still parses. */
  featureSlug: z5.string().min(1),
  status: z5.enum(["ACTIVE", "TRIALING", "PAST_DUE", "CANCELED"]),
  quantity: z5.number().int().nonnegative(),
  trialEndsAt: z5.string().nullable(),
  canceledAt: z5.string().nullable(),
  /** ISO with milliseconds. */
  occurredAt: z5.string(),
  /** Strictly increasing integer per (tenant, feature). */
  seq: z5.number().int().nonnegative(),
  /** Display only; never used to decide serving. */
  source: z5.enum(["addon", "plan", "both"]),
  /** plan_change = changed because of a plan switch; absent = any other change. A plain string, never an enum. */
  cause: z5.string().optional(),
  /**
   * v2.56.0 (CYR-alone Unit B R5, Platform KA 2835/2852): whose trial the record shows. "addon" = the Check Your Rate
   * add-on's own trial, "plan" = the plan's trial, null = no trial (Rello sends null unless status is TRIALING).
   * ABSENT = an older Rello that does not send it: unknown, never defaulted to null.
   */
  trialSource: z5.enum(["addon", "plan"]).nullable().optional(),
  /**
   * v2.57.0 (S-41 plan-trial reminder, Platform KA 2888, PFP Gateway ask 2026-12-04 18:55Z): what the buyer was shown
   * and accepted at checkout for the PLAN's free trial. Sent together, only while `trialSource` is "plan", and only
   * when Rello's checkout record of that enrollment holds them: all three present or all three absent. The reminder
   * states "[price] plus applicable tax per [interval]" from them.
   *   interval    = the billing interval the buyer picked: "month" | "year".
   *   amountCents = the price shown for that interval, minor units, an integer above zero.
   *   currency    = lowercase ISO 4217 ("usd" today); a plain string, so a later currency never refuses the record.
   * ABSENT = an older Rello, or a plan trial whose checkout record does not hold them: unknown, never defaulted. The
   * figures are the ones recorded at enrollment, so a later change to the plan's price does not change them.
   */
  interval: z5.enum(["month", "year"]).optional(),
  amountCents: z5.number().int().positive().optional(),
  currency: z5.string().min(1).optional()
});
var tenantDisablePayloadSchema = z5.object({
  action: z5.literal("disable"),
  relloTenantId: z5.string(),
  reason: z5.string().optional()
});
var tenantProvisioningPayloadSchema = z5.discriminatedUnion("action", [
  tenantEnablePayloadSchema,
  tenantDisablePayloadSchema
]);
var agentProfileSchema = z5.object({
  specialtySentence: z5.string().optional(),
  experienceStatement: z5.string().optional(),
  typicalClient: z5.unknown().optional(),
  areasServed: z5.unknown().optional(),
  designations: z5.unknown().optional(),
  emailTone: z5.string().optional(),
  soloOrTeam: z5.string().optional(),
  preferredContactMethod: z5.string().optional(),
  calendarLink: z5.string().optional(),
  aboutMeFacts: z5.unknown().optional(),
  avoidTopics: z5.unknown().optional(),
  emphasizeTopics: z5.unknown().optional(),
  sensitiveTopics: z5.unknown().optional(),
  introductionDraft: z5.string().optional(),
  signoffStyle: z5.string().optional(),
  successStorySeeds: z5.unknown().optional(),
  sendFrequency: z5.string().optional(),
  newsletterTemplateId: z5.string().optional(),
  brandColors: z5.unknown().optional(),
  leadSourceContext: z5.unknown().optional()
});
var wizardAnswerSchema = z5.object({
  questionId: z5.string(),
  question: z5.string(),
  answer: z5.unknown()
});
var agentProvisionPayloadSchema = z5.object({
  action: z5.enum(["add", "update", "remove"]),
  relloTenantId: z5.string(),
  agent: provisionedAgentSchema,
  agentProfile: agentProfileSchema.optional(),
  wizardAnswers: z5.array(wizardAnswerSchema).optional(),
  // PTA-013 F-05: Tenant physical address sent alongside per-agent sync.
  // CAN-SPAM compliance — spokes persist this on their local Tenant model.
  physicalAddress: z5.unknown().nullable().optional()
});
function parseTenantPayload(body) {
  const result = tenantProvisioningPayloadSchema.safeParse(body);
  if (result.success) {
    return { success: true, data: result.data };
  }
  const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
  return { success: false, error: `Payload validation failed: ${issues}` };
}
function parseAgentPayload(body) {
  const result = agentProvisionPayloadSchema.safeParse(body);
  if (result.success) {
    return { success: true, data: result.data };
  }
  const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
  return { success: false, error: `Payload validation failed: ${issues}` };
}

// src/types/roster.ts
import { z as z6 } from "zod";
var rosterIdField = (name2) => z6.string({ error: `${name2} is required and must be a string` }).trim().min(1, `${name2} is required`).max(128, `${name2} is too long`);
var rosterNameField = (name2) => z6.string({ error: `${name2} is required and must be a string` }).trim().min(1, `${name2} is required`).max(100, `${name2} is too long`);
var rosterEmailField = z6.string({ error: "email is required and must be a string" }).trim().toLowerCase().max(254, "email is too long").pipe(z6.email("email is not a valid address"));
var rosterRequestIdField = z6.string({ error: "requestId is required and must be a string" }).trim().min(8, "requestId must be 8 to 200 characters").max(200, "requestId must be 8 to 200 characters");
var loginlessAgentCreateRequestSchema = z6.object({
  tenantId: rosterIdField("tenantId"),
  actingRelloUserId: rosterIdField("actingRelloUserId"),
  firstName: rosterNameField("firstName"),
  lastName: rosterNameField("lastName"),
  email: rosterEmailField,
  requestId: rosterRequestIdField
}).strict();
var loginlessAgentRemoveRequestSchema = z6.object({ tenantId: rosterIdField("tenantId"), actingRelloUserId: rosterIdField("actingRelloUserId") }).strict();
var teamMemberCreateRequestSchema = z6.object({
  tenantId: rosterIdField("tenantId"),
  actingRelloUserId: rosterIdField("actingRelloUserId"),
  email: rosterEmailField,
  firstName: rosterNameField("firstName"),
  lastName: rosterNameField("lastName"),
  requestId: rosterRequestIdField
}).strict();
var teamMemberSignInLinkRequestSchema = z6.object({
  tenantId: rosterIdField("tenantId"),
  actingRelloUserId: rosterIdField("actingRelloUserId"),
  requestId: rosterRequestIdField
}).strict();
var teamMemberRemoveRequestSchema = z6.object({ tenantId: rosterIdField("tenantId"), actingRelloUserId: rosterIdField("actingRelloUserId") }).strict();
var teamLoginRosterQuerySchema = z6.object({ tenantId: rosterIdField("tenantId"), actingRelloUserId: rosterIdField("actingRelloUserId") }).strict();
var TEAM_LOGIN_ADD_ON_CATALOG_KEYS = ["pfp-extra-team-login", "pfp-extra-cyr-login"];
var ROSTER_ERROR_CODES = [
  "invalid_body",
  // 400
  "unauthorized",
  // 401: no, invalid, expired or revoked key
  "key_not_scoped",
  // 403: targetApp is not RELLO
  "missing_permission",
  // 403
  "unknown_app",
  // 403: the key's appSource matches no App
  "tenant_mismatch",
  // 403: a tenant-bound key named another tenant
  "app_not_enabled",
  // 403: the calling app is not enabled for the tenant
  "actor_not_owner",
  // 403: actingRelloUserId is not an active owner of the tenant
  "agent_not_found",
  // 404
  "member_not_found",
  // 404
  "cannot_remove_owner",
  // 409: an owner's login (yours included) is not removed through the roster (v2.35.0)
  "signature_quantity_needed",
  // 409: buy one more extra signature first
  "login_quantity_needed",
  // 409: buy one more extra login first
  "email_in_use",
  // 409: an agent of this tenant already has the email
  "already_member",
  // 409
  "email_registered_elsewhere",
  // 409
  "idempotency_key_reused",
  // 409: same requestId, different body
  "internal_error"
  // 500: nothing was saved; try again
];
var loginlessAgentCreateResponseSchema = z6.object({
  relloAgentId: z6.string().min(1),
  slug: z6.string().min(1),
  email: z6.string().min(1),
  replayed: z6.boolean()
});
var loginlessAgentRemoveResponseSchema = z6.object({
  relloAgentId: z6.string().min(1),
  status: z6.literal("INACTIVE"),
  alreadyInactive: z6.boolean()
});
var teamMemberCreateResponseSchema = z6.object({
  userId: z6.string().min(1),
  relloAgentId: z6.string().min(1),
  email: z6.string().min(1),
  signInEmail: z6.literal("queued"),
  replayed: z6.boolean()
});
var teamMemberSignInLinkResponseSchema = z6.object({
  userId: z6.string().min(1),
  signInEmail: z6.literal("queued"),
  replayed: z6.boolean()
});
var teamMemberRemoveResponseSchema = z6.object({
  userId: z6.string().min(1),
  isActive: z6.literal(false),
  alreadyInactive: z6.boolean()
});
var rosterCount = z6.number().int().nonnegative();
var teamLoginAddOnCatalogKeySchema = z6.enum(TEAM_LOGIN_ADD_ON_CATALOG_KEYS);
var teamLoginRosterMemberSchema = z6.object({
  userId: z6.string().min(1),
  relloAgentId: z6.string().min(1).nullable(),
  email: z6.string(),
  firstName: z6.string(),
  lastName: z6.string(),
  role: z6.string(),
  isOwner: z6.boolean()
});
var teamLoginRosterResponseSchema = z6.object({
  included: rosterCount.nullable(),
  purchased: rosterCount,
  capacity: rosterCount.nullable(),
  members: rosterCount,
  overBy: rosterCount,
  addOnCatalogKey: teamLoginAddOnCatalogKeySchema.nullable(),
  people: z6.array(teamLoginRosterMemberSchema)
}).refine((r) => r.included === null === (r.capacity === null), {
  message: "included and capacity are null together"
});
var rosterErrorSchema = z6.object({
  code: z6.string().min(1),
  /** For a person. */
  error: z6.string()
}).loose();
function isRosterErrorCode(code) {
  return typeof code === "string" && ROSTER_ERROR_CODES.includes(code);
}
var signatureQuantityNeededSchema = z6.object({
  code: z6.literal("signature_quantity_needed"),
  error: z6.string(),
  purchased: rosterCount,
  extras: rosterCount,
  addOnCatalogKey: z6.literal("pfp-extra-signature")
});
var alreadyMemberSchema = z6.object({
  code: z6.literal("already_member"),
  error: z6.string(),
  userId: z6.string().min(1),
  isActive: z6.boolean()
});
var loginQuantityNeededSchema = z6.object({
  code: z6.literal("login_quantity_needed"),
  error: z6.string(),
  included: rosterCount,
  purchased: rosterCount,
  members: rosterCount,
  addOnCatalogKey: teamLoginAddOnCatalogKeySchema.nullable()
});

// src/types/sms-setup.ts
import { z as z7 } from "zod";
var smsSetupId = z7.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
var smsSetupSlug = z7.string().min(1).max(64).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
var smsSetupTime = z7.iso.datetime({ offset: true });
var smsSetupRev = z7.number().int().min(1);
var quoteVersion = z7.number().int().min(1);
var setupChargeRequest = z7.strictObject({
  tenantId: smsSetupId,
  relloAgentId: smsSetupId,
  feeSlug: smsSetupSlug,
  quoteVersion
});
var setupChargeStatus = z7.enum(["pending", "paid", "failed", "unknown", "manual", "refunded", "voided"]);
var setupChargeEnvelope = z7.strictObject({
  tenantId: smsSetupId,
  relloAgentId: smsSetupId,
  feeSlug: smsSetupSlug,
  status: setupChargeStatus,
  /** true only when a PAID row is asked again. */
  alreadyPaid: z7.boolean().optional(),
  /** failed: Stripe's decline message (never card data); manual: the reason in words. */
  message: z7.string().max(500).optional(),
  chargeId: z7.string().nullable(),
  rev: smsSetupRev,
  /** Display only; order by `rev`. */
  occurredAt: smsSetupTime
});
var chargeConflict = z7.strictObject({
  error: z7.enum(["registration_rejected", "refund_in_progress", "business_suspended", "business_suspension_final"]),
  envelope: setupChargeEnvelope.nullable()
});
var FEE_QUOTE_INCLUDES = ["usage_terms", "company_setup"];
var smsSetupFeeInclude = z7.enum([
  "usage_terms",
  "company_setup",
  "usage_terms,company_setup",
  "company_setup,usage_terms"
]);
var feeSlugQuery = z7.strictObject({
  feeSlug: smsSetupSlug,
  /**
   * v2.58.0 (Platform KA 2891): `include=usage_terms` asks for Rate Check by text's monthly terms beside the quote (the
   * answer is then `rateCheckTextFeeQuote`). Opt-in because PFP parses the plain 200 with the strict `oneTimeFeeQuote`:
   * an extra key it did not ask for would make that read unusable. A Rello older than v2.58.0 refuses the key with
   * 400 invalid_field (field "include"); the caller then asks again without it.
   *
   * Platform KA 2914 (CYR Team): `include=company_setup` asks whether the officer's company pays the setup (the answer
   * carries `companySetup`), alone or beside the terms (`include=usage_terms,company_setup`); any include answer
   * parses with `setupFeeQuoteWithIncludes`. Opt-in for the same reason. A Rello that predates it refuses the value
   * with 400 invalid_field (field "include"); the caller then asks again without it (or with `usage_terms` alone).
   */
  include: smsSetupFeeInclude.optional()
});
function feeQuoteIncludes(include, part) {
  return include !== void 0 && include.split(",").includes(part);
}
function feeQuoteIncludeParam(parts) {
  const wanted = FEE_QUOTE_INCLUDES.filter((p) => parts.includes(p));
  return wanted.length === 0 ? void 0 : smsSetupFeeInclude.parse(wanted.join(","));
}
var oneTimeFeeQuote = z7.strictObject({
  feeSlug: smsSetupSlug,
  label: z7.string().min(1).max(120),
  amountCents: z7.number().int().positive(),
  currency: z7.string().regex(/^[a-z]{3}$/),
  isActive: z7.boolean(),
  quoteVersion
});
var rateCheckTextFeeQuote = oneTimeFeeQuote.extend({
  freeAllowance: z7.number().int().positive().optional(),
  overagePriceCents: z7.number().int().positive().nullable().optional()
});
var companySetupFeeFact = z7.strictObject({ companyPays: z7.boolean() });
var setupFeeQuoteWithIncludes = rateCheckTextFeeQuote.extend({
  companySetup: companySetupFeeFact.optional()
});
var feeChangedConflict = z7.strictObject({ error: z7.literal("fee_changed"), quote: oneTimeFeeQuote });
var feeNotFound = z7.strictObject({ error: z7.literal("fee_not_found") });
var internalError = z7.strictObject({ error: z7.string().min(1), requestId: z7.string().min(1) });
var smsSetupE164Us = z7.string().regex(/^\+1[2-9]\d{9}$/, "Use a US number like +18015550101");
var smsSetupEmail = z7.email().max(254);
var smsSetupAddress = z7.strictObject({
  street: z7.string().min(1).max(100),
  street2: z7.string().max(100).optional(),
  city: z7.string().min(1).max(60),
  region: z7.string().regex(/^[A-Z]{2}$/, "Use the 2-letter state"),
  postalCode: z7.string().regex(/^\d{5}(-\d{4})?$/),
  country: z7.literal("US")
});
var businessType = z7.enum([
  "Co-operative",
  "Corporation",
  "Limited Liability Corporation",
  "Non-profit Corporation",
  "Partnership"
]);
var businessIndustry = z7.enum([
  "AGRICULTURE",
  "AUTOMOTIVE",
  "BANKING",
  "CONSTRUCTION",
  "CONSUMER",
  "EDUCATION",
  "ELECTRONICS",
  "ENGINEERING",
  "ENERGY",
  "FAST_MOVING_CONSUMER_GOODS",
  "FINANCIAL",
  "FINTECH",
  "FOOD_AND_BEVERAGE",
  "GOVERNMENT",
  "HEALTHCARE",
  "HOSPITALITY",
  "INSURANCE",
  "JEWELRY",
  "LEGAL",
  "MANUFACTURING",
  "MEDIA",
  "NOT_FOR_PROFIT",
  "OIL_AND_GAS",
  "ONLINE",
  "PROFESSIONAL_SERVICES",
  "RAW_MATERIALS",
  "REAL_ESTATE",
  "RELIGION",
  "RETAIL",
  "TECHNOLOGY",
  "TELECOMMUNICATIONS",
  "TRANSPORTATION",
  "TRAVEL"
]);
var smsSetupBusiness = z7.strictObject({
  /** Exactly as on the IRS CP 575. */
  legalName: z7.string().min(2).max(255),
  businessType,
  industry: businessIndustry,
  ein: z7.string().regex(/^\d{2}-\d{7}$/, "EIN must look like 12-3456789"),
  websiteUrl: z7.url().max(255).refine((u) => u.startsWith("https://"), "The website must start with https://"),
  companyType: z7.enum(["private", "public", "non-profit"]),
  stockExchange: z7.string().min(1).max(20).optional(),
  stockTicker: z7.string().min(1).max(10).optional(),
  brandContactEmail: smsSetupEmail.optional(),
  address: smsSetupAddress
});
var smsSetupAuthorizedRep = z7.strictObject({
  firstName: z7.string().min(1).max(50),
  lastName: z7.string().min(1).max(50),
  businessTitle: z7.string().min(1).max(60),
  jobPosition: z7.enum(["Director", "GM", "VP", "CEO", "CFO", "General Counsel", "Other"]),
  phone: smsSetupE164Us,
  email: smsSetupEmail
});
var smsSetupSoleProprietor = z7.strictObject({
  firstName: z7.string().min(1).max(50),
  lastName: z7.string().min(1).max(50),
  brandName: z7.string().min(2).max(255),
  email: smsSetupEmail,
  phone: smsSetupE164Us,
  /** Receives Twilio's YES text; can't be a Twilio/CPaaS number; ≤ 3 uses across TCR. */
  mobilePhone: smsSetupE164Us,
  address: smsSetupAddress
});
var smsRegistrationRequest = z7.strictObject({
  tenantId: smsSetupId,
  relloAgentId: smsSetupId,
  brandType: z7.enum(["STANDARD", "SOLE_PROPRIETOR"]),
  business: smsSetupBusiness.optional(),
  authorizedRep: smsSetupAuthorizedRep.optional(),
  soleProprietor: smsSetupSoleProprietor.optional()
}).superRefine((b, ctx) => {
  const issue = (path, message) => ctx.addIssue({ code: "custom", path, message });
  if (b.brandType === "STANDARD") {
    if (b.business && !b.authorizedRep) issue(["authorizedRep"], "An authorized representative is required with the business details");
    if (b.authorizedRep && !b.business) issue(["business"], "Business details are required with an authorized representative");
    if (b.soleProprietor) issue(["soleProprietor"], "Send either the EIN details or the sole-proprietor details, not both");
    if (b.business?.companyType === "public" && !(b.business.stockExchange && b.business.stockTicker && b.business.brandContactEmail))
      issue(["business", "stockExchange"], "A public company needs its stock exchange, ticker and a brand contact email");
  } else {
    if (b.business?.businessType === "Limited Liability Corporation") issue(["brandType"], "An LLC must register with its EIN.");
    if (b.business || b.authorizedRep) issue(["business"], "Send either the EIN details or the sole-proprietor details, not both");
    if (!b.soleProprietor) issue(["soleProprietor"], "Sole-proprietor details are required");
  }
});
var smsOtpRequest = z7.strictObject({ tenantId: smsSetupId, relloAgentId: smsSetupId });
var smsRegistrationStatus = z7.enum([
  "details_received",
  "payment_pending",
  "submitted",
  "brand_pending",
  "brand_approved",
  "otp_pending",
  "campaign_pending",
  "number_pending",
  "live",
  "action_needed",
  "suspended",
  "rejected",
  "refunded"
]);
var smsRegistrationEnvelope = z7.strictObject({
  tenantId: smsSetupId,
  relloAgentId: smsSetupId,
  brandType: z7.enum(["STANDARD", "SOLE_PROPRIETOR"]),
  status: smsRegistrationStatus,
  /** Twilio's code + text, sanitized. */
  reason: z7.string().max(1e3).nullable(),
  fieldsToFix: z7.array(z7.string()).nullable(),
  /** STANDARD: 3 − the BUSINESS's used count (shared by the team); SOLE_PROPRIETOR: null. */
  remainingFreeUpdates: z7.number().int().min(0).max(3).nullable(),
  /** Only when `live`. */
  phoneNumber: z7.string().regex(/^\+1\d{10}$/).nullable(),
  /** Only for SOLE_PROPRIETOR. Expires 24 h after; a new code is available 60 s after. */
  otpSentAt: smsSetupTime.nullable(),
  rev: smsSetupRev,
  occurredAt: smsSetupTime
});
var registrationConflict = z7.strictObject({
  error: z7.enum(["business_rejected", "business_suspended", "business_suspension_final", "in_review", "no_free_updates", "not_otp_pending"]),
  envelope: smsRegistrationEnvelope.nullable()
});
var setupChargeChangedEvent = z7.strictObject({
  id: z7.uuid(),
  type: z7.literal("billing.setup_charge_changed"),
  tenantId: smsSetupId,
  occurredAt: smsSetupTime,
  data: setupChargeEnvelope
});
var smsRegistrationChangedEvent = z7.strictObject({
  id: z7.uuid(),
  type: z7.literal("sms.registration_changed"),
  tenantId: smsSetupId,
  occurredAt: smsSetupTime,
  data: smsRegistrationEnvelope
});

// src/types/rate-check-events.ts
import { z as z8 } from "zod";
var rateCheckEvtId = z8.string().min(1);
var rateCheckEvtTime = z8.iso.datetime({ offset: true });
var rateCheckEvtPhone = z8.string().regex(/^\+[1-9]\d{7,14}$/);
var rateCheckMonth = z8.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
var rateCheckEvtRev = z8.number().int().min(1);
var rateCheckEvtCount = z8.number().int().min(0);
var rateCheckTaskState = z8.enum(["OPEN", "ACKNOWLEDGED", "WAITING_ON_AGENT", "ANSWERED", "CLOSED"]);
var rateCheckSessionState = z8.enum(["AWAITING_INPUTS", "HANDED_OFF", "CLOSED", "TRIAGE"]);
var rateCheckReason = z8.enum(["complete_request", "review", "clarification_fallback"]);
var rateCheckPricingOutcome = z8.enum(["priced", "unpriced", "stale", "no_lender", "not_licensed", "unknown"]);
var rateCheckOccupancy = z8.enum(["primary", "second_home", "investment"]);
var rateCheckProperty = z8.enum(["single_family", "condo", "townhome", "manufactured", "multi_unit"]);
var rateCheckScenario = z8.strictObject({
  priceDollars: z8.number().int().min(0).nullable(),
  loanDollars: z8.number().int().min(0).nullable(),
  downDollars: z8.number().int().min(0).nullable(),
  downPercent: z8.number().min(0).nullable(),
  ltvPercent: z8.number().min(0).nullable(),
  creditScore: z8.number().int().min(0).nullable(),
  creditReported: z8.string().nullable(),
  zip: z8.string().nullable(),
  occupancy: rateCheckOccupancy.nullable(),
  property: rateCheckProperty.nullable(),
  termYears: z8.number().int().min(0).nullable(),
  assumed: z8.array(z8.string()),
  derived: z8.array(z8.string())
});
var rateCheckThreadKind = z8.enum(["agent_text", "agent_reply", "mlo_alert", "mlo_relay", "mlo_note"]);
var rateCheckThreadItem = z8.strictObject({
  direction: z8.enum(["in", "out"]),
  kind: rateCheckThreadKind,
  body: z8.string(),
  at: rateCheckEvtTime
});
var RATE_CHECK_THREAD_MAX = 30;
var rateCheckSnapshot = z8.strictObject({
  tenantId: rateCheckEvtId,
  /** Rello ProfessionalRateSession.id; PFP's key with the tenant. */
  sessionId: rateCheckEvtId,
  /** Rello ProfessionalWorkItem.id; the id the M-2 action routes take. */
  workItemId: rateCheckEvtId,
  /** Shows as `R<code>`; null only on a task from before codes existed. */
  code: z8.number().int().min(0).nullable(),
  /** The officer's Rello User id (the task's owner). */
  relloUserId: rateCheckEvtId,
  /** The officer's Rello Agent id; null only when Rello can't resolve one. */
  relloAgentId: rateCheckEvtId.nullable(),
  receivingNumber: rateCheckEvtPhone,
  agentNumber: rateCheckEvtPhone,
  /** Exactly one Rello RealtorProspect in this tenant matches the number; else null (PFP shows the phone). */
  agentName: z8.string().nullable(),
  taskState: rateCheckTaskState,
  sessionState: rateCheckSessionState,
  reason: rateCheckReason,
  agentQuestion: z8.string(),
  scenario: rateCheckScenario.nullable(),
  /** null = not priced yet. */
  pricingOutcome: rateCheckPricingOutcome.nullable(),
  quoteUrl: z8.string().nullable(),
  /** Percent. Null until Home Scout returns it (M-2). */
  rate: z8.number().min(0).nullable(),
  /** Percent. Null until Home Scout returns it (M-2). */
  apr: z8.number().min(0).nullable(),
  thread: z8.array(rateCheckThreadItem).max(RATE_CHECK_THREAD_MAX),
  handedOffAt: rateCheckEvtTime,
  answeredAt: rateCheckEvtTime.nullable(),
  closedAt: rateCheckEvtTime.nullable(),
  receivedAt: rateCheckEvtTime,
  /** The usage month this rate check counts in (§2). One rate check counts once, in one month, forever. */
  countedMonth: rateCheckMonth,
  rev: rateCheckEvtRev,
  /** Display only; order by `rev`. */
  occurredAt: rateCheckEvtTime
});
function rateCheckEvtSameTenant(event, ctx) {
  if (event.tenantId !== event.data.tenantId) {
    ctx.addIssue({
      code: "custom",
      path: ["data", "tenantId"],
      message: "envelope tenantId and data.tenantId differ: the event names two tenants"
    });
  }
}
var rateCheckChangedEvent = z8.strictObject({
  id: z8.uuid(),
  type: z8.literal("rate_check.changed"),
  tenantId: rateCheckEvtId,
  occurredAt: rateCheckEvtTime,
  data: rateCheckSnapshot
}).superRefine(rateCheckEvtSameTenant);
var rateCheckChargeStatus = z8.enum(["scheduled", "pending", "paid", "payment_needed", "manual", "unknown"]);
var rateCheckUsageCharge = z8.strictObject({
  status: rateCheckChargeStatus,
  extraCount: rateCheckEvtCount,
  amountCents: rateCheckEvtCount,
  message: z8.string().nullable(),
  chargedAt: rateCheckEvtTime.nullable()
});
var rateCheckUsageSnapshot = z8.strictObject({
  tenantId: rateCheckEvtId,
  relloUserId: rateCheckEvtId,
  relloAgentId: rateCheckEvtId.nullable(),
  month: rateCheckMonth,
  count: rateCheckEvtCount,
  /** 100 today. Sent so PFP never hardcodes it. */
  freeAllowance: rateCheckEvtCount,
  /** max(0, count − freeAllowance). */
  extraCount: rateCheckEvtCount,
  /** The live Platform Admin fee row `rate-check-text-overage`; null when it is missing or inactive. */
  overagePriceCents: rateCheckEvtCount.nullable(),
  /** "usd" (the sender's duty, §7; not checked here, an empty string included). */
  currency: z8.string(),
  /** null until the month closes with extras. */
  charge: rateCheckUsageCharge.nullable(),
  rev: rateCheckEvtRev,
  /** Display only; order by `rev`. */
  occurredAt: rateCheckEvtTime
});
var rateCheckUsageChangedEvent = z8.strictObject({
  id: z8.uuid(),
  type: z8.literal("rate_check.usage_changed"),
  tenantId: rateCheckEvtId,
  occurredAt: rateCheckEvtTime,
  data: rateCheckUsageSnapshot
}).superRefine(rateCheckEvtSameTenant);

// src/types/v1-billing-reads.ts
import { z as z9 } from "zod";
var V1_TENANT_MATCH_ERRORS = Object.freeze({
  /** A tenant-scoped key sent an X-Tenant-Id naming another tenant. Nothing was read for either. */
  tenantHeaderMismatch: "Forbidden \u2014 tenant header does not match credential",
  /** The key's app is not one these routes serve (pathfinder-pro today). */
  callerAppNotAllowed: "Forbidden \u2014 caller app not allowed"
});
function appNotEnabledForTenantError(appSlug) {
  return `Forbidden \u2014 app '${appSlug}' is not enabled for tenant`;
}
var v1TenantMatchErrorSchema = z9.object({ error: z9.string().min(1) });
var planGrantsReadResponseSchema = z9.object({
  rev: z9.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  grants: z9.array(z9.string().min(1)),
  planSlug: z9.string().min(1),
  cyr: tenantCyrStateSchema.nullable(),
  /** v2.43.0 (G-10R-2t-A): the Full PFP plan trial. null = none; ABSENT = an older Rello (unknown); never defaulted to null. */
  trial: planTrialStateSchema.nullable().optional(),
  /** v2.45.0 (UPGRADE-TO-RELLO, ./plan-class.ts): "rello" | "app" today; a plain string, compare with isPlanClass(). ABSENT = an older Rello. */
  planClass: z9.string().min(1).optional()
});
var PLAN_GRANTS_READ_ERROR_CODES = ["no_plan_grants", "plan_grants_unavailable"];
var planGrantsReadErrorSchema = z9.object({ error: z9.enum(PLAN_GRANTS_READ_ERROR_CODES) });
var addOnUnitPriceSchema = z9.object({
  monthly: z9.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
  yearly: z9.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable()
});
var addOnOneTimePriceSchema = z9.object({
  monthly: z9.null(),
  yearly: z9.null(),
  once: z9.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable()
});
var TENANT_ADD_ON_STATUSES = ["ACTIVE", "TRIALING", "PAST_DUE", "CANCELED", "INCOMPLETE"];
var v1AddOnTenantSubscriptionSchema = z9.object({
  status: z9.string().min(1),
  quantity: z9.number().int().nonnegative(),
  requestedQuantity: z9.number().int().nonnegative().nullable(),
  quantityRev: z9.string().regex(/^\d{1,19}$/).nullable(),
  trialEndsAt: z9.string().datetime({ offset: true }).nullable()
});
var v1AddOnReadFields = {
  id: z9.string().min(1),
  appSlug: z9.string().min(1),
  name: z9.string().min(1),
  /**
   * The row's stable catalog key (PFP Gateway U6; Platform KA prompt 1697):
   * Rello's addOnCatalogKeyOf(metadata) — metadata.catalogKey, else
   * metadata.featureSlug, trimmed. Match on this, never on `name`: a rename in
   * Platform Admin keeps the key.
   *   string — the key; null — Rello answered and the row has none (never "");
   *   absent — a Rello that predates the field. Absent is NOT "no key".
   */
  key: z9.string().min(1).nullable().optional(),
  isActive: z9.boolean(),
  tenantAddOn: v1AddOnTenantSubscriptionSchema.nullable()
};
var v1AddOnReadSchema = z9.discriminatedUnion("type", [
  z9.object({ ...v1AddOnReadFields, type: z9.literal("RECURRING"), price: addOnUnitPriceSchema }),
  z9.object({ ...v1AddOnReadFields, type: z9.literal("ONE_TIME"), price: addOnOneTimePriceSchema })
]);
var v1AddOnsReadResponseSchema = z9.object({ addOns: z9.array(v1AddOnReadSchema) });
var ADD_ONS_READ_ERROR_CODES = ["add_ons_unavailable"];
var addOnsReadErrorSchema = z9.object({ error: z9.enum(ADD_ONS_READ_ERROR_CODES) });
var ADD_ON_START_IDEMPOTENCY_HEADER = "X-Idempotency-Key";
var addOnStartCardReturnSchema = z9.object({
  successUrl: z9.string().url().max(2048),
  cancelUrl: z9.string().url().max(2048)
}).strict();
var addOnStartRequestSchema = z9.object({
  addOnId: z9.string().min(1),
  quantity: z9.number().int().positive().optional(),
  trial: z9.boolean().optional(),
  quantityRev: z9.union([z9.number().int().nonnegative(), z9.string().regex(/^\d{1,18}$/)]).optional(),
  cardReturn: addOnStartCardReturnSchema.optional()
}).strict();
var addOnStartResponseSchema = z9.object({
  success: z9.literal(true),
  data: z9.object({
    tenantAddOnId: z9.string().min(1),
    status: z9.string().min(1),
    trialEndsAt: z9.string().datetime({ offset: true }).nullable().optional()
  })
});
var ADD_ON_START_REQUIRES_PAYMENT_METHOD = "REQUIRES_PAYMENT_METHOD";
var addOnStartRequiresPaymentMethodSchema = z9.object({
  success: z9.literal(true),
  data: z9.object({
    status: z9.literal(ADD_ON_START_REQUIRES_PAYMENT_METHOD),
    checkoutUrl: z9.string().url(),
    checkoutSessionId: z9.string().min(1),
    expiresAt: z9.string().datetime({ offset: true })
  })
});
var addOnStartResultSchema = z9.union([addOnStartRequiresPaymentMethodSchema, addOnStartResponseSchema]);
var addOnStartErrorSchema = z9.object({
  success: z9.literal(false),
  error: z9.string().min(1),
  code: z9.string().min(1).optional()
}).loose();
var ADD_ON_START_ERROR_CODES = [
  "not_a_check_your_rate_addon",
  "payment_method_required",
  "tenant_not_found",
  "addon_already_active",
  "addon_state_unknown",
  "already_entitled",
  "engine_required",
  "trial_already_used",
  "addon_price_not_configured",
  "stripe_failed",
  "card_return_url_refused"
];

// src/types/plan-class.ts
var PLAN_CLASSES = ["rello", "app"];
var KNOWN = new Set(PLAN_CLASSES);
function isPlanClass(value) {
  return KNOWN.has(value);
}

// src/types/embed-token.ts
import { z as z10 } from "zod";
var embedTokenId = z10.string().min(1);
var embedTokenTime = z10.iso.datetime({ offset: true });
var EMBED_SURFACES = ["identity", "rate-widget"];
var EMBED_TOKEN_SCOPES = ["hs:identity-editor", "hs:rate-widget"];
var EMBED_SURFACE_SCOPE = Object.freeze({
  identity: "hs:identity-editor",
  "rate-widget": "hs:rate-widget"
});
var EMBED_TOKEN_AUDIENCE = "home-scout";
var EMBED_TOKEN_PREFIX = "rpe_";
var embedTokenScope = z10.enum(EMBED_TOKEN_SCOPES);
var embedTokenMintRequestSchema = z10.object({
  agentId: embedTokenId,
  surface: z10.enum(EMBED_SURFACES)
}).strict();
var embedTokenMintResponseSchema = z10.object({
  token: z10.string().startsWith(EMBED_TOKEN_PREFIX).min(EMBED_TOKEN_PREFIX.length + 1),
  /** ISO-8601. */
  expiresAt: embedTokenTime,
  audience: z10.literal(EMBED_TOKEN_AUDIENCE),
  scope: embedTokenScope,
  tenantId: embedTokenId,
  agentId: embedTokenId
}).strict();
var embedTokenVerifyRequestSchema = z10.object({
  token: z10.string().min(1)
}).strict();
var EMBED_TOKEN_INVALID_REASONS = ["expired", "revoked", "unknown_token"];
var embedTokenVerifyValidSchema = z10.object({
  valid: z10.literal(true),
  tenantId: embedTokenId,
  agentId: embedTokenId,
  scope: embedTokenScope,
  /** ISO-8601. */
  expiresAt: embedTokenTime
}).strict();
var embedTokenVerifyInvalidSchema = z10.object({
  valid: z10.literal(false),
  reason: z10.enum(EMBED_TOKEN_INVALID_REASONS)
}).strict();
var embedTokenVerifyResponseSchema = z10.discriminatedUnion("valid", [
  embedTokenVerifyValidSchema,
  embedTokenVerifyInvalidSchema
]);
var tenantAppAccessResponseSchema = z10.object({
  tenantId: embedTokenId,
  servable: z10.boolean()
}).strict();
var EMBED_TOKEN_ERRORS = Object.freeze({
  UNKNOWN_FIELD: "UNKNOWN_FIELD",
  INVALID_BODY: "invalid_body",
  AGENT_NOT_IN_TENANT: "agent_not_in_tenant",
  AGENT_INACTIVE: "agent_inactive",
  HOME_SCOUT_NOT_ENABLED: "home_scout_not_enabled",
  TENANT_NOT_SERVABLE: "tenant_not_servable",
  EMBED_TOKEN_UNAVAILABLE: "embed_token_unavailable",
  TENANT_APP_ACCESS_UNAVAILABLE: "tenant_app_access_unavailable"
});
var EMBED_TOKEN_ERROR_STATUS = Object.freeze({
  UNKNOWN_FIELD: 400,
  invalid_body: 400,
  agent_not_in_tenant: 404,
  agent_inactive: 409,
  home_scout_not_enabled: 409,
  tenant_not_servable: 409,
  embed_token_unavailable: 503,
  tenant_app_access_unavailable: 503
});
var EMBED_TOKEN_REFRESH_MESSAGE = "pfp-embed:token-refresh";
var EMBED_TOKEN_MESSAGE = "pfp-embed:token";
var EMBED_SESSION_EXPIRED_MESSAGE = "pfp-embed:session-expired";

// src/types/public-checkout.ts
import { z as z11 } from "zod";
var PUBLIC_CHECKOUT_ADDON_KEYS = ["check-your-rate", "pfp-extra-signature", "refi-radar"];
var PUBLIC_CHECKOUT_ADDON_MAX_QUANTITY = 100;
var PUBLIC_CHECKOUT_CYR_QUANTITY = 1;
var PUBLIC_CHECKOUT_REFI_RADAR_QUANTITY = 1;
var PUBLIC_CHECKOUT_ADDON_ERROR_CODES = [
  "addon_not_offered",
  "addon_included_in_plan",
  "addon_quantity_out_of_range",
  "addon_price_not_configured",
  "addon_duplicate",
  "idempotency_key_reused",
  "addon_already_active",
  "officer_count_not_offered",
  "officer_count_out_of_range"
];
var PUBLIC_CHECKOUT_ADDON_ERROR_STATUS = {
  addon_not_offered: 400,
  addon_included_in_plan: 400,
  addon_quantity_out_of_range: 400,
  addon_price_not_configured: 409,
  addon_duplicate: 400,
  idempotency_key_reused: 409,
  addon_already_active: 409,
  officer_count_not_offered: 400,
  officer_count_out_of_range: 400
};
var publicCheckoutAddOnSchema = z11.object({
  catalogKey: z11.enum(PUBLIC_CHECKOUT_ADDON_KEYS),
  quantity: z11.number().int().min(1).max(PUBLIC_CHECKOUT_ADDON_MAX_QUANTITY)
}).strict();
var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
var BROWSER_BINDING_RE = /^[0-9a-f]{64}$/;
var CODE_PARAM = "publicCheckoutCode";
var publicCheckoutRequestSchema = z11.object({
  appSlug: z11.string(),
  planSlug: z11.string().refine((s) => s.trim().length > 0, { message: "planSlug must not be blank" }),
  billingCycle: z11.enum(["MONTHLY", "ANNUAL"]),
  customer: z11.object({
    email: z11.string().refine((s) => s.trim().length > 0 && EMAIL_RE.test(s), { message: "customer.email must be a valid email" }),
    name: z11.string().optional().catch(void 0)
  }),
  idempotencyKey: z11.string().min(8).max(128),
  browserBinding: z11.string().regex(BROWSER_BINDING_RE).optional(),
  // Passed through whatever its shape (never a refusal), exactly as Rello's hand parser read it: Rello takes
  // `metadata ?? {}` and enumerates it, so an object's string values go on as caller_<key>, an array or a string
  // enumerates into caller_<index>, and anything else adds nothing (GD-4000, KA 2543).
  metadata: z11.unknown().optional(),
  homeownerTier: z11.unknown().optional(),
  addOns: z11.array(publicCheckoutAddOnSchema).max(PUBLIC_CHECKOUT_ADDON_KEYS.length).optional(),
  /**
   * Platform KA 2914 (CYR Team, the company pays every officer's texting setup): how many loan officers the buyer is
   * signing up, the buyer included. Optional: absent is today's request exactly (the plan line only, no prepaid
   * setups). Rello derives every line from it (the extra logins past the plan's own and one texting setup per
   * officer); the request never carries a price or a line. Accepted only on a plan where the company pays the setup
   * (else 400 `officer_count_not_offered`); the upper bound is Rello's (400 `officer_count_out_of_range`). Rello
   * hashes it with the rest of the body, so the same `idempotencyKey` with another count is 409
   * `idempotency_key_reused`.
   */
  officerCount: z11.number().int().min(1).optional()
}).superRefine((body, ctx) => {
  const seen = /* @__PURE__ */ new Set();
  (body.addOns ?? []).forEach((line, i) => {
    if (seen.has(line.catalogKey)) {
      ctx.addIssue({
        code: "custom",
        path: ["addOns", i, "catalogKey"],
        message: `${line.catalogKey} is listed twice`,
        params: { [CODE_PARAM]: "addon_duplicate" }
      });
    }
    seen.add(line.catalogKey);
    if (line.catalogKey === "check-your-rate" && line.quantity !== PUBLIC_CHECKOUT_CYR_QUANTITY) {
      ctx.addIssue({
        code: "custom",
        path: ["addOns", i, "quantity"],
        message: `check-your-rate is bought one page at a time at signup (quantity ${PUBLIC_CHECKOUT_CYR_QUANTITY})`,
        params: { [CODE_PARAM]: "addon_quantity_out_of_range" }
      });
    }
    if (line.catalogKey === "refi-radar" && line.quantity !== PUBLIC_CHECKOUT_REFI_RADAR_QUANTITY) {
      ctx.addIssue({
        code: "custom",
        path: ["addOns", i, "quantity"],
        message: `refi-radar is one per account (quantity ${PUBLIC_CHECKOUT_REFI_RADAR_QUANTITY})`,
        params: { [CODE_PARAM]: "addon_quantity_out_of_range" }
      });
    }
  });
});
function publicCheckoutAddOnIssueCode(issue) {
  if (issue.path[0] !== "addOns") return null;
  const named = issue.params?.[CODE_PARAM];
  if (typeof named === "string" && PUBLIC_CHECKOUT_ADDON_ERROR_CODES.includes(named)) {
    return named;
  }
  if (issue.path.length === 1 && issue.code === "too_big") return "addon_duplicate";
  if (issue.path.length === 3 && issue.path[2] === "quantity") return "addon_quantity_out_of_range";
  return "addon_not_offered";
}
var publicCheckoutPricingAddOnSchema = z11.object({
  catalogKey: z11.enum(PUBLIC_CHECKOUT_ADDON_KEYS),
  name: z11.string(),
  monthlyPriceCents: z11.number().int().nonnegative().nullable(),
  yearlyPriceCents: z11.number().int().nonnegative().nullable(),
  maxQuantity: z11.number().int().nonnegative().nullable()
});
var publicPricingCompanyPaidTextingSetupSchema = z11.object({
  feeSlug: z11.string().min(1).max(64).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  amountCents: z11.number().int().positive(),
  currency: z11.string().regex(/^[a-z]{3}$/)
});
var publicPricingPlanCompanySetupSchema = z11.object({
  companyPaidTextingSetup: publicPricingCompanyPaidTextingSetupSchema.optional()
});

// src/types/rate-check-actions.ts
import { z as z12 } from "zod";
var RATE_CHECK_ACTION_IDEMPOTENCY_HEADER = "X-Idempotency-Key";
var RATE_CHECK_ACTION_REPLAYED_HEADER = "Idempotent-Replayed";
var RATE_CHECK_REPLY_WORDS_MAX = 1600;
var RATE_CHECK_AGENT_NAME_MAX = 100;
var rateCheckActionIdempotencyKeySchema = z12.string().trim().min(8).max(128);
var relloUserId = z12.string().trim().min(1);
var name = z12.string().trim().min(1).max(RATE_CHECK_AGENT_NAME_MAX);
var rateCheckReplyRequestSchema = z12.object({ relloUserId, words: z12.string().trim().min(1).max(RATE_CHECK_REPLY_WORDS_MAX) }).strict();
var rateCheckReleaseRequestSchema = z12.object({ relloUserId }).strict();
var rateCheckAgentNameRequestSchema = z12.object({ relloUserId, firstName: name, lastName: name }).strict();
var rateCheckTaskStateSchema = z12.enum(["OPEN", "ACKNOWLEDGED", "WAITING_ON_AGENT", "ANSWERED", "CLOSED"]);
var rateCheckDeliverySchema = z12.enum(["sent", "pending", "refused", "unknown"]);
var rateCheckDeliveryReasonSchema = z12.enum(["realtor_opted_out", "number_not_officers"]).nullable();
var rateCheckReplyAnswerSchema = z12.object({
  workItemId: z12.string(),
  sessionId: z12.string(),
  code: z12.number().int().nullable(),
  outcome: z12.literal("relayed"),
  delivery: rateCheckDeliverySchema,
  deliveryReason: rateCheckDeliveryReasonSchema,
  taskState: rateCheckTaskStateSchema
}).strict();
var rateCheckReleaseAnswerSchema = z12.object({
  workItemId: z12.string(),
  sessionId: z12.string(),
  code: z12.number().int().nullable(),
  outcome: z12.literal("released"),
  taskState: z12.literal("CLOSED")
}).strict();
var rateCheckAgentNameAnswerSchema = z12.object({
  workItemId: z12.string(),
  sessionId: z12.string(),
  realtorProspectIds: z12.array(z12.string()).min(1),
  agentName: z12.string().nullable()
}).strict();
var rateCheckActionErrorSchema = z12.union([
  z12.object({ error: z12.literal("invalid_field"), field: z12.string(), message: z12.string() }).strict(),
  z12.object({ error: z12.literal("work_item_not_found") }).strict(),
  z12.object({ error: z12.literal("task_closed"), taskState: z12.literal("CLOSED") }).strict(),
  z12.object({ error: z12.literal("idempotency_key_conflict") }).strict(),
  z12.object({ error: z12.literal("internal"), requestId: z12.string() }).strict()
]);

// src/index.ts
function createRelloClient(config) {
  return new RelloClient(config);
}
function createServiceClient(config) {
  return new ServiceClient(config);
}
export {
  ADDON_QUANTITY_ERROR_CODES,
  ADDON_QUANTITY_IDEMPOTENCY_ERROR_CODES,
  ADDON_QUANTITY_IDEMPOTENCY_HEADER,
  ADDON_QUANTITY_IDEMPOTENCY_KEY_LENGTH,
  ADD_ONS_READ_ERROR_CODES,
  ADD_ON_CHARGE_ONCE_ERROR_CODES,
  ADD_ON_CHARGE_ONCE_IDEMPOTENCY_HEADER,
  ADD_ON_CHARGE_ONCE_IDEMPOTENCY_HEADER_ALIAS,
  ADD_ON_CHARGE_ONCE_MANUAL_REASONS,
  ADD_ON_START_ERROR_CODES,
  ADD_ON_START_IDEMPOTENCY_HEADER,
  ADD_ON_START_REQUIRES_PAYMENT_METHOD,
  AdminResource,
  AuthResource,
  EMBED_SESSION_EXPIRED_MESSAGE,
  EMBED_SURFACES,
  EMBED_SURFACE_SCOPE,
  EMBED_TOKEN_AUDIENCE,
  EMBED_TOKEN_ERRORS,
  EMBED_TOKEN_ERROR_STATUS,
  EMBED_TOKEN_INVALID_REASONS,
  EMBED_TOKEN_MESSAGE,
  EMBED_TOKEN_PREFIX,
  EMBED_TOKEN_REFRESH_MESSAGE,
  EMBED_TOKEN_SCOPES,
  FARM_AREA_ERROR_CODES,
  FARM_AREA_MAX_BODY_BYTES,
  FARM_AREA_MAX_CURSOR_LENGTH,
  FARM_AREA_MAX_HOMES_PER_PAGE,
  FARM_AREA_MAX_QUERY_LENGTH,
  FARM_AREA_MAX_SEARCH_ZIPS,
  FARM_AREA_MAX_STREETS,
  FARM_AREA_MAX_STREET_KEY_LENGTH,
  FARM_AREA_MIN_STREETS,
  FARM_AREA_RETRY_AFTER_SECONDS,
  FEE_QUOTE_INCLUDES,
  FarmAreaApiError,
  FarmAreaLimitError,
  LISTING_CREATE_FIELDS,
  LISTING_FACT_FIELDS,
  LISTING_LIST_MAX_LIMIT,
  LISTING_PATCH_FIELDS,
  LISTING_PHOTO_PATCH_FIELDS,
  LISTING_REQUEST_KEY_PATTERN,
  LISTING_STATUSES,
  ListingInputError,
  PLAN_CLASSES,
  PLAN_GRANTS_READ_ERROR_CODES,
  PLAN_SWITCH_DEDICATED_ERROR_CODES,
  PLAN_SWITCH_ERROR_CODES,
  PLAN_SWITCH_INTERVALS,
  PLAN_SWITCH_KEEP_ADDONS,
  PLAN_SWITCH_PROMOTION_CODE_MAX_LENGTH,
  PLAN_SWITCH_UNIT_B_ERROR_CODES,
  PLAN_TRIAL_START_ERROR_CODES,
  PREVIEW_STALE_REASONS,
  PROPERTY_AUTOFILL_FIELD_KEYS,
  PUBLIC_CHECKOUT_ADDON_ERROR_CODES,
  PUBLIC_CHECKOUT_ADDON_ERROR_STATUS,
  PUBLIC_CHECKOUT_ADDON_KEYS,
  PUBLIC_CHECKOUT_ADDON_MAX_QUANTITY,
  PUBLIC_CHECKOUT_CYR_QUANTITY,
  PUBLIC_CHECKOUT_REFI_RADAR_QUANTITY,
  PlanSwitchApiError,
  PropertyEngineListings,
  RATE_CHECK_ACTION_IDEMPOTENCY_HEADER,
  RATE_CHECK_ACTION_REPLAYED_HEADER,
  RATE_CHECK_AGENT_NAME_MAX,
  RATE_CHECK_REPLY_WORDS_MAX,
  RATE_CHECK_THREAD_MAX,
  ROSTER_ERROR_CODES,
  RelloAuthError,
  RelloClient,
  RelloError,
  RelloForbiddenError,
  RelloNotFoundError,
  RelloRateLimitError,
  RelloUnavailableError,
  RelloValidationError,
  ServiceClient,
  TEAM_LOGIN_ADD_ON_CATALOG_KEYS,
  TENANT_ADD_ON_STATUSES,
  USAGE_MAX_PENDING_KEYS,
  V1_TENANT_MATCH_ERRORS,
  addOnChargeOnceAnswerSchema,
  addOnChargeOnceChargedSchema,
  addOnChargeOnceDeclinedSchema,
  addOnChargeOnceErrorSchema,
  addOnChargeOnceManualSchema,
  addOnChargeOnceQuerySchema,
  addOnChargeOnceRequestIdSchema,
  addOnChargeOnceRequestSchema,
  addOnChargeOnceUnknownSchema,
  addOnNotUsableOnPlanErrorSchema,
  addOnOneTimePriceSchema,
  addOnQuantityErrorSchema,
  addOnQuantityOtherErrorSchema,
  addOnQuantityRequestSchema,
  addOnQuantityResponseSchema,
  addOnStartCardReturnSchema,
  addOnStartErrorSchema,
  addOnStartRequestSchema,
  addOnStartRequiresPaymentMethodSchema,
  addOnStartResponseSchema,
  addOnStartResultSchema,
  addOnUnitPriceSchema,
  addOnsReadErrorSchema,
  agentProvisionPayloadSchema,
  alreadyMemberSchema,
  appNotEnabledForTenantError,
  businessIndustry,
  businessType,
  callerHasPermission,
  callerTenantScope,
  chargeConflict,
  companySetupFeeFact,
  createPlatformKeyValidator,
  createRelloClient,
  createRelloPermissionSelfCheck,
  createServiceBearerGuard,
  createServiceClient,
  embedTokenMintRequestSchema,
  embedTokenMintResponseSchema,
  embedTokenVerifyInvalidSchema,
  embedTokenVerifyRequestSchema,
  embedTokenVerifyResponseSchema,
  embedTokenVerifyValidSchema,
  extraMlosExceedQuantityErrorSchema,
  farmAreaSearchIsPartial,
  feeChangedConflict,
  feeNotFound,
  feeQuoteIncludeParam,
  feeQuoteIncludes,
  feeSlugQuery,
  getHarvestHomeBaseUrl,
  getImplicitApiKeyCount,
  getImplicitApiKeyUses,
  getMiloBaseUrl,
  getOvenBaseUrl,
  getPathfinderProBaseUrl,
  getPropertyEngineBaseUrl,
  getPropertyEngineHeaders,
  getRelloBaseUrl,
  hasPropertyEngineCredentials,
  internalError,
  isAddOnNotUsableOnPlanError,
  isExtraMlosExceedQuantityError,
  isInAnchorWindow,
  isMembersExceedQuantityError,
  isMembersExceedTargetError,
  isPlanClass,
  isPlanTrialActiveError,
  isRosterErrorCode,
  loginQuantityNeededSchema,
  loginlessAgentCreateRequestSchema,
  loginlessAgentCreateResponseSchema,
  loginlessAgentRemoveRequestSchema,
  loginlessAgentRemoveResponseSchema,
  membersExceedQuantityErrorSchema,
  membersExceedTargetErrorSchema,
  newListingRequestKey,
  oneTimeFeeQuote,
  parseAgentPayload,
  parseTenantPayload,
  planGrantsReadErrorSchema,
  planGrantsReadResponseSchema,
  planSwitchAppliedResponseSchema,
  planSwitchErrorSchema,
  planSwitchOpenResponseSchema,
  planSwitchOperationResponseSchema,
  planSwitchOtherErrorSchema,
  planSwitchPreviewLineSchema,
  planSwitchPreviewQuerySchema,
  planSwitchPreviewResponseSchema,
  planSwitchPreviewSubscriptionSchema,
  planSwitchRequestSchema,
  planSwitchResponseSchema,
  planSwitchStepSchema,
  planTrialActiveErrorSchema,
  planTrialStartErrorSchema,
  planTrialStartRequestSchema,
  planTrialStartResponseSchema,
  planTrialStateSchema,
  previewStaleErrorSchema,
  provisionedAgentSchema,
  publicCheckoutAddOnIssueCode,
  publicCheckoutAddOnSchema,
  publicCheckoutPricingAddOnSchema,
  publicCheckoutRequestSchema,
  publicPricingCompanyPaidTextingSetupSchema,
  publicPricingPlanCompanySetupSchema,
  quoteVersion,
  rateCheckActionErrorSchema,
  rateCheckActionIdempotencyKeySchema,
  rateCheckAgentNameAnswerSchema,
  rateCheckAgentNameRequestSchema,
  rateCheckChangedEvent,
  rateCheckChargeStatus,
  rateCheckDeliveryReasonSchema,
  rateCheckDeliverySchema,
  rateCheckMonth,
  rateCheckOccupancy,
  rateCheckPricingOutcome,
  rateCheckProperty,
  rateCheckReason,
  rateCheckReleaseAnswerSchema,
  rateCheckReleaseRequestSchema,
  rateCheckReplyAnswerSchema,
  rateCheckReplyRequestSchema,
  rateCheckScenario,
  rateCheckSessionState,
  rateCheckSnapshot,
  rateCheckTaskState,
  rateCheckTaskStateSchema,
  rateCheckTextFeeQuote,
  rateCheckThreadItem,
  rateCheckThreadKind,
  rateCheckUsageChangedEvent,
  rateCheckUsageCharge,
  rateCheckUsageSnapshot,
  registrationConflict,
  resetImplicitApiKeyUses,
  rosterErrorSchema,
  runRelloPermissionSelfCheck,
  setupChargeChangedEvent,
  setupChargeEnvelope,
  setupChargeRequest,
  setupChargeStatus,
  setupFeeQuoteWithIncludes,
  signatureQuantityNeededSchema,
  smsOtpRequest,
  smsRegistrationChangedEvent,
  smsRegistrationEnvelope,
  smsRegistrationRequest,
  smsRegistrationStatus,
  switchInProgressErrorSchema,
  teamLoginAddOnCatalogKeySchema,
  teamLoginRosterMemberSchema,
  teamLoginRosterQuerySchema,
  teamLoginRosterResponseSchema,
  teamMemberCreateRequestSchema,
  teamMemberCreateResponseSchema,
  teamMemberRemoveRequestSchema,
  teamMemberRemoveResponseSchema,
  teamMemberSignInLinkRequestSchema,
  teamMemberSignInLinkResponseSchema,
  tenantAppAccessResponseSchema,
  tenantCyrStateSchema,
  tenantDisablePayloadSchema,
  tenantEnablePayloadSchema,
  tenantPlanGrantsSchema,
  tenantProvisioningPayloadSchema,
  v1AddOnReadSchema,
  v1AddOnTenantSubscriptionSchema,
  v1AddOnsReadResponseSchema,
  v1TenantMatchErrorSchema
};
//# sourceMappingURL=index.js.map