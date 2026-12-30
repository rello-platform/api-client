import { z } from "zod";
import { RelloError } from "../errors.js";
import type { Transport } from "../transport.js";
import type {
  CreateOrFindOptions,
  Lead,
  CreateLeadInput,
  UpdateLeadInput,
  LeadEmailChange,
  LeadUpdateMeta,
  LeadUpdateResult,
  ListLeadsParams,
  ConversionScore,
  LeadsPage,
  NurtureDecision,
  NurtureDecisionParams,
  FindByTagsInput,
  FindByTagsResult,
  BatchTagsResult,
  ContextCacheResponse,
  RecordOfflineInteractionInput,
  OfflineInteractionResponse,
  ClosedLoan,
} from "../types/lead.js";

/**
 * Unwraps Rello's canonical `ok()` envelope `{ success, data, meta }` to the
 * bare `data` payload. Falls back to the raw response for legacy un-enveloped
 * Rello deployments (and for routes not yet migrated to the envelope).
 *
 * The transport (`transport.ts`) returns `res.json()` directly with NO central
 * envelope unwrap, so each enveloped resource method must unwrap itself. Do NOT
 * move this into `transport.request` — some methods (e.g. `getBatchTags`) read
 * `res.data` from a route whose own payload is `{ data }`, and a transport-level
 * unwrap would double-unwrap them.
 */
function unwrapData<T>(res: unknown): T {
  return res && typeof res === "object" && "success" in res && "data" in res
    ? (res as { data: T }).data
    : (res as T);
}

/**
 * Unwraps a `Lead` from Rello's `ok()` envelope. After unwrapping the envelope,
 * `data` may be the lead directly (`GET`/`PATCH /leads/[id]` → `ok(lead)`) or
 * `{ lead, ... }` (`POST /leads` → `ok<LeadCreateResponse>({ lead, duplicates? })`).
 * Falls back to legacy un-enveloped `{ lead }` / bare-lead shapes for old Rello
 * deployments.
 */
function unwrapLead(res: unknown): Lead {
  const payload = unwrapData<unknown>(res);
  return payload && typeof payload === "object" && "lead" in payload
    ? (payload as { lead: Lead }).lead
    : (payload as Lead);
}

/** `meta.emailChange` as Rello's lead PATCH answers it (`EmailChangeNote` in its `src/lib/leads/corrected-email.ts`). */
const EMAIL_CHANGE: z.ZodType<LeadEmailChange> = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("kept"),
    reason: z.enum(["bounced", "undeliverable", "suppressed", "replaced", "proven"]),
    email: z.string(),
    stillWritingTo: z.string().nullable(),
    message: z.string(),
  }),
  z.object({
    outcome: z.literal("put_back"),
    reason: z.enum(["bounced", "undeliverable", "suppressed"]),
    email: z.string(),
    replaced: z.string().nullable(),
    message: z.string(),
  }),
]);

/** The `meta` beside an updated lead. Missing or odd: undefined, never an error and never a guess. */
function readUpdateMeta(res: unknown): LeadUpdateMeta | undefined {
  const meta = res && typeof res === "object" && "success" in res && "data" in res ? (res as { meta?: unknown }).meta : undefined;
  const said = meta && typeof meta === "object" ? EMAIL_CHANGE.safeParse((meta as { emailChange?: unknown }).emailChange) : undefined;
  return said?.success ? { emailChange: said.data } : undefined;
}

/** A refusal this client makes itself, in the shape of Rello's own error body. */
function refusal(statusCode: number, code: string, message: string): RelloError {
  return new RelloError(message, statusCode, "/leads", null, { success: false, error: message, code });
}

/** A 409 as it came, less the lead id Rello put in it: that lead can be another agent's. */
function withoutExistingLeadId(error: RelloError): RelloError {
  const body = error.body as { details?: Record<string, unknown> } | null;
  if (!body?.details || typeof body.details !== "object" || !("existingLeadId" in body.details)) return error;
  const { existingLeadId: _dropped, ...details } = body.details;
  return new RelloError(error.message, error.statusCode, error.path, error.requestId, { ...body, details });
}

/** The lead without the two fields Rello's create answer carries that can name other leads. */
function withoutOtherLeads(lead: Lead): Lead {
  const { _forkedFrom: _forks, _duplicates: _matches, ...own } = lead as Lead & { _forkedFrom?: unknown; _duplicates?: unknown };
  return own;
}

export class LeadsResource {
  constructor(private readonly transport: Transport) {}

  async create(tenantId: string, data: CreateLeadInput): Promise<Lead> {
    const res = await this.transport.post<unknown>("/leads", tenantId, data);
    return unwrapLead(res);
  }

