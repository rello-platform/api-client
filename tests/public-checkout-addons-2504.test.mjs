// v2.51.0 (Platform KA prompt 2504, PFP one checkout): the public checkout request, with extra signatures and
// Check Your Rate bought in the same checkout as the plan.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PUBLIC_CHECKOUT_ADDON_KEYS,
  PUBLIC_CHECKOUT_ADDON_MAX_QUANTITY,
  PUBLIC_CHECKOUT_ADDON_ERROR_CODES,
  publicCheckoutAddOnSchema,
  publicCheckoutRequestSchema,
  publicCheckoutAddOnIssueCode,
  publicCheckoutPricingAddOnSchema,
} from "../dist/index.js";

const base = {
  appSlug: "pathfinder-pro",
  planSlug: "pathfinder-signature",
  billingCycle: "MONTHLY",
  customer: { email: "buyer@example.test" },
  idempotencyKey: "key-12345678",
};

function codeOf(body) {
  const r = publicCheckoutRequestSchema.safeParse(body);
  assert.equal(r.success, false, "expected a refusal");
  return r.error.issues.map(publicCheckoutAddOnIssueCode).find((c) => c !== null) ?? null;
}

test("the add-on keys, the cap and the codes are listed (refi-radar and addon_already_active since v2.53.0; the two officer_count_* codes since Platform KA 2914)", () => {
  assert.deepEqual([...PUBLIC_CHECKOUT_ADDON_KEYS], ["check-your-rate", "pfp-extra-signature", "refi-radar"]);
  assert.equal(PUBLIC_CHECKOUT_ADDON_MAX_QUANTITY, 100);
  assert.deepEqual([...PUBLIC_CHECKOUT_ADDON_ERROR_CODES], [
    "addon_not_offered",
    "addon_included_in_plan",
    "addon_quantity_out_of_range",
    "addon_price_not_configured",
    "addon_duplicate",
    "idempotency_key_reused",
    "addon_already_active",
    "officer_count_not_offered",
    "officer_count_out_of_range",
  ]);
});

test("absent addOns and an empty list both parse, and nothing is added to today's body", () => {
  const a = publicCheckoutRequestSchema.parse(base);
  assert.equal("addOns" in a, false);
  const b = publicCheckoutRequestSchema.parse({ ...base, addOns: [] });
  assert.deepEqual(b.addOns, []);
});

test("today's optional fields still parse as today: name, metadata, browserBinding, homeownerTier; unknown keys are dropped", () => {
  const r = publicCheckoutRequestSchema.parse({
    ...base,
    customer: { email: "buyer@example.test", name: "Sam" },
    metadata: { cancelUrl: "https://pfp.example/checkout", utm: "x" },
    browserBinding: "a".repeat(64),
    homeownerTier: 250,
    somethingElse: 1,
  });
  assert.equal(r.customer.name, "Sam");
  assert.equal(r.metadata.utm, "x");
  assert.equal(r.browserBinding, "a".repeat(64));
  assert.equal(r.homeownerTier, 250);
  assert.equal("somethingElse" in r, false);
  // A name that is not a string is ignored, as Rello's hand parser ignored it.
  assert.equal(publicCheckoutRequestSchema.parse({ ...base, customer: { email: "buyer@example.test", name: 5 } }).customer.name, undefined);
  // GD-4000 (KA 2543): metadata passes through whatever its shape, as Rello's base route read it (an array or a
  // string enumerates into caller_<index> there; only string values are kept).
  assert.deepEqual(publicCheckoutRequestSchema.parse({ ...base, metadata: ["campaign"] }).metadata, ["campaign"]);
  assert.equal(publicCheckoutRequestSchema.parse({ ...base, metadata: "ab" }).metadata, "ab");
  assert.equal(publicCheckoutRequestSchema.parse({ ...base, metadata: 7 }).metadata, 7);
  assert.equal(publicCheckoutRequestSchema.parse({ ...base, metadata: null }).metadata, null);
});

test("signatures 1..100 and Check Your Rate exactly 1 parse", () => {
  const r = publicCheckoutRequestSchema.parse({
    ...base,
    addOns: [
      { catalogKey: "pfp-extra-signature", quantity: 49 },
      { catalogKey: "check-your-rate", quantity: 1 },
    ],
  });
  assert.equal(r.addOns.length, 2);
  assert.deepEqual(publicCheckoutAddOnSchema.parse({ catalogKey: "pfp-extra-signature", quantity: 100 }), { catalogKey: "pfp-extra-signature", quantity: 100 });
});

test("each refusal the schema can decide carries its code", () => {
  assert.equal(codeOf({ ...base, addOns: [{ catalogKey: "pfp-extra-team-login", quantity: 1 }] }), "addon_not_offered");
  assert.equal(codeOf({ ...base, addOns: [{ catalogKey: "pfp-extra-signature", quantity: 0 }] }), "addon_quantity_out_of_range");
  assert.equal(codeOf({ ...base, addOns: [{ catalogKey: "pfp-extra-signature", quantity: 101 }] }), "addon_quantity_out_of_range");
  assert.equal(codeOf({ ...base, addOns: [{ catalogKey: "pfp-extra-signature", quantity: 2.5 }] }), "addon_quantity_out_of_range");
  assert.equal(codeOf({ ...base, addOns: [{ catalogKey: "check-your-rate", quantity: 2 }] }), "addon_quantity_out_of_range");
  assert.equal(
    codeOf({ ...base, addOns: [{ catalogKey: "pfp-extra-signature", quantity: 1 }, { catalogKey: "pfp-extra-signature", quantity: 2 }] }),
    "addon_duplicate",
  );
});

test("a price is never accepted on a line", () => {
  const r = publicCheckoutRequestSchema.safeParse({ ...base, addOns: [{ catalogKey: "pfp-extra-signature", quantity: 1, price: "price_x" }] });
  assert.equal(r.success, false);
});

test("today's required fields are still required", () => {
  for (const k of ["appSlug", "planSlug", "billingCycle", "customer", "idempotencyKey"]) {
    const body = { ...base };
    delete body[k];
    assert.equal(publicCheckoutRequestSchema.safeParse(body).success, false, k);
  }
  assert.equal(publicCheckoutRequestSchema.safeParse({ ...base, billingCycle: "monthly" }).success, false);
  assert.equal(publicCheckoutRequestSchema.safeParse({ ...base, idempotencyKey: "short" }).success, false);
  assert.equal(publicCheckoutRequestSchema.safeParse({ ...base, planSlug: "   " }).success, false);
  assert.equal(publicCheckoutRequestSchema.safeParse({ ...base, customer: { email: "nope" } }).success, false);
  assert.equal(publicCheckoutRequestSchema.safeParse({ ...base, browserBinding: "XYZ" }).success, false);
});

test("the pricing add-on entry parses with null prices and a null maxQuantity", () => {
  const entry = { catalogKey: "pfp-extra-signature", name: "Extra Signature", monthlyPriceCents: 1900, yearlyPriceCents: null, maxQuantity: null };
  assert.deepEqual(publicCheckoutPricingAddOnSchema.parse(entry), entry);
});
