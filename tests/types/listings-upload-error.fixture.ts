// Type fixture for tests/listings-pe-types-sl4.test.mjs (PLATFORM AUDIT 464 GD-8235). Compiled against the BUILT
// dist/index.d.ts. PE's photo route sends `retryable: true` with 503 PHOTO_STORE_FAILED; PE's ListingErrorResponse (the
// pinned copy, verbatim) has no such field, so the client's upload error type adds it, optional, and nothing else.
import type * as PE from "../fixtures/pe-d20a77a6/listings-types.js";
import type * as C from "../../dist/index.js";
import { RelloError } from "../../dist/index.js";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Same<A, B> = Equal<A, B> extends true ? true : never;

export const uploadError: Same<C.ListingPhotoUploadErrorResponse, PE.ListingErrorResponse & { retryable?: boolean }> = true;
export const peErrorUnchanged: Same<C.ListingErrorResponse, PE.ListingErrorResponse> = true;

/** What a caller of uploadPhoto writes: a 503 it may send again. */
export function mayRetryUpload(e: unknown): boolean {
  if (!(e instanceof RelloError) || e.statusCode !== 503) return false;
  const body = e.body as C.ListingPhotoUploadErrorResponse;
  return body.code === "PHOTO_STORE_FAILED" && body.retryable === true;
}
