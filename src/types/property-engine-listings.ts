// SL-4 (prompt 1515, KA 1494; spec _SPEC-SHARED-LISTING-IMPORT-261219.md §3.3): Property Engine's listing types,
// exactly as PE declares them in src/lib/listings/types.ts at 80479e39 (PR #243), the ONE place they live. Readers
// (Rello, Newsletter Studio, Open House Hub, Home Scout) import them from here, never a copy of their own.
//
// tests/listings-pe-types-sl4.test.mjs holds a verbatim copy of PE's file (tests/fixtures/pe-80479e39/, sha256 in
// SOURCE.json) and fails, naming the type, when any type below is not exactly PE's. To follow a PE change, copy PE's
// new file there and update SOURCE.json, then make these match.
//
// The request shapes below the line are the client's: PE parses bodies and exports no request type. Their keys are
// PE's whitelists in src/lib/listings/validate.ts (same commit, also copied and compared).

/** The seven statuses a listing can be in (PE's "Listing_status_check" CHECK holds the same list). */
export const LISTING_STATUSES = [
  "COMING_SOON",
  "ACTIVE",
  "PENDING",
  "SOLD",
  "WITHDRAWN",
  "EXPIRED",
  "OFF_MARKET",
] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

export type ListingFactSource = "page" | "hand" | "mls";
export type ListingOwnerVia = "LINK" | "HAND" | "MLS";
export type ListingPageAgentMatch = "MATCHED" | "NOT_MATCHED" | "UNKNOWN";
export type ListingPhotoState = "PENDING" | "COPIED" | "FAILED";

export interface ListingSummary {
  id: string;
  listingKey: string;
  status: ListingStatus;
  statusChangedAt: string;
  address: { street: string; unit: string | null; city: string; state: string; zip: string };
  listPrice: number | null;
  soldPrice: number | null;
  soldDate: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  squareFeet: number | null;
  yearBuilt: number | null;
  /** R2 only: the page's own photo URL is never served. */
  primaryPhoto: { url: string; width: number | null; height: number | null } | null;
  photos: { copied: number; pending: number; failed: number };
  mlsConfirmed: boolean;
  /** The caller tenant's owners only (removed ones left out). */
  owners: { agentId: string; createdVia: ListingOwnerVia; pageAgentMatch: ListingPageAgentMatch }[];
}

export interface ListingPhotoView {
  id: string;
  position: number;
  /** R2 URL; null until the photo is COPIED. */
  url: string | null;
  roomLabel: string | null;
  isPrimary: boolean;
  state: ListingPhotoState;
  width: number | null;
  height: number | null;
}

export interface ListingDetail extends ListingSummary {
  publicRemarks: string | null;
  propertyType: string | null;
  lotSizeAcres: number | null;
  factSources: Record<string, ListingFactSource>;
  rowVersion: number;
  photoList: ListingPhotoView[];
  /** SL-7 (MLS feed) fills it; always null before then. */
  suggestedMatch: { listingKey: string } | null;
}

/**
 * POST /api/listings/import (SL-2). 202 while `state` is READING, else 200.
 * `fieldsRead`: the listing facts the page gave, names only. `missingFields`: what the agent still types or confirms
 * (always `status`: the reader doesn't take it from a page). `reason` is for the agent. An address part the page didn't
 * give is "" on `listing` and named in `missingFields`.
 */
export interface ListingImportResult {
  import: {
    id: string;
    state: "READING" | "READ" | "PARTIAL" | "UNREADABLE" | "NOT_A_LISTING";
    reader: "ure-v1" | "generic-v1" | null;
    fieldsRead: string[];
    reason?: string;
  };
  listing: ListingDetail | null;
  missingFields: string[];
}

/** SL-3's status event body (not delivered yet); PE declares it in the same file. Built field by field: no person. */
export interface ListingStatusEventPayload {
  eventKey: string;
  listingKey: string;
  listingId: string;
  tenantId: string;
  status: ListingStatus;
  previousStatus: ListingStatus | null;
  occurredAt: string;
  listPrice: number | null;
  soldPrice: number | null;
  soldDate: string | null;
}

// ─── Route answers (PE's) ────────────────────────────────────────────────────────────────────────────────────────────

