// v2.54.0 (Nurture KA prompt 1392, ruling R-1103; contract RATE-CHECK-EVENTS-CONTRACT-261203.md v1): Rello's
// rate_check.changed and rate_check.usage_changed on the billing outbox to PathfinderPro. Tests load the built package,
// both entries (ESM dist/index.js and CJS dist/index.cjs), the way a consumer does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as esm from "../dist/index.js";

const cjs = createRequire(import.meta.url)("../dist/index.cjs");

const AT = "2026-12-03T03:10:00.000Z";
const SCENARIO = {
  priceDollars: 600000,
  loanDollars: 480000,
  downDollars: 120000,
  downPercent: 20,
  ltvPercent: 80,
  creditScore: 740,
  creditReported: "740",
  zip: "84101",
  occupancy: "primary",
  property: "single_family",
  termYears: 30,
  assumed: ["occupancy", "property"],
  derived: ["loan", "ltv"],
};
const SNAPSHOT = {
  tenantId: "tenant_clearpath",
  sessionId: "cmsession0001",
  workItemId: "cmworkitem0001",
  code: 7,
  relloUserId: "cmuser0001",
  relloAgentId: "cmagent0001",
  receivingNumber: "+18015550100",
  agentNumber: "+18015551234",
  agentName: "Jane Ortiz",
  taskState: "ANSWERED",
  sessionState: "HANDED_OFF",
  reason: "complete_request",
  agentQuestion: "RATE CHECK 600k 20% down 740 84101",
  scenario: SCENARIO,
  pricingOutcome: "priced",
  quoteUrl: "https://kelly.checkyourrate.app/check-your-rate/?q=abc",
  rate: 6.375,
  apr: 6.512,
  thread: [
    { direction: "in", kind: "agent_text", body: "RATE CHECK 600k 20% down 740 84101", at: "2026-12-03T03:00:00.000Z" },
    { direction: "out", kind: "mlo_alert", body: "Rallyroo R7: a realtor ...", at: "2026-12-03T03:00:02.000Z" },
    { direction: "out", kind: "agent_reply", body: "Here's your quote: https://...", at: "2026-12-03T03:00:05.000Z" },
    { direction: "out", kind: "mlo_relay", body: "Call me", at: "2026-12-03T03:05:00.000Z" },
    { direction: "out", kind: "mlo_note", body: "R7 released", at: "2026-12-03T03:06:00.000Z" },
  ],
  handedOffAt: "2026-12-03T03:00:01.000Z",
  answeredAt: "2026-12-03T03:05:01.000Z",
  closedAt: null,
  receivedAt: "2026-12-03T03:00:00.000Z",
  countedMonth: "2026-12",
  rev: 4,
  occurredAt: AT,
};
const CHANGED = { id: "8a6e0804-2bd0-4672-b79d-d97027f8a2a1", type: "rate_check.changed", tenantId: SNAPSHOT.tenantId, occurredAt: AT, data: SNAPSHOT };

const USAGE = {
  tenantId: "tenant_clearpath",
  relloUserId: "cmuser0001",
  relloAgentId: "cmagent0001",
  month: "2026-12",
  count: 112,
  freeAllowance: 100,
  extraCount: 12,
  overagePriceCents: 25,
  currency: "usd",
  charge: { status: "payment_needed", extraCount: 12, amountCents: 300, message: "Your card was declined.", chargedAt: null },
  rev: 9,
  occurredAt: AT,
};
const USAGE_CHANGED = { id: "1f0e6a1c-6a43-4c1e-9d5b-1c0f3c9f6b11", type: "rate_check.usage_changed", tenantId: USAGE.tenantId, occurredAt: AT, data: USAGE };

// Every key the contract allows null (§1 table, §1 scenario, §2 table, §2 charge).
const SNAPSHOT_NULLABLE = ["code", "relloAgentId", "agentName", "scenario", "pricingOutcome", "quoteUrl", "rate", "apr", "answeredAt", "closedAt"];
const SCENARIO_NULLABLE = ["priceDollars", "loanDollars", "downDollars", "downPercent", "ltvPercent", "creditScore", "creditReported", "zip", "occupancy", "property", "termYears"];
const USAGE_NULLABLE = ["relloAgentId", "overagePriceCents", "charge"];
const CHARGE_NULLABLE = ["message", "chargedAt"];

