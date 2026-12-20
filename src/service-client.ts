import { randomUUID } from "crypto";
import {
  RelloError,
  RelloNotFoundError,
  RelloAuthError,
  RelloForbiddenError,
  RelloValidationError,
  RelloRateLimitError,
  RelloUnavailableError,
} from "./errors.js";
import { withRetry } from "./retry.js";
import { getPropertyEngineHeaders } from "./get-property-engine-headers.js";
import { PropertyEngineListings } from "./property-engine-listings.js";
import { CircuitBreaker } from "./circuit-breaker.js";
import type {
  AddressNormalizeRequest,
  AddressNormalizeResponse,
} from "./types/address-normalize.js";
import type {
  PropertyAutofillRequest,
  PropertyAutofillResponse,
} from "./types/property-autofill.js";
import {
  assertFarmAreaAnswer,
  assertFarmAreaQuery,
  assertFarmAreaZip,
  farmAreaHomesBody,
  farmAreaSummaryBody,
  toFarmAreaError,
  type FarmAreaHomesRequest,
  type FarmAreaHomesResponse,
  type FarmAreaSearchResponse,
  type FarmAreaStreetsResponse,
  type FarmAreaSummaryRequest,
  type FarmAreaSummaryResponse,
} from "./property-engine-farm-areas.js";

/** A request's timeout when the client was given none. */
const DEFAULT_TIMEOUT_MS = 10_000;

export interface ServiceClientConfig {
  /** Base URL of the target service (e.g., process.env.NEWSLETTER_STUDIO_URL). */
  baseUrl: string;
  /** API key for the target service. */
  apiKey: string;
  /** This app's slug, sent as X-App-Slug. */
  appSlug: string;
  /** Request timeout in milliseconds, for every call. Default: 10000 (`listings.import`: 20000). */
  timeoutMs?: number;
  /** Number of retry attempts. Default: 3. */
  retryAttempts?: number;
}

/**
 * Generic service-to-service client for spoke-to-spoke calls.
 * Provides the same retry, circuit breaker, and error handling
 * as the Rello client, but targets any platform service.
 */
