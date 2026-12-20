import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createServiceClient,
  LISTING_REQUEST_KEY_PATTERN,
  ListingInputError,
  newListingRequestKey,
  RelloError,
  RelloAuthError,
  RelloForbiddenError,
  RelloNotFoundError,
  RelloUnavailableError,
  RelloValidationError,
} from "../dist/index.js";

// SL-4 (prompt 1515, KA 1494): `rello.service("property-engine").listings.*` for Property Engine's live listings
// routes (PE main d20a77a6, PR #242). Fakes only: no call reaches PE or Rello. Hand entry always sends a requestKey;
// a replay, a reused key and the two PATCH conflicts come back as outcomes the caller tells apart by `outcome`; every
// other refusal is the package's own error class (404 = not found or not yours: PE answers both the same).

function pe() {
  return createServiceClient({ baseUrl: "https://property-engine.example/", apiKey: "rello_test_key_abc", appSlug: "rello", retryAttempts: 1 });
}

/** Replaces fetch for one test: records every call and answers `answer` (or throws it when it is an Error). */
async function withFetch(answer, fn) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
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

const SUMMARY = {
  id: "lst_1",
  listingKey: "HAND-0f1e",
  status: "ACTIVE",
  statusChangedAt: "2026-12-19T18:00:00.000Z",
  address: { street: "12 Elm St", unit: null, city: "Provo", state: "UT", zip: "84604" },
  listPrice: 525000,
  soldPrice: null,
  soldDate: null,
  bedrooms: 4,
  bathrooms: 2.5,
  squareFeet: 2400,
  yearBuilt: 1998,
  primaryPhoto: null,
  photos: { copied: 0, pending: 0, failed: 0 },
  mlsConfirmed: false,
  owners: [{ agentId: "agt_1", createdVia: "HAND", pageAgentMatch: "UNKNOWN" }],
};
const DETAIL = { ...SUMMARY, publicRemarks: null, propertyType: null, lotSizeAcres: null, factSources: { listPrice: "hand" }, rowVersion: 3, photoList: [], suggestedMatch: null };
const PHOTO = { id: "ph_1", position: 0, url: "https://r2.example/listings/HAND-0f1e/upload-ab.jpg", roomLabel: "Kitchen", isPrimary: true, state: "COPIED", width: 800, height: 600 };
const NEW = { tenantId: "ten_1", agentId: "agt_1", streetAddress: "12 Elm St", city: "Provo", state: "UT", zipCode: "84604", listPrice: 525000 };

const bodyOf = (call) => JSON.parse(call.init.body);
const headerOf = (call, name) => new Headers(call.init.headers).get(name);

// ── list / get ──────────────────────────────────────────────────────────────────────────────────────────────────────

test("list: GET /api/listings with the tenant, agent, status, cursor and limit in the query; PE's answer as is", async () => {
  const answer = { listings: [SUMMARY], nextCursor: "c2" };
  await withFetch({ body: answer }, async (calls) => {
    const out = await pe().listings.list({ tenantId: "ten_1", agentId: "agt_1", status: "ACTIVE", cursor: "c1", limit: 25 });
    assert.deepEqual(out, answer);
    assert.equal(calls.length, 1);
    const u = new URL(calls[0].url);
    assert.equal(calls[0].init.method, "GET");
    assert.equal(u.origin + u.pathname, "https://property-engine.example/api/listings");
    assert.deepEqual(Object.fromEntries(u.searchParams), { tenantId: "ten_1", agentId: "agt_1", status: "ACTIVE", cursor: "c1", limit: "25" });
    assert.equal(headerOf(calls[0], "authorization"), "Bearer rello_test_key_abc");
    assert.equal(headerOf(calls[0], "x-app-slug"), "rello");
    assert.equal(calls[0].init.body, undefined);
  });
});

test("list: only the tenant when nothing else is given", async () => {
  await withFetch({ body: { listings: [], nextCursor: null } }, async (calls) => {
    await pe().listings.list({ tenantId: "ten_1" });
    assert.deepEqual(Object.fromEntries(new URL(calls[0].url).searchParams), { tenantId: "ten_1" });
  });
});

test("list: a missing tenant, a limit outside 1-100 or not whole, and an unknown status are refused before any fetch", async () => {
  await withFetch({ body: {} }, async (calls) => {
    for (const bad of [{}, { tenantId: "" }, { tenantId: "  " }, { tenantId: 7 }]) {
      await assert.rejects(pe().listings.list(bad), (e) => e instanceof ListingInputError && e.field === "tenantId");
    }
    for (const limit of [0, 101, 2.5, Number.NaN]) {
      await assert.rejects(pe().listings.list({ tenantId: "ten_1", limit }), (e) => e instanceof ListingInputError && e.field === "limit");
    }
    await assert.rejects(pe().listings.list({ tenantId: "ten_1", status: "SOLD_OUT" }), (e) => e instanceof ListingInputError && e.field === "status");
    assert.equal(calls.length, 0);
  });
});