/** GET /api/listings */
export interface ListingListResponse {
  listings: ListingSummary[];
  /** Pass back as `cursor` for the next page; null on the last page. */
  nextCursor: string | null;
}

/** GET /api/listings/{id}, POST /api/listings (201 new row, 200 joined an existing one), PATCH /api/listings/{id}. */
export interface ListingDetailResponse {
  listing: ListingDetail;
}

/** POST /api/listings. `created` false = `mlsNumber` named a listing that already exists and the caller joined it as an
 *  owner; its typed facts filled only that listing's empty fields, and `notApplied` names the ones it already had. */
export interface ListingCreateResponse extends ListingDetailResponse {
  created: boolean;
  /** True = this tenant sent this `requestKey` with this same entry before; the answer is that entry's (same listing,
   *  `created` and `notApplied` as first answered) and nothing was written. Always 200. */
  replayed: boolean;
  notApplied: string[];
}

/** PATCH /api/listings/{id}. `merged` true = the `mlsNumber` re-key found that listing already in PE: this hand-entered
 *  row was merged into it (the answer is that listing, with its own id) and `notApplied` names what it already had. */
export interface ListingPatchResponse extends ListingDetailResponse {
  merged: boolean;
  notApplied: string[];
}

/** 409 from PATCH /api/listings/{id}: someone changed the row first. The current row, so nothing is lost silently. */
export interface ListingConflictResponse {
  error: string;
  code: "ROW_VERSION_CONFLICT" | "REKEY_CONFLICT";
  listing: ListingDetail;
}

/** POST /api/listings/{id}/photos (201 new, 200 the same file already on this listing). */
export interface ListingPhotoUploadResponse {
  photo: ListingPhotoView;
  duplicate: boolean;
}

/** PATCH /api/listings/{id}/photos/{photoId} */
export interface ListingPhotoListResponse {
  photoList: ListingPhotoView[];
}

/** DELETE /api/listings/{id}/owner */
export interface ListingOwnerRemovedResponse {
  removed: true;
  alreadyRemoved: boolean;
}

/** Every 4xx/5xx body. */
export interface ListingErrorResponse {
  error: string;
  code: string;
  field?: string;
}

// ─── The client's own (not in PE's types.ts) ──────────────────────────────────────────────────────────────────────

/** uploadPhoto's refusal body. PE's photo route sends `retryable: true` with 503 PHOTO_STORE_FAILED
 *  ([id]/photos/route.ts:80-83 at 80479e39), which PE's `ListingErrorResponse` does not declare (PLATFORM AUDIT 464
 *  GD-8235). When PE adds it there, refresh the pin and this becomes PE's own. */
export type ListingPhotoUploadErrorResponse = ListingErrorResponse & { retryable?: boolean };

// ─── Requests (the client's; keys = PE's whitelists in validate.ts at 80479e39) ─────────────────────────────────────

/** The listing facts an owner can type (PE `FACT_FIELDS`). */
export const LISTING_FACT_FIELDS = [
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
  "publicRemarks",
] as const;
/** POST /api/listings body keys (PE `CREATE_FIELDS`). Anything else is PE's 400. */
export const LISTING_CREATE_FIELDS = ["tenantId", "agentId", "requestKey", "mlsNumber", "status", ...LISTING_FACT_FIELDS] as const;
/** PATCH /api/listings/{id} body keys (PE `PATCH_FIELDS`). */
export const LISTING_PATCH_FIELDS = ["tenantId", "agentId", "rowVersion", "mlsNumber", "status", ...LISTING_FACT_FIELDS] as const;
/** PATCH /api/listings/{id}/photos/{photoId} body keys (PE `PHOTO_PATCH_FIELDS`). */
export const LISTING_PHOTO_PATCH_FIELDS = ["tenantId", "agentId", "position", "roomLabel", "isPrimary"] as const;
/** POST /api/listings/import body keys (PE `IMPORT_FIELDS`). */
export const LISTING_IMPORT_FIELDS = ["tenantId", "agentId", "url", "requestKey", "agentName"] as const;
/** An import's request key: any text of 1 to 128 characters (PE `MAX_ID_LENGTH`). A hand entry's is narrower: the pattern
 *  below. `newListingRequestKey()` fits both. */
