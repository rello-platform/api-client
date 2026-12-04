import { test } from "node:test";
import assert from "node:assert/strict";
import * as api from "../dist/index.js";

// Platform KA prompt 2892 (PFP Gateway ask 2026-12-04 19:48Z, Check Your Rate Team). Additive, v2.59.0: the roster's
// and the 409 login_quantity_needed's `addOnCatalogKey` is the login add-on the tenant's PLAN sells: Team
// "pfp-extra-team-login", Check Your Rate Team "pfp-extra-cyr-login", or null when the plan sells none (a plan of one
// login: its next login is a change of plan). Every body v2.57.0 accepted is still accepted.

const ROSTER = { included: 5, purchased: 0, capacity: 5, members: 5, overBy: 0, people: [] };
const REFUSAL = { code: "login_quantity_needed", error: "x", included: 5, purchased: 0, members: 5 };

test("the key list names Team's extra login and Check Your Rate Team's, nothing else", () => {
  assert.deepEqual([...api.TEAM_LOGIN_ADD_ON_CATALOG_KEYS], ["pfp-extra-team-login", "pfp-extra-cyr-login"]);
});

test("the roster answer: each plan's key and null parse; the key is kept, never rewritten", () => {
  for (const key of ["pfp-extra-team-login", "pfp-extra-cyr-login", null]) {
    const r = api.teamLoginRosterResponseSchema.safeParse({ ...ROSTER, addOnCatalogKey: key });
    assert.equal(r.success, true, String(key));
    assert.equal(r.data.addOnCatalogKey, key);
  }
});

test("the 409 login_quantity_needed: each plan's key and null parse", () => {
  for (const key of ["pfp-extra-team-login", "pfp-extra-cyr-login", null]) {
    const r = api.loginQuantityNeededSchema.safeParse({ ...REFUSAL, addOnCatalogKey: key });
    assert.equal(r.success, true, String(key));
    assert.equal(r.data.addOnCatalogKey, key);
  }
});

test("any other key, or the key left out, is still refused (the field is required; null is the one way to say none)", () => {
  for (const key of ["pfp-extra-signature", "check-your-rate", "", "pfp-extra-cyr-login ", 1]) {
    assert.equal(api.teamLoginRosterResponseSchema.safeParse({ ...ROSTER, addOnCatalogKey: key }).success, false, String(key));
    assert.equal(api.loginQuantityNeededSchema.safeParse({ ...REFUSAL, addOnCatalogKey: key }).success, false, String(key));
  }
  assert.equal(api.teamLoginRosterResponseSchema.safeParse(ROSTER).success, false);
  assert.equal(api.loginQuantityNeededSchema.safeParse(REFUSAL).success, false);
});

test("teamLoginAddOnCatalogKeySchema is the same list", () => {
  assert.equal(api.teamLoginAddOnCatalogKeySchema.safeParse("pfp-extra-cyr-login").success, true);
  assert.equal(api.teamLoginAddOnCatalogKeySchema.safeParse(null).success, false);
});
