# @rello-platform/api-client

Unified API client for Rello platform apps: `createRelloClient` for Rello, `createServiceClient` for any other platform service. Release notes: [CHANGELOG.md](./CHANGELOG.md).

## What a version promises

A minor version may **add**: new exports, and optional fields on an existing schema or the type inferred from it.

A minor version never:

- removes or renames an export;
- removes or retypes an existing field;
- makes an optional field required;
- adds a required field to a type callers build.

An added optional field can still stop two kinds of caller from compiling when they re-pin. Both are allowed for, so expect them:

- **A `Record<keyof SomeType, …>` that lists every field** asks for the new one. Add it, or name the fields you use: `Pick<SomeType, "name" | "monthlyPriceCents">`.
- **An object that already carries a field of the new name with another type**, such as `null` where the schema's output is `string | undefined`. Send `value ?? undefined`, or return what the schema's `parse` gives you.

Nothing changes while an app stays on its pinned tag.

## Property Engine listings (v2.64.0, SL-4)

An agent's own listings in Property Engine (PE #242). The key needs `listings:read` (reads) and `listings:write` (writes). A platform key always names the tenant; `agentId` narrows to one agent's listings.

```ts
const pe = await rello.service("property-engine");   // or createServiceClient({ baseUrl: getPropertyEngineBaseUrl(), apiKey, appSlug })
const page = await pe.listings.list({ tenantId, agentId, status: "ACTIVE", limit: 50 });   // { listings, nextCursor }
const { listing } = await pe.listings.get(id, { tenantId, agentId });
const made = await pe.listings.create({ tenantId, agentId, streetAddress, city, state, zipCode, listPrice });
switch (made.outcome) {
  case "created": case "joined": case "replayed": use(made.listing); break;
  case "request_key_reused": /* this key was used for a different entry: send it with a new key */ break;
}
const changed = await pe.listings.update(id, { tenantId, agentId, rowVersion: listing.rowVersion, listPrice: 499000 });
if (changed.outcome === "row_version_conflict") showCurrent(changed.listing);   // someone changed it first
await pe.listings.uploadPhoto(id, { tenantId, agentId, photo: file, roomLabel: "Kitchen" });
await pe.listings.updatePhoto(id, photoId, { tenantId, isPrimary: true });
await pe.listings.removeFromMyList(id, { tenantId, agentId });   // this agent's list only; the listing stays
```

- **The types are Property Engine's own** (`ListingSummary`, `ListingDetail`, `ListingPhotoView`, the route answers). Import them from here; never redeclare one. A test compares each with a verbatim copy of PE's `src/lib/listings/types.ts` (tests/fixtures/pe-d20a77a6/) and fails, naming the type, when one differs.
- **Hand entry always sends a `requestKey`**, yours or a new one (`newListingRequestKey()`), and every outcome returns it. When `create` throws after sending, the error carries it as `listingRequestKey`: send the same entry with that key again, and PE answers `replayed` instead of entering the listing twice. A `ListingInputError` thrown before anything is sent (no tenant, no agent, a key outside PE's pattern) carries no key: nothing was sent, so there is nothing to replay.
- **The 409s are outcomes**, told apart by `outcome`: `request_key_reused` (create), `row_version_conflict` and `rekey_conflict` (update, with the current listing). Any other 409 throws `RelloError` as it came. `create` and `update` check the outline of a 2xx answer only (a `listing` with a string `id` and a number `rowVersion`, the route's flags, and the `notApplied` list) and throw `RelloError` when it is missing; they don't check the listing's other fields. The other calls return PE's 2xx body unchecked (a 204 is `undefined`).
- **Other refusals are the package's error classes**, with PE's body (`{ error, code, field? }`): 400 `RelloValidationError`, 401 `RelloAuthError`, 403 `RelloForbiddenError`, 404 `RelloNotFoundError` (not found or not yours: PE answers both the same), and `RelloError` with `statusCode` for 413, 415, 500 and 503 (a photo store failure is 503 with `retryable: true`: type uploadPhoto's error body as `ListingPhotoUploadErrorResponse`, which adds the `retryable` PE's `ListingErrorResponse` doesn't declare). A request PE would refuse for want of a tenant, an agent, a valid requestKey, limit, status or rowVersion, or a photo, throws `ListingInputError` (`field`) before anything is sent.
- Not here yet: the import door (`POST /api/listings/import`, SL-2).

## Property Engine farm areas (v2.61.0, FARMS F-P3a)

Bind a `ServiceClient` to Property Engine with a platform key that holds `farm-areas:read`. No tenant is sent.

```ts
const pe = createServiceClient({ baseUrl: getPropertyEngineBaseUrl(), apiKey, appSlug: "rello" });
const found = await pe.farmAreaSearch("Lehi");          // GET  /api/farm-areas/search?q=
const streets = await pe.farmAreaStreets("84043");      // GET  /api/farm-areas/streets?zip=
const summary = await pe.farmAreaSummary({ zip: "84043", streetKeys });
let page = await pe.farmAreaHomes({ zip: "84043", streetKeys });
while (page.coverage === "loaded" && page.nextCursor) {
  page = await pe.farmAreaHomes({ zip: "84043", streetKeys, cursor: page.nextCursor });
}
```

- **Property Engine's limits are exported** (`FARM_AREA_MAX_STREETS` = 1000, `FARM_AREA_MAX_HOMES_PER_PAGE` = 500, `FARM_AREA_MAX_SEARCH_ZIPS` = 30, `FARM_AREA_MAX_BODY_BYTES`, …). Each cites the PE file and line it comes from. A request outside them throws `FarmAreaLimitError` before anything is sent: split a selection of more than 1000 streets yourself.
- **A failed read is an error, never an empty area.** A non-2xx throws `FarmAreaApiError` with `status` and PE's `code`: `VALIDATION_ERROR` (with `field`), `PAYLOAD_TOO_LARGE`, `BAD_JSON`, `DATA_UNAVAILABLE` (503: PE could not read its data; retry after `FARM_AREA_RETRY_AFTER_SECONDS`) or `INTERNAL_ERROR`. `code` is null when the body has none, such as an auth refusal. A 2xx that is not the route's whole answer shape (a missing required field, a malformed list member, a body that is not JSON) throws `FarmAreaApiError` with `status` 200 and `code` null: it is never returned as data. No answer at all (a timeout or a network failure) is `RelloUnavailableError`. `coverage: "not_loaded"` (outside Utah, or a ZIP PE holds no record for) is an answer, not an error.
- **GD-4829: a city search can be silently partial.** A city spanning more than 30 ZIPs answers **200** with the first 30 in `results`, and `zipsMatched` carries the true count. Until PE answers 400 for it, compare `zipsMatched` to `results.length`: `farmAreaSearchIsPartial(answer)` does that. When it is true, tell the person the list is partial and ask them to search by ZIP.
