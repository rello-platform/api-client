// SL-4 (prompt 1515, KA 1494; spec _SPEC-SHARED-LISTING-IMPORT-261219.md §2.2, §3): the client for Property Engine's
// live listings routes (PE main 80479e39, PRs #242 and #243), reached as `rello.service("property-engine").listings` (or
// `createServiceClient({ baseUrl: getPropertyEngineBaseUrl(), apiKey, appSlug }).listings` from an app holding its own
// PE key). `import` (SL-2's route) is Platform KA 5415.
//
// Errors: a request the client can already tell PE would refuse (no tenant, no agent where PE needs one, a requestKey
// outside PE's pattern, a list limit outside 1-100, an unknown status, a rowVersion that is not a whole number ≥ 1, no
// photo) throws ListingInputError before any fetch. PE's answers: 400 RelloValidationError, 401 RelloAuthError, 403
// RelloForbiddenError, 404 RelloNotFoundError ("not found or not yours": PE answers both the same, so no existence
// leaks), 413 / 415 / 500 / 503 RelloError with `statusCode` and PE's body (`{ error, code, field? }`; uploadPhoto's adds
// `retryable?`: ListingPhotoUploadErrorResponse), no
// HTTP answer RelloUnavailableError; 5xx and no answer are retried as the client's other calls are. The four 409s PE
// sends are outcomes, never thrown: REQUEST_KEY_REUSED (create, import), ROW_VERSION_CONFLICT and REKEY_CONFLICT (update).
// Any other 409 throws RelloError as it came: never read as an outcome. create, update and import check the outline of a
// 2xx answer only (a listing with a string id and a number rowVersion, the route's flags, notApplied; for import its id,
// a state that fits the status, the two field lists, the listing or null) and throw RelloError when it is missing; the other calls return PE's 2xx body unchecked (a 204 is undefined). A ListingInputError is thrown
// before anything is sent and carries no listingRequestKey.
import { randomUUID } from "crypto";
import { RelloError } from "./errors.js";
import {
  LISTING_IMPORT_REQUEST_KEY_MAX_LENGTH,
  LISTING_LIST_MAX_LIMIT,
  LISTING_REQUEST_KEY_PATTERN,
  LISTING_STATUSES,
  type ListingCreateInput,
  type ListingCreateOutcome,
  type ListingDetail,
  type ListingDetailResponse,
  type ListingImportDoneState,
  type ListingImportInput,
  type ListingImportOutcome,
  type ListingImportResult,
  type ListingListQuery,
  type ListingListResponse,
  type ListingOwnerRemovedResponse,
  type ListingOwnerScope,
  type ListingPhotoListResponse,
  type ListingPhotoPatchInput,
  type ListingPhotoUploadInput,
  type ListingPhotoUploadResponse,
  type ListingReadScope,
  type ListingUpdateInput,
  type ListingUpdateOutcome,
} from "./types/property-engine-listings.js";

/** A request the client refused before any fetch: `field` names what to fix. Nothing was sent. */
export class ListingInputError extends Error {
  public readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "ListingInputError";
    this.field = field;
  }
}

/**
 * Thrown by `listings.create` and `listings.import` when PE gave no answer the client can read (no HTTP answer, a 5xx, a refusal): the
 * transport's own error (RelloUnavailableError, RelloError, …) with the requestKey that was sent added as
 * `listingRequestKey`, so a retry can send the same key and never enter the listing, or read the page, twice.
 */
export interface ListingRequestKeyCarrier {
  listingRequestKey: string;
}

/** A fresh key for a hand entry or an import (a UUID: 36 of 0-9 a-f and "-", inside LISTING_REQUEST_KEY_PATTERN). */
export function newListingRequestKey(): string {
  return randomUUID();
}

/** How the listings client sends one request: the ServiceClient's transport (retry, circuit breaker, error classes).
 *  A 2xx answers its status and parsed body; anything else throws the transport's error. `multipart: true` sends a
 *  FormData body as multipart (uploadPhoto only); every other body is JSON. `defaultTimeoutMs` replaces the client's 10 s
 *  for this request (import only); a `timeoutMs` the client was given wins over both. */
export type ListingsSend = (
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  options?: { multipart?: boolean; defaultTimeoutMs?: number },
) => Promise<{ status: number; body: unknown }>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ListingInputError(field, `${field} is required (a non-empty string)`);
  }
  return value;
}

function optionalText(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  return requireText(value, field);
}

function query(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, String(v));
  return q.toString();
}

/** A 2xx body that is not the route's answer: thrown as RelloError with the status it came with, never read. */
function unexpected(status: number, path: string, body: unknown): RelloError {
  return new RelloError(`Property Engine answered ${path} with a body that is not the route's answer`, status, path, null, body);
}

