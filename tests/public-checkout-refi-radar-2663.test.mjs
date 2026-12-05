// v2.53.0 (Platform KA prompt 2663, N-8): Refi Radar bought at checkout with the plan, as a second line on the plan
// subscription. Quantity exactly 1 (a feature toggle), like Check Your Rate. One new refusal code for a buyer who
// already has it: addon_already_active (409).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as esm from "../dist/index.js";
import { createRequire } from "node:module";

const cjs = createRequire(import.meta.url)("../dist/index.cjs");

const base = {
  appSlug: "pathfinder-pro",
  planSlug: "pathfinder-rates",
  billingCycle: "ANNUAL",
  customer: { email: "buyer@example.test" },
  idempotencyKey: "key-12345678",
};

for (const [entry, m] of [["esm", esm], ["cjs", cjs]]) {
  const codeOf = (body) => {
    const r = m.publicCheckoutRequestSchema.safeParse(body);
    assert.equal(r.success, false, "expected a refusal");
    return r.error.issues.map(m.publicCheckoutAddOnIssueCode).find((c) => c !== null) ?? null;
  };

  test(`${entry}: refi-radar is a checkout key, with its one quantity exported`, () => {
    assert.deepEqual([...m.PUBLIC_CHECKOUT_ADDON_KEYS], ["check-your-rate", "pfp-extra-signature", "refi-radar"]);
    assert.equal(m.PUBLIC_CHECKOUT_REFI_RADAR_QUANTITY, 1);
  });

  test(`${entry}: refi-radar quantity 1 parses, alone and with both other add-ons`, () => {
    assert.deepEqual(m.publicCheckoutRequestSchema.parse({ ...base, addOns: [{ catalogKey: "refi-radar", quantity: 1 }] }).addOns, [
      { catalogKey: "refi-radar", quantity: 1 },
    ]);
    const all = m.publicCheckoutRequestSchema.parse({
      ...base,
      addOns: [
        { catalogKey: "refi-radar", quantity: 1 },
        { catalogKey: "check-your-rate", quantity: 1 },
        { catalogKey: "pfp-extra-signature", quantity: 3 },
      ],
    });
    assert.equal(all.addOns.length, 3);
  });

  test(`${entry}: refi-radar quantity 2 and 0 are refused as addon_quantity_out_of_range; twice is addon_duplicate`, () => {
    assert.equal(codeOf({ ...base, addOns: [{ catalogKey: "refi-radar", quantity: 2 }] }), "addon_quantity_out_of_range");
    assert.equal(codeOf({ ...base, addOns: [{ catalogKey: "refi-radar", quantity: 0 }] }), "addon_quantity_out_of_range");
    assert.equal(codeOf({ ...base, addOns: [{ catalogKey: "refi-radar", quantity: 100 }] }), "addon_quantity_out_of_range");
    assert.equal(
      codeOf({ ...base, addOns: [{ catalogKey: "refi-radar", quantity: 1 }, { catalogKey: "refi-radar", quantity: 1 }] }),
      "addon_duplicate",
    );
  });

  test(`${entry}: the pricing listing row parses for refi-radar`, () => {
    const row = { catalogKey: "refi-radar", name: "Refi Radar", monthlyPriceCents: 3900, yearlyPriceCents: 39000, maxQuantity: 1 };
    assert.deepEqual(m.publicCheckoutPricingAddOnSchema.parse(row), row);
  });

  test(`${entry}: addon_already_active is a refusal code, answered 409`, () => {
    assert.ok(m.PUBLIC_CHECKOUT_ADDON_ERROR_CODES.includes("addon_already_active"));
    assert.equal(m.PUBLIC_CHECKOUT_ADDON_ERROR_STATUS.addon_already_active, 409);
    // The schema itself never decides it (only Rello can see what the buyer already holds).
    // 9 since Platform KA 2914 added officer_count_not_offered and officer_count_out_of_range (both 400).
    assert.equal(m.PUBLIC_CHECKOUT_ADDON_ERROR_CODES.length, 9);
  });
}
