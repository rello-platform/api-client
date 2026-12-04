import { test } from "node:test";
import assert from "node:assert/strict";
import * as api from "../dist/index.js";
import { createRelloClient, PlanSwitchApiError, RelloError } from "../dist/index.js";

// Platform KA prompt 2852 (PFP Gateway ask 2026-12-04 13:02Z; the package side of Rello #2889, CYR alone Unit B).
// Additive, v2.56.0:
//  1. trialSource ("addon" | "plan" | null) kept, not stripped, on tenantCyrStateSchema: the package's mirror of
//     `billing.addon_changed` and the `cyr` of GET /api/v1/billing/plan-grants. Optional on read: a Rello that does not
//     send it yet still parses, and the key stays absent (never defaulted to null).
//  2. Typed 409 branches on the plan-switch refusals: addon_not_usable_on_plan { error, message, addOn, needs } and
//     plan_trial_active { error, message } (Rello src/lib/billing/switch/plan.ts, ADDON_NOT_USABLE_ON_PLAN,
//     PLAN_TRIAL_ACTIVE, addOnNotUsableRefusal). The open branch stays as it was.
// Fixtures are hand-written from Rello #2889's shapes.

const CYR = {
  featureSlug: "check-your-rate",
  status: "TRIALING",
  quantity: 1,
  trialEndsAt: "2026-12-17T07:00:00.000Z",
  canceledAt: null,
  occurredAt: "2026-12-04T13:00:00.000Z",
  seq: 7,
  source: "plan",
};
const NOT_USABLE = {
  error: "addon_not_usable_on_plan",
  message: "Check Your Rate needs a plan that includes Pathfinder Pro. Remove it first, then change plans.",
  addOn: "check-your-rate",
  needs: "Pathfinder Pro",
};
const TRIAL_ACTIVE = {
  error: "plan_trial_active",
  message: "Your free trial is running. You can change plans once it ends, or cancel the trial.",
};

// ─── 1. trialSource ─────────────────────────────────────────────────────────

test("trialSource: addon, plan and null are kept on tenantCyrStateSchema, not stripped", () => {
  for (const trialSource of ["addon", "plan", null]) {
    const r = api.tenantCyrStateSchema.safeParse({ ...CYR, trialSource });
    assert.equal(r.success, true, String(trialSource));
    assert.equal(r.data.trialSource, trialSource, `trialSource ${String(trialSource)} lost`);
  }
});

test("trialSource: a payload without it still parses, and the key stays absent", () => {
  const r = api.tenantCyrStateSchema.safeParse(CYR);
  assert.equal(r.success, true);
  assert.equal("trialSource" in r.data, false, "an absent trialSource must not be defaulted");
});

test("trialSource: a value that is not addon, plan or null is refused", () => {
  for (const trialSource of ["both", "", "Addon", 1, true]) {
    assert.equal(api.tenantCyrStateSchema.safeParse({ ...CYR, trialSource }).success, false, JSON.stringify(trialSource));
  }
});

test("trialSource: kept on the plan-grants read's cyr and on the enable push's cyr and addOns; absent still parses", () => {
  const read = { rev: 3, grants: ["pfp-full"], planSlug: "rello-pro" };
  assert.equal(api.planGrantsReadResponseSchema.parse({ ...read, cyr: { ...CYR, trialSource: "plan" } }).cyr.trialSource, "plan");
  assert.equal(api.planGrantsReadResponseSchema.parse({ ...read, cyr: { ...CYR, trialSource: null } }).cyr.trialSource, null);
  const bare = api.planGrantsReadResponseSchema.parse({ ...read, cyr: CYR });
  assert.equal("trialSource" in bare.cyr, false);
  assert.equal(api.planGrantsReadResponseSchema.parse({ ...read, cyr: null }).cyr, null);
  const enable = (extra) =>
    api.tenantEnablePayloadSchema.parse({
      action: "enable",
      relloTenantId: "tenant_2852",
      tenant: { name: "Acme Lending", slug: "acme", logoUrl: null, primaryColor: null, physicalAddress: null, applicationUrl: null, type: "SOLO_MLO", plan: "STARTER" },
      agents: [{ relloAgentId: "a1", email: "a1@example.com", firstName: "A", lastName: "One", slug: "a-one", role: "MLO", phone: null }],
      ...extra,
    });
  const push = enable({ cyr: { ...CYR, trialSource: "addon" }, addOns: [{ ...CYR, trialSource: "plan" }, CYR] });
  assert.equal(push.cyr.trialSource, "addon");
  assert.equal(push.addOns[0].trialSource, "plan");
  assert.equal("trialSource" in push.addOns[1], false);
});

// ─── 2. the two switch codes ────────────────────────────────────────────────

test("exports: the two typed schemas, their guards and the Unit B code list", () => {
  assert.equal(typeof api.addOnNotUsableOnPlanErrorSchema?.safeParse, "function", "addOnNotUsableOnPlanErrorSchema missing");
  assert.equal(typeof api.planTrialActiveErrorSchema?.safeParse, "function", "planTrialActiveErrorSchema missing");
  assert.equal(typeof api.isAddOnNotUsableOnPlanError, "function");
  assert.equal(typeof api.isPlanTrialActiveError, "function");
  assert.deepEqual([...(api.PLAN_SWITCH_UNIT_B_ERROR_CODES ?? [])], ["addon_not_usable_on_plan", "plan_trial_active"]);
});