export const LISTING_IMPORT_REQUEST_KEY_MAX_LENGTH = 128;
/** A hand entry's request key: 8 to 100 of A-Z a-z 0-9 _ - (PE `REQUEST_KEY_RE`). */
export const LISTING_REQUEST_KEY_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;
/** GET /api/listings `limit`: 1 to 100 (PE `parseLimit`; 50 when absent). */
export const LISTING_LIST_MAX_LIMIT = 100;

/**
 * The facts, as PE checks them (a value outside these is PE's 400, `RelloValidationError` with `body.field`): prices
 * whole dollars 1-1,000,000,000; bedrooms 0-99; bathrooms 0-99 in steps of 0.25; squareFeet 1-1,000,000; yearBuilt
 * 1700 to next year; lotSizeAcres more than 0 and at most 100,000; state a 2-letter code; zipCode 5 or 9 digits;
 * soldDate a calendar day "YYYY-MM-DD"; text trimmed, at most 200 characters (publicRemarks 10,000). `null` clears an
 * optional fact; the four address facts can't be cleared.
 */
export interface ListingFactsInput {
  streetAddress?: string;
  unit?: string | null;
  city?: string;
  state?: string;
  zipCode?: string;
  propertyType?: string | null;
  listPrice?: number | null;
  soldPrice?: number | null;
  /** A calendar day, "YYYY-MM-DD". */
  soldDate?: string | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  squareFeet?: number | null;
  yearBuilt?: number | null;
  lotSizeAcres?: number | null;
  publicRemarks?: string | null;
}

/** Who a call acts for. A platform key must name the tenant (PE answers 400 otherwise), so it is always required. */
export interface ListingTenantScope {
  tenantId: string;
}
/** Reads, the photo upload: `agentId` narrows to that agent's own listings. */
export interface ListingReadScope extends ListingTenantScope {
  agentId?: string;
}

/** GET /api/listings. Newest change first; page on with the answer's `nextCursor`. */
export interface ListingListQuery extends ListingReadScope {
  status?: ListingStatus;
  cursor?: string;
  /** 1 to LISTING_LIST_MAX_LIMIT; PE's default is 50. */
  limit?: number;
}

/** POST /api/listings: a hand entry. The address facts are required; `status` defaults to ACTIVE at PE. */
export interface ListingCreateInput
  extends Omit<ListingFactsInput, "streetAddress" | "city" | "state" | "zipCode"> {
  tenantId: string;
  /** The agent the listing is entered for (required by PE). */
  agentId: string;
  /** This one entry's key (LISTING_REQUEST_KEY_PATTERN). Made by the client when absent and returned in every outcome:
   *  send the same key again to retry, and PE answers the first entry's result without writing twice. */
  requestKey?: string;
  /** 5 to 9 digits: the "URE-<n>" listing, joined as an owner when it already exists. */
  mlsNumber?: string | null;
  status?: ListingStatus;
  streetAddress: string;
  city: string;
  state: string;
  zipCode: string;
}

/** POST /api/listings/import: one public page, read once, fills the agent's listing. */
export interface ListingImportInput {
  tenantId: string;
  /** The agent the listing is imported for. */
  agentId: string;
  /** The page's full address as the agent pasted it: https, at most 2,048 characters, no user name, password or port. PE
   *  answers anything else with 400 (`RelloValidationError`, `body.field` "url", words the agent can be shown). */
  url: string;
  /** This one paste's key (`newListingRequestKey()`), kept by the caller before the call: the same key again answers with
   *  what that paste gave and never reads the page twice. Another page needs a new key. */
  requestKey: string;
  /** The agent's own name, at most 200 characters. PE compares it with the agent the page names (the owner's
   *  `pageAgentMatch` on the listing) and never stores it. Not sent = UNKNOWN. */
  agentName?: string | null;
}

/** PATCH /api/listings/{id}: `rowVersion` as last read, plus what to change (at least one fact, `status` or `mlsNumber`). */
export interface ListingUpdateInput extends ListingFactsInput {
  tenantId: string;
  agentId?: string | null;
  rowVersion: number;
  /** Re-keys a HAND- listing to "URE-<n>", or merges it into that listing when PE already has it. */
  mlsNumber?: string | null;
  status?: ListingStatus;
}