const without = (obj, key) => {
  const copy = { ...obj };
  delete copy[key];
  return copy;
};

for (const [entry, api] of [["ESM", esm], ["CJS", cjs]]) {
  test(`${entry}: the schemas and the thread cap are exported`, () => {
    for (const name of [
      "rateCheckChangedEvent",
      "rateCheckSnapshot",
      "rateCheckScenario",
      "rateCheckThreadItem",
      "rateCheckUsageChangedEvent",
      "rateCheckUsageSnapshot",
      "rateCheckUsageCharge",
      "rateCheckMonth",
    ]) {
      assert.equal(typeof api[name]?.safeParse, "function", `${name} is exported from the ${entry} entry`);
    }
    assert.equal(api.RATE_CHECK_THREAD_MAX, 30);
  });

  test(`${entry}: a full rate_check.changed parses and keeps every field`, () => {
    const r = api.rateCheckChangedEvent.safeParse(CHANGED);
    assert.equal(r.success, true, JSON.stringify(r.error?.issues));
    assert.deepEqual(r.data, CHANGED);
  });

  test(`${entry}: a full rate_check.usage_changed parses and keeps every field`, () => {
    const r = api.rateCheckUsageChangedEvent.safeParse(USAGE_CHANGED);
    assert.equal(r.success, true, JSON.stringify(r.error?.issues));
    assert.deepEqual(r.data, USAGE_CHANGED);
    // The first state of a month: no charge, no price row.
    const first = { ...USAGE, count: 1, extraCount: 0, overagePriceCents: null, charge: null, rev: 1 };
    assert.equal(api.rateCheckUsageSnapshot.safeParse(first).success, true);
  });

  test(`${entry}: every contract-nullable field accepts null`, () => {
    for (const k of SNAPSHOT_NULLABLE) {
      assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, [k]: null }).success, true, `snapshot.${k} = null`);
    }
    for (const k of SCENARIO_NULLABLE) {
      assert.equal(api.rateCheckScenario.safeParse({ ...SCENARIO, [k]: null }).success, true, `scenario.${k} = null`);
    }
    for (const k of USAGE_NULLABLE) {
      assert.equal(api.rateCheckUsageSnapshot.safeParse({ ...USAGE, [k]: null }).success, true, `usage.${k} = null`);
    }
    for (const k of CHARGE_NULLABLE) {
      assert.equal(api.rateCheckUsageCharge.safeParse({ ...USAGE.charge, [k]: null }).success, true, `charge.${k} = null`);
    }
  });

  test(`${entry}: a field the contract never allows null refuses null`, () => {
    for (const k of Object.keys(SNAPSHOT).filter((k) => !SNAPSHOT_NULLABLE.includes(k))) {
      assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, [k]: null }).success, false, `snapshot.${k} = null is refused`);
    }
    for (const k of Object.keys(USAGE).filter((k) => !USAGE_NULLABLE.includes(k))) {
      assert.equal(api.rateCheckUsageSnapshot.safeParse({ ...USAGE, [k]: null }).success, false, `usage.${k} = null is refused`);
    }
  });

  test(`${entry}: every key is required (present, null where allowed, never absent)`, () => {
    for (const k of Object.keys(SNAPSHOT)) {
      assert.equal(api.rateCheckSnapshot.safeParse(without(SNAPSHOT, k)).success, false, `snapshot without ${k} is refused`);
    }
    for (const k of Object.keys(SCENARIO)) {
      assert.equal(api.rateCheckScenario.safeParse(without(SCENARIO, k)).success, false, `scenario without ${k} is refused`);
    }
    for (const k of Object.keys(USAGE)) {
      assert.equal(api.rateCheckUsageSnapshot.safeParse(without(USAGE, k)).success, false, `usage without ${k} is refused`);
    }
  });

  test(`${entry}: an unknown key is refused at every level`, () => {
    assert.equal(api.rateCheckChangedEvent.safeParse({ ...CHANGED, extra: 1 }).success, false, "envelope");
    assert.equal(api.rateCheckChangedEvent.safeParse({ ...CHANGED, data: { ...SNAPSHOT, loanType: "conventional" } }).success, false, "snapshot");
    assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, scenario: { ...SCENARIO, loanType: "fha" } }).success, false, "scenario");
    assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, thread: [{ ...SNAPSHOT.thread[0], sid: "SM1" }] }).success, false, "thread item");
    assert.equal(api.rateCheckUsageChangedEvent.safeParse({ ...USAGE_CHANGED, extra: 1 }).success, false, "usage envelope");
    assert.equal(api.rateCheckUsageSnapshot.safeParse({ ...USAGE, chargeId: "ch_1" }).success, false, "usage");
    assert.equal(api.rateCheckUsageSnapshot.safeParse({ ...USAGE, charge: { ...USAGE.charge, invoiceId: "in_1" } }).success, false, "charge");
  });

  test(`${entry}: a wrong enum value is refused`, () => {
    const bad = [
      ["taskState", "NEW"],
      ["sessionState", "OPEN"],
      ["reason", "follow_up"],
      ["pricingOutcome", "quoted"],
    ];
    for (const [k, v] of bad) assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, [k]: v }).success, false, `snapshot.${k} = ${v}`);
    assert.equal(api.rateCheckScenario.safeParse({ ...SCENARIO, occupancy: "vacation" }).success, false, "occupancy");
    assert.equal(api.rateCheckScenario.safeParse({ ...SCENARIO, property: "mobile_home" }).success, false, "property");
    assert.equal(api.rateCheckThreadItem.safeParse({ ...SNAPSHOT.thread[0], kind: "mlo_reply" }).success, false, "thread kind");
    assert.equal(api.rateCheckThreadItem.safeParse({ ...SNAPSHOT.thread[0], direction: "both" }).success, false, "thread direction");
    assert.equal(api.rateCheckUsageCharge.safeParse({ ...USAGE.charge, status: "failed" }).success, false, "charge status");
    assert.equal(api.rateCheckChangedEvent.safeParse({ ...CHANGED, type: "rate_check.usage_changed" }).success, false, "event type");
    assert.equal(api.rateCheckUsageChangedEvent.safeParse({ ...USAGE_CHANGED, type: "rate_check.changed" }).success, false, "usage event type");
  });

  test(`${entry}: rev, month, phone, count and thread shapes`, () => {
    assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, rev: 0 }).success, false, "rev ≥ 1");
    assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, rev: 1.5 }).success, false, "rev is an int");
    assert.equal(api.rateCheckUsageSnapshot.safeParse({ ...USAGE, rev: 0 }).success, false, "usage rev ≥ 1");
    assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, countedMonth: "2026-13" }).success, false, "month 13");
    assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, countedMonth: "2026-12-01" }).success, false, "a date is not a month");
    assert.equal(api.rateCheckUsageSnapshot.safeParse({ ...USAGE, month: "Dec 2026" }).success, false, "usage month");
    assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, agentNumber: "(801) 555-1234" }).success, false, "E.164 only");
    assert.equal(api.rateCheckUsageSnapshot.safeParse({ ...USAGE, count: -1 }).success, false, "count ≥ 0");
    assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, thread: [] }).success, true, "an empty thread");
    const thirtyOne = Array.from({ length: 31 }, () => SNAPSHOT.thread[0]);
    assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, thread: thirtyOne }).success, false, "at most 30 texts");
    assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, thread: thirtyOne.slice(0, 30) }).success, true, "30 texts");
    assert.equal(api.rateCheckChangedEvent.safeParse({ ...CHANGED, id: "not-a-uuid" }).success, false, "envelope id is a uuid");
  });
}

