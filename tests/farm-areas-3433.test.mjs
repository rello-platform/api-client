import { test } from "node:test";
import assert from "node:assert/strict";
import { createServiceClient, FarmAreaApiError, FarmAreaLimitError } from "../dist/index.js";

// Platform KA 3433 (AUDIT 242 GD-4853 / GD-4854 / GD-4855): a farm-area method returns PE's 2xx answer only when the
// WHOLE answer is the route's shape at Property-Engine b16e93c37; anything else is FarmAreaApiError(200, code null,
// field null). Every index of streetKeys is checked before any fetch.

function pe() {
  return createServiceClient({ baseUrl: "https://property-engine.example", apiKey: "rello_test_key_abc", appSlug: "rello", retryAttempts: 1 });
}

/** Replaces fetch for one test: counts calls, answers `body` (a string is sent raw) with `status`. */
async function withFetch(body, fn, status = 200) {
  let calls = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    calls++;
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
  try {
    await fn(() => calls);
  } finally {
    globalThis.fetch = original;
  }
}

const unreadable = (err) => err instanceof FarmAreaApiError && err.status === 200 && err.code === null && err.field === null;

const ADDRESS = { street: "1 A St", city: "Lehi", state: "UT", zip: "84043" };
const HOME_MIN = { parcelKey: "p1", address: ADDRESS, streetKey: "a st" };
const HOME_FULL = {
  parcelKey: "p2",
  address: { ...ADDRESS, unit: "4" },
  ownerName: "A Owner",
  mailing: { street: "9 B Ave", city: "Provo", state: "UT", zip: "84601" },
  value: { amount: 610000, asOf: "2026-10-01" },
  tax: { amount: 0, year: 2025 },
  ownedSince: { year: 2004, source: "deed" },
  streetKey: "a st",
};

// One valid answer per route and branch, as PE's serializers build them at b16e93c37.
const VALID = {
  search: [
    { success: true, query: { kind: "zip", value: "84043" }, coverage: "loaded", results: [{ zip: "84043", coverage: "loaded", label: "Lehi, UT 84043", homes: 9, ownerNamesOnRecord: 4 }] },
    { success: true, query: { kind: "zip", value: "90210" }, coverage: "not_loaded", results: [{ zip: "90210", coverage: "not_loaded", homes: 0 }] },
    { success: true, query: { kind: "city", value: "Nowhere" }, coverage: "not_loaded", results: [], zipsMatched: 0 },
  ],
  streets: [
    { success: true, zip: "84043", coverage: "loaded", homes: 3, ownerNamesOnRecord: 1, streets: [{ streetKey: "a st", name: "A St", homes: 3, ownerNamesOnRecord: 1 }] },
    { success: true, zip: "90210", coverage: "not_loaded", homes: 0, streets: [] },
  ],
  summary: [
    {
      success: true,
      zip: "84043",
      homes: 2,
      coverage: { propertyTax: { n: 2, year: 2025 }, ownerNameAndMailing: { n: 1, asOf: "2026-11-01" }, value: { n: 2, asOf: "2026-10-01" } },
      reasons: [
        { key: "low_rate_high_equity", checkable: 0, count: 0 },
        { key: "tax_mailed_elsewhere", checkable: 2, count: 1, asOf: "2026-11-01" },
      ],
      zipMarket: { medianSale: 520000, daysOnMarket: 31, asOf: "2026-10-31" },
      medianValue: { value: 600000, asOf: "2026-10-01" },
      unknownStreetKeys: ["z st"],
    },
    // Every optional field absent: no year/asOf, an empty zipMarket, no medianValue.
    { success: true, zip: "84043", homes: 0, coverage: { propertyTax: { n: 0 }, ownerNameAndMailing: { n: 0 }, value: { n: 0 } }, reasons: [], zipMarket: {}, unknownStreetKeys: [] },
    { success: true, zip: "90210", homes: 0, coverage: "not_loaded" },
  ],
  homes: [
    { success: true, zip: "84043", coverage: "loaded", homes: [HOME_MIN, HOME_FULL], nextCursor: "c1", unknownStreetKeys: [] },
    { success: true, zip: "84043", coverage: "loaded", homes: [], nextCursor: null, unknownStreetKeys: ["z st"] },
    { success: true, zip: "90210", coverage: "not_loaded", homes: [], nextCursor: null },
  ],
};

