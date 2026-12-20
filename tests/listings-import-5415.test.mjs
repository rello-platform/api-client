import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createServiceClient,
  LISTING_IMPORT_REQUEST_KEY_MAX_LENGTH,
  ListingInputError,
  newListingRequestKey,
  RelloError,
  RelloAuthError,
  RelloForbiddenError,
  RelloUnavailableError,
  RelloValidationError,
} from "../dist/index.js";

// Platform KA 5415: `listings.import` for Property Engine's POST /api/listings/import (SL-2, PE main 80479e39, PR #243).
// Fakes only: no call reaches PE. Three answers are outcomes: 200 "done" (the four finished states), 202 "reading"
// (send the same requestKey again), 409 "request_key_reused". Every other answer throws and carries the key.

const pe = (config = {}) =>
  createServiceClient({ baseUrl: "https://property-engine.example/", apiKey: "rello_test_key_abc", appSlug: "rello", retryAttempts: 1, ...config });

/** Replaces fetch for one test. `answers` are given in turn, the last one again after that; an Error is thrown. */
async function withFetch(answers, fn) {
  const list = Array.isArray(answers) ? answers : [answers];
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const answer = list[Math.min(calls.length, list.length - 1)];
    calls.push({ url: String(url), init });
    if (answer instanceof Error) throw answer;
    const { status = 200, body } = answer;
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
  try {
    await fn(calls);
  } finally {
    globalThis.fetch = original;
  }
}

const LISTING = {
  id: "lst_1",
  listingKey: "URE-1987654",
  status: "ACTIVE",
  statusChangedAt: "2026-12-20T08:00:00.000Z",
  address: { street: "12 Elm St", unit: null, city: "Provo", state: "UT", zip: "84604" },
  listPrice: 525000,
  soldPrice: null,
  soldDate: null,
  bedrooms: 4,
  bathrooms: 2.5,
  squareFeet: 2400,
  yearBuilt: 1998,
  primaryPhoto: null,
  photos: { copied: 0, pending: 44, failed: 0 },
  mlsConfirmed: false,
  owners: [{ agentId: "agt_1", createdVia: "LINK", pageAgentMatch: "NOT_MATCHED" }],
  publicRemarks: null,
  propertyType: null,
  lotSizeAcres: null,
  factSources: { listPrice: "page" },
  rowVersion: 1,
  photoList: [],
  suggestedMatch: null,
};
const READ = { import: { id: "imp_1", state: "READ", reader: "ure-v1", fieldsRead: ["city", "listPrice"] }, listing: LISTING, missingFields: ["publicRemarks", "status"] };
const PARTIAL = { import: { id: "imp_1", state: "PARTIAL", reader: "generic-v1", fieldsRead: ["city"] }, listing: { ...LISTING, listPrice: null }, missingFields: ["listPrice", "status"] };
const NOT_A_LISTING = { import: { id: "imp_1", state: "NOT_A_LISTING", reader: "generic-v1", fieldsRead: [], reason: "no listing was found on the page" }, listing: null, missingFields: ["streetAddress", "status"] };
const UNREADABLE = { import: { id: "imp_1", state: "UNREADABLE", reader: null, fieldsRead: [], reason: "the page took too long" }, listing: null, missingFields: ["streetAddress", "status"] };
const READING = { import: { id: "imp_1", state: "READING", reader: null, fieldsRead: [] }, listing: null, missingFields: [] };
const PASTE = { tenantId: "ten_1", agentId: "agt_1", url: "https://www.utahrealestate.com/1987654", requestKey: "paste-0001" };

const bodyOf = (call) => JSON.parse(call.init.body);

test("import: one POST /api/listings/import as JSON, with exactly what the caller gave", async () => {
  await withFetch({ body: READ }, async (calls) => {
    await pe().listings.import(PASTE);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].url, "https://property-engine.example/api/listings/import");
    const headers = new Headers(calls[0].init.headers);
    assert.equal(headers.get("authorization"), "Bearer rello_test_key_abc");
    assert.equal(headers.get("content-type"), "application/json");
    assert.equal(headers.get("x-app-slug"), "rello");
    assert.deepEqual(bodyOf(calls[0]), PASTE);
  });
});

