/**
 * Property Engine's farm-area routes (FARMS-SPEC-261211 §4.2, F-P3a; Platform KA prompt 3422).
 *
 * Four reads PE serves to a platform key holding `farm-areas:read` (`@rello-platform/permissions`):
 *   GET  /api/farm-areas/search?q=<ZIP or city>
 *   GET  /api/farm-areas/streets?zip=<ZIP>
 *   POST /api/farm-areas/summary  { zip, streetKeys[] }
 *   POST /api/farm-areas/homes    { zip, streetKeys[], cursor? }
 *
 * No tenant goes to PE: these routes read platform-wide public parcel records, take no tenant from the request, and
 * refuse an unknown body key (a `tenantId` among them) with a 400 (PE src/lib/farm-area/request.ts:4-5).
 *
 * Every limit below is PE's own, copied with its file and line at Property-Engine origin/main b16e93c37 (F-04, PE #205).
 * A method refuses a request over one of them by throwing FarmAreaLimitError BEFORE any fetch, so a caller can't
 * send more than PE takes without a visible edit (04 rule 2: a caller honours the receiving app's stated limits).
 * If PE moves a limit, this file moves with it in the same release.
 *
 * Types are PE's response types, written out here (this package has no shared PE farm section to import from).
 */
import { RelloError, RelloUnavailableError } from "./errors.js";

// ---------------------------------------------------------------------------
// PE's limits (Property-Engine @ b16e93c37)
// ---------------------------------------------------------------------------

/** Most street keys one summary or homes request may name. PE src/lib/farm-area/http.ts:30 `MAX_STREETS` @ b16e93c37. */
export const FARM_AREA_MAX_STREETS = 1000;

/** Fewest street keys one summary or homes request may name. PE src/lib/farm-area/request.ts:16 `.min(1)` @ b16e93c37. */
export const FARM_AREA_MIN_STREETS = 1;

/** Longest street key PE accepts. PE src/lib/farm-area/street-key.ts:23 `MAX_STREET_KEY_LENGTH` @ b16e93c37. */
export const FARM_AREA_MAX_STREET_KEY_LENGTH = 200;

/** Largest request body PE reads, in UTF-8 bytes (413 above it). PE src/lib/farm-area/http.ts:33 `MAX_BODY_BYTES` @ b16e93c37. */
export const FARM_AREA_MAX_BODY_BYTES = 256 * 1024;

/** Most homes one homes page returns; page on with `nextCursor`. PE src/lib/farm-area/http.ts:22 `MAX_HOMES_PER_PAGE` @ b16e93c37. */
export const FARM_AREA_MAX_HOMES_PER_PAGE = 500;

/** Most ZIPs a city search returns in `results`. PE src/lib/farm-area/http.ts:36 `MAX_SEARCH_ZIPS` @ b16e93c37. */
export const FARM_AREA_MAX_SEARCH_ZIPS = 30;

/** Longest search query PE accepts. PE src/lib/farm-area/request.ts:32 `.max(100)` @ b16e93c37. */
export const FARM_AREA_MAX_QUERY_LENGTH = 100;

/** Longest cursor PE accepts. PE src/lib/farm-area/request.ts:24 `.max(1000)` @ b16e93c37. */
export const FARM_AREA_MAX_CURSOR_LENGTH = 1000;

/** Seconds PE asks a caller to wait after a 503 DATA_UNAVAILABLE. PE src/lib/farm-area/http.ts:38 `RETRY_AFTER_SECONDS` @ b16e93c37. */
export const FARM_AREA_RETRY_AFTER_SECONDS = 30;

