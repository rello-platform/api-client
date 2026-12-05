import { test } from "node:test";
import assert from "node:assert/strict";
import * as api from "../dist/index.js";

// Platform KA prompt 2914 (CYR Team: the company pays every officer's texting setup; design
// DESIGN-CYR-TEAM-RELLO-CT2-CT5-CT6.md §2.3, unit U1). Shape only, additive: every key is optional and every body an
// older Rello sends still parses.
//   1. PublicCheckoutRequest.officerCount (integer ≥ 1) + two refusal codes, each 400.
//   2. The setup fee GET: include=company_setup beside include=usage_terms (alone or together), and an answer schema
//      that carries companySetup: { companyPays } (absent = unknown). oneTimeFeeQuote and rateCheckTextFeeQuote are
//      unchanged.
//   3. Public pricing: an optional per-plan companyPaidTextingSetup: { feeSlug, amountCents, currency }.

const CHECKOUT = {
  appSlug: "pathfinder-pro",
  planSlug: "pfp-cyr-team",
  billingCycle: "MONTHLY",
  customer: { email: "buyer@example.test" },
  idempotencyKey: "idem-2914-0001",
};

const QUOTE = {
  feeSlug: "rate-check-text-setup",
  label: "Rate Check by text setup",
  amountCents: 2900,
  currency: "usd",
  isActive: true,
  quoteVersion: 3,
};

// ─── 1. officerCount on the public checkout ────────────────────────────────

test("a checkout without officerCount still parses and stays without it (every older PFP body)", () => {
  const r = api.publicCheckoutRequestSchema.safeParse(CHECKOUT);
  assert.equal(r.success, true);
  assert.equal("officerCount" in r.data, false);
});

test("officerCount parses as sent: 1, 5, 6 and 12", () => {
  for (const officerCount of [1, 5, 6, 12]) {
    const r = api.publicCheckoutRequestSchema.safeParse({ ...CHECKOUT, officerCount });
    assert.equal(r.success, true, String(officerCount));
    assert.equal(r.data.officerCount, officerCount);
  }
});