/** PE may spend 10 s on the page and 5 s storing what it read; the client's usual 10 s would give up on a slow page that
 *  PE then finishes. */
const IMPORT_TIMEOUT_MS = 20_000;
/** Every finished state PE declares: one it adds is a compile error here until it is listed. */
const IMPORT_DONE_STATES: readonly unknown[] = Object.keys({
  READ: true,
  PARTIAL: true,
  NOT_A_LISTING: true,
  UNREADABLE: true,
} satisfies Record<ListingImportDoneState, true>);

const isListing = (v: unknown): v is ListingDetail => isObject(v) && typeof v.id === "string" && typeof v.rowVersion === "number";

const isImportAnswer = (v: unknown): v is ListingImportResult =>
  isObject(v) &&
  isObject(v.import) &&
  typeof v.import.id === "string" &&
  (v.import.state === "READING" || IMPORT_DONE_STATES.includes(v.import.state)) &&
  isStringList(v.import.fieldsRead) &&
  (v.listing === null || isListing(v.listing)) &&
  isStringList(v.missingFields);

export class PropertyEngineListings {
  constructor(private readonly send: ListingsSend) {}

  /** GET /api/listings: the tenant's (or `agentId`'s) listings, newest change first, one page. */
  async list(q: ListingListQuery): Promise<ListingListResponse> {
    const tenantId = requireText(q?.tenantId, "tenantId");
    const agentId = optionalText(q.agentId, "agentId");
    if (q.status !== undefined && !(LISTING_STATUSES as readonly string[]).includes(q.status)) {
      throw new ListingInputError("status", `status must be one of ${LISTING_STATUSES.join(", ")}`);
    }
    if (q.limit !== undefined && (!Number.isInteger(q.limit) || q.limit < 1 || q.limit > LISTING_LIST_MAX_LIMIT)) {
      throw new ListingInputError("limit", `limit must be a whole number from 1 to ${LISTING_LIST_MAX_LIMIT}`);
    }
    const cursor = optionalText(q.cursor, "cursor");
    const path = `/api/listings?${query({ tenantId, agentId, status: q.status, cursor, limit: q.limit })}`;
    return (await this.send("GET", path)).body as ListingListResponse;
  }

  /** GET /api/listings/{id}: one listing with its photos. RelloNotFoundError = not found or not this tenant's (agent's). */
  async get(id: string, scope: ListingReadScope): Promise<ListingDetailResponse> {
    const path = `${this.listingPath(id)}?${this.scopeQuery(scope)}`;
    return (await this.send("GET", path)).body as ListingDetailResponse;
  }