test("addon_not_usable_on_plan: the exact Rello body parses through its own branch with addOn and needs kept", () => {
  const own = api.addOnNotUsableOnPlanErrorSchema.safeParse(NOT_USABLE);
  assert.equal(own.success, true);
  assert.deepEqual(own.data, NOT_USABLE);
  const all = api.planSwitchErrorSchema.safeParse(NOT_USABLE);
  assert.equal(all.success, true);
  assert.equal(all.data.addOn, "check-your-rate");
  assert.equal(all.data.needs, "Pathfinder Pro");
  assert.equal(api.isAddOnNotUsableOnPlanError(NOT_USABLE), true);
  assert.equal(api.isAddOnNotUsableOnPlanError(TRIAL_ACTIVE), false);
});

test("addon_not_usable_on_plan: each of error, message, addOn and needs is required, and addOn and needs are strings", () => {
  for (const key of ["error", "message", "addOn", "needs"]) {
    const { [key]: _drop, ...rest } = NOT_USABLE;
    assert.equal(api.addOnNotUsableOnPlanErrorSchema.safeParse(rest).success, false, `without ${key}`);
  }
  for (const bad of [{ addOn: 7 }, { needs: null }, { addOn: "" }, { needs: "" }, { message: 1 }]) {
    assert.equal(api.addOnNotUsableOnPlanErrorSchema.safeParse({ ...NOT_USABLE, ...bad }).success, false, JSON.stringify(bad));
  }
});

test("plan_trial_active: the exact Rello body parses through its own branch", () => {
  const own = api.planTrialActiveErrorSchema.safeParse(TRIAL_ACTIVE);
  assert.equal(own.success, true);
  assert.deepEqual(own.data, TRIAL_ACTIVE);
  assert.equal(api.planSwitchErrorSchema.safeParse(TRIAL_ACTIVE).success, true);
  assert.equal(api.isPlanTrialActiveError(TRIAL_ACTIVE), true);
  assert.equal(api.isPlanTrialActiveError(NOT_USABLE), false);
  assert.equal(api.planTrialActiveErrorSchema.safeParse({ error: "plan_trial_active" }).success, false, "message is required");
  assert.equal(api.planTrialActiveErrorSchema.safeParse({ ...TRIAL_ACTIVE, error: "other" }).success, false);
});

test("the open branch stays: a malformed body of either code, and any future code, still parse as an open refusal", () => {
  assert.equal(api.planSwitchErrorSchema.safeParse({ error: "addon_not_usable_on_plan" }).success, true);
  assert.equal(api.planSwitchErrorSchema.safeParse({ error: "plan_trial_active", message: "m" }).success, true);
  assert.equal(api.planSwitchErrorSchema.safeParse({ error: "a_code_added_later", message: "m" }).success, true);
  assert.equal(api.isAddOnNotUsableOnPlanError({ error: "addon_not_usable_on_plan" }), false, "the guard is the typed shape only");
  // The three dedicated codes and the pinned code list are untouched.
  assert.deepEqual([...api.PLAN_SWITCH_DEDICATED_ERROR_CODES].sort(), ["members_exceed_target", "preview_stale", "switch_in_progress"]);
  for (const code of api.PLAN_SWITCH_UNIT_B_ERROR_CODES ?? ["missing"]) assert.equal(api.PLAN_SWITCH_ERROR_CODES.includes(code), false, code);
});

// ─── 3. through the client: both plan-switch calls throw PlanSwitchApiError with the typed body ───

function withClient(fetchImpl, fn) {
  const prev = { f: globalThis.fetch, u: process.env.RELLO_API_URL, k: process.env.RELLO_API_KEY, s: process.env.APP_SLUG };
  globalThis.fetch = fetchImpl;
  process.env.RELLO_API_URL = "https://test.invalid";
  process.env.RELLO_API_KEY = "test-key";
  process.env.APP_SLUG = "pathfinder-pro";
  const restore = () => {
    globalThis.fetch = prev.f;
    for (const [k, v] of [["RELLO_API_URL", prev.u], ["RELLO_API_KEY", prev.k], ["APP_SLUG", prev.s]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  };
  return Promise.resolve().then(() => fn(createRelloClient())).finally(restore);
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
async function thrown(p) {
  try {
    await p;
  } catch (e) {
    return e;
  }
  assert.fail("expected a throw");
}

for (const [label, body, check] of [
  ["addon_not_usable_on_plan", NOT_USABLE, (b) => assert.deepEqual([b.addOn, b.needs], ["check-your-rate", "Pathfinder Pro"])],
  ["plan_trial_active", TRIAL_ACTIVE, () => {}],
]) {
  test(`${label}: previewPlanSwitch and switchPlan throw PlanSwitchApiError, 409, with the typed body`, async () => {
    const preview = await thrown(withClient(async () => json(409, body), (c) => c.billing.previewPlanSwitch("tenant_2852", { targetPlanSlug: "rello-pro" })));
    const sw = await thrown(withClient(async () => json(409, body), (c) => c.billing.switchPlan("tenant_2852", { targetPlanSlug: "rello-pro", idempotencyKey: "switch-2852-0001" })));
    for (const e of [preview, sw]) {
      assert.ok(e instanceof PlanSwitchApiError && e instanceof RelloError);
      assert.equal(e.statusCode, 409);
      assert.equal(e.body.error, label);
      assert.equal(e.body.message, body.message);
      check(e.body);
    }
  });
}
