# @rello-platform/api-client

Unified API client for Rello platform apps: `createRelloClient` for Rello, `createServiceClient` for any other platform service. Release notes: [CHANGELOG.md](./CHANGELOG.md).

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