  /**
   * POST /api/listings: a hand entry. Always sends a requestKey (the caller's, or a new one), returned in every
   * outcome. A thrown error carries it as `listingRequestKey` (ListingRequestKeyCarrier): send the same entry with it
   * again, and PE answers `replayed` without writing twice.
   */
  async create(input: ListingCreateInput): Promise<ListingCreateOutcome> {
    requireText(input?.tenantId, "tenantId");
    requireText(input.agentId, "agentId");
    let requestKey: string;
    if (input.requestKey === undefined) {
      requestKey = newListingRequestKey();
    } else if (typeof input.requestKey === "string" && LISTING_REQUEST_KEY_PATTERN.test(input.requestKey)) {
      requestKey = input.requestKey;
    } else {
      throw new ListingInputError("requestKey", "requestKey must be 8 to 100 characters of A-Z, a-z, 0-9, _ or -");
    }
    const path = "/api/listings";
    let status: number;
    let answer: unknown;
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

  /**
   * POST /api/listings/import: PE reads the pasted page once and fills the agent's listing from it. `done` is a finished
   * import, an unreadable page included; `reading` is not a result: send the same input again in a moment. Once the
   * request was sent, a thrown error carries the key as `listingRequestKey`: sending the same input again is safe and
   * answers with what PE stored. Waits up to 20 s, or the `timeoutMs` the client was given.
   */
  async import(input: ListingImportInput): Promise<ListingImportOutcome> {
    requireText(input?.tenantId, "tenantId");
    requireText(input.agentId, "agentId");
    requireText(input.url, "url");
    const requestKey = requireText(input.requestKey, "requestKey");
    if (requestKey.trim().length > LISTING_IMPORT_REQUEST_KEY_MAX_LENGTH) {
      throw new ListingInputError("requestKey", `requestKey must be at most ${LISTING_IMPORT_REQUEST_KEY_MAX_LENGTH} characters`);
    }
    const path = "/api/listings/import";
    try {
      const { status, body } = await this.send("POST", path, input, { defaultTimeoutMs: IMPORT_TIMEOUT_MS });
      if (isImportAnswer(body)) {
        const { import: imported, listing, missingFields } = body;
        const { state } = imported;
        if (status === 202 && state === "READING") return { outcome: "reading", requestKey, import: { ...imported, state }, listing, missingFields };
        if (status === 200 && state !== "READING") return { outcome: "done", requestKey, import: { ...imported, state }, listing, missingFields };
      }
      throw unexpected(status, path, body);
    } catch (err) {
      if (err instanceof RelloError && err.statusCode === 409 && isObject(err.body) && err.body.code === "REQUEST_KEY_REUSED") {
        return { outcome: "request_key_reused", requestKey, code: "REQUEST_KEY_REUSED", error: String(err.body.error ?? "") };
      }
      if (isObject(err)) Object.defineProperty(err, "listingRequestKey", { value: requestKey, enumerable: true });
      throw err;
    }
  }

  /** PATCH /api/listings/{id} with the `rowVersion` last read. A conflict is an outcome carrying the current listing. */
  async update(id: string, input: ListingUpdateInput): Promise<ListingUpdateOutcome> {
    const path = this.listingPath(id);
    requireText(input?.tenantId, "tenantId");
    if (typeof input.rowVersion !== "number" || !Number.isInteger(input.rowVersion) || input.rowVersion < 1) {
      throw new ListingInputError("rowVersion", "rowVersion must be the listing's rowVersion as last read (a whole number of at least 1)");
    }
    let status: number;
    let answer: unknown;
    try {
      ({ status, body: answer } = await this.send("PATCH", path, input));
    } catch (err) {
      if (err instanceof RelloError && err.statusCode === 409 && isObject(err.body) && isListing(err.body.listing)) {
        const { code, listing } = err.body;
        const error = String(err.body.error ?? "");
        if (code === "ROW_VERSION_CONFLICT") return { outcome: "row_version_conflict", code, error, listing };
        if (code === "REKEY_CONFLICT") return { outcome: "rekey_conflict", code, error, listing };
      }
      throw err;
    }
    if (!isObject(answer) || !isListing(answer.listing) || typeof answer.merged !== "boolean" || !isStringList(answer.notApplied)) {
      throw unexpected(status, path, answer);
    }
    const { listing, notApplied } = answer;
    return answer.merged
      ? { outcome: "merged", listing, merged: true, notApplied }
      : { outcome: "updated", listing, merged: false, notApplied };
  }

  /** POST /api/listings/{id}/photos (multipart: `photo`, optional `roomLabel`). The same file again answers 200
   *  `duplicate: true` with the first photo. A refusal throws the package's error class with PE's body, typed
   *  `ListingPhotoUploadErrorResponse`: a 503 `PHOTO_STORE_FAILED` carries `retryable: true` (send the same file again). */
  async uploadPhoto(id: string, input: ListingPhotoUploadInput): Promise<ListingPhotoUploadResponse> {
    const path = `${this.listingPath(id)}/photos?${this.scopeQuery(input)}`;
    if (typeof Blob === "undefined" || !(input.photo instanceof Blob)) {
      throw new ListingInputError("photo", "photo must be a Blob or File (one JPEG, PNG or WebP of at most 15 MB)");
    }
    const form = new FormData();
    form.append("photo", input.photo, optionalText(input.fileName, "fileName") ?? "photo");
    if (input.roomLabel !== undefined && input.roomLabel !== null) form.append("roomLabel", input.roomLabel);
    return (await this.send("POST", path, form, { multipart: true })).body as ListingPhotoUploadResponse;
  }

  /** PATCH /api/listings/{id}/photos/{photoId}: position, room label, or primary. Answers the listing's photo list. */
  async updatePhoto(id: string, photoId: string, input: ListingPhotoPatchInput): Promise<ListingPhotoListResponse> {
    const path = `${this.listingPath(id)}/photos/${encodeURIComponent(requireText(photoId, "photoId"))}`;
    requireText(input?.tenantId, "tenantId");
    return (await this.send("PATCH", path, input)).body as ListingPhotoListResponse;
  }

  /** DELETE /api/listings/{id}/owner: takes the listing off THIS agent's list (their owner row). The listing, its
   *  photos and every other owner stay. Again answers 200 `alreadyRemoved: true`. */
  async removeFromMyList(id: string, scope: ListingOwnerScope): Promise<ListingOwnerRemovedResponse> {
    const listing = this.listingPath(id);
    const tenantId = requireText(scope?.tenantId, "tenantId");
    const agentId = requireText(scope.agentId, "agentId");
    return (await this.send("DELETE", `${listing}/owner?${query({ tenantId, agentId })}`)).body as ListingOwnerRemovedResponse;
  }

  private listingPath(id: string): string {
    return `/api/listings/${encodeURIComponent(requireText(id, "id"))}`;
  }

  private scopeQuery(scope: ListingReadScope): string {
    const tenantId = requireText(scope?.tenantId, "tenantId");
    return query({ tenantId, agentId: optionalText(scope.agentId, "agentId") });
  }
}