test("get: GET /api/listings/{id} (id encoded) with tenant and agent; 404 is RelloNotFoundError (not found or not yours)", async () => {
  await withFetch({ body: { listing: DETAIL } }, async (calls) => {
    assert.deepEqual(await pe().listings.get("lst/1", { tenantId: "ten_1", agentId: "agt_1" }), { listing: DETAIL });
    const u = new URL(calls[0].url);
    assert.equal(u.pathname, "/api/listings/lst%2F1");
    assert.deepEqual(Object.fromEntries(u.searchParams), { tenantId: "ten_1", agentId: "agt_1" });
  });
  await withFetch({ status: 404, body: { error: "Listing not found", code: "NOT_FOUND" } }, async () => {
    await assert.rejects(pe().listings.get("lst_9", { tenantId: "ten_1" }), (e) => e instanceof RelloNotFoundError && e.body.code === "NOT_FOUND");
  });
});

test("401, 403 and 400 are the package's own classes, with PE's body", async () => {
  for (const [status, cls, code] of [[401, RelloAuthError, "UNAUTHORIZED"], [403, RelloForbiddenError, "TENANT_MISMATCH"], [400, RelloValidationError, "TENANT_REQUIRED"]]) {
    await withFetch({ status, body: { error: "no", code } }, async () => {
      await assert.rejects(pe().listings.list({ tenantId: "ten_1" }), (e) => e instanceof cls && e.statusCode === status && e.body.code === code);
    });
  }
});

// ── create (hand entry) ─────────────────────────────────────────────────────────────────────────────────────────────

test("create: always sends a requestKey; one is made when the caller gives none, and comes back to retry with", async () => {
  await withFetch({ status: 201, body: { listing: DETAIL, created: true, replayed: false, notApplied: [] } }, async (calls) => {
    const out = await pe().listings.create(NEW);
    const sent = bodyOf(calls[0]);
    assert.equal(calls[0].init.method, "POST");
    assert.equal(new URL(calls[0].url).pathname, "/api/listings");
    assert.match(sent.requestKey, LISTING_REQUEST_KEY_PATTERN);
    assert.deepEqual(out, { outcome: "created", requestKey: sent.requestKey, listing: DETAIL, created: true, replayed: false, notApplied: [] });
    const { requestKey, ...rest } = sent;
    assert.ok(requestKey);
    assert.deepEqual(rest, NEW);
  });
});

test("create: the caller's own requestKey is sent as is; two made keys differ", async () => {
  await withFetch({ status: 201, body: { listing: DETAIL, created: true, replayed: false, notApplied: [] } }, async (calls) => {
    const out = await pe().listings.create({ ...NEW, requestKey: "entry_2026-12-19_A" });
    assert.equal(bodyOf(calls[0]).requestKey, "entry_2026-12-19_A");
    assert.equal(out.requestKey, "entry_2026-12-19_A");
  });
  const a = newListingRequestKey();
  assert.match(a, LISTING_REQUEST_KEY_PATTERN);
  assert.notEqual(a, newListingRequestKey());
});

test("create: a requestKey PE would refuse, a missing agent or tenant, are refused before any fetch", async () => {
  await withFetch({ body: {} }, async (calls) => {
    for (const requestKey of ["short", "has space here", "x".repeat(101), "", null, 12345678]) {
      await assert.rejects(pe().listings.create({ ...NEW, requestKey }), (e) => e instanceof ListingInputError && e.field === "requestKey");
    }
    await assert.rejects(pe().listings.create({ ...NEW, agentId: "" }), (e) => e instanceof ListingInputError && e.field === "agentId");
    await assert.rejects(pe().listings.create({ ...NEW, tenantId: undefined }), (e) => e instanceof ListingInputError && e.field === "tenantId");
    assert.equal(calls.length, 0);
  });
});

test("create: joined an existing listing (200, created false) is its own outcome, with notApplied", async () => {
  await withFetch({ status: 200, body: { listing: DETAIL, created: false, replayed: false, notApplied: ["listPrice"] } }, async () => {
    const out = await pe().listings.create({ ...NEW, mlsNumber: "1987654", requestKey: "join-key-0001" });
    assert.deepEqual(out, { outcome: "joined", requestKey: "join-key-0001", listing: DETAIL, created: false, replayed: false, notApplied: ["listPrice"] });
  });
});