test("officerCount below 1, a fraction, a string, null, NaN or Infinity is refused", () => {
  for (const officerCount of [0, -1, 1.5, "5", null, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(api.publicCheckoutRequestSchema.safeParse({ ...CHECKOUT, officerCount }).success, false, String(officerCount));
  }
});

test("a schema-refused officerCount is not an add-on issue: Rello answers it with its own code, not addon_*", () => {
  const r = api.publicCheckoutRequestSchema.safeParse({ ...CHECKOUT, officerCount: 0 });
  assert.equal(r.success, false);
  const issue = r.error.issues.find((i) => i.path[0] === "officerCount");
  assert.ok(issue, "an issue on officerCount");
  assert.equal(api.publicCheckoutAddOnIssueCode(issue), null);
});

test("officerCount rides beside addOns", () => {
  const body = { ...CHECKOUT, officerCount: 7, addOns: [{ catalogKey: "pfp-extra-signature", quantity: 2 }] };
  const r = api.publicCheckoutRequestSchema.safeParse(body);
  assert.equal(r.success, true);
  assert.equal(r.data.officerCount, 7);
  assert.deepEqual(r.data.addOns, body.addOns);
});

test("the two officer-count codes are in the code list, each 400", () => {
  for (const code of ["officer_count_not_offered", "officer_count_out_of_range"]) {
    assert.ok(api.PUBLIC_CHECKOUT_ADDON_ERROR_CODES.includes(code), code);
    assert.equal(api.PUBLIC_CHECKOUT_ADDON_ERROR_STATUS[code], 400, code);
  }
});

test("every existing code keeps its status (no existing meaning moves)", () => {
  assert.deepEqual(
    Object.fromEntries(
      [
        "addon_not_offered",
        "addon_included_in_plan",
        "addon_quantity_out_of_range",
        "addon_price_not_configured",
        "addon_duplicate",
        "idempotency_key_reused",
        "addon_already_active",
      ].map((c) => [c, api.PUBLIC_CHECKOUT_ADDON_ERROR_STATUS[c]]),
    ),
    {
      addon_not_offered: 400,
      addon_included_in_plan: 400,
      addon_quantity_out_of_range: 400,
      addon_price_not_configured: 409,
      addon_duplicate: 400,
      idempotency_key_reused: 409,
      addon_already_active: 409,
    },
  );
});

test("the code list and the status table name the same codes", () => {
  assert.deepEqual([...api.PUBLIC_CHECKOUT_ADDON_ERROR_CODES].sort(), Object.keys(api.PUBLIC_CHECKOUT_ADDON_ERROR_STATUS).sort());
});

// ─── 2. include=company_setup on the setup fee GET ────────────────────────

test("feeSlugQuery: the bare feeSlug and include=usage_terms still parse, unchanged", () => {
  assert.deepEqual(api.feeSlugQuery.parse({ feeSlug: "rate-check-text-setup" }), { feeSlug: "rate-check-text-setup" });
  assert.equal(api.feeSlugQuery.parse({ feeSlug: "rate-check-text-setup", include: "usage_terms" }).include, "usage_terms");
});

test("feeSlugQuery: include=company_setup parses alone", () => {
  const r = api.feeSlugQuery.safeParse({ feeSlug: "rate-check-text-setup", include: "company_setup" });
  assert.equal(r.success, true);
  assert.equal(r.data.include, "company_setup");
});

test("feeSlugQuery: both together, comma-joined, in either order", () => {
  for (const include of ["usage_terms,company_setup", "company_setup,usage_terms"]) {
    const r = api.feeSlugQuery.safeParse({ feeSlug: "rate-check-text-setup", include });
    assert.equal(r.success, true, include);
    assert.equal(r.data.include, include);
  }
});

test("feeSlugQuery stays strict: any other include value or key is refused", () => {
  for (const include of [
    "everything",
    "",
    "usage_terms,",
    ",company_setup",
    "usage_terms,usage_terms",
    "company_setup,company_setup",
    "usage_terms, company_setup",
    "USAGE_TERMS",
    "usage_terms,company_setup,usage_terms",
  ]) {
    assert.equal(api.feeSlugQuery.safeParse({ feeSlug: "rate-check-text-setup", include }).success, false, JSON.stringify(include));
  }
  assert.equal(api.feeSlugQuery.safeParse({ feeSlug: "rate-check-text-setup", tenantId: "t1" }).success, false);
});

test("FEE_QUOTE_INCLUDES lists the two parts", () => {
  assert.deepEqual([...api.FEE_QUOTE_INCLUDES], ["usage_terms", "company_setup"]);
});

test("feeQuoteIncludes reads each part out of every accepted include value", () => {
  const cases = [
    [undefined, false, false],
    ["usage_terms", true, false],
    ["company_setup", false, true],
    ["usage_terms,company_setup", true, true],
    ["company_setup,usage_terms", true, true],
  ];
  for (const [include, usage, company] of cases) {
    assert.equal(api.feeQuoteIncludes(include, "usage_terms"), usage, `${include} usage_terms`);
    assert.equal(api.feeQuoteIncludes(include, "company_setup"), company, `${include} company_setup`);
  }
});

test("feeQuoteIncludeParam builds the one accepted value for any set of parts (or undefined for none)", () => {
  assert.equal(api.feeQuoteIncludeParam([]), undefined);
  assert.equal(api.feeQuoteIncludeParam(["usage_terms"]), "usage_terms");
  assert.equal(api.feeQuoteIncludeParam(["company_setup"]), "company_setup");
  assert.equal(api.feeQuoteIncludeParam(["company_setup", "usage_terms"]), "usage_terms,company_setup");
  assert.equal(api.feeQuoteIncludeParam(["usage_terms", "company_setup", "usage_terms"]), "usage_terms,company_setup");
  for (const parts of [[], ["usage_terms"], ["company_setup"], ["usage_terms", "company_setup"]]) {
    const include = api.feeQuoteIncludeParam(parts);
    if (include === undefined) continue;
    assert.equal(api.feeSlugQuery.safeParse({ feeSlug: "rate-check-text-setup", include }).success, true, include);
  }
});

test("oneTimeFeeQuote and rateCheckTextFeeQuote are unchanged: each still refuses companySetup", () => {
  const companySetup = { companyPays: true };
  assert.equal(api.oneTimeFeeQuote.safeParse({ ...QUOTE, companySetup }).success, false);
  assert.equal(api.rateCheckTextFeeQuote.safeParse({ ...QUOTE, companySetup }).success, false);
  assert.equal(api.rateCheckTextFeeQuote.safeParse({ ...QUOTE, freeAllowance: 100, overagePriceCents: 25 }).success, true);
});

test("setupFeeQuoteWithIncludes: the plain quote of an older Rello parses and stays without any included key", () => {
  const r = api.setupFeeQuoteWithIncludes.safeParse(QUOTE);
  assert.equal(r.success, true);
  for (const k of ["companySetup", "freeAllowance", "overagePriceCents"]) assert.equal(k in r.data, false, k);
});

test("setupFeeQuoteWithIncludes: companySetup true and false each parse as sent", () => {
  for (const companyPays of [true, false]) {
    const r = api.setupFeeQuoteWithIncludes.safeParse({ ...QUOTE, companySetup: { companyPays } });
    assert.equal(r.success, true, String(companyPays));
    assert.deepEqual(r.data.companySetup, { companyPays });
  }
});

test("setupFeeQuoteWithIncludes: the usage terms and companySetup together", () => {
  const body = { ...QUOTE, freeAllowance: 100, overagePriceCents: 25, companySetup: { companyPays: true } };
  assert.deepEqual(api.setupFeeQuoteWithIncludes.parse(body), body);
  const nullPrice = { ...QUOTE, freeAllowance: 100, overagePriceCents: null, companySetup: { companyPays: false } };
  assert.deepEqual(api.setupFeeQuoteWithIncludes.parse(nullPrice), nullPrice);
});

test("setupFeeQuoteWithIncludes: companySetup is never null, a bare boolean, empty, or a non-boolean companyPays", () => {
  for (const companySetup of [null, true, {}, { companyPays: "true" }, { companyPays: 1 }, { companyPays: null }]) {
    assert.equal(api.setupFeeQuoteWithIncludes.safeParse({ ...QUOTE, companySetup }).success, false, JSON.stringify(companySetup));
  }
});

test("setupFeeQuoteWithIncludes stays strict (top level and inside companySetup) and keeps the quote's own rules", () => {
  assert.equal(api.setupFeeQuoteWithIncludes.safeParse({ ...QUOTE, extra: 1 }).success, false);
  assert.equal(api.setupFeeQuoteWithIncludes.safeParse({ ...QUOTE, companySetup: { companyPays: true, extra: 1 } }).success, false);
  assert.equal(api.setupFeeQuoteWithIncludes.safeParse({ ...QUOTE, amountCents: 0 }).success, false);
  assert.equal(api.setupFeeQuoteWithIncludes.safeParse({ ...QUOTE, overagePriceCents: 0 }).success, false);
});

// ─── 3. companyPaidTextingSetup on public pricing ─────────────────────────

const SETUP = { feeSlug: "sms-setup-full", amountCents: 2900, currency: "usd" };

test("companyPaidTextingSetup parses as sent", () => {
  assert.deepEqual(api.publicPricingCompanyPaidTextingSetupSchema.parse(SETUP), SETUP);
});

test("companyPaidTextingSetup: each field is required, the amount a positive integer, the currency three lowercase letters", () => {
  for (const k of Object.keys(SETUP)) {
    const partial = { ...SETUP };
    delete partial[k];
    assert.equal(api.publicPricingCompanyPaidTextingSetupSchema.safeParse(partial).success, false, `without ${k}`);
  }
  for (const amountCents of [0, -2900, 29.5, "2900", null]) {
    assert.equal(api.publicPricingCompanyPaidTextingSetupSchema.safeParse({ ...SETUP, amountCents }).success, false, String(amountCents));
  }
  for (const currency of ["USD", "us", "", "usdd"]) {
    assert.equal(api.publicPricingCompanyPaidTextingSetupSchema.safeParse({ ...SETUP, currency }).success, false, currency);
  }
  for (const feeSlug of ["", "Sms Setup", "sms_setup", "-sms"]) {
    assert.equal(api.publicPricingCompanyPaidTextingSetupSchema.safeParse({ ...SETUP, feeSlug }).success, false, feeSlug);
  }
});

test("publicPricingPlanCompanySetupSchema: a plan row without the key (every plan today) parses without it", () => {
  const plan = { slug: "pfp-pro", name: "Pro", monthlyPriceCents: 4900 };
  const r = api.publicPricingPlanCompanySetupSchema.safeParse(plan);
  assert.equal(r.success, true);
  assert.equal("companyPaidTextingSetup" in r.data, false);
});

test("publicPricingPlanCompanySetupSchema: a company-pays plan row carries the key; the plan's other keys are not its business", () => {
  const plan = { slug: "pfp-cyr-team", name: "Check Your Rate Team", monthlyPriceCents: 24900, companyPaidTextingSetup: SETUP };
  const r = api.publicPricingPlanCompanySetupSchema.safeParse(plan);
  assert.equal(r.success, true);
  assert.deepEqual(r.data.companyPaidTextingSetup, SETUP);
  assert.equal(api.publicPricingPlanCompanySetupSchema.safeParse({ ...plan, companyPaidTextingSetup: null }).success, false);
});