const call = {
  search: (c) => c.farmAreaSearch("84043"),
  streets: (c) => c.farmAreaStreets("84043"),
  summary: (c) => c.farmAreaSummary({ zip: "84043", streetKeys: ["a st"] }),
  homes: (c) => c.farmAreaHomes({ zip: "84043", streetKeys: ["a st"] }),
};

test("every valid answer shape (optional fields present and absent) is returned whole, extra keys kept", async () => {
  for (const [route, answers] of Object.entries(VALID)) {
    for (const answer of answers) {
      const withExtra = { ...answer, addedLater: { x: 1 } };
      await withFetch(withExtra, async () => {
        assert.deepEqual(await call[route](pe()), withExtra, `${route} ${JSON.stringify(answer).slice(0, 80)}`);
      });
    }
  }
});

// Each: [route, a broken copy of a valid answer, what is wrong]. One required field or member off at a time.
const s0 = VALID.summary[0];
const h0 = VALID.homes[0];
const BROKEN = [
  // The auditor's exact payloads (audit242-3429 §3).
  ["search", { success: true, coverage: "loaded", results: [null] }, "auditor: results [null]"],
  ["streets", { success: true, coverage: "loaded", streets: [null] }, "auditor: streets [null]"],
  ["summary", { success: true, coverage: "not_loaded" }, "auditor: not_loaded with no zip or homes"],
  ["summary", { success: true, coverage: {}, homes: 0, reasons: [] }, "auditor: empty coverage object"],
  ["homes", { success: true, coverage: "loaded", homes: [null], nextCursor: null }, "auditor: homes [null]"],
  // A null member inside an otherwise valid answer, one list at a time (the auditor's payloads above also lack other
  // required fields, so they alone would not prove each member check).
  ["search", { ...VALID.search[0], results: [...VALID.search[0].results, null] }, "results member null"],
  ["streets", { ...VALID.streets[0], streets: [...VALID.streets[0].streets, null] }, "streets member null"],
  ["homes", { ...h0, homes: [HOME_MIN, null] }, "homes member null"],
  ["summary", { ...s0, reasons: [...s0.reasons, null] }, "reasons member null"],
  ["summary", { ...s0, unknownStreetKeys: ["a st", null] }, "unknownStreetKeys member null"],
  ["homes", { ...h0, unknownStreetKeys: ["a st", null] }, "homes unknownStreetKeys member null"],
  // Search.
  ["search", { ...VALID.search[0], query: { kind: "street", value: "x" } }, "query.kind"],
  ["search", { ...VALID.search[0], results: [{ zip: "84043", coverage: "loaded", homes: 9, ownerNamesOnRecord: 4 }] }, "loaded result without label"],
  ["search", { ...VALID.search[1], results: [{ zip: "90210", coverage: "not_loaded", homes: 3 }] }, "not_loaded result with homes 3"],
  ["search", { ...VALID.search[2], zipsMatched: "41" }, "zipsMatched a string"],
  ["search", { ...VALID.search[0], coverage: "partial" }, "coverage word"],
  // Streets.
  ["streets", { ...VALID.streets[0], ownerNamesOnRecord: undefined }, "loaded without ownerNamesOnRecord"],
  ["streets", { ...VALID.streets[0], streets: [{ streetKey: "a st", name: "A St", homes: "3", ownerNamesOnRecord: 1 }] }, "street homes a string"],
  ["streets", { ...VALID.streets[1], streets: [{ streetKey: "a st", name: "A St", homes: 3, ownerNamesOnRecord: 1 }] }, "not_loaded with streets"],
  // Summary.
  ["summary", { ...s0, zip: undefined }, "no zip"],
  ["summary", { ...s0, coverage: "loaded" }, 'coverage the word "loaded"'],
  ["summary", { ...s0, coverage: { ...s0.coverage, value: undefined } }, "no coverage.value"],
  ["summary", { ...s0, coverage: { ...s0.coverage, propertyTax: { n: 2, year: null } } }, "propertyTax.year null"],
  ["summary", { ...s0, reasons: [{ key: "high_rate", count: 0 }] }, "reason without checkable"],
  ["summary", { ...s0, zipMarket: undefined }, "no zipMarket"],
  ["summary", { ...s0, zipMarket: { medianSale: "520000" } }, "zipMarket.medianSale a string"],
  ["summary", { ...s0, medianValue: { asOf: "2026-10-01" } }, "medianValue without value"],
  ["summary", { ...s0, unknownStreetKeys: undefined }, "no unknownStreetKeys"],
  ["summary", { ...s0, unknownStreetKeys: [7] }, "unknownStreetKeys member a number"],
  ["summary", { ...VALID.summary[2], homes: 2 }, "not_loaded with homes 2"],
  // Homes.
  ["homes", { ...h0, homes: [{ ...HOME_MIN, streetKey: undefined }] }, "home without streetKey"],
  ["homes", { ...h0, homes: [{ ...HOME_MIN, address: { street: "1 A St", city: "Lehi", zip: "84043" } }] }, "address without state"],
  ["homes", { ...h0, homes: [{ ...HOME_FULL, mailing: { street: "9 B Ave" } }] }, "partial mailing"],
  ["homes", { ...h0, homes: [{ ...HOME_FULL, value: { amount: null } }] }, "value.amount null"],
  ["homes", { ...h0, homes: [{ ...HOME_FULL, tax: { amount: 1 } }] }, "tax without year"],
  ["homes", { ...h0, homes: [{ ...HOME_FULL, ownerName: null }] }, "ownerName null (absent is no key)"],
  ["homes", { ...h0, homes: [HOME_MIN, 5] }, "second member a number"],
  ["homes", { ...h0, nextCursor: undefined }, "no nextCursor"],
  ["homes", { ...h0, unknownStreetKeys: undefined }, "loaded without unknownStreetKeys"],
  ["homes", { ...VALID.homes[2], homes: [HOME_MIN] }, "not_loaded with homes"],
  ["homes", { ...VALID.homes[2], nextCursor: "c1" }, "not_loaded with a cursor"],
];

