import { test } from "node:test";
import assert from "node:assert/strict";
import * as api from "../dist/index.js";

// Platform KA prompt 2891 (PFP Gateway S-37: an officer with no usage row sees "100 free" with no price). Additive,
// v2.58.0. The only tenant-level read PFP's key makes before any usage row exists is the setup fee GET
// (GET /api/provisioning/setup-charge/fee?feeSlug=rate-check-text-setup). PFP parses that 200 with the STRICT
// `oneTimeFeeQuote`, so an extra key in the answer would turn its fee read into "unusable, try again" until it
// re-pins. So the terms ride on that route ONLY when the caller asks (`include=usage_terms`), and the answer then is
// `rateCheckTextFeeQuote`: the quote byte for byte, plus two optional keys. `oneTimeFeeQuote` itself is unchanged.

const QUOTE = {
  feeSlug: "rate-check-text-setup",
  label: "Rate Check by text setup",
  amountCents: 9900,
  currency: "usd",
  isActive: true,
  quoteVersion: 3,
};

test("feeSlugQuery accepts include=usage_terms and still accepts the bare feeSlug", () => {
  assert.equal(api.feeSlugQuery.safeParse({ feeSlug: "rate-check-text-setup" }).success, true);
  const r = api.feeSlugQuery.safeParse({ feeSlug: "rate-check-text-setup", include: "usage_terms" });
  assert.equal(r.success, true);
  assert.equal(r.data.include, "usage_terms");
});

test("feeSlugQuery stays strict: another include value or key is refused", () => {
  assert.equal(api.feeSlugQuery.safeParse({ feeSlug: "rate-check-text-setup", include: "everything" }).success, false);
  assert.equal(api.feeSlugQuery.safeParse({ feeSlug: "rate-check-text-setup", tenantId: "t1" }).success, false);
});

test("oneTimeFeeQuote is unchanged: it still refuses the two new keys (PFP's pinned parse depends on it)", () => {
  assert.equal(api.oneTimeFeeQuote.safeParse(QUOTE).success, true);
  assert.equal(api.oneTimeFeeQuote.safeParse({ ...QUOTE, freeAllowance: 100, overagePriceCents: 25 }).success, false);
});

test("rateCheckTextFeeQuote keeps both terms: price 25 and allowance 100", () => {
  const r = api.rateCheckTextFeeQuote.safeParse({ ...QUOTE, freeAllowance: 100, overagePriceCents: 25 });
  assert.equal(r.success, true);
  assert.equal(r.data.freeAllowance, 100);
  assert.equal(r.data.overagePriceCents, 25);
});

test("overagePriceCents null is valid: the fee row is missing or inactive", () => {
  const r = api.rateCheckTextFeeQuote.safeParse({ ...QUOTE, freeAllowance: 100, overagePriceCents: null });
  assert.equal(r.success, true);
  assert.equal(r.data.overagePriceCents, null);
});

test("both keys are optional on read: the plain quote of an older Rello parses and stays without them", () => {
  const r = api.rateCheckTextFeeQuote.safeParse(QUOTE);
  assert.equal(r.success, true);
  assert.equal("freeAllowance" in r.data, false);
  assert.equal("overagePriceCents" in r.data, false);
});

test("either key alone parses (ABSENT is unknown, per key)", () => {
  assert.equal(api.rateCheckTextFeeQuote.safeParse({ ...QUOTE, overagePriceCents: 25 }).success, true);
  assert.equal(api.rateCheckTextFeeQuote.safeParse({ ...QUOTE, freeAllowance: 100 }).success, true);
});

test("a price of zero, a fraction or a negative is refused; null is the only 'no price'", () => {
  for (const overagePriceCents of [0, 0.5, -25, "25"]) {
    assert.equal(api.rateCheckTextFeeQuote.safeParse({ ...QUOTE, overagePriceCents }).success, false, String(overagePriceCents));
  }
});

test("an allowance of zero, a fraction, a negative or null is refused (never defaulted, never null)", () => {
  for (const freeAllowance of [0, 1.5, -100, null, "100"]) {
    assert.equal(api.rateCheckTextFeeQuote.safeParse({ ...QUOTE, freeAllowance }).success, false, String(freeAllowance));
  }
});

test("rateCheckTextFeeQuote is strict about every other key", () => {
  assert.equal(api.rateCheckTextFeeQuote.safeParse({ ...QUOTE, extra: 1 }).success, false);
});

test("the quote part keeps oneTimeFeeQuote's own rules", () => {
  assert.equal(api.rateCheckTextFeeQuote.safeParse({ ...QUOTE, amountCents: 0 }).success, false);
  assert.equal(api.rateCheckTextFeeQuote.safeParse({ ...QUOTE, currency: "USD" }).success, false);
  assert.equal(api.rateCheckTextFeeQuote.safeParse({ ...QUOTE, quoteVersion: 0 }).success, false);
});