export class ServiceClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly appSlug: string;
  private readonly timeoutMs: number | undefined;
  private readonly retryAttempts: number;
  private readonly circuitBreaker: CircuitBreaker;
  private listingsClient: PropertyEngineListings | undefined;

  constructor(config: ServiceClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiKey = config.apiKey;
    this.appSlug = config.appSlug;
    this.timeoutMs = config.timeoutMs;
    this.retryAttempts = config.retryAttempts ?? 3;
    this.circuitBreaker = new CircuitBreaker();
  }

  async post<T>(
    path: string,
    body: unknown,
    tenantId?: string
  ): Promise<T> {
    return this.request<T>("POST", path, body, tenantId);
  }

  async get<T>(
    path: string,
    tenantId?: string
  ): Promise<T> {
    return this.request<T>("GET", path, undefined, tenantId);
  }

  async patch<T>(
    path: string,
    body: unknown,
    tenantId?: string
  ): Promise<T> {
    return this.request<T>("PATCH", path, body, tenantId);
  }

  async delete<T>(
    path: string,
    tenantId?: string
  ): Promise<T> {
    return this.request<T>("DELETE", path, undefined, tenantId);
  }

  /**
   * SL-4 — Property Engine's listings routes (bind this client to PE: `rello.service("property-engine")`, or
   * `createServiceClient({ baseUrl: getPropertyEngineBaseUrl(), apiKey, appSlug })`): `list`, `get`, `create`,
   * `import`, `update`, `uploadPhoto`, `updatePhoto`, `removeFromMyList`. Sent with
   * `getPropertyEngineHeaders(apiKey)` through this client's retry, circuit breaker and error classes. See src/property-engine-listings.ts for the outcomes and
   * errors. Other targets will 404.
   */
  get listings(): PropertyEngineListings {
    this.listingsClient ??= new PropertyEngineListings((method, path, body, options) =>
      this.send(method, path, body, undefined, getPropertyEngineHeaders(this.apiKey), options?.multipart === true, options?.defaultTimeoutMs),
    );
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
  async addressNormalize(
    input: AddressNormalizeRequest,
    tenantId: string,
  ): Promise<AddressNormalizeResponse> {
    return this.post<AddressNormalizeResponse>(
      "/api/address-normalize",
      input,
      tenantId,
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
  async propertyAutofill(
    input: PropertyAutofillRequest,
    tenantId: string,
  ): Promise<PropertyAutofillResponse> {
    return this.post<PropertyAutofillResponse>(
      "/api/property-autofill",
      input,
      tenantId,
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
  async farmAreaSearch(q: string): Promise<FarmAreaSearchResponse> {
    const query = assertFarmAreaQuery(q);
    const path = `/api/farm-areas/search?q=${encodeURIComponent(query)}`;
    const answer = await this.get<unknown>(path).catch((err: unknown) => {
      throw toFarmAreaError(err, path);
    });
    return assertFarmAreaAnswer<FarmAreaSearchResponse>(answer, path, "results");
  }

  /**
   * FARMS F-04 — `GET /api/farm-areas/streets?zip=` on Property Engine: the ZIP's streets with their shown homes.
   * One 5-digit ZIP; anything else throws FarmAreaLimitError before any fetch. Errors as `farmAreaSearch`.
   */
  async farmAreaStreets(zip: string): Promise<FarmAreaStreetsResponse> {
    const z = assertFarmAreaZip(zip);
    const path = `/api/farm-areas/streets?zip=${encodeURIComponent(z)}`;
    const answer = await this.get<unknown>(path).catch((err: unknown) => {
      throw toFarmAreaError(err, path);
    });
    return assertFarmAreaAnswer<FarmAreaStreetsResponse>(answer, path, "streets");
  }

  /**
   * FARMS F-04 — `POST /api/farm-areas/summary` on Property Engine: what the selected streets hold.
   * `streetKeys`: FARM_AREA_MIN_STREETS..FARM_AREA_MAX_STREETS keys of at most FARM_AREA_MAX_STREET_KEY_LENGTH
   * characters, the body at most FARM_AREA_MAX_BODY_BYTES: outside those throws FarmAreaLimitError before any
   * fetch (split a larger selection). Errors as `farmAreaSearch`.
   */
  async farmAreaSummary(input: FarmAreaSummaryRequest): Promise<FarmAreaSummaryResponse> {
    const body = farmAreaSummaryBody(input);
    const path = "/api/farm-areas/summary";
    const answer = await this.post<unknown>(path, body).catch((err: unknown) => {
      throw toFarmAreaError(err, path);
    });
    return assertFarmAreaAnswer<FarmAreaSummaryResponse>(answer, path, null);
  }

  /**
   * FARMS F-04 — `POST /api/farm-areas/homes` on Property Engine: one page of the selected streets' shown homes,
   * at most FARM_AREA_MAX_HOMES_PER_PAGE, ordered by parcelKey. Page on with the answer's `nextCursor` (null on the
   * last page); a cursor belongs to its own ZIP and street selection (PE answers 400 otherwise). Street and body
   * limits as `farmAreaSummary`, checked before any fetch. Errors as `farmAreaSearch`.
   */
  async farmAreaHomes(input: FarmAreaHomesRequest): Promise<FarmAreaHomesResponse> {
    const body = farmAreaHomesBody(input);
    const path = "/api/farm-areas/homes";
    const answer = await this.post<unknown>(path, body).catch((err: unknown) => {
      throw toFarmAreaError(err, path);
    });
    return assertFarmAreaAnswer<FarmAreaHomesResponse>(answer, path, "homes");
  }

  private async request<T>(
    method: string,
    path: string,
    body: unknown,
    tenantId?: string
  ): Promise<T> {
    return (await this.send(method, path, body, tenantId)).body as T;
  }

  /**
   * One request: a 2xx answers its status and parsed body (undefined for 204); anything else throws the error class for
   * its status. `baseHeaders` replaces the default Content-Type and Authorization pair (the listings client passes
   * getPropertyEngineHeaders). `multipart` (the listings photo upload only, never post/patch: PLATFORM AUDIT 464
   * GD-8234) sends a FormData body as multipart, with no Content-Type of ours (fetch sets the boundary); without it every
   * body is JSON.stringify'd with application/json, as main sent it.
   */
  private async send(
    method: string,
    path: string,
    body: unknown,
    tenantId?: string,
    baseHeaders?: Record<string, string>,
    multipartBody = false,
    defaultTimeoutMs = DEFAULT_TIMEOUT_MS
  ): Promise<{ status: number; body: unknown }> {
    const requestId = randomUUID();
    const url = `${this.baseUrl}${path}`;
    const multipart = multipartBody && typeof FormData !== "undefined" && body instanceof FormData;

    const headers: Record<string, string> = {
      ...(baseHeaders ?? {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      }),
      "X-App-Slug": this.appSlug,
      "X-Request-Id": requestId,
    };
    if (multipart) delete headers["Content-Type"];

    if (tenantId) {
      headers["X-Tenant-Id"] = tenantId;
    }

    const fetchOptions: RequestInit = {
      method,
      headers,
      signal: AbortSignal.timeout(this.timeoutMs ?? defaultTimeoutMs),
    };

    if (body !== undefined) {
      fetchOptions.body = multipart ? (body as FormData) : JSON.stringify(body);
    }

    return this.circuitBreaker.execute(() =>
      withRetry(async () => {
        let res: Response;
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
          if (res.status === 204) return { status: 204, body: undefined };
          return { status: res.status, body: (await res.json()) as unknown };
        }

        let errorBody: unknown;
        try {
          errorBody = await res.json();
        } catch {
          errorBody = await res.text().catch(() => null);
        }

        switch (res.status) {
          case 400: throw new RelloValidationError(path, requestId, errorBody);
          case 401: throw new RelloAuthError(path, requestId, errorBody);
          case 403: throw new RelloForbiddenError(path, requestId, errorBody);
          case 404: throw new RelloNotFoundError(path, requestId, errorBody);
          case 429: {
            const ra = parseInt(res.headers.get("Retry-After") ?? "60", 10);
            throw new RelloRateLimitError(path, requestId, errorBody, ra);
          }
          default:
            throw new RelloError(
              `Service error ${res.status}: ${path}`,
              res.status, path, requestId, errorBody
            );
        }
      }, this.retryAttempts)
    );
  }
}