test("create: a replay (200 replayed true) is 'replayed', whatever the first answer was", async () => {
  for (const created of [true, false]) {
    await withFetch({ status: 200, body: { listing: DETAIL, created, replayed: true, notApplied: [] } }, async () => {
      const out = await pe().listings.create({ ...NEW, requestKey: "same-key-0001" });
      assert.deepEqual(out, { outcome: "replayed", requestKey: "same-key-0001", listing: DETAIL, created, replayed: true, notApplied: [] });
    });
  }
});

test("create: 409 REQUEST_KEY_REUSED is an outcome, never a thrown error", async () => {
  const body = { error: "This requestKey was already used for a different listing entry; send a new key for a new entry", code: "REQUEST_KEY_REUSED", field: "requestKey" };
  await withFetch({ status: 409, body }, async () => {
    const out = await pe().listings.create({ ...NEW, requestKey: "same-key-0001" });
    assert.deepEqual(out, { outcome: "request_key_reused", requestKey: "same-key-0001", code: "REQUEST_KEY_REUSED", error: body.error });
  });
});

test("create: a 409 with any other code, or none, is thrown as it came (RelloError 409), never taken for a reuse", async () => {
  for (const body of [{ error: "x", code: "SOMETHING_ELSE" }, "<html>conflict</html>", { error: "x" }]) {
    await withFetch({ status: 409, body }, async () => {
      await assert.rejects(pe().listings.create({ ...NEW }), (e) => e instanceof RelloError && e.statusCode === 409);
    });
  }
});

test("create: a 2xx that is not PE's create answer throws; it is never read as created, joined or replayed", async () => {
  for (const body of [{ listing: DETAIL, created: true, notApplied: [] }, { listing: DETAIL, created: "yes", replayed: false, notApplied: [] }, { listing: null, created: true, replayed: false, notApplied: [] }, { listing: DETAIL, created: true, replayed: false, notApplied: "x" }, { created: true, replayed: false, notApplied: [] }]) {
    await withFetch({ status: 201, body }, async () => {
      await assert.rejects(pe().listings.create({ ...NEW }), (e) => e instanceof RelloError && e.statusCode === 201);
    });
  }
});

test("create: no answer at all is RelloUnavailableError, carrying the requestKey to send again", async () => {
  await withFetch(new TypeError("fetch failed"), async () => {
    await assert.rejects(pe().listings.create({ ...NEW, requestKey: "retry-me-0001" }), (e) => e instanceof RelloUnavailableError && e.listingRequestKey === "retry-me-0001");
  });
  await withFetch({ status: 503, body: { error: "down", code: "UNAVAILABLE" } }, async (calls) => {
    await assert.rejects(pe().listings.create({ ...NEW }), (e) => e instanceof RelloError && e.statusCode === 503 && e.listingRequestKey === bodyOf(calls[0]).requestKey);
  });
});

// ── update ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test("update: PATCH /api/listings/{id} with tenant, rowVersion and the fields; updated and merged are outcomes", async () => {
  await withFetch({ body: { listing: DETAIL, merged: false, notApplied: [] } }, async (calls) => {
    const out = await pe().listings.update("lst_1", { tenantId: "ten_1", agentId: "agt_1", rowVersion: 3, listPrice: 499000, unit: null });
    assert.equal(calls[0].init.method, "PATCH");
    assert.equal(new URL(calls[0].url).pathname, "/api/listings/lst_1");
    assert.deepEqual(bodyOf(calls[0]), { tenantId: "ten_1", agentId: "agt_1", rowVersion: 3, listPrice: 499000, unit: null });
    assert.deepEqual(out, { outcome: "updated", listing: DETAIL, merged: false, notApplied: [] });
  });
  await withFetch({ body: { listing: DETAIL, merged: true, notApplied: ["bedrooms"] } }, async () => {
    const out = await pe().listings.update("lst_1", { tenantId: "ten_1", rowVersion: 3, mlsNumber: "1987654" });
    assert.deepEqual(out, { outcome: "merged", listing: DETAIL, merged: true, notApplied: ["bedrooms"] });
  });
});

