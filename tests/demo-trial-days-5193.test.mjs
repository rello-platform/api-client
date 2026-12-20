import { test } from "node:test";
import assert from "node:assert/strict";
import * as api from "../dist/index.js";

// Platform KA prompts 5193 and 5194 (demo codes). Shape only, additive: every key is optional, so a body from a Rello
// without them still parses, and stays without them.
//   1. trialDays (whole days, 1 to 730) on one add-on of GET /api/v1/billing/add-ons and of GET /api/public/pricing.
//   2. demo { code, days, trialEndsAt, covers } on a checkout's success answer.

const V1 = {
  id: "ao_1", appSlug: "pathfinder-pro", name: "Check Your Rate", key: "check-your-rate", type: "RECURRING",
  price: { monthly: 4900, yearly: null }, isActive: true, tenantAddOn: null,
};
const PRICING = { catalogKey: "check-your-rate", name: "Check Your Rate", monthlyPriceCents: 4900, yearlyPriceCents: null, maxQuantity: null };
const READERS = [
  ["v1 add-ons", api.v1AddOnReadSchema, V1],
  ["v1 one-time add-on", api.v1AddOnReadSchema, { ...V1, type: "ONE_TIME", price: { monthly: null, yearly: null, once: 100 } }],
  ["public pricing add-on", api.publicCheckoutPricingAddOnSchema, PRICING],
];

for (const [name, schema, body] of READERS) {
  test(`${name}: a body without trialDays parses to exactly itself`, () => {
    assert.deepEqual(schema.parse(body), body);
  });
  test(`${name}: trialDays is kept as sent, 1 to 730`, () => {
    for (const trialDays of [1, 14, 30, 730]) assert.equal(schema.parse({ ...body, trialDays }).trialDays, trialDays);
  });
  test(`${name}: a trialDays that is not a whole number from 1 to 730 is refused`, () => {
    for (const trialDays of [0, -1, 731, 1.5, "30", null, Number.NaN]) {
      assert.equal(schema.safeParse({ ...body, trialDays }).success, false, String(trialDays));
    }
  });
}

const DEMO = { code: "SPRING-30", days: 30, trialEndsAt: "2027-01-18T19:00:00.000Z", covers: ["plan", "check-your-rate"] };
const ANSWER = { status: "ok", checkoutUrl: "https://checkout.stripe.test/x", sessionId: "cs_1" };

test("a checkout answer without demo (no code used, or an older Rello) parses and has no demo", () => {
  const r = api.publicCheckoutDemoAnswerSchema.parse(ANSWER);
  assert.equal("demo" in r, false);
});
test("demo is read as sent, for the plan, the add-on or both", () => {
  for (const covers of [["plan"], ["check-your-rate"], ["plan", "check-your-rate"]]) {
    assert.deepEqual(api.publicCheckoutDemoAnswerSchema.parse({ ...ANSWER, demo: { ...DEMO, covers } }).demo, { ...DEMO, covers });
  }
});
test("a part this package doesn't know yet is kept, never a refusal of the buyer's checkout", () => {
  assert.deepEqual(api.publicCheckoutDemoSchema.parse({ ...DEMO, covers: ["a-later-add-on"] }).covers, ["a-later-add-on"]);
});
test("a demo that can't be shown is refused: no end, an end that isn't an instant, no days, nothing covered", () => {
  for (const bad of [{ trialEndsAt: undefined }, { trialEndsAt: "2027-01-18" }, { trialEndsAt: 1 }, { days: 0 }, { days: 731 }, { days: "30" }, { code: "" }, { covers: [] }, { covers: "plan" }]) {
    assert.equal(api.publicCheckoutDemoSchema.safeParse({ ...DEMO, ...bad }).success, false, JSON.stringify(bad));
  }
});
