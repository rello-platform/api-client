import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as api from "../dist/index.js";

// Platform KA prompt 5229: POST /api/public/checkout takes the buyer's demo code as `demoCode`, beside the plan
// (Rello #3350). publicCheckoutRequestSchema drops a key it doesn't name, so without `demoCode` here an app that sends
// the parsed body loses the code. Of the four checkouts that take a code, this is the one whose request has a schema in
// this package; billing/checkout, upgrade-checkout and v1 billing/checkout have none.
//
// Rello's own rule (src/lib/billing/demo-codes/rules.ts, normalizeDemoCode, on #3350): not text → no code at all; else
// trimmed and in capitals it must be 3 to 40 letters, numbers and hyphens, starting and ending with a letter or number.
// Nothing, null or only spaces is "no code" (redeem.ts checkDemoCode), and the sale goes on without one.
const RELLO_SHAPE = /^[A-Z0-9][A-Z0-9-]{1,38}[A-Z0-9]$/;
const relloAccepts = (raw) => typeof raw === "string" && RELLO_SHAPE.test(raw.trim().toUpperCase());
const relloNone = (raw) => raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "");

const BODY = {
  appSlug: "pathfinder-pro",
  planSlug: "pathfinder-pro-signature",
  billingCycle: "MONTHLY",
  customer: { email: "buyer@example.test" },
  idempotencyKey: "idem-5229-0001",
};
const parse = (demoCode) => api.publicCheckoutRequestSchema.safeParse({ ...BODY, demoCode });

test("a body with a demo code keeps it, trimmed and otherwise as typed", () => {
  for (const [sent, kept] of [
    ["SPRING-30", "SPRING-30"],
    ["  spring-30 ", "spring-30"],
    ["abc", "abc"],
    ["X".repeat(40), "X".repeat(40)],
  ]) {
    const r = parse(sent);
    assert.equal(r.success, true, sent);
    assert.equal(r.data.demoCode, kept, sent);
  }
});

test("a body without a demo code parses with no demoCode key, as before", () => {
  const r = api.publicCheckoutRequestSchema.safeParse(BODY);
  assert.equal(r.success, true);
  assert.equal("demoCode" in r.data, false);
});

test("an empty, blank or null code is no code: never refused, and never sent on as \"\"", () => {
  for (const sent of ["", "   ", "\t\n", null]) {
    const r = parse(sent);
    assert.equal(r.success, true, JSON.stringify(sent));
    assert.equal(r.data.demoCode, undefined, JSON.stringify(sent));
    assert.equal(JSON.stringify(r.data).includes("demoCode"), false, JSON.stringify(sent));
  }
});

test("a code of the wrong shape is refused on demoCode, with words that say the shape and Rello's refusal code", () => {
  for (const sent of ["ab", "-AB", "AB-", "A B C", "no!", "X".repeat(41), "  ab  ", 42, true, {}, ["ABC"]]) {
    const r = parse(sent);
    assert.equal(r.success, false, JSON.stringify(sent));
    const issue = r.error.issues.find((i) => i.path[0] === "demoCode");
    assert.ok(issue, `an issue on demoCode for ${JSON.stringify(sent)}`);
    assert.match(issue.message, /3 to 40 letters, numbers and hyphens/);
    assert.equal(api.publicCheckoutDemoCodeIssueCode(issue), "demo_code_invalid", JSON.stringify(sent));
    // An add-on refusal code is never read off it.
    assert.equal(api.publicCheckoutAddOnIssueCode(issue), null, JSON.stringify(sent));
  }
});

test("the schema accepts exactly what Rello accepts, and treats as none exactly what Rello treats as none", () => {
  const inputs = [
    "ABC", "abc", "A-B", "AB", "A", "A--B", "-AB-", "SPRING-30", " SPRING-30 ", "X".repeat(39), "X".repeat(40), "X".repeat(41),
    `  ${"x".repeat(40)}  `, "ß-AB", "ßab", "ﬀab", "١٢٣", "ABC_D", "ABC.D", "ÅBC", "", " ", null, undefined, 7, false,
  ];
  for (const raw of inputs) {
    const r = parse(raw);
    const expectOk = relloNone(raw) || relloAccepts(raw);
    assert.equal(r.success, expectOk, `${JSON.stringify(raw)}: Rello ${expectOk ? "takes" : "refuses"} it`);
    if (r.success) assert.equal(r.data.demoCode, relloNone(raw) ? undefined : raw.trim(), JSON.stringify(raw));
  }
});

test("a demoCode issue is told apart from every other field's", () => {
  const r = api.publicCheckoutRequestSchema.safeParse({ ...BODY, addOns: [{ catalogKey: "nope", quantity: 1 }] });
  assert.equal(r.success, false);
  for (const issue of r.error.issues) assert.equal(api.publicCheckoutDemoCodeIssueCode(issue), null);
  assert.equal(api.PUBLIC_CHECKOUT_DEMO_CODE_MIN, 3);
  assert.equal(api.PUBLIC_CHECKOUT_DEMO_CODE_MAX, 40);
});

// 5333 (KA ruling on 5231): Rello #3350 answers 400 demo_code_doesnt_fit on all four checkouts. The refusal body's
// `code` is a closed union here, so the code is added with Rello's exact words (rules.ts DEMO_CODE_REFUSAL_WORDS).
const RELLO_WORDS = {
  demo_code_invalid: "We don't recognize that demo code. Check it and try again, or continue without it.",
  demo_code_doesnt_fit: "This demo code can't be used with this combination. You can continue without it.",
};

test("5333: demo_code_doesnt_fit and demo_code_invalid are listed, each with Rello's words and its 400", () => {
  assert.deepEqual([...api.PUBLIC_CHECKOUT_DEMO_CODE_ERROR_CODES].sort(), Object.keys(RELLO_WORDS).sort());
  assert.deepEqual(api.PUBLIC_CHECKOUT_DEMO_CODE_ERROR_WORDS, RELLO_WORDS);
  for (const code of api.PUBLIC_CHECKOUT_DEMO_CODE_ERROR_CODES) assert.equal(api.PUBLIC_CHECKOUT_DEMO_CODE_ERROR_STATUS[code], 400, code);
});

function compile(name) {
  const fixture = fileURLToPath(new URL(`./types/${name}`, import.meta.url));
  const program = ts.createProgram([fixture], {
    strict: true, noEmit: true, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2020.d.ts", "lib.dom.d.ts"], skipLibCheck: true, types: [],
  });
  return ts.getPreEmitDiagnostics(program).map((d) => {
    const where = d.file && d.start !== undefined ? `${d.file.getLineAndCharacterOfPosition(d.start).line + 1}` : "?";
    return `${where} TS${d.code}`;
  });
}

test("type, 5333: a reader of the refusal body accepts demo_code_doesnt_fit; a request carries demoCode", () => {
  assert.deepEqual(compile("demo-code-5229.fixture.ts"), []);
});

test("type: the refusal code stays a closed list, and demoCode stays text", () => {
  assert.deepEqual(compile("demo-code-5229-wrong.fixture.ts"), ["5 TS2322", "7 TS2322"]);
});
