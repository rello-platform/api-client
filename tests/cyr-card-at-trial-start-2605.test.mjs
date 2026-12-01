// v2.52.0 (Platform KA prompt 2605; contract CONTRACT-CYR-CARD-AT-TRIAL-START §2.8, accepted by PFP Gateway K-1966):
// a Check Your Rate trial started on an account with no card on file collects a card at trial START (Kelly, 2026-12-01).
// POST /api/v1/billing/add-on gains an optional `cardReturn`; a no-card trial start answers 200 REQUIRES_PAYMENT_METHOD
// with a Stripe-hosted setup-mode Checkout URL; the started answer is unchanged. Tests load the built package, both
// entries (ESM dist/index.js and CJS dist/index.cjs), the way a consumer does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as esm from "../dist/index.js";

const cjs = createRequire(import.meta.url)("../dist/index.cjs");

// PFP Gateway's return URLs (K-1966 Q3), query and fragment included.
const CARD_RETURN = {
  successUrl: "https://pathfinder-pro.app/dashboard/upgrade?cyr_card=done#check-your-rate",
  cancelUrl: "https://pathfinder-pro.app/dashboard/upgrade?cyr_card=cancelled#check-your-rate",
};
const START = { addOnId: "addon_cyr_engine_1", quantity: 1, trial: true, quantityRev: 3 };
const REQUIRES = {
  success: true,
  data: {
    status: "REQUIRES_PAYMENT_METHOD",
    checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_a1b2c3",
    checkoutSessionId: "cs_test_a1b2c3",
    expiresAt: "2026-12-01T15:30:00.000Z",
  },
};
// Today's started answer (route.ts:129-133 @ Rello 3fbf2f01).
const STARTED = {
  success: true,
  data: { tenantAddOnId: "tao_1", status: "TRIALING", trialEndsAt: "2026-12-15T15:00:00.000Z" },
};

for (const [entry, api] of [["ESM", esm], ["CJS", cjs]]) {
  test(`${entry}: the new exports are present`, () => {
    assert.equal(api.ADD_ON_START_REQUIRES_PAYMENT_METHOD, "REQUIRES_PAYMENT_METHOD");
    for (const name of ["addOnStartRequiresPaymentMethodSchema", "addOnStartResultSchema", "addOnStartCardReturnSchema"]) {
      assert.equal(typeof api[name]?.safeParse, "function", `${name} is exported from the ${entry} entry`);
    }
    assert.ok(api.ADD_ON_START_ERROR_CODES.includes("card_return_url_refused"), "card_return_url_refused is a listed code");
  });

  test(`${entry}: a REQUIRES_PAYMENT_METHOD body parses with the result union and keeps every field`, () => {
    const direct = api.addOnStartRequiresPaymentMethodSchema.safeParse(REQUIRES);
    assert.equal(direct.success, true);
    const r = api.addOnStartResultSchema.safeParse(REQUIRES);
    assert.equal(r.success, true);
    assert.deepEqual(r.data, REQUIRES, "the union returns the requires-payment arm whole (checkoutUrl, session id, expiry kept)");
  });

  test(`${entry}: a request with cardReturn parses; extra keys inside cardReturn or at the top level are refused`, () => {
    const ok = api.addOnStartRequestSchema.safeParse({ ...START, cardReturn: CARD_RETURN });
    assert.equal(ok.success, true);
    assert.deepEqual(ok.data.cardReturn, CARD_RETURN);
    assert.equal(api.addOnStartCardReturnSchema.safeParse(CARD_RETURN).success, true);
    assert.equal(api.addOnStartRequestSchema.safeParse(START).success, true, "cardReturn stays optional: today's request still parses");
    assert.equal(api.addOnStartRequestSchema.safeParse({ ...START, cardReturn: { ...CARD_RETURN, extra: 1 } }).success, false);
    assert.equal(api.addOnStartRequestSchema.safeParse({ ...START, cardReturn: CARD_RETURN, couponId: "c_1" }).success, false);
    assert.equal(api.addOnStartRequestSchema.safeParse({ ...START, cardReturn: { successUrl: CARD_RETURN.successUrl } }).success, false);
    assert.equal(api.addOnStartRequestSchema.safeParse({ ...START, cardReturn: { ...CARD_RETURN, cancelUrl: "not a url" } }).success, false);
    const long = "https://pathfinder-pro.app/" + "a".repeat(2048);
    assert.equal(api.addOnStartRequestSchema.safeParse({ ...START, cardReturn: { ...CARD_RETURN, successUrl: long } }).success, false);
  });

  test(`${entry}: today's started body still parses through the union and through addOnStartResponseSchema`, () => {
    assert.equal(api.addOnStartResponseSchema.safeParse(STARTED).success, true);
    const r = api.addOnStartResultSchema.safeParse(STARTED);
    assert.equal(r.success, true);
    assert.deepEqual(r.data, STARTED);
  });

  test(`${entry}: REQUIRES_PAYMENT_METHOD without checkoutUrl fails; expiresAt without an offset fails`, () => {
    const { checkoutUrl: _omit, ...noUrl } = REQUIRES.data;
    assert.equal(api.addOnStartRequiresPaymentMethodSchema.safeParse({ ...REQUIRES, data: noUrl }).success, false);
    assert.equal(api.addOnStartResultSchema.safeParse({ ...REQUIRES, data: noUrl }).success, false, "no arm accepts it");
    const noOffset = { ...REQUIRES, data: { ...REQUIRES.data, expiresAt: "2026-12-01T15:30:00" } };
    assert.equal(api.addOnStartRequiresPaymentMethodSchema.safeParse(noOffset).success, false);
    assert.equal(api.addOnStartResultSchema.safeParse(noOffset).success, false);
    const noSession = { ...REQUIRES, data: { ...REQUIRES.data, checkoutSessionId: "" } };
    assert.equal(api.addOnStartRequiresPaymentMethodSchema.safeParse(noSession).success, false);
  });

  test(`${entry}: the new reasons ride on the existing codes through .loose() (no reason enum)`, () => {
    for (const body of [
      { success: false, error: "A card is needed to start the trial", code: "payment_method_required", needsPaymentMethod: true, reason: "card_return_missing" },
      { success: false, error: "The card state could not be read; retry", code: "addon_state_unknown", reason: "card_state_unknown" },
      { success: false, error: "successUrl is not this app's origin", code: "card_return_url_refused", field: "successUrl" },
    ]) {
      const r = api.addOnStartErrorSchema.safeParse(body);
      assert.equal(r.success, true, body.code);
      assert.deepEqual(r.data, body, `${body.code}: every field kept`);
      assert.ok(api.ADD_ON_START_ERROR_CODES.includes(body.code), `${body.code} is listed`);
    }
  });
}