test("import: agentName is passed through, null included, and left out when the caller gives none", async () => {
  for (const agentName of ["Pat Doe", null]) {
    await withFetch({ body: READ }, async (calls) => {
      await pe().listings.import({ ...PASTE, agentName });
      assert.deepEqual(bodyOf(calls[0]), { ...PASTE, agentName });
    });
  }
  await withFetch({ body: READ }, async (calls) => {
    await pe().listings.import(PASTE);
    assert.equal("agentName" in bodyOf(calls[0]), false);
  });
});

for (const [name, body] of Object.entries({ READ, PARTIAL, NOT_A_LISTING, UNREADABLE })) {
  test(`import: 200 ${name} is 'done', with PE's answer whole`, async () => {
    await withFetch({ status: 200, body }, async () => {
      assert.deepEqual(await pe().listings.import(PASTE), { outcome: "done", requestKey: "paste-0001", ...body });
    });
  });
}

test("import: 200 READ with no listing is still 'done' (a replay after the agent took the listing off their list)", async () => {
  const body = { ...READ, listing: null };
  await withFetch({ body }, async () => {
    assert.deepEqual(await pe().listings.import(PASTE), { outcome: "done", requestKey: "paste-0001", ...body });
  });
});

test("import: 202 is 'reading', never 'done' and never thrown; the same key sent again gets the finished answer", async () => {
  await withFetch([{ status: 202, body: READING }, { status: 200, body: READ }], async (calls) => {
    const first = await pe().listings.import(PASTE);
    assert.deepEqual(first, { outcome: "reading", requestKey: "paste-0001", ...READING });
    assert.equal(calls.length, 1);
    const second = await pe().listings.import({ ...PASTE, requestKey: first.requestKey });
    assert.deepEqual(second, { outcome: "done", requestKey: "paste-0001", ...READ });
    assert.deepEqual(bodyOf(calls[1]), bodyOf(calls[0]));
  });
});

test("import: 409 REQUEST_KEY_REUSED is an outcome, never thrown", async () => {
  const error = "This requestKey was already used for a different page; send a new key for a new paste";
  await withFetch({ status: 409, body: { error, code: "REQUEST_KEY_REUSED", field: "requestKey" } }, async () => {
    assert.deepEqual(await pe().listings.import(PASTE), { outcome: "request_key_reused", requestKey: "paste-0001", code: "REQUEST_KEY_REUSED", error });
  });
});

test("import: a 409 with any other code, or none, is thrown as it came", async () => {
  for (const body of [{ error: "x", code: "SOMETHING_ELSE" }, "<html>conflict</html>", { error: "x" }]) {
    await withFetch({ status: 409, body }, async () => {
      await assert.rejects(pe().listings.import(PASTE), (e) => e instanceof RelloError && e.statusCode === 409 && e.listingRequestKey === "paste-0001");
    });
  }
});

test("import: 400 INVALID_FIELD is RelloValidationError with PE's words, code and field, and is not sent again", async () => {
  const body = { error: "url must start with https://", code: "INVALID_FIELD", field: "url" };
  await withFetch({ status: 400, body }, async (calls) => {
    await assert.rejects(pe({ retryAttempts: 3 }).listings.import({ ...PASTE, url: "http://example.com/1" }), (e) => {
      assert.ok(e instanceof RelloValidationError);
      assert.equal(e.statusCode, 400);
      assert.deepEqual(e.body, body);
      assert.equal(e.listingRequestKey, "paste-0001");
      return true;
    });
    assert.equal(calls.length, 1);
  });
});

test("import: 401 and 403 are the package's own classes, with PE's body and the key", async () => {
  for (const [status, cls, code] of [[401, RelloAuthError, "UNAUTHORIZED"], [403, RelloForbiddenError, "TENANT_MISMATCH"]]) {
    await withFetch({ status, body: { error: "no", code } }, async () => {
      await assert.rejects(pe().listings.import(PASTE), (e) => e instanceof cls && e.statusCode === status && e.body.code === code && e.listingRequestKey === "paste-0001");
    });
  }
});

test("import: a 500 is sent again with the same key; when it stays 500 it is RelloError carrying the key", async () => {
  const down = { status: 500, body: { error: "Could not import the listing; try again", code: "INTERNAL_ERROR" } };
  await withFetch([down, { status: 200, body: READ }], async (calls) => {
    assert.equal((await pe({ retryAttempts: 2 }).listings.import(PASTE)).outcome, "done");
    assert.deepEqual(calls.map((c) => bodyOf(c).requestKey), ["paste-0001", "paste-0001"]);
  });
  await withFetch(down, async () => {
    await assert.rejects(pe().listings.import(PASTE), (e) => e instanceof RelloError && e.statusCode === 500 && e.body.code === "INTERNAL_ERROR" && e.listingRequestKey === "paste-0001");
  });
});

