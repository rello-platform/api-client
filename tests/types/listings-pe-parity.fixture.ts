// Type fixture for tests/listings-pe-types-sl4.test.mjs (SL-4, prompt 1515). Compiled with the TypeScript API against
// the BUILT dist/index.d.ts, as a consumer sees it. Every listing type the package exports must be EXACTLY Property
// Engine's own (tests/fixtures/pe-80479e39/listings-types.ts, a verbatim copy of PE src/lib/listings/types.ts at
// 80479e39, sha256 in tests/fixtures/pe-80479e39/SOURCE.json): a field renamed, added, dropped, made optional or
// given another type on either side is a compile error on that type's line.
import type * as PE from "../fixtures/pe-80479e39/listings-types.js";
import type * as C from "../../dist/index.js";

/** True only when A and B are the same type (each assignable to the other is not enough: optional vs required). */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Same<A, B> = Equal<A, B> extends true ? true : never;

export const statuses: Same<typeof PE.LISTING_STATUSES, typeof C.LISTING_STATUSES> = true;
export const status: Same<PE.ListingStatus, C.ListingStatus> = true;
export const factSource: Same<PE.ListingFactSource, C.ListingFactSource> = true;
export const ownerVia: Same<PE.ListingOwnerVia, C.ListingOwnerVia> = true;
export const pageAgentMatch: Same<PE.ListingPageAgentMatch, C.ListingPageAgentMatch> = true;
export const photoState: Same<PE.ListingPhotoState, C.ListingPhotoState> = true;
export const summary: Same<PE.ListingSummary, C.ListingSummary> = true;
export const photoView: Same<PE.ListingPhotoView, C.ListingPhotoView> = true;
export const detail: Same<PE.ListingDetail, C.ListingDetail> = true;
export const importResult: Same<PE.ListingImportResult, C.ListingImportResult> = true;
export const statusEvent: Same<PE.ListingStatusEventPayload, C.ListingStatusEventPayload> = true;
export const listResponse: Same<PE.ListingListResponse, C.ListingListResponse> = true;
export const detailResponse: Same<PE.ListingDetailResponse, C.ListingDetailResponse> = true;
export const createResponse: Same<PE.ListingCreateResponse, C.ListingCreateResponse> = true;
export const patchResponse: Same<PE.ListingPatchResponse, C.ListingPatchResponse> = true;
export const conflictResponse: Same<PE.ListingConflictResponse, C.ListingConflictResponse> = true;
export const photoUploadResponse: Same<PE.ListingPhotoUploadResponse, C.ListingPhotoUploadResponse> = true;
export const photoListResponse: Same<PE.ListingPhotoListResponse, C.ListingPhotoListResponse> = true;
export const ownerRemovedResponse: Same<PE.ListingOwnerRemovedResponse, C.ListingOwnerRemovedResponse> = true;
export const errorResponse: Same<PE.ListingErrorResponse, C.ListingErrorResponse> = true;

// The request shapes are the client's (PE parses bodies, it exports no request type): their keys must be exactly PE's
// whitelists, which tests/listings-pe-types-sl4.test.mjs reads out of PE's validate.ts and compares with these lists.
export const createKeys: Same<keyof C.ListingCreateInput, (typeof C.LISTING_CREATE_FIELDS)[number]> = true;
export const updateKeys: Same<keyof C.ListingUpdateInput, (typeof C.LISTING_PATCH_FIELDS)[number]> = true;
export const photoPatchKeys: Same<keyof C.ListingPhotoPatchInput, (typeof C.LISTING_PHOTO_PATCH_FIELDS)[number]> = true;
export const importKeys: Same<keyof C.ListingImportInput, (typeof C.LISTING_IMPORT_FIELDS)[number]> = true;
export const factKeys: Same<keyof C.ListingFactsInput, (typeof C.LISTING_FACT_FIELDS)[number]> = true;

// Every outcome a caller can be handed is told apart by `outcome`, and a switch over it can be exhaustive.
export function createLine(o: C.ListingCreateOutcome): string {
  switch (o.outcome) {
    case "created":
    case "joined":
      return `${o.listing.id} ${o.requestKey} ${o.notApplied.length}`;
    case "replayed":
      return `${o.listing.id} ${o.created} ${o.requestKey}`;
    case "request_key_reused":
      return `${o.requestKey} ${o.error}`;
    default: {
      const none: never = o;
      return none;
    }
  }
}
export function updateLine(o: C.ListingUpdateOutcome): string {
  switch (o.outcome) {
    case "updated":
    case "merged":
      return `${o.listing.rowVersion} ${o.notApplied.join(",")}`;
    case "row_version_conflict":
    case "rekey_conflict":
      return `${o.listing.rowVersion} ${o.error}`;
    default: {
      const none: never = o;
      return none;
    }
  }
}
