// Platform KA 4721 (DISCOVERED-API-CLIENT-SERVICE-BEARER-GUARD-ANSWERS-401-WHEN-THE-KEY-REGISTRY-IS-UNREADABLE-261214):
// the service-key guard says "couldn't check" (503) instead of "wrong key" (401) when it could not read the key registry.
//
// A sender cannot tell "your key is wrong" from "I could not check your key". HomeReady and Home Stretch treat a peer
// 401 as permanent: an opt-out sent while Rello's key registry is briefly unreadable was parked until the daily floor
// instead of retried in minutes, and the log told a person to rotate a working key. Unknown is not absent.
//
// 503 KEY_STORE_UNAVAILABLE with Retry-After: no validator, a validator that throws, or a null caller whose
// reasonFor(request) is a store reason (no-cache, auth-refused, stale-cap-exceeded). 401 stays for a missing Bearer,
// a wrong scheme, no-key-match and no-bearer, and for a null with no reason reported. 403 for a missing permission.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PERMISSIONS } from "@rello-platform/permissions";
import { createPlatformKeyValidator, createServiceBearerGuard } from "../dist/index.js";

const TOKEN = "rello_test_token_4721";
const TOKEN_HASH = createHash("sha256").update(TOKEN).digest("hex");
const PERMISSION = PERMISSIONS.PROVISIONING_WRITE.slug;
const KEY = { id: "ak_4721", appSource: "RELLO", keyHash: TOKEN_HASH, permissions: [PERMISSION] };
const BASE = { relloApiUrl: "https://hellorello.app", relloApiKey: "rello_upstream_key_4721", ownAppSlug: "home-stretch" };
const PATH = "/api/suppression/propagate";
const STORE_REASONS = ["no-cache", "auth-refused", "stale-cap-exceeded"];

const ORIGINAL = { fetch: globalThis.fetch, warn: console.warn, error: console.error };
const req = (auth) => new Request(`https://spoke.test${PATH}`, { method: "POST", headers: auth ? { authorization: auth } : {} });
const keys = () => new Response(JSON.stringify({ keys: [KEY] }), { status: 200, headers: { "content-type": "application/json" } });
const answer = (status) => () => new Response("{}", { status, headers: { "content-type": "application/json" } });

/** Rello's key registry answers each refresh from the queue (the last answer repeats); usage touches are swallowed. */
function registry(answers) {
  const queue = [...answers];
  let last = answers[answers.length - 1];
  globalThis.fetch = async (url) => {
    if (String(url).includes("/service-keys/touch")) return new Response("{}", { status: 200 });
    last = queue.length > 0 ? queue.shift() : last;
    return last();
  };
}
/** Every console.error line, as text; console.warn is silenced (the validator's own stale-serve warnings). */
function captureErrors() {
  const lines = [];
  console.warn = () => {};
  console.error = (...args) => lines.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(" "));
  return lines;
}
function restore() {
  globalThis.fetch = ORIGINAL.fetch;
  console.warn = ORIGINAL.warn;
  console.error = ORIGINAL.error;
}
const guardFor = (validator) => createServiceBearerGuard({ getValidator: () => validator });

/** A real validator from createPlatformKeyValidator, driven into each store reason by the registry's answers. */
async function realValidatorIn(reason) {
  if (reason === "no-cache") {
    registry([answer(500)]);
    return createPlatformKeyValidator(BASE);
  }
  // auth-refused: the cache loaded once, then Rello refused the spoke's own key on refresh (a first-ever 401 is no-cache).
  // stale-cap-exceeded: the cache loaded once, then every refresh fails past cacheTtlMs + staleServeMaxMs.
  registry([keys, answer(reason === "auth-refused" ? 401 : 500)]);
  const validate = createPlatformKeyValidator({ ...BASE, cacheTtlMs: 1, staleServeMaxMs: 1 });
  assert.equal((await validate(req(`Bearer ${TOKEN}`)))?.keyId, KEY.id, "setup: the first call loads the registry");
  await new Promise((r) => setTimeout(r, 10));
  return validate;
}

async function expect503(response, legacyCode) {
  assert.ok(response instanceof Response, "a Response, not a caller");
  const body = await response.json();
  assert.deepEqual(
    { status: response.status, code: body.code, legacyCode: body.legacyCode, success: body.success },
    { status: 503, code: "KEY_STORE_UNAVAILABLE", legacyCode, success: false },
  );
  const retryAfter = Number(response.headers.get("retry-after"));
  assert.ok(Number.isInteger(retryAfter) && retryAfter > 0, `Retry-After is a positive whole number of seconds, got ${response.headers.get("retry-after")}`);
  assert.equal(response.headers.get("content-type"), "application/json");
}

async function expect401(response, code) {
  assert.ok(response instanceof Response, "a Response, not a caller");
  const body = await response.json();
  assert.deepEqual({ status: response.status, code: body.code }, { status: 401, code });
  assert.equal(response.headers.get("retry-after"), null, "a refusal of the token carries no Retry-After");
}