test("GD-4853: an answer missing a required field or holding a wrong member is FarmAreaApiError(200, null), never data", async () => {
  for (const [route, body, why] of BROKEN) {
    await withFetch(body, async () => {
      await assert.rejects(() => call[route](pe()), unreadable, `${route}: ${why}`);
    });
  }
});

test("GD-4855: a 200 that is not JSON is FarmAreaApiError(200, null) on all four methods", async () => {
  await withFetch("<html>unreadable</html>", async () => {
    for (const route of Object.keys(call)) {
      await assert.rejects(() => call[route](pe()), unreadable, route);
    }
  });
});

test("GD-4855: an unreadable 200 carries code null even when its body has one; a non-2xx keeps PE's code", async () => {
  await withFetch({ success: false, code: "DATA_UNAVAILABLE", error: "x", field: "zip" }, async () => {
    for (const route of Object.keys(call)) {
      await assert.rejects(() => call[route](pe()), unreadable, route);
    }
  });
  await withFetch(
    { success: false, code: "DATA_UNAVAILABLE", error: "x" },
    async () => {
      await assert.rejects(() => call.summary(pe()), (err) => err instanceof FarmAreaApiError && err.status === 503 && err.code === "DATA_UNAVAILABLE");
    },
    503,
  );
});

test("GD-4854: a hole or a non-string anywhere in streetKeys is FarmAreaLimitError before any fetch, on both POSTs", async () => {
  const sparseTail = ["a st", "b st"];
  sparseTail.length = 3; // a hole at index 2
  const inputs = [new Array(1), sparseTail, ["a st", 7], ["a st", null]];
  await withFetch(VALID.summary[2], async (calls) => {
    for (const streetKeys of inputs) {
      await assert.rejects(() => pe().farmAreaSummary({ zip: "84043", streetKeys }), (err) => err instanceof FarmAreaLimitError && err.field.startsWith("streetKeys."));
      await assert.rejects(() => pe().farmAreaHomes({ zip: "84043", streetKeys }), (err) => err instanceof FarmAreaLimitError && err.field.startsWith("streetKeys."));
    }
    assert.equal(calls(), 0, "no request was sent");
  });
  await withFetch(VALID.summary[2], async () => {
    await assert.rejects(() => pe().farmAreaSummary({ zip: "84043", streetKeys: sparseTail }), (err) => err.field === "streetKeys.2");
  });
});