const ZIP = /^\d{5}$/;
/** PE src/lib/farm-area/request.ts:33: a 5-digit ZIP, or a city (letters first, then letters, spaces, . ' -). */
const CITY = /^[A-Za-z][A-Za-z .'-]*$/;

// ---------------------------------------------------------------------------
// Types (PE src/app/api/farm-areas/*/route.ts, src/lib/farm-area/{area,summary,http}.ts,
// src/lib/farm/serialize-farm-home.ts @ b16e93c37)
// ---------------------------------------------------------------------------

/** PE src/lib/farm-area/http.ts:40. */
export const FARM_AREA_ERROR_CODES = [
  "BAD_JSON",
  "PAYLOAD_TOO_LARGE",
  "VALIDATION_ERROR",
  "DATA_UNAVAILABLE",
  "INTERNAL_ERROR",
] as const;
export type FarmAreaErrorCode = (typeof FARM_AREA_ERROR_CODES)[number];

/** PE src/lib/farm-area/http.ts:42. */
export interface FarmAreaErrorBody {
  success: false;
  code: FarmAreaErrorCode;
  error: string;
  field?: string;
}

/** PE src/app/api/farm-areas/search/route.ts:25. */
export type FarmAreaSearchResult =
  | { zip: string; coverage: "not_loaded"; homes: 0 }
  | { zip: string; coverage: "loaded"; label: string; homes: number; ownerNamesOnRecord: number };

/** PE src/app/api/farm-areas/search/route.ts:29. */
export interface FarmAreaSearchResponse {
  success: true;
  query: { kind: "zip" | "city"; value: string };
  /** "not_loaded" when nothing PE holds answers the query (a city with no Utah parcel record). */
  coverage: "loaded" | "not_loaded";
  results: FarmAreaSearchResult[];
  /**
   * City queries: how many ZIPs the city spans. Only the first FARM_AREA_MAX_SEARCH_ZIPS (by ZIP) are in `results`,
   * and PE still answers 200 (GD-4829): compare with `farmAreaSearchIsPartial`.
   */
  zipsMatched?: number;
}

/** PE src/lib/farm-area/area.ts:37. */
export interface FarmAreaStreet {
  streetKey: string;
  name: string;
  homes: number;
  ownerNamesOnRecord: number;
}

/** PE src/app/api/farm-areas/streets/route.ts:22. */
export type FarmAreaStreetsResponse =
  | { success: true; zip: string; coverage: "not_loaded"; homes: 0; streets: [] }
  | { success: true; zip: string; coverage: "loaded"; homes: number; ownerNamesOnRecord: number; streets: FarmAreaStreet[] };

/** PE src/lib/farm-area/summary.ts:33. */
export interface FarmAreaReason {
  key: string;
  checkable: number;
  count: number;
  asOf?: string;
}

/** PE src/lib/farm-area/summary.ts:40. */
export interface FarmAreaSummaryCoverage {
  propertyTax: { n: number; year?: number };
  ownerNameAndMailing: { n: number; asOf?: string };
  value: { n: number; asOf?: string };
}

/** PE src/lib/farm-area/summary.ts:46. */
export interface FarmAreaZipMarket {
  medianSale?: number;
  daysOnMarket?: number;
  asOf?: string;
}

/** PE src/lib/farm-area/summary.ts:52. */
export interface FarmAreaSummaryFigures {
  homes: number;
  coverage: FarmAreaSummaryCoverage;
  reasons: FarmAreaReason[];
  zipMarket: FarmAreaZipMarket;
  medianValue?: { value: number; asOf?: string };
}

/** PE src/app/api/farm-areas/summary/route.ts:27. */
export type FarmAreaSummaryResponse =
  | { success: true; zip: string; homes: 0; coverage: "not_loaded" }
  | ({ success: true; zip: string; unknownStreetKeys: string[] } & FarmAreaSummaryFigures);

/** PE src/lib/farm/serialize-farm-home.ts:51. */
export interface FarmAddress {
  street: string;
  unit?: string;
  city: string;
  state: string;
  zip: string;
}

/**
 * PE src/lib/farm/serialize-farm-home.ts:59 plus `streetKey` (src/lib/farm-area/area.ts:35). `ownerName` and
 * `mailing` are absent (no key at all) where PE has none on record, a source-use rule says no names, or the mailing
 * address is on the takedown list.
 */
export interface FarmAreaHome {
  parcelKey: string;
  address: FarmAddress;
  ownerName?: string;
  mailing?: FarmAddress;
  value?: { amount: number; asOf?: string };
  tax?: { amount: number; year: number };
  ownedSince?: { year: number; source: string };
  streetKey: string;
}

/** PE src/app/api/farm-areas/homes/route.ts:29. */
export type FarmAreaHomesResponse =
  | { success: true; zip: string; coverage: "not_loaded"; homes: []; nextCursor: null }
  | { success: true; zip: string; coverage: "loaded"; homes: FarmAreaHome[]; nextCursor: string | null; unknownStreetKeys: string[] };

/** PE src/lib/farm-area/request.ts:19 (strict: no other key). */
export interface FarmAreaSummaryRequest {
  zip: string;
  streetKeys: string[];
}

/** PE src/lib/farm-area/request.ts:21 (strict: no other key). */
export interface FarmAreaHomesRequest {
  zip: string;
  streetKeys: string[];
  /** The previous page's `nextCursor`; omit (or null) for the first page. */
  cursor?: string | null;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * A request this client refused before sending it, because PE would refuse it: over or under one of PE's limits
 * above, or a malformed ZIP or query. No fetch was made. `limit` is the PE constant's value where one applies.
 */
export class FarmAreaLimitError extends Error {
  public readonly field: string;
  public readonly limit: number | null;
  public readonly actual: number | null;

  constructor(message: string, field: string, limit: number | null = null, actual: number | null = null) {
    super(message);
    this.name = "FarmAreaLimitError";
    this.field = field;
    this.limit = limit;
    this.actual = actual;
  }
}

/**
 * PE answered a farm-area request with a non-2xx status, or with a 2xx body that is not a farm-area answer.
 * Never an empty result in place of a failed read (unknown is not absent).
 *
 *  - `status`: the HTTP status (200 for an unreadable 2xx body).
 *  - `code`: PE's `code` (FARM_AREA_ERROR_CODES) when the body carries one; `null` when it does not (PE's auth
 *    refusals, an HTML 502, an empty body). No code is made up.
 *  - `field`: PE's `field` on a VALIDATION_ERROR, when given.
 *  - `cause`: the transport's RelloError for a non-2xx (its subclass: RelloAuthError, RelloForbiddenError …).
 *
 * A 503 DATA_UNAVAILABLE means PE could not read its data: nothing was counted; retry after
 * FARM_AREA_RETRY_AFTER_SECONDS. A request that got no HTTP answer at all (timeout, network failure, open circuit)
 * is NOT this error: it stays RelloUnavailableError.
 */
export class FarmAreaApiError extends RelloError {
  public readonly status: number;
  public readonly code: string | null;
  public readonly field: string | null;
  public readonly cause: RelloError | null;

  constructor(path: string, status: number, body: unknown, cause: RelloError | null, message?: string) {
    const parsed = readErrorBody(body);
    const codeText = parsed.code ? ` ${parsed.code}` : "";
    super(
      message ?? `Property Engine farm-area request refused (${status}${codeText}): ${path}`,
      status,
      path,
      cause?.requestId ?? null,
      body,
    );
    this.name = "FarmAreaApiError";
    this.status = status;
    this.code = parsed.code;
    this.field = parsed.field;
    this.cause = cause;
  }
}

function readErrorBody(body: unknown): { code: string | null; field: string | null } {
  if (!body || typeof body !== "object") return { code: null, field: null };
  const b = body as Record<string, unknown>;
  const code = typeof b.code === "string" && b.code !== "" ? b.code : null;
  const field = typeof b.field === "string" && b.field !== "" ? b.field : null;
  return { code, field };
}

/**
 * GD-4829: a city spanning more than FARM_AREA_MAX_SEARCH_ZIPS ZIPs answers 200 with the first 30, and `zipsMatched`
 * carries the true count. Until PE answers 400 instead, a caller checks this and says the list is partial.
 */
export function farmAreaSearchIsPartial(res: FarmAreaSearchResponse): boolean {
  return typeof res.zipsMatched === "number" && res.zipsMatched > res.results.length;
}

// ---------------------------------------------------------------------------
// Request checks (all before any fetch)
// ---------------------------------------------------------------------------

export function assertFarmAreaQuery(q: unknown): string {
  if (typeof q !== "string") throw new FarmAreaLimitError("q must be a string", "q");
  const t = q.trim();
  if (t.length === 0) throw new FarmAreaLimitError("q is required", "q");
  if (t.length > FARM_AREA_MAX_QUERY_LENGTH) {
    throw new FarmAreaLimitError(`q is at most ${FARM_AREA_MAX_QUERY_LENGTH} characters`, "q", FARM_AREA_MAX_QUERY_LENGTH, t.length);
  }
  if (!ZIP.test(t) && !CITY.test(t)) throw new FarmAreaLimitError("q must be a 5-digit ZIP or a city name", "q");
  return t;
}

export function assertFarmAreaZip(zip: unknown): string {
  if (typeof zip !== "string" || !ZIP.test(zip.trim())) throw new FarmAreaLimitError("zip must be a 5-digit ZIP", "zip");
  return zip.trim();
}

export function assertFarmAreaStreetKeys(streetKeys: unknown): string[] {
  if (!Array.isArray(streetKeys)) throw new FarmAreaLimitError("streetKeys must be an array", "streetKeys");
  if (streetKeys.length < FARM_AREA_MIN_STREETS) {
    throw new FarmAreaLimitError("name at least one street", "streetKeys", FARM_AREA_MIN_STREETS, streetKeys.length);
  }
  if (streetKeys.length > FARM_AREA_MAX_STREETS) {
    throw new FarmAreaLimitError(
      `at most ${FARM_AREA_MAX_STREETS} streets (Property Engine's MAX_STREETS); split the request`,
      "streetKeys",
      FARM_AREA_MAX_STREETS,
      streetKeys.length,
    );
  }
  streetKeys.forEach((k, i) => {
    if (typeof k !== "string" || k.length === 0 || k.length > FARM_AREA_MAX_STREET_KEY_LENGTH) {
      throw new FarmAreaLimitError(
        `streetKeys[${i}] must be a street key of 1 to ${FARM_AREA_MAX_STREET_KEY_LENGTH} characters`,
        `streetKeys.${i}`,
        FARM_AREA_MAX_STREET_KEY_LENGTH,
        typeof k === "string" ? k.length : null,
      );
    }
  });
  return streetKeys as string[];
}

function assertCursor(cursor: unknown): string | null {
  if (cursor === undefined || cursor === null) return null;
  if (typeof cursor !== "string" || cursor.length === 0 || cursor.length > FARM_AREA_MAX_CURSOR_LENGTH) {
    throw new FarmAreaLimitError(
      `cursor must be the previous page's nextCursor (1 to ${FARM_AREA_MAX_CURSOR_LENGTH} characters)`,
      "cursor",
      FARM_AREA_MAX_CURSOR_LENGTH,
      typeof cursor === "string" ? cursor.length : null,
    );
  }
  return cursor;
}

function assertBodySize(body: unknown): void {
  const bytes = new TextEncoder().encode(JSON.stringify(body)).length;
  if (bytes > FARM_AREA_MAX_BODY_BYTES) {
    throw new FarmAreaLimitError(
      `request body is ${bytes} bytes; Property Engine reads at most ${FARM_AREA_MAX_BODY_BYTES}`,
      "body",
      FARM_AREA_MAX_BODY_BYTES,
      bytes,
    );
  }
}

export function farmAreaSummaryBody(input: FarmAreaSummaryRequest): FarmAreaSummaryRequest {
  const body = { zip: assertFarmAreaZip(input?.zip), streetKeys: assertFarmAreaStreetKeys(input?.streetKeys) };
  assertBodySize(body);
  return body;
}

export function farmAreaHomesBody(input: FarmAreaHomesRequest): FarmAreaHomesRequest {
  const cursor = assertCursor(input?.cursor);
  const body: FarmAreaHomesRequest = {
    zip: assertFarmAreaZip(input?.zip),
    streetKeys: assertFarmAreaStreetKeys(input?.streetKeys),
    ...(cursor !== null ? { cursor } : {}),
  };
  assertBodySize(body);
  return body;
}

// ---------------------------------------------------------------------------
// Answer checks
// ---------------------------------------------------------------------------

/** A transport error from a request PE answered → FarmAreaApiError; anything else (no HTTP answer) unchanged. */
export function toFarmAreaError(err: unknown, path: string): unknown {
  if (err instanceof RelloError && !(err instanceof RelloUnavailableError) && !(err instanceof FarmAreaApiError)) {
    return new FarmAreaApiError(path, err.statusCode, err.body, err);
  }
  return err;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * A 2xx PE sent is a farm-area answer only when it says `success: true` and carries its coverage and list field
 * (`listField`; `null` = the summary, whose `coverage` is "not_loaded" or the counts object). Anything else is
 * FarmAreaApiError with status 200 and no code: never read as an empty area.
 */
export function assertFarmAreaAnswer<T>(value: unknown, path: string, listField: "results" | "streets" | "homes" | null): T {
  const fail = (why: string) =>
    new FarmAreaApiError(path, 200, value, null, `Property Engine farm-area answer unreadable (${why}): ${path}`);
  if (!isObject(value) || value.success !== true) throw fail("no success: true");
  if (listField === null) {
    // The summary: `coverage` is the word "not_loaded" (homes 0), or the coverage counts object with a homes count.
    if (value.coverage === "not_loaded") return value as T;
    if (!isObject(value.coverage) || typeof value.homes !== "number" || !Array.isArray(value.reasons)) {
      throw fail("no coverage counts");
    }
    return value as T;
  }
  if (value.coverage !== "loaded" && value.coverage !== "not_loaded") throw fail("no coverage");
  if (listField === "results" || listField === "streets") {
    if (!Array.isArray(value[listField])) throw fail(`no ${listField} list`);
  }
  if (listField === "homes") {
    if (!Array.isArray(value.homes)) throw fail("no homes list");
    if (value.nextCursor !== null && typeof value.nextCursor !== "string") throw fail("no nextCursor");
    if (value.homes.length > FARM_AREA_MAX_HOMES_PER_PAGE) throw fail("more homes than one page holds");
  }
  return value as T;
}
