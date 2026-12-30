import type { AppSlug } from "@rello-platform/slugs";

/**
 * Entity-shape classification for a Lead. Mirrors the EntityType union
 * exported from `@rello-platform/lead-entity` (the canonical source of truth
 * for the classifier + normalizer pure-functions). Duplicated here as a
 * literal to avoid a circular package dependency at this layer; a follow-up
 * bump may fold this into a named import once consumer pin orderings settle.
 */
export type EntityType =
  | "INDIVIDUAL"
  | "LLC"
  | "PARTNERSHIP"
  | "TRUST"
  | "CORPORATION"
  | "OTHER";

export interface Lead {
  id: string;
  email: string | null;
  phone: string | null;
  firstName: string | null;
  lastName: string | null;
  currentStage: string;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  referralSource: string | null;
  customFields: Record<string, unknown> | null;
  tenantId: string;
  /**
   * HomeReady assessment score (0-100). Mirrors Prisma `Lead.homeReadyScore` (Int?).
   * Always present in `GET /api/v1/leads/[id]` response (Rello returns the full Prisma
   * row); null when the lead has not yet been HomeReady-assessed.
   */
  homeReadyScore: number | null;
  /**
   * ISO-8601 timestamp of the last meaningful re-evaluation (HR assessment, HH rescore,
   * positive call, score change ≥5). Mirrors Prisma `Lead.lastMeaningfulEvalAt`
   * (DateTime?), serialized to a JSON string by `NextResponse.json`. Null when the
   * lead has never had a meaningful re-evaluation event.
   */
  lastMeaningfulEvalAt: string | null;
  /**
   * Rello User ID of the explicitly-assigned agent. Mirrors Prisma
   * `Lead.assignedAgentId` (String?). Null when the lead has no explicit agent
   * assignment; spoke consumers typically prefer this over `ownerId` for
   * agent-routing logic and fall back to `ownerId` when null.
   */
  assignedAgentId: string | null;
  /**
   * Rello User ID of the assigned MLO partner. Mirrors Prisma `Lead.assignedMloId`
   * (String?). Null when the lead has no MLO co-assignment.
   */
  assignedMloId: string | null;
  /**
   * Rello User ID of the lead's owner (creator or routing-engine assignment).
   * Mirrors Prisma `Lead.ownerId` (String?). Null when the lead is unassigned
   * (rare — most flows guarantee an owner via routing).
   */
  ownerId: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Input for creating a lead in Rello.
 *
 * Field names match Rello's createLeadSchema (src/lib/leads/validation.ts).
 * Rello uses Zod validation — unknown fields are stripped, so only fields
 * listed here will be accepted by the server.
 */
export interface CreateLeadInput {
  /** Required by Rello (server returns 400 if empty). */
  firstName?: string;
  /** Required by Rello (server returns 400 if empty). */
  lastName?: string;
  email?: string;
  phone?: string;
  /** Canonical Format-2 AppSlug identifying the originating app (e.g., "home-ready", "harvest-home"). Rello rejects legacy Format-3 UPPERCASE-concat and Format-4 UPPERCASE_UNDERSCORE values at the zod boundary. */
  source?: AppSlug;
  /** Property type interest (e.g., "single_family", "condo"). */
  propertyType?: string;
  /** Price range interest. */
  priceRange?: string;
  /** Buying/selling timeline. */
  timeline?: string;
  /** Geographic areas of interest. */
  areas?: string[];
  /**
   * Agent/owner ID for lead assignment.
   * If omitted, Rello's routing engine assigns based on rules.
   * This is the Rello User ID of the agent, NOT an app-specific agent ID.
   */
  ownerId?: string;
  /** Tag IDs to apply on creation. */
  tagIds?: string[];
  /** MLO partner ID for lead sharing. */
  mloPartnerId?: string;
  /** Guest MLO ID for lead sharing. */
  providingGuestMLOId?: string;
  /** Trigger HomeReady app invite email on creation. */
  sendHomeReadyInvite?: boolean;
  /** Custom fields to set on the lead (initial value on create). For merging later, use setCustomFields(). */
  customFields?: Record<string, unknown>;
  /** HomeReady assessment score (0-100). */
  homeReadyScore?: number;
  /** Source detail (e.g., campaign name, referral context). */
  sourceDetail?: string;
  /** Explicit agent assignment — Rello User ID. Bypasses routing engine. */
  assignedAgentId?: string;
  /** MLO assignment — Rello User ID. */
  assignedMloId?: string;
  /** Which apps contributed data to this lead, as canonical Format-2 AppSlugs (e.g., ["home-ready"]). */
  appsUsed?: AppSlug[];
  /**
   * Entity-shape classification. Defaults to INDIVIDUAL on the Rello server
   * when omitted. When non-INDIVIDUAL, `entityName` must accompany this
   * value; for INDIVIDUAL, `entityName` must be omitted. The classifier +
   * normalizer pure-functions live in `@rello-platform/lead-entity`.
   */
  entityType?: EntityType;
  /**
   * Raw entity name as captured from the upstream source (BYOL CSV row,
   * intake API payload, manual entry). Preserves casing + punctuation for
   * display. Required when `entityType !== "INDIVIDUAL"`. Rello derives
   * `entityNameNormalized` server-side via `normalizeEntityName`.
   */
  entityName?: string;
}

/** `createOrFind`'s optional third argument. */
export interface CreateOrFindOptions {
  /**
   * `"owner"`: match only leads the agent in `data.ownerId` already has, so
   * that agent gets a lead of their own even when a coworker has the person.
   * For whoever loaded, bought or typed the person, not for a person who chose
   * the agent themselves. Left out: the account-wide search by email.
   */
  matchWithin?: "owner";
}

export interface UpdateLeadInput {
  email?: string;
  /**
   * Beside `email`: the address the person saw when they changed it. Send it only when a person changed the email, never with
   * a stored one that rides along. It tells Rello that they saw the lead's present address and meant to replace it. If it is
   * that address (letter case and edge spaces aside), `email` may also take the place of one the lead typed or confirmed, and
   * one that was replaced earlier may come back. Rello can still keep the present address, for example when mail to the new one
   * has bounced: `meta.emailChange` in the answer to `updateWithMeta()` then says so. Null and empty count as not sent; a value
   * that isn't an email is a 400.
   */
  emailWas?: string | null;
  phone?: string;
  firstName?: string;
  lastName?: string;
  source?: string;
  propertyType?: string;
  priceRange?: string;
  timeline?: string;
  areas?: string[];
  currentStage?: string;
  score?: number;
  homeReadyScore?: number;
  assignedAgentId?: string;
  assignedMloId?: string;
  [key: string]: unknown;
}

/** Why an address isn't written to, or didn't become the lead's. `proven`: the lead typed or confirmed the one they have. */
export type LeadEmailReason = "bounced" | "undeliverable" | "suppressed" | "replaced" | "proven";

/** The email that was sent did not become the lead's. The other fields were saved. */
export interface LeadEmailKept {
  outcome: "kept";
  reason: LeadEmailReason;
  /** The address that was sent. */
  email: string;
  /** The lead's address, unchanged. Null: the lead has none. */
  stillWritingTo: string | null;
  message: string;
}

/** An address that had been replaced is the lead's again, and no email goes to it. */
export interface LeadEmailPutBack {
  outcome: "put_back";
  /** The stop or bounce it carries. */
  reason: Exclude<LeadEmailReason, "replaced" | "proven">;
  /** The address that was sent: the lead's email now. */
  email: string;
  /** The address it took the place of. */
  replaced: string | null;
  message: string;
}

export type LeadEmailChange = LeadEmailKept | LeadEmailPutBack;

/** What Rello says about an update beside the lead (`LeadDetailUpdateMeta` in Rello's `PATCH /api/leads/[id]`). */
export interface LeadUpdateMeta {
  emailChange?: LeadEmailChange;
}

export interface LeadUpdateResult {
  lead: Lead;
  /**
   * Missing when Rello said nothing, and also when it said something this client can't read. So a missing `meta` alone doesn't
   * prove that an email was taken: compare `lead.email`.
   */
  meta?: LeadUpdateMeta;
}

export interface ListLeadsParams {
  limit?: number;
  offset?: number;
  page?: number;
  tags?: string[];
  email?: string;
  search?: string;
  stage?: string;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  /**
   * Filter leads by the OWNING agent. This is the Rello **User.id** of the
   * owning MLO (the same value you pass as `ownerId` on `create`), NOT an
   * app-specific agent id. Forwarded to the server as `?ownerId=`, which is
   * the canonical server-side owner filter (Rello `getLeads` filters on
   * `Lead.ownerId`).
   */
  ownerId?: string;
  /**
   * @deprecated Use `ownerId` instead — `agentId` is a back-compat alias for
   * the same Rello User.id and is forwarded to the server as `?ownerId=`.
   * Earlier SDK versions forwarded this as `?agentId=`, which the Rello server
   * silently ignored (it has always read `ownerId`), so the previous param was
   * a no-op no caller can depend on; this release repairs it to the working
   * `ownerId` filter. When both `ownerId` and `agentId` are supplied, `ownerId`
   * wins.
   */
  agentId?: string;
  /**
   * Filter leads by their originating app slug — the canonical
   * lowercase-hyphenated AppSlug stored on `Lead.source` (e.g.
   * "pathfinder-pro", "home-ready"). Forwarded as `?source=`; the server
   * applies an exact match. Lets a consumer fetch only the leads its own app
   * originated.
   */
  source?: string;
}

/** Paginated leads response — preserves the pagination envelope from the server. */
export interface LeadsPage {
  leads: Lead[];
  total: number;
  page: number;
  totalPages: number;
}

export interface NurtureDecision {
  framework: string | null;
  contentDirection: string | null;
  contentPhase: string | null;
}

export interface NurtureDecisionParams {
  limit?: number;
  action?: string;
}

export interface FindByTagsInput {
  tagSlugs: string[];
  operator: "AND" | "OR";
  excludeTagSlugs?: string[];
  limit?: number;
  offset?: number;
}

export interface FindByTagsResult {
  leads: Lead[];
  total: number;
}

export interface BatchTagsResult {
  leadTags: Record<string, Array<{ id: string; name: string; slug: string; category: string; color: string }>>;
  found: number;
  requested: number;
}

export interface ConversionScore {
  score: number;
  factors: Record<string, unknown>;
  updatedAt: string;
}

/** Response from GET /api/leads/[id]/context-cache */
export interface ContextCacheResponse {
  exists: boolean;
  leadId: string;
  narrative?: string;
  emotionalState?: string;
  sourcesPresent?: number;
  sourcesTotal?: number;
  computedAt?: string;
  isStale?: boolean;
  freshnessLabel?: string;
  refreshReason?: string | null;
}

/** Input for POST /api/v1/leads/:id/offline-interactions */
export interface RecordOfflineInteractionInput {
  /** Interaction type. One of: "call", "meeting", "showing", "open_house", "note". */
  type: "call" | "phone_call" | "meeting" | "showing" | "open_house" | "note";
  /** Interaction outcome (required). */
  outcome: string;
  /** Free-text notes (optional). */
  notes?: string;
  /** Duration in minutes (optional). */
  duration?: number;
  /** Sentiment: "POSITIVE" | "NEUTRAL" | "NEGATIVE" | "MIXED". Defaults to NEUTRAL. */
  sentiment?: "POSITIVE" | "NEUTRAL" | "NEGATIVE" | "MIXED";
  /** ISO timestamp of when the interaction occurred. Defaults to now. */
  occurredAt?: string;
  /** Source app slug (optional). */
  source?: string;
  /** Agent ID override (optional — defaults to lead's assigned agent). */
  agentId?: string;
}

/** Response from POST /api/v1/leads/:id/offline-interactions */
export interface OfflineInteractionResponse {
  interaction: {
    id: string;
    tenantId: string;
    leadId: string;
    agentId: string;
    type: string;
    sentiment: string;
    duration: number | null;
    notes: string | null;
    outcome: string;
    occurredAt: string;
    createdAt: string;
    [key: string]: unknown;
  };
}

/**
 * A row from Rello's `ClosingTransaction` model, filtered to
 * `status: "CLOSING_COMPLETED"` and projected to Hub-rendered fields.
 *
 * Source: `GET /api/leads/:id/closed-loans` (Rello endpoint shipped
 * for HHUB Phase 7 per B-04 amended lock — note `/api/` prefix, not
 * `/api/v1/` — read via `transport.getRaw`).
 *
 * `closedAt` falls back to `actualClosingDate` during the ARIVE writer
 * dual-populate transition window (Lock S-2). Both are ISO-8601 strings.
 */
export interface ClosedLoan {
  id: string;
  lender: string | null;
  originalBalance: number | null;
  currentBalance: number | null;
  rate: number | null;
  termMonths: number | null;
  monthsRemaining: number | null;
  closedAt: string | null;
  propertyAddress: string;
}
