import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createServiceClient,
  FARM_AREA_MAX_STREETS,
  FARM_AREA_MAX_HOMES_PER_PAGE,
  FARM_AREA_MAX_SEARCH_ZIPS,
  FARM_AREA_MAX_BODY_BYTES,
  FARM_AREA_MAX_STREET_KEY_LENGTH,
  FARM_AREA_MAX_QUERY_LENGTH,
  FARM_AREA_MAX_CURSOR_LENGTH,
  FARM_AREA_RETRY_AFTER_SECONDS,
  FARM_AREA_ERROR_CODES,
  FarmAreaApiError,
  FarmAreaLimitError,
  RelloUnavailableError,
  farmAreaSearchIsPartial,
} from "../dist/index.js";

// FARMS F-P3a (Platform KA 3422): the client for Property Engine's four farm-area routes. Every limit is PE's own
// (Property-Engine src/lib/farm-area/{http,request,street-key}.ts @ b16e93c37); a request over one throws BEFORE any
// fetch. A non-2xx answer is a typed error with PE's status and code, never an empty result.

function pe() {
  return createServiceClient({
    baseUrl: "https://property-engine.example/",
    apiKey: "rello_test_key_abc",
    appSlug: "rello",
    retryAttempts: 1,
  });
}

/** Replaces fetch for one test: records every call and answers `answer` (or throws it when it is an Error). */
async function withFetch(answer, fn) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (answer instanceof Error) throw answer;
    const { status = 200, body } = answer;
    return new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await fn(calls);
  } finally {
    globalThis.fetch = original;
  }
}

const keys = (n, len = 12) => Array.from({ length: n }, (_, i) => `k${String(i).padStart(len - 1, "0")}`);

const SUMMARY_LOADED = {
  success: true,
  zip: "84043",
  homes: 2,
  coverage: { propertyTax: { n: 2, year: 2025 }, ownerNameAndMailing: { n: 1, asOf: "2026-11-01" }, value: { n: 2 } },
  reasons: [{ key: "tax_mailed_elsewhere", checkable: 2, count: 1 }],
  zipMarket: { medianSale: 520000, asOf: "2026-10-31" },
  unknownStreetKeys: [],
};
const HOMES_PAGE = {
  success: true,
  zip: "84043",
  coverage: "loaded",
  homes: [{ parcelKey: "p1", address: { street: "1 A St", city: "Lehi", state: "UT", zip: "84043" }, streetKey: "a st" }],
  nextCursor: "c1",
  unknownStreetKeys: [],
};

test("each limit is Property Engine's own value at b16e93c37", () => {
  assert.equal(FARM_AREA_MAX_STREETS, 1000); // http.ts:30
  assert.equal(FARM_AREA_MAX_HOMES_PER_PAGE, 500); // http.ts:22
  assert.equal(FARM_AREA_MAX_SEARCH_ZIPS, 30); // http.ts:36
  assert.equal(FARM_AREA_MAX_BODY_BYTES, 262144); // http.ts:33
  assert.equal(FARM_AREA_RETRY_AFTER_SECONDS, 30); // http.ts:38
  assert.equal(FARM_AREA_MAX_STREET_KEY_LENGTH, 200); // street-key.ts:23
  assert.equal(FARM_AREA_MAX_QUERY_LENGTH, 100); // request.ts:32
  assert.equal(FARM_AREA_MAX_CURSOR_LENGTH, 1000); // request.ts:24
  assert.deepEqual([...FARM_AREA_ERROR_CODES], ["BAD_JSON", "PAYLOAD_TOO_LARGE", "VALIDATION_ERROR", "DATA_UNAVAILABLE", "INTERNAL_ERROR"]);
});