/** POST /api/listings/{id}/photos: one JPEG, PNG or WebP of at most 15 MB (PE answers 415 / 413 otherwise). */
export interface ListingPhotoUploadInput extends ListingReadScope {
  photo: Blob;
  /** The file name sent with the part. Default "photo". */
  fileName?: string;
  roomLabel?: string | null;
}

/** PATCH /api/listings/{id}/photos/{photoId}: at least one of `position` (0-based), `roomLabel` (null clears it) and
 *  `isPrimary: true`. */
export interface ListingPhotoPatchInput {
  tenantId: string;
  agentId?: string | null;
  position?: number;
  roomLabel?: string | null;
  isPrimary?: true;
}

/** DELETE /api/listings/{id}/owner: the agent's own list (their owner row), never the listing. */
export interface ListingOwnerScope extends ListingTenantScope {
  agentId: string;
}

// ─── Outcomes (told apart by `outcome`) ──────────────────────────────────────────────────────────────────────────────

/**
 * What `listings.create` answers. Every branch carries the `requestKey` that was sent.
 *  - `created`: a new listing (201).
 *  - `joined`: `mlsNumber` named a listing PE already had; the agent is now an owner (200, `created` false).
 *  - `replayed`: this tenant sent this key with this same entry before; PE wrote nothing and answers the first result
 *    (200; `created` and `notApplied` as first answered).
 *  - `request_key_reused`: this key was used for a different entry (409 REQUEST_KEY_REUSED). Nothing was written:
 *    send the new entry with a new key.
 */
export type ListingCreateOutcome =
  | { outcome: "created"; requestKey: string; listing: ListingDetail; created: true; replayed: false; notApplied: string[] }
  | { outcome: "joined"; requestKey: string; listing: ListingDetail; created: false; replayed: false; notApplied: string[] }
  | { outcome: "replayed"; requestKey: string; listing: ListingDetail; created: boolean; replayed: true; notApplied: string[] }
  | { outcome: "request_key_reused"; requestKey: string; code: "REQUEST_KEY_REUSED"; error: string };

/** The four states of a finished import (200). */
export type ListingImportDoneState = Exclude<ListingImportResult["import"]["state"], "READING">;

/**
 * What `listings.import` answers. Every branch carries the `requestKey` that was sent.
 *  - `done`: the import is finished (200). `import.state` says how: READ or PARTIAL (the listing was written; `listing` is
 *    null only when the agent has since taken it off their list), NOT_A_LISTING or UNREADABLE (nothing was written,
 *    `listing` is null, and `import.reason` says why in words for the agent). In all four, show the form with
 *    `missingFields` marked.
 *  - `reading`: PE is reading the page now, for this request or another paste of it by this agent (202). Not a result:
 *    send the same input with the same `requestKey` again in a moment.
 *  - `request_key_reused`: this key belongs to another paste (409 REQUEST_KEY_REUSED). Nothing was read: send this one
 *    with a new key.
 */
export type ListingImportOutcome =
  | ({ outcome: "done"; requestKey: string; import: ListingImportResult["import"] & { state: ListingImportDoneState } } & Pick<
      ListingImportResult,
      "listing" | "missingFields"
    >)
  | ({ outcome: "reading"; requestKey: string; import: ListingImportResult["import"] & { state: "READING" } } & Pick<
      ListingImportResult,
      "listing" | "missingFields"
    >)
  | { outcome: "request_key_reused"; requestKey: string; code: "REQUEST_KEY_REUSED"; error: string };

/**
 * What `listings.update` answers.
 *  - `updated`: written (200, `merged` false).
 *  - `merged`: the `mlsNumber` re-key found that listing in PE; this one was merged into it (the answer is that
 *    listing, its own id; `notApplied` names what it already had).
 *  - `row_version_conflict`: someone changed the listing first (409); `listing` is the current row. Nothing written.
 *  - `rekey_conflict`: the listing is already keyed to another MLS number (409); `listing` is the current row.
 */
export type ListingUpdateOutcome =
  | { outcome: "updated"; listing: ListingDetail; merged: false; notApplied: string[] }
  | { outcome: "merged"; listing: ListingDetail; merged: true; notApplied: string[] }
  | { outcome: "row_version_conflict"; code: "ROW_VERSION_CONFLICT"; error: string; listing: ListingDetail }
  | { outcome: "rekey_conflict"; code: "REKEY_CONFLICT"; error: string; listing: ListingDetail };