test("update: 409 ROW_VERSION_CONFLICT and REKEY_CONFLICT are outcomes carrying the current listing", async () => {
  for (const [code, outcome] of [["ROW_VERSION_CONFLICT", "row_version_conflict"], ["REKEY_CONFLICT", "rekey_conflict"]]) {
    const current = { ...DETAIL, rowVersion: 4 };
    await withFetch({ status: 409, body: { error: "changed first", code, listing: current } }, async () => {
      const out = await pe().listings.update("lst_1", { tenantId: "ten_1", rowVersion: 3, listPrice: 1 });
      assert.deepEqual(out, { outcome, code, error: "changed first", listing: current });
    });
  }
});

test("update: a 409 without PE's listing, or with another code, is thrown as it came", async () => {
  for (const body of [{ error: "x", code: "ROW_VERSION_CONFLICT" }, { error: "x", code: "OTHER", listing: DETAIL }]) {
    await withFetch({ status: 409, body }, async () => {
      await assert.rejects(pe().listings.update("lst_1", { tenantId: "ten_1", rowVersion: 3, listPrice: 1 }), (e) => e instanceof RelloError && e.statusCode === 409);
    });
  }
});

test("update: a rowVersion that is not a whole number of at least 1, or no tenant, is refused before any fetch", async () => {
  await withFetch({ body: {} }, async (calls) => {
    for (const rowVersion of [0, -1, 1.5, "3", undefined]) {
      await assert.rejects(pe().listings.update("lst_1", { tenantId: "ten_1", rowVersion, listPrice: 1 }), (e) => e instanceof ListingInputError && e.field === "rowVersion");
    }
    await assert.rejects(pe().listings.update("lst_1", { rowVersion: 3, listPrice: 1 }), (e) => e instanceof ListingInputError && e.field === "tenantId");
    await assert.rejects(pe().listings.update("", { tenantId: "ten_1", rowVersion: 3 }), (e) => e instanceof ListingInputError && e.field === "id");
    assert.equal(calls.length, 0);
  });
});

// ── photos ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test("uploadPhoto: POST multipart to /api/listings/{id}/photos?tenantId&agentId with `photo` and `roomLabel`, no JSON type", async () => {
  await withFetch({ status: 201, body: { photo: PHOTO, duplicate: false } }, async (calls) => {
    const photo = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" });
    const out = await pe().listings.uploadPhoto("lst_1", { tenantId: "ten_1", agentId: "agt_1", photo, fileName: "kitchen.jpg", roomLabel: "Kitchen" });
    assert.deepEqual(out, { photo: PHOTO, duplicate: false });
    const u = new URL(calls[0].url);
    assert.equal(calls[0].init.method, "POST");
    assert.equal(u.pathname, "/api/listings/lst_1/photos");
    assert.deepEqual(Object.fromEntries(u.searchParams), { tenantId: "ten_1", agentId: "agt_1" });
    assert.ok(calls[0].init.body instanceof FormData);
    assert.deepEqual([...calls[0].init.body.keys()].sort(), ["photo", "roomLabel"]);
    assert.equal(calls[0].init.body.get("photo").name, "kitchen.jpg");
    assert.equal(calls[0].init.body.get("photo").type, "image/jpeg");
    assert.equal(calls[0].init.body.get("roomLabel"), "Kitchen");
    assert.equal(headerOf(calls[0], "content-type"), null);
    assert.equal(headerOf(calls[0], "authorization"), "Bearer rello_test_key_abc");
  });
});

test("uploadPhoto: the same file again (200 duplicate) is PE's answer; 413, 415 and a retryable 503 are RelloError with PE's body", async () => {
  await withFetch({ status: 200, body: { photo: PHOTO, duplicate: true } }, async (calls) => {
    const out = await pe().listings.uploadPhoto("lst_1", { tenantId: "ten_1", photo: new Blob(["x"], { type: "image/png" }) });
    assert.equal(out.duplicate, true);
    assert.deepEqual([...calls[0].init.body.keys()], ["photo"]);
  });
  for (const [status, body] of [[413, { error: "big", code: "PHOTO_TOO_LARGE", field: "photo" }], [415, { error: "type", code: "PHOTO_TYPE_NOT_ALLOWED", field: "photo" }], [503, { error: "again", code: "PHOTO_STORE_FAILED", retryable: true }], [500, { error: "x", code: "INTERNAL_ERROR" }]]) {
    await withFetch({ status, body }, async () => {
      await assert.rejects(pe().listings.uploadPhoto("lst_1", { tenantId: "ten_1", photo: new Blob(["x"]) }), (e) => e instanceof RelloError && e.statusCode === status && e.body.code === body.code);
    });
  }
});