test("summary: one street over PE's MAX_STREETS throws before any fetch; exactly MAX_STREETS is sent", async () => {
  await withFetch({ body: SUMMARY_LOADED }, async (calls) => {
    await assert.rejects(
      () => pe().farmAreaSummary({ zip: "84043", streetKeys: keys(FARM_AREA_MAX_STREETS + 1) }),
      (err) => err instanceof FarmAreaLimitError && err.field === "streetKeys" && err.limit === 1000 && err.actual === 1001,
    );
    assert.equal(calls.length, 0, "no request was sent");

    const out = await pe().farmAreaSummary({ zip: "84043", streetKeys: keys(FARM_AREA_MAX_STREETS) });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://property-engine.example/api/farm-areas/summary");
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.headers.Authorization, "Bearer rello_test_key_abc");
    assert.equal(calls[0].init.headers["X-Tenant-Id"], undefined, "no tenant goes to PE");
    assert.deepEqual(Object.keys(JSON.parse(calls[0].init.body)).sort(), ["streetKeys", "zip"], "PE's body is strict: zip and streetKeys only");
    assert.equal(out.homes, 2);
    assert.equal(out.coverage.propertyTax.n, 2);
  });
});

test("homes: one street over MAX_STREETS throws before any fetch; a page is sent with its cursor", async () => {
  await withFetch({ body: HOMES_PAGE }, async (calls) => {
    await assert.rejects(
      () => pe().farmAreaHomes({ zip: "84043", streetKeys: keys(FARM_AREA_MAX_STREETS + 1), cursor: "c0" }),
      (err) => err instanceof FarmAreaLimitError && err.limit === 1000,
    );
    assert.equal(calls.length, 0);

    const out = await pe().farmAreaHomes({ zip: "84043", streetKeys: ["a st"], cursor: "c0" });
    assert.deepEqual(JSON.parse(calls[0].init.body), { zip: "84043", streetKeys: ["a st"], cursor: "c0" });
    assert.equal(out.nextCursor, "c1");
    assert.equal(out.homes.length, 1);

    await pe().farmAreaHomes({ zip: "84043", streetKeys: ["a st"] });
    assert.deepEqual(JSON.parse(calls[1].init.body), { zip: "84043", streetKeys: ["a st"] }, "first page: no cursor key");
  });
});

test("the other limits throw before any fetch: no street, a long key, a body over PE's byte ceiling, a bad ZIP, a long cursor", async () => {
  await withFetch({ body: HOMES_PAGE }, async (calls) => {
    const c = pe();
    await assert.rejects(() => c.farmAreaSummary({ zip: "84043", streetKeys: [] }), FarmAreaLimitError);
    await assert.rejects(() => c.farmAreaSummary({ zip: "84043", streetKeys: ["x".repeat(201)] }), FarmAreaLimitError);
    // 1000 keys of 200 two-byte characters: within the key limits, over 256 KiB as UTF-8.
    await assert.rejects(
      () => c.farmAreaHomes({ zip: "84043", streetKeys: Array.from({ length: 1000 }, (_, i) => `${i}`.padEnd(200, "é")) }),
      (err) => err instanceof FarmAreaLimitError && err.field === "body" && err.limit === FARM_AREA_MAX_BODY_BYTES,
    );
    await assert.rejects(() => c.farmAreaStreets("8404"), FarmAreaLimitError);
    await assert.rejects(() => c.farmAreaHomes({ zip: "84043", streetKeys: ["a st"], cursor: "c".repeat(1001) }), FarmAreaLimitError);
    await assert.rejects(() => c.farmAreaSearch("x".repeat(101)), FarmAreaLimitError);
    await assert.rejects(() => c.farmAreaSearch("84043; drop"), FarmAreaLimitError);
    assert.equal(calls.length, 0);
  });
});

test("search: a ZIP or a city; a city over 30 ZIPs answers 200 and farmAreaSearchIsPartial says so (GD-4829)", async () => {
  const city = {
    success: true,
    query: { kind: "city", value: "Salt Lake City" },
    coverage: "loaded",
    results: Array.from({ length: 30 }, (_, i) => ({ zip: `841${String(i).padStart(2, "0")}`, coverage: "not_loaded", homes: 0 })),
    zipsMatched: 41,
  };
  await withFetch({ body: city }, async (calls) => {
    const out = await pe().farmAreaSearch(" Salt Lake City ");
    assert.equal(calls[0].url, "https://property-engine.example/api/farm-areas/search?q=Salt%20Lake%20City");
    assert.equal(calls[0].init.method, "GET");
    assert.equal(calls[0].init.headers["X-Tenant-Id"], undefined);
    assert.equal(farmAreaSearchIsPartial(out), true);
  });
  const zip = { success: true, query: { kind: "zip", value: "84043" }, coverage: "loaded", results: [{ zip: "84043", coverage: "loaded", label: "Lehi, UT 84043", homes: 9, ownerNamesOnRecord: 4 }] };
  await withFetch({ body: zip }, async () => {
    assert.equal(farmAreaSearchIsPartial(await pe().farmAreaSearch("84043")), false);
  });
});