  async get(tenantId: string, id: string): Promise<Lead> {
    const res = await this.transport.get<unknown>(`/leads/${id}`, tenantId);
    return unwrapLead(res);
  }

  async update(tenantId: string, id: string, data: UpdateLeadInput): Promise<Lead> {
    const res = await this.transport.patch<unknown>(`/leads/${id}`, tenantId, data);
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
  async updateWithMeta(tenantId: string, id: string, data: UpdateLeadInput): Promise<LeadUpdateResult> {
    const res = await this.transport.patch<unknown>(`/leads/${id}`, tenantId, data);
    const meta = readUpdateMeta(res);
    return { lead: unwrapLead(res), ...(meta ? { meta } : {}) };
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
  async findByEmail(tenantId: string, email: string): Promise<Lead | null> {
    if (!email) return null;

    try {
      const res = await this.transport.get<{ data?: Lead[]; leads?: Lead[] } | Lead[]>(
        "/leads",
        tenantId,
        { email, search: email, limit: "25" }
      );
      // Canonical Rello returns `{ success, data, meta }` (lead array under
      // `data`); legacy/array shapes are handled by the fallbacks. This dedup
      // read feeds createOrFind — a correct read restores email dedup
      // platform-wide.
      const leads = Array.isArray(res) ? res : (res.data ?? res.leads ?? []);

      // Defensive client-side exact-match filter. On a new Rello this is a
      // no-op (server already returned 0 or 1). On an old Rello this is the
      // primary correctness check — the legacy `search` param returns up to
      // 25 fuzzy matches and we need the exact one. Also covers the edge
      // case where @@unique([tenantId, email]) — case-sensitive in Postgres
      // — allows two emails differing only in case to coexist; in that case
      // the server's case-insensitive ILIKE match could return both rows
      // and we take the first.
      const normalizedEmail = email.toLowerCase().trim();
      return leads.find(
        (l) => typeof l.email === "string" && l.email.toLowerCase().trim() === normalizedEmail
      ) ?? null;
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "statusCode" in error &&
        (error as { statusCode: number }).statusCode === 404
      ) {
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
  async createOrFind(
    tenantId: string,
    data: CreateLeadInput,
    options?: CreateOrFindOptions,
  ): Promise<{ lead: Lead; created: boolean }> {
    // Any value but "owner" is refused there: a misspelling must not turn into the account-wide search.
    if (options?.matchWithin !== undefined) {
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
      // TOCTOU race: another process created this lead between our find and create.
      // Rello may return 409 Conflict or 400 for duplicate email.
      // Retry findByEmail once before giving up.
      if (
        data.email &&
        error &&
        typeof error === "object" &&
        "statusCode" in error
      ) {
        const code = (error as { statusCode: number }).statusCode;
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

  private async createOrFindForOwner(
    tenantId: string,
    data: CreateLeadInput,
    matchWithin: unknown,
  ): Promise<{ lead: Lead; created: boolean }> {
    if (matchWithin !== "owner") {
      throw refusal(400, "MATCH_WITHIN_UNKNOWN", 'createOrFind: matchWithin can only be "owner". Nothing was sent.');
    }
    // A copy: what is sent is what is looked up after a 409, whatever the caller does with `data` meanwhile.
    const sent = { ...data, matchWithin };
    const ownerId = typeof sent.ownerId === "string" ? sent.ownerId.trim() : "";
    if (!ownerId) {
      throw refusal(400, "OWNER_REQUIRED", 'createOrFind: matchWithin "owner" needs data.ownerId, the agent the lead is for. Nothing was sent.');
    }

    let res: unknown;
    try {
      res = await this.transport.post<unknown>("/leads", tenantId, sent);
    } catch (error) {
      if (!(error instanceof RelloError) || error.statusCode !== 409) throw error;
      // A blank email would equal a lead's blank email, so it is not looked up.
      const email = typeof sent.email === "string" && sent.email.trim() ? sent.email : null;
      const mine = email ? await this.findByEmailAndOwner(tenantId, email, ownerId) : null;
      if (mine) return { lead: withoutOtherLeads(mine), created: false };
      throw withoutExistingLeadId(error);
    }

    const payload = unwrapData<{ lead?: Lead; created?: unknown } | null | undefined>(res);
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
  private async findByEmailAndOwner(tenantId: string, email: string, ownerId: string): Promise<Lead | null> {
    const { leads } = await this.listWithPagination(tenantId, { email, ownerId, limit: 25 });
    const wanted = email.toLowerCase().trim();
    // Both filters are checked again here: a Rello that ignores one must not hand over somebody else's lead.
    return (
      leads.find(
        (l) => l.ownerId === ownerId && typeof l.email === "string" && l.email.toLowerCase().trim() === wanted
      ) ?? null
    );
  }

  async list(tenantId: string, params: ListLeadsParams = {}): Promise<Lead[]> {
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
  async listWithPagination(tenantId: string, params: ListLeadsParams = {}): Promise<LeadsPage> {
    const query: Record<string, string | undefined> = {};
    if (params.limit !== undefined) query.limit = String(params.limit);
    if (params.offset !== undefined) query.offset = String(params.offset);
    if (params.page !== undefined) query.page = String(params.page);
    if (params.tags?.length) query.tags = params.tags.join(",");
    if (params.stage) query.stage = params.stage;
    if (params.sortBy) query.sortBy = params.sortBy;
    if (params.sortOrder) query.sortOrder = params.sortOrder;
    // Owner filter → server-canonical `?ownerId=` (Rello `getLeads` filters on
    // `Lead.ownerId`). `ownerId` is the preferred param; `agentId` is a
    // deprecated alias forwarded to the SAME server param — earlier SDK
    // versions forwarded it as `?agentId=`, which the server silently ignored
    // (a no-op no caller can rely on), so repairing it to `?ownerId=` here is
    // back-compat-safe. `ownerId` wins when both are supplied.
    const ownerFilter = params.ownerId ?? params.agentId;
    if (ownerFilter) query.ownerId = ownerFilter;
    // Originating-app filter → server-canonical `?source=` (exact match on
    // `Lead.source`). Lets a consumer fetch only the leads its own app
    // originated (e.g. `source: "pathfinder-pro"`).
    if (params.source) query.source = params.source;

    // `email` and `search` are now independent server params:
    //   email  → exact case-insensitive match (returns 0 or 1 lead)
    //   search → fuzzy contains match across firstName/lastName/email
    // Both can be passed together; the server AND's them.
    //
    // Backwards compat: when the caller passes only `email` (no explicit
    // `search`), we ALSO send the email as `search`. New Rello applies the
    // exact email filter and ignores the redundant search clause; old Rello
    // (pre Spoke App Integration Standard) silently strips the unknown
    // `email` param and falls back to the search filter — preserving the
    // legacy behavior of `list({ email })` returning matching leads instead
    // of an unfiltered list. Once every Rello deployment has shipped the
    // new query param, the email-as-search fallback can be removed.
    //
    // If the caller passes an explicit `search`, that wins — we never
    // override their intent.
    //
    // Behavior change for callers: `list({ email: "fra" })` previously did
    // a substring match against "francisco@..."; on a new Rello it now does
    // an exact-match lookup that returns nothing for partial input. Callers
    // wanting fuzzy behavior should pass `search`, not `email`.
    if (params.email) query.email = params.email;
    if (params.search) {
      query.search = params.search;
    } else if (params.email) {
      query.search = params.email;
    }

    // Rello's GET /api/leads returns the canonical envelope
    // `ok<T>(result.leads, { meta })` = `{ success, data, meta }`, where the
    // lead array is `data` and pagination lives under
    // `meta.{total,page,totalPages,pageSize}` (Rello src/lib/api-envelope.ts +
    // src/app/api/leads/route.ts). The transport returns the full envelope
    // (other resource methods read `res.data`). Older un-enveloped Rello
    // deployments returned `{ leads, total, page, totalPages }` at the top
    // level — the `??` fallbacks preserve compatibility with both shapes.
    const res = await this.transport.get<{
      data?: Lead[];
      meta?: { total?: number; page?: number; totalPages?: number; pageSize?: number };
      leads?: Lead[];
      total?: number;
      page?: number;
      totalPages?: number;
    }>("/leads", tenantId, query);
    const leads = res.data ?? res.leads ?? [];
    return {
      leads,
      total: res.meta?.total ?? res.total ?? leads.length,
      page: res.meta?.page ?? res.page ?? 1,
      totalPages: res.meta?.totalPages ?? res.totalPages ?? 1,
    };
  }

  async applyTags(tenantId: string, id: string, tags: string[]): Promise<void> {
    await this.transport.post(`/leads/${id}/tags`, tenantId, { tags });
  }

  async setCustomFields(
    tenantId: string,
    id: string,
    fields: Record<string, unknown>
  ): Promise<void> {
    // Rello's endpoint expects { customFields: {...} } — the fields must be
    // wrapped in a customFields envelope for the server-side merge to work.
    await this.transport.patch(`/leads/${id}/custom-fields`, tenantId, { customFields: fields });
  }

  async getConversionScore(tenantId: string, id: string): Promise<ConversionScore> {
    // Rello returns `ok<LeadConversionScoreResponse>({ score })` — unwrap the
    // envelope to the bare payload. Legacy un-enveloped deployments returned the
    // payload directly, which `unwrapData` passes through unchanged.
    const res = await this.transport.get<unknown>(
      `/leads/${id}/conversion-score`,
      tenantId
    );
    return unwrapData<ConversionScore>(res);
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
  async getClosedLoans(tenantId: string, id: string): Promise<ClosedLoan[] | null> {
    // Rello returns `ok<ClosedLoansResponse>({ closedLoans })` via the `/api`
    // (non-v1) route — unwrap the envelope, then read `closedLoans`. Legacy
    // un-enveloped deployments returned `{ closedLoans }` at the top level,
    // which `unwrapData` passes through unchanged.
    const res = await this.transport.getRaw<unknown>(
      `/leads/${id}/closed-loans`,
      tenantId
    );
    const payload = unwrapData<{ closedLoans?: ClosedLoan[] | null }>(res);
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
  async removeTags(tenantId: string, id: string, tags: string[]): Promise<void> {
    await this.transport.request("DELETE", `/leads/${id}/tags`, {
      tenantId,
      body: { tags },
      timeout: "write",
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
  async getNurtureDecisions(
    tenantId: string,
    id: string,
    params: NurtureDecisionParams = {}
  ): Promise<NurtureDecision[]> {
    const query: Record<string, string | undefined> = {};
    if (params.limit !== undefined) query.limit = String(params.limit);
    if (params.action) query.action = params.action;

    // Rello returns `ok<NurtureDecisionsResponse>(decisions, { meta })` where
    // the decisions array is the envelope `data`. Legacy un-enveloped
    // deployments returned `{ decisions }` at the top level — handle both.
    const res = await this.transport.get<unknown>(
      `/leads/${id}/nurture-decisions`,
      tenantId,
      query
    );
    const payload = unwrapData<NurtureDecision[] | { decisions?: NurtureDecision[] }>(res);
    return Array.isArray(payload) ? payload : (payload?.decisions ?? []);
  }

  /**
   * Query leads by tag combinations (AND/OR with optional exclusions).
   *
   * POST /api/v1/leads/by-tags
   *
   * Used for audience segmentation in Newsletter Studio's smart content matching.
   */
  async findByTags(tenantId: string, input: FindByTagsInput): Promise<FindByTagsResult> {
    // Rello returns `ok<LeadsByTagsResponse>(leads, { meta: { total } })` — the
    // lead array is the envelope `data`, total lives under `meta`. Legacy
    // un-enveloped deployments returned `{ leads, total }` at the top level.
    const res = await this.transport.post<unknown>(
      "/leads/by-tags",
      tenantId,
      input
    );
    if (res && typeof res === "object" && "success" in res && "data" in res) {
      const env = res as { data?: Lead[]; meta?: { total?: number } };
      const leads = env.data ?? [];
      return { leads, total: env.meta?.total ?? leads.length };
    }
    const legacy = (res ?? {}) as FindByTagsResult;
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
  async getBatchTags(tenantId: string, leadIds: string[]): Promise<BatchTagsResult> {
    const res = await this.transport.request<{
      success: boolean;
      data: BatchTagsResult;
    }>("PUT", "/leads/batch/tags", {
      tenantId,
      body: { leadIds },
      timeout: "read",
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
  async getContextCache(tenantId: string, leadId: string): Promise<ContextCacheResponse> {
    // Rello returns `ok<LeadContextCacheGetResponse>({ exists, leadId, ... })`
    // via the `/api` (non-v1) route — unwrap the envelope to the bare payload.
    // Legacy un-enveloped deployments returned the payload directly.
    const res = await this.transport.getRaw<unknown>(`/leads/${leadId}/context-cache`, tenantId);
    return unwrapData<ContextCacheResponse>(res);
  }

  /**
   * Record an offline interaction for a lead.
   *
   * POST /api/v1/leads/:id/offline-interactions
   *
   * Used by spoke apps to record phone calls, meetings, showings, open house
   * interactions, and notes that occurred outside the platform.
   */
  async recordOfflineInteraction(
    tenantId: string,
    leadId: string,
    data: RecordOfflineInteractionInput
  ): Promise<OfflineInteractionResponse> {
    return this.transport.post<OfflineInteractionResponse>(
      `/leads/${leadId}/offline-interactions`,
      tenantId,
      data
    );
  }
}