// NURTURE AUDIT 34 HOLD N8-270 / N8-271, contract §7 (R-1109): the schemas check only what the contract names. A
// receiver that refuses a real event loses that rate check, so every value below, which the first draft refused, parses.
for (const [entry, api] of [["ESM", esm], ["CJS", cjs]]) {
  test(`${entry}: N8-270 — values outside limits the contract never named now parse`, () => {
    const cases = [
      ["a 201-char agentName", { ...SNAPSHOT, agentName: "A".repeat(201) }],
      ["sessionId with a dot", { ...SNAPSHOT, sessionId: "session.1" }],
      ["code 0", { ...SNAPSHOT, code: 0 }],
      ["rate 101", { ...SNAPSHOT, rate: 101 }],
      ["apr 101", { ...SNAPSHOT, apr: 101 }],
      ["an HTTPS quoteUrl over 2048 chars", { ...SNAPSHOT, quoteUrl: `https://kelly.checkyourrate.app/q?x=${"a".repeat(2100)}` }],
      ["a 41-char assumed item", { ...SNAPSHOT, scenario: { ...SCENARIO, assumed: ["o".repeat(41)] } }],
      ['derived [""]', { ...SNAPSHOT, scenario: { ...SCENARIO, derived: [""] } }],
    ];
    for (const [what, data] of cases) {
      const r = api.rateCheckChangedEvent.safeParse({ ...CHANGED, tenantId: data.tenantId, data });
      assert.equal(r.success, true, `${what}: ${JSON.stringify(r.error?.issues)}`);
    }
    const usage = [
      ["a 501-char charge message", { ...USAGE, charge: { ...USAGE.charge, message: "m".repeat(501) } }],
      ['"eur" currency', { ...USAGE, currency: "eur" }],
      ["an id of 65 chars", { ...USAGE, relloUserId: "u".repeat(65) }],
    ];
    for (const [what, data] of usage) {
      const r = api.rateCheckUsageChangedEvent.safeParse({ ...USAGE_CHANGED, data });
      assert.equal(r.success, true, `${what}: ${JSON.stringify(r.error?.issues)}`);
    }
  });

  test(`${entry}: §7 — a negative amount or count is still refused, and an empty id; an empty quoteUrl or currency parses`, () => {
    for (const [k, v] of [["code", -1], ["rate", -0.1], ["apr", -1]]) {
      assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, [k]: v }).success, false, `snapshot.${k} = ${v}`);
    }
    for (const k of ["priceDollars", "loanDollars", "downDollars", "downPercent", "ltvPercent", "creditScore", "termYears"]) {
      assert.equal(api.rateCheckScenario.safeParse({ ...SCENARIO, [k]: -1 }).success, false, `scenario.${k} = -1`);
    }
    for (const k of ["count", "freeAllowance", "extraCount", "overagePriceCents"]) {
      assert.equal(api.rateCheckUsageSnapshot.safeParse({ ...USAGE, [k]: -1 }).success, false, `usage.${k} = -1`);
    }
    for (const k of ["extraCount", "amountCents"]) {
      assert.equal(api.rateCheckUsageCharge.safeParse({ ...USAGE.charge, [k]: -1 }).success, false, `charge.${k} = -1`);
    }
    assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, sessionId: "" }).success, false, "empty id");
    // N8-272 (R-1111): §7 names "non-empty" for ids only; an empty quoteUrl or currency parses (the sender sends null, never "", for no link).
    assert.equal(api.rateCheckSnapshot.safeParse({ ...SNAPSHOT, quoteUrl: "" }).success, true, "empty quoteUrl parses");
    assert.equal(api.rateCheckUsageSnapshot.safeParse({ ...USAGE, currency: "" }).success, true, "empty currency parses");
  });

  test(`${entry}: N8-271 — an envelope whose tenantId differs from data.tenantId is refused, naming both`, () => {
    const changed = api.rateCheckChangedEvent.safeParse({ ...CHANGED, tenantId: "tenant_other" });
    assert.equal(changed.success, false);
    assert.match(JSON.stringify(changed.error.issues), /envelope tenantId and data\.tenantId differ/);
    const usage = api.rateCheckUsageChangedEvent.safeParse({ ...USAGE_CHANGED, data: { ...USAGE, tenantId: "tenant_other" } });
    assert.equal(usage.success, false);
    assert.match(JSON.stringify(usage.error.issues), /envelope tenantId and data\.tenantId differ/);
    // The matching pair still parses.
    assert.equal(api.rateCheckChangedEvent.safeParse(CHANGED).success, true);
    assert.equal(api.rateCheckUsageChangedEvent.safeParse(USAGE_CHANGED).success, true);
  });
}