test("streets: a ZIP's streets", async () => {
  const body = { success: true, zip: "84043", coverage: "loaded", homes: 3, ownerNamesOnRecord: 1, streets: [{ streetKey: "a st", name: "A St", homes: 3, ownerNamesOnRecord: 1 }] };
  await withFetch({ body }, async (calls) => {
    const out = await pe().farmAreaStreets("84043");
    assert.equal(calls[0].url, "https://property-engine.example/api/farm-areas/streets?zip=84043");
    assert.equal(out.streets[0].streetKey, "a st");
  });
});

test("a not_loaded ZIP is an answer, not an error", async () => {
  await withFetch({ body: { success: true, zip: "90210", homes: 0, coverage: "not_loaded" } }, async () => {
    const out = await pe().farmAreaSummary({ zip: "90210", streetKeys: ["a st"] });
    assert.equal(out.coverage, "not_loaded");
  });
});

test("a non-2xx answer is FarmAreaApiError carrying the status and PE's code, never an empty result", async () => {
  await withFetch(
    { status: 400, body: { success: false, code: "VALIDATION_ERROR", error: "cursor belongs to a different ZIP or street selection", field: "cursor" } },
    async () => {
      await assert.rejects(
        () => pe().farmAreaHomes({ zip: "84043", streetKeys: ["a st"], cursor: "c9" }),
        (err) => err instanceof FarmAreaApiError && err.status === 400 && err.code === "VALIDATION_ERROR" && err.field === "cursor",
      );
    },
  );
  await withFetch(
    { status: 503, body: { success: false, code: "DATA_UNAVAILABLE", error: "Farm area data could not be read right now." } },
    async () => {
      await assert.rejects(
        () => pe().farmAreaSummary({ zip: "84043", streetKeys: ["a st"] }),
        (err) => err instanceof FarmAreaApiError && err.status === 503 && err.code === "DATA_UNAVAILABLE",
      );
    },
  );
  await withFetch({ status: 403, body: { error: "Forbidden" } }, async () => {
    await assert.rejects(
      () => pe().farmAreaStreets("84043"),
      (err) => err instanceof FarmAreaApiError && err.status === 403 && err.code === null,
    );
  });
});

test("a 2xx that is not a farm-area answer is FarmAreaApiError (status 200, no code), never read as no homes", async () => {
  await withFetch({ body: { success: true } }, async () => {
    await assert.rejects(() => pe().farmAreaHomes({ zip: "84043", streetKeys: ["a st"] }), (err) => err instanceof FarmAreaApiError && err.status === 200 && err.code === null);
    await assert.rejects(() => pe().farmAreaSearch("84043"), FarmAreaApiError);
    await assert.rejects(() => pe().farmAreaStreets("84043"), FarmAreaApiError);
    await assert.rejects(() => pe().farmAreaSummary({ zip: "84043", streetKeys: ["a st"] }), FarmAreaApiError);
  });
  const tooMany = { ...HOMES_PAGE, homes: Array.from({ length: FARM_AREA_MAX_HOMES_PER_PAGE + 1 }, () => HOMES_PAGE.homes[0]) };
  await withFetch({ body: tooMany }, async () => {
    await assert.rejects(() => pe().farmAreaHomes({ zip: "84043", streetKeys: ["a st"] }), FarmAreaApiError);
  });
});

test("no HTTP answer stays RelloUnavailableError", async () => {
  await withFetch(new TypeError("fetch failed"), async () => {
    await assert.rejects(
      () => pe().farmAreaStreets("84043"),
      (err) => err instanceof RelloUnavailableError && !(err instanceof FarmAreaApiError),
    );
  });
});
