// Shared listing import (SL-1, Platform KA prompt 5266). The ONE place the listing API's response types live
// (spec _SPEC-SHARED-LISTING-IMPORT-261219.md §3.3). Each route file re-exports the type it answers with; readers
// (Rello, Newsletter Studio, Open House Hub, Home Scout) take them through @rello-platform/api-client (SL-4), never a
// copy of their own.

/** The seven statuses a listing can be in (the "Listing_status_check" CHECK holds the same list). */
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

/** SL-3's status event body; declared here so the one types file is complete. Built field by field: no person. */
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

// ─── Route answers ────────────────────────────────────────────────────────────────────────────────────────────────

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
  /** Prompt 5286: true = this tenant sent this `requestKey` with this same entry before; the answer is that entry's
   *  (same listing, `created` and `notApplied` as first answered) and nothing was written. Always 200. */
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