for (const reason of STORE_REASONS) {
  test(`🔴 a real validator that could not read the registry (${reason}) → 503 KEY_STORE_UNAVAILABLE, Retry-After, one log line naming the reason and path, never the token`, async () => {
    try {
      const validator = await realValidatorIn(reason);
      const errors = captureErrors();
      const request = req(`Bearer ${TOKEN}`);
      const response = await guardFor(validator)(request, { permission: PERMISSION });
      assert.equal(validator.reasonFor(request)?.reason, reason, `setup: the validator reports ${reason} for this request`);
      assert.equal(validator.reasonFor(req("x")), undefined, "sanity: reasonFor is per request");
      await expect503(response, "BEARER_INVALID");
      const line = errors.find((l) => l.includes(reason));
      assert.ok(line, `a console.error names the reason ${reason}; got ${JSON.stringify(errors)}`);
      assert.ok(line.includes(PATH), "the line names the path");
      assert.ok(!errors.some((l) => l.includes(TOKEN)), "the token is never logged");
    } finally {
      restore();
    }
  });

  test(`🔴 any validator whose reasonFor reports ${reason} → 503 KEY_STORE_UNAVAILABLE`, async () => {
    try {
      captureErrors();
      const validator = Object.assign(async () => null, { reasonFor: () => ({ reason, httpStatus: 500 }) });
      await expect503(await guardFor(validator)(req("Bearer rello_any"), { permission: PERMISSION }), "BEARER_INVALID");
    } finally {
      restore();
    }
  });
}

test("🔴 the validator throws → 503 KEY_STORE_UNAVAILABLE (legacyCode BEARER_VALIDATION_ERROR), logged with the path", async () => {
  try {
    const errors = captureErrors();
    const response = await guardFor(async () => {
      throw new Error("registry read blew up");
    })(req(`Bearer ${TOKEN}`), { permission: PERMISSION });
    await expect503(response, "BEARER_VALIDATION_ERROR");
    assert.ok(errors.some((l) => l.includes(PATH)), "the throw is logged with the path");
    assert.ok(!errors.some((l) => l.includes(TOKEN)), "the token is never logged");
  } finally {
    restore();
  }
});

test("🔴 no validator (getValidator returns null: RELLO_API_URL or the key unset) → 503 KEY_STORE_UNAVAILABLE (legacyCode BEARER_UNAVAILABLE), logged", async () => {
  try {
    const errors = captureErrors();
    const response = await createServiceBearerGuard({ getValidator: () => null })(req(`Bearer ${TOKEN}`), { permission: PERMISSION });
    await expect503(response, "BEARER_UNAVAILABLE");
    assert.ok(errors.some((l) => l.includes(PATH)), "the missing validator is logged with the path");
    assert.ok(!errors.some((l) => l.includes(TOKEN)), "the token is never logged");
  } finally {
    restore();
  }
});

/* ── Controls: these stay exactly as before ── */

test("control: no Authorization header → 401 BEARER_MISSING; the validator is never asked", async () => {
  const guard = createServiceBearerGuard({ getValidator: () => { throw new Error("not reached"); } });
  await expect401(await guard(req(), { permission: PERMISSION }), "BEARER_MISSING");
});

test("control: a scheme other than Bearer → 401 BEARER_MISSING", async () => {
  const guard = createServiceBearerGuard({ getValidator: () => { throw new Error("not reached"); } });
  await expect401(await guard(req("Basic abc"), { permission: PERMISSION }), "BEARER_MISSING");
});

test("control: a real validator with a readable registry and an unknown key (no-key-match) → 401 BEARER_INVALID", async () => {
  try {
    registry([keys]);
    captureErrors();
    const validator = createPlatformKeyValidator(BASE);
    const request = req("Bearer rello_not_a_key");
    await expect401(await guardFor(validator)(request, { permission: PERMISSION }), "BEARER_INVALID");
    assert.equal(validator.reasonFor(request)?.reason, "no-key-match");
  } finally {
    restore();
  }
});

test("control: a validator reporting a token reason (no-key-match, no-bearer) → 401 BEARER_INVALID", async () => {
  for (const reason of ["no-key-match", "no-bearer"]) {
    const validator = Object.assign(async () => null, { reasonFor: () => ({ reason, httpStatus: null }) });
    await expect401(await guardFor(validator)(req("Bearer rello_any"), { permission: PERMISSION }), "BEARER_INVALID");
  }
});

test("control (ruling 2): a null with no reason reported (a plain validator, or reasonFor answers undefined) → 401 BEARER_INVALID", async () => {
  await expect401(await guardFor(async () => null)(req("Bearer rello_any"), { permission: PERMISSION }), "BEARER_INVALID");
  const silent = Object.assign(async () => null, { reasonFor: () => undefined });
  await expect401(await guardFor(silent)(req("Bearer rello_any"), { permission: PERMISSION }), "BEARER_INVALID");
});

test("control: a reasonFor that throws is no reason: 401 BEARER_INVALID, never an exception out of the guard", async () => {
  try {
    const errors = captureErrors();
    const broken = Object.assign(async () => null, { reasonFor: () => { throw new Error("reasonFor broke: canary-4721"); } });
    await expect401(await guardFor(broken)(req("Bearer rello_any"), { permission: PERMISSION }), "BEARER_INVALID");
    assert.ok(errors.some((l) => l.includes("reasonFor threw")), "the throw is logged");
    assert.ok(!errors.some((l) => l.includes("canary-4721")), "by class name only, never the thrown text");
  } finally {
    restore();
  }
});

test("control: a known key without the permission → 403 PERMISSION_DENIED; with it → the caller", async () => {
  try {
    registry([keys]);
    captureErrors();
    const validator = createPlatformKeyValidator(BASE);
    const denied = await guardFor(validator)(req(`Bearer ${TOKEN}`), { permission: PERMISSIONS.INTAKE_WRITE.slug });
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).code, "PERMISSION_DENIED");
    const caller = await guardFor(validator)(req(`Bearer ${TOKEN}`), { permission: PERMISSION });
    assert.ok(!(caller instanceof Response));
    assert.equal(caller.keyId, KEY.id);
  } finally {
    restore();
  }
});