test("import: no answer at all is RelloUnavailableError carrying the key", async () => {
  await withFetch(new TypeError("fetch failed"), async () => {
    await assert.rejects(pe().listings.import(PASTE), (e) => e instanceof RelloUnavailableError && e.listingRequestKey === "paste-0001");
  });
});

test("import: a 2xx that is not the route's answer throws with the key; a status and a state that disagree are never guessed at", async () => {
  const wrong = [
    [200, READING],
    [202, READ],
    [202, UNREADABLE],
    [201, READ],
    [200, { ...READ, import: { ...READ.import, state: "JOINED" } }],
    [200, { ...READ, import: { ...READ.import, id: undefined } }],
    [200, { ...READ, import: { ...READ.import, fieldsRead: "city" } }],
    [200, { listing: LISTING, missingFields: [] }],
    [200, { ...READ, listing: { id: "lst_1" } }],
    [200, { import: READ.import, missingFields: [] }],
    [200, { ...READ, missingFields: [1] }],
    [200, "null"],
    [200, []],
  ];
  for (const [status, body] of wrong) {
    await withFetch({ status, body }, async () => {
      await assert.rejects(
        pe().listings.import(PASTE),
        (e) => e instanceof RelloError && e.statusCode === status && e.listingRequestKey === "paste-0001",
        `${status} ${JSON.stringify(body).slice(0, 80)}`,
      );
    });
  }
});

test("import: no tenant, agent, url or requestKey, or a key PE finds too long, is refused before any fetch", async () => {
  await withFetch({ body: READ }, async (calls) => {
    for (const field of ["tenantId", "agentId", "url", "requestKey"]) {
      for (const bad of [undefined, null, "", "  ", 12345678]) {
        await assert.rejects(
          pe().listings.import({ ...PASTE, [field]: bad }),
          (e) => e instanceof ListingInputError && e.field === field && !("listingRequestKey" in e),
          `${field} ${bad}`,
        );
      }
    }
    const tooLong = "k".repeat(LISTING_IMPORT_REQUEST_KEY_MAX_LENGTH + 1);
    await assert.rejects(pe().listings.import({ ...PASTE, requestKey: tooLong }), (e) => e instanceof ListingInputError && e.field === "requestKey");
    await assert.rejects(pe().listings.import(undefined), (e) => e instanceof ListingInputError && e.field === "tenantId");
    assert.equal(calls.length, 0);
  });
});

test("import: every key PE takes is sent as given: its rule here is any text up to 128, not the hand entry's pattern", async () => {
  for (const requestKey of ["k", "paste 1 / tab:2", "k".repeat(128), newListingRequestKey()]) {
    await withFetch({ body: READ }, async (calls) => {
      assert.equal((await pe().listings.import({ ...PASTE, requestKey })).requestKey, requestKey);
      assert.equal(bodyOf(calls[0]).requestKey, requestKey);
    });
  }
});

// PE may spend 10 s on the page and 5 s storing it, and `rello.service()` takes no timeout: at the client's usual 10 s a
// slow page would fail here while PE finishes it.
test("import: waits 20 s unless the client was given its own timeoutMs; every other call keeps the 10 s default", async () => {
  const asked = [];
  const original = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => {
    asked.push(ms);
    return original.call(AbortSignal, ms);
  };
  try {
    await withFetch({ body: READ }, async () => {
      await pe().listings.import(PASTE);
      await pe({ timeoutMs: 4_000 }).listings.import(PASTE);
      await pe({ timeoutMs: 45_000 }).listings.import(PASTE);
      await pe().listings.get("lst_1", { tenantId: "ten_1" });
      await pe().post("/api/x", {});
      await pe({ timeoutMs: 4_000 }).listings.get("lst_1", { tenantId: "ten_1" });
    });
  } finally {
    AbortSignal.timeout = original;
  }
  assert.deepEqual(asked, [20_000, 4_000, 45_000, 10_000, 10_000, 4_000]);
});
