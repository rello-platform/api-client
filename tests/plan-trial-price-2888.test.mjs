import { test } from "node:test";
import assert from "node:assert/strict";
import * as api from "../dist/index.js";

// Platform KA prompt 2888 (PFP Gateway ask 2026-12-04 18:55Z, S-41: legal's plan-trial reminder states
// "[PRICE] plus applicable tax per [BILLING INTERVAL]", the price shown at enrollment). Additive, v2.57.0:
// `interval` ("month" | "year"), `amountCents` (integer above zero) and `currency` (string) on tenantCyrStateSchema,
// beside `trialSource`. That one schema is the package's mirror of `billing.addon_changed`, the `cyr` of
// GET /api/v1/billing/plan-grants and the enable push's `cyr` and `addOns`. All three are optional on read: a Rello that
// does not send them still parses, and each key stays absent (never defaulted: ABSENT = unknown).

const CYR = {
  featureSlug: "check-your-rate",
  status: "TRIALING",
  quantity: 1,
  trialEndsAt: "2026-12-17T07:00:00.000Z",
  canceledAt: null,
  occurredAt: "2026-12-04T13:00:00.000Z",
  seq: 7,
  source: "plan",
  trialSource: "plan",
};
const PRICE = { interval: "year", amountCents: 99000, currency: "usd" };
const READ = { rev: 3, grants: ["pfp-full"], planSlug: "rello-pro" };

test("the three figures are kept on tenantCyrStateSchema, not stripped", () => {
  const r = api.tenantCyrStateSchema.safeParse({ ...CYR, ...PRICE });
  assert.equal(r.success, true);
  assert.equal(r.data.interval, "year");
  assert.equal(r.data.amountCents, 99000);
  assert.equal(r.data.currency, "usd");
});

test("both intervals are kept: month and year", () => {
  for (const interval of ["month", "year"]) {
    const r = api.tenantCyrStateSchema.safeParse({ ...CYR, interval, amountCents: 990, currency: "usd" });
    assert.equal(r.success, true, interval);
    assert.equal(r.data.interval, interval);
  }
});

test("a record without them still parses, and every key stays absent (never defaulted)", () => {
  const r = api.tenantCyrStateSchema.safeParse(CYR);
  assert.equal(r.success, true);
  for (const k of ["interval", "amountCents", "currency"]) assert.equal(k in r.data, false, `${k} must not be defaulted`);
  // trialSource keeps working beside them.
  assert.equal(r.data.trialSource, "plan");
});

test("an interval that is not month or year is refused", () => {
  for (const interval of ["week", "day", "Month", "monthly", "annual", "", 12, null, true]) {
    assert.equal(api.tenantCyrStateSchema.safeParse({ ...CYR, ...PRICE, interval }).success, false, JSON.stringify(interval));
  }
});

test("an amountCents that is not an integer above zero is refused", () => {
  for (const amountCents of [0, -1, -99000, 9.9, 990.5, "990", null, NaN, Infinity, true]) {
    assert.equal(api.tenantCyrStateSchema.safeParse({ ...CYR, ...PRICE, amountCents }).success, false, String(amountCents));
  }
});

test("a currency that is not a non-empty string is refused; a later currency is kept (plain string, not an enum)", () => {
  for (const currency of ["", 1, null, true, {}]) {
    assert.equal(api.tenantCyrStateSchema.safeParse({ ...CYR, ...PRICE, currency }).success, false, JSON.stringify(currency));
  }
  assert.equal(api.tenantCyrStateSchema.parse({ ...CYR, ...PRICE, currency: "eur" }).currency, "eur");
});

test("kept on the plan-grants read's cyr; absent still parses; null cyr still parses", () => {
  const withPrice = api.planGrantsReadResponseSchema.parse({ ...READ, cyr: { ...CYR, ...PRICE } });
  assert.deepEqual(
    { interval: withPrice.cyr.interval, amountCents: withPrice.cyr.amountCents, currency: withPrice.cyr.currency },
    PRICE,
  );
  const bare = api.planGrantsReadResponseSchema.parse({ ...READ, cyr: CYR });
  for (const k of ["interval", "amountCents", "currency"]) assert.equal(k in bare.cyr, false, k);
  assert.equal(api.planGrantsReadResponseSchema.parse({ ...READ, cyr: null }).cyr, null);
});

test("kept on the enable push's cyr and on each addOns entry; absent still parses", () => {
  const enable = (extra) =>
    api.tenantEnablePayloadSchema.parse({
      action: "enable",
      relloTenantId: "tenant_2888",
      tenant: { name: "Acme Lending", slug: "acme", logoUrl: null, primaryColor: null, physicalAddress: null, applicationUrl: null, type: "SOLO_MLO", plan: "STARTER" },
      agents: [{ relloAgentId: "a1", email: "a1@example.com", firstName: "A", lastName: "One", slug: "a-one", role: "MLO", phone: null }],
      ...extra,
    });
  const push = enable({ cyr: { ...CYR, ...PRICE }, addOns: [{ ...CYR, ...PRICE, interval: "month", amountCents: 990 }, CYR] });
  assert.equal(push.cyr.interval, "year");
  assert.equal(push.cyr.amountCents, 99000);
  assert.equal(push.addOns[0].interval, "month");
  assert.equal(push.addOns[0].amountCents, 990);
  for (const k of ["interval", "amountCents", "currency"]) assert.equal(k in push.addOns[1], false, k);
});

test("the fields are part of the exported TenantCyrState shape (the schema's keys)", () => {
  const keys = Object.keys(api.tenantCyrStateSchema.shape);
  for (const k of ["trialSource", "interval", "amountCents", "currency"]) assert.ok(keys.includes(k), `${k} missing from the schema`);
});