test("uploadPhoto: a 503 PHOTO_STORE_FAILED carries PE's retryable: true on the error body (ListingPhotoUploadErrorResponse)", async () => {
  await withFetch({ status: 503, body: { error: "again", code: "PHOTO_STORE_FAILED", retryable: true } }, async () => {
    const e = await pe().listings.uploadPhoto("lst_1", { tenantId: "ten_1", photo: new Blob(["x"]) }).then(() => null, (err) => err);
    assert.ok(e instanceof RelloError);
    assert.equal(e.statusCode, 503);
    assert.deepEqual(e.body, { error: "again", code: "PHOTO_STORE_FAILED", retryable: true });
    assert.equal(e.body.retryable, true);
  });
});

// PLATFORM AUDIT 464 GD-8234: multipart is the photo upload's own. ServiceClient's public post and patch send every body as
// main sent it: JSON.stringify with application/json, a FormData included (main's wire: ["application/json", "{}"]).
test("post and patch keep main's serialization for every body: a FormData is JSON \"{}\" with application/json; only uploadPhoto sends multipart", async () => {
  for (const verb of ["post", "patch"]) {
    const form = new FormData();
    form.append("x", "1");
    await withFetch({ status: 200, body: {} }, async (calls) => {
      await pe()[verb]("/synthetic", form, "ten_1");
      await pe()[verb]("/synthetic", { x: 1 }, "ten_1");
      assert.deepEqual(
        calls.map((c) => [headerOf(c, "content-type"), c.init.body instanceof FormData ? "FormData" : c.init.body]),
        [["application/json", "{}"], ["application/json", '{"x":1}']],
        verb,
      );
    });
  }
  await withFetch({ status: 201, body: { photo: PHOTO, duplicate: false } }, async (calls) => {
    await pe().listings.uploadPhoto("lst_1", { tenantId: "ten_1", photo: new Blob(["x"]) });
    assert.ok(calls[0].init.body instanceof FormData);
    assert.equal(headerOf(calls[0], "content-type"), null);
  });
});

test("uploadPhoto: no photo, or no tenant, is refused before any fetch", async () => {
  await withFetch({ body: {} }, async (calls) => {
    await assert.rejects(pe().listings.uploadPhoto("lst_1", { tenantId: "ten_1", photo: "not a file" }), (e) => e instanceof ListingInputError && e.field === "photo");
    await assert.rejects(pe().listings.uploadPhoto("lst_1", { photo: new Blob(["x"]) }), (e) => e instanceof ListingInputError && e.field === "tenantId");
    assert.equal(calls.length, 0);
  });
});

test("updatePhoto: PATCH /api/listings/{id}/photos/{photoId} with the JSON body; 404 is RelloNotFoundError", async () => {
  await withFetch({ body: { photoList: [PHOTO] } }, async (calls) => {
    const out = await pe().listings.updatePhoto("lst_1", "ph_1", { tenantId: "ten_1", position: 0, roomLabel: null, isPrimary: true });
    assert.deepEqual(out, { photoList: [PHOTO] });
    assert.equal(calls[0].init.method, "PATCH");
    assert.equal(new URL(calls[0].url).pathname, "/api/listings/lst_1/photos/ph_1");
    assert.deepEqual(bodyOf(calls[0]), { tenantId: "ten_1", position: 0, roomLabel: null, isPrimary: true });
  });
  await withFetch({ status: 404, body: { error: "Photo not found", code: "NOT_FOUND" } }, async () => {
    await assert.rejects(pe().listings.updatePhoto("lst_1", "ph_9", { tenantId: "ten_1", position: 1 }), RelloNotFoundError);
  });
});

// ── remove from my list ─────────────────────────────────────────────────────────────────────────────────────────────

test("removeFromMyList: DELETE /api/listings/{id}/owner?tenantId&agentId; the agent is required", async () => {
  await withFetch({ body: { removed: true, alreadyRemoved: false } }, async (calls) => {
    assert.deepEqual(await pe().listings.removeFromMyList("lst_1", { tenantId: "ten_1", agentId: "agt_1" }), { removed: true, alreadyRemoved: false });
    const u = new URL(calls[0].url);
    assert.equal(calls[0].init.method, "DELETE");
    assert.equal(u.pathname, "/api/listings/lst_1/owner");
    assert.deepEqual(Object.fromEntries(u.searchParams), { tenantId: "ten_1", agentId: "agt_1" });
  });
  await withFetch({ body: {} }, async (calls) => {
    await assert.rejects(pe().listings.removeFromMyList("lst_1", { tenantId: "ten_1" }), (e) => e instanceof ListingInputError && e.field === "agentId");
    assert.equal(calls.length, 0);
  });
});
