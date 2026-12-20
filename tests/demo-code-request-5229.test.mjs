import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

// 5333, 5379 (PLATFORM AUDIT 469 GD-8278): Rello #3350 refuses a demo code in ten ways, and the code of
// PublicCheckoutAnyErrorBody is a closed union, so all ten are listed. Each with Rello's exact words and status, copied from #3350 at 44cfc3a1d:
// src/lib/billing/demo-codes/rules.ts:66-104 (DEMO_CODE_REFUSAL_WORDS, demoCodeRefusal).
const RELLO_REFUSALS = {
  demo_code_invalid: [400, "We don't recognize that demo code. Check it and try again, or continue without it."],
  demo_code_inactive: [400, "That demo code has been turned off. You can continue without it."],
  demo_code_expired: [400, "That demo code has expired. You can continue without it."],
  demo_code_wrong_plan: [400, "That demo code doesn't work for this plan. Pick the plan it is for, or continue without it."],
  demo_code_used_up: [400, "That demo code has been used as many times as it allows. You can continue without it."],
  demo_code_in_use: [400, "The last use of that demo code is being held by a checkout that isn't finished. Try again in a couple of hours, or continue without it."],
  demo_code_already_used: [400, "Your company has already used that demo code for this. You can continue without it."],
  demo_code_open_checkout: [400, "You already have a checkout open with that demo code. Finish that one, try again in a couple of hours, or continue without it."],
  demo_code_unreadable: [503, "We couldn't check that demo code just now. Try again in a moment, or continue without it."],
  demo_code_doesnt_fit: [400, "This demo code can't be used with this combination. You can continue without it."],
};
// The answer as Rello makes it: demoCodeRefusal(code) → { code, message, status }, then the route's demoRefusal
// (src/app/api/public/checkout/route.ts:107-109) → `{ error: message, code }` with that status.
const demoCodeRefusal = (code) => ({ code, message: RELLO_REFUSALS[code][1], status: RELLO_REFUSALS[code][0] });
const demoRefusal = (refusal) => ({ status: refusal.status, text: JSON.stringify({ error: refusal.message, code: refusal.code }) });
const RELLO_ANSWERS = Object.keys(RELLO_REFUSALS).map((code) => demoRefusal(demoCodeRefusal(code)));

test("5379: the list is exactly Rello's ten demo refusals", () => {
  assert.deepEqual([...api.PUBLIC_CHECKOUT_DEMO_CODE_ERROR_CODES].sort(), Object.keys(RELLO_REFUSALS).sort());
  assert.deepEqual(Object.keys(api.PUBLIC_CHECKOUT_DEMO_CODE_ERROR_WORDS).sort(), Object.keys(RELLO_REFUSALS).sort());
  assert.deepEqual(Object.keys(api.PUBLIC_CHECKOUT_DEMO_CODE_ERROR_STATUS).sort(), Object.keys(RELLO_REFUSALS).sort());
});

for (const answer of RELLO_ANSWERS) {
  const body = JSON.parse(answer.text);
  test(`5379: Rello's ${answer.status} ${body.code} reads with its own words and status, and type-checks as PublicCheckoutAnyErrorBody`, () => {
    // The body itself, as a typed caller writes it down, against the built dist/index.d.ts.
    assert.deepEqual(compileText([
      'import type { PublicCheckoutAnyErrorBody } from "../../dist/index.js";',
      'import { PUBLIC_CHECKOUT_DEMO_CODE_ERROR_STATUS, PUBLIC_CHECKOUT_ERROR_STATUS } from "../../dist/index.js";',
      `export const body: PublicCheckoutAnyErrorBody = ${answer.text};`,
      `export const status: ${answer.status} = PUBLIC_CHECKOUT_DEMO_CODE_ERROR_STATUS.${body.code};`,
      `export const inTheWholeMap: ${answer.status} = PUBLIC_CHECKOUT_ERROR_STATUS.${body.code};`,
    ].join("\n")), []);
    assert.ok(api.PUBLIC_CHECKOUT_DEMO_CODE_ERROR_CODES.includes(body.code), `${body.code} is listed`);
    assert.equal(api.PUBLIC_CHECKOUT_DEMO_CODE_ERROR_WORDS[body.code], body.error);
    assert.equal(api.PUBLIC_CHECKOUT_DEMO_CODE_ERROR_STATUS[body.code], answer.status);
    assert.equal(api.PUBLIC_CHECKOUT_ERROR_STATUS[body.code], answer.status);
  });
}

test("5387: the whole status map has every add-on code and every demo code, each with its own map's status", () => {
  assert.deepEqual(
    Object.keys(api.PUBLIC_CHECKOUT_ERROR_STATUS).sort(),
    [...api.PUBLIC_CHECKOUT_ADDON_ERROR_CODES, ...Object.keys(RELLO_REFUSALS)].sort(),
  );
  for (const code of api.PUBLIC_CHECKOUT_ADDON_ERROR_CODES) {
    assert.equal(api.PUBLIC_CHECKOUT_ERROR_STATUS[code], api.PUBLIC_CHECKOUT_ADDON_ERROR_STATUS[code], code);
  }
});

// 5391: a minor version never adds a required field to a type callers build (README, "What a version promises").
test("5391: demoCode is an optional key of the request, both as a caller writes it and as the schema returns it", () => {
  for (const side of ["input", "output"]) {
    assert.deepEqual(compileText([
      'import type { z } from "zod";',
      'import { publicCheckoutRequestSchema } from "../../dist/index.js";',
      `export const body: z.${side}<typeof publicCheckoutRequestSchema> = ${JSON.stringify(BODY)};`,
    ].join("\n")), [], side);
  }
});

// 5391 (AUDIT 469 GH-5500): the new map is typed per code, so writing an add-on refusal's other status down doesn't compile.
test("5391: each add-on code's status in the whole map is its own literal; the other one does not compile", () => {
  const statusLine = (code, status) => [
    'import { PUBLIC_CHECKOUT_ERROR_STATUS } from "../../dist/index.js";',
    `export const status: ${status} = PUBLIC_CHECKOUT_ERROR_STATUS.${code};`,
  ].join("\n");
  assert.equal(api.PUBLIC_CHECKOUT_ADDON_ERROR_CODES.length, 9);
  for (const code of api.PUBLIC_CHECKOUT_ADDON_ERROR_CODES) {
    const own = api.PUBLIC_CHECKOUT_ERROR_STATUS[code];
    const other = own === 400 ? 409 : 400;
    assert.deepEqual(compileText(statusLine(code, own)), [], `${code} is ${own}`);
    assert.deepEqual(compileText(statusLine(code, other)), ["2 TS2322"], `${code} is not ${other}`);
  }
});

// 5387 (AUDIT 469 GD-8290): what v2.64.0 published stays as it was, so a caller that compiles on it compiles here. The
// text is v2.64.0's own (git show v2.64.0:dist/index.d.ts).
const V2_64_DECLARATIONS = [
  "interface PublicCheckoutErrorBody {\n    error: string;\n    code?: PublicCheckoutAddOnErrorCode;\n}\n",
  "declare const PUBLIC_CHECKOUT_ADDON_ERROR_STATUS: Record<PublicCheckoutAddOnErrorCode, 400 | 409>;\n",
];
for (const dts of ["index.d.ts", "index.d.cts"]) {
  test(`5387: ${dts} declares PublicCheckoutErrorBody and its status map exactly as v2.64.0 did`, () => {
    const built = readFileSync(new URL(`../dist/${dts}`, import.meta.url), "utf8");
    for (const declaration of V2_64_DECLARATIONS) assert.equal(built.split(declaration).length, 2, declaration);
  });
}

test("5387: a v2.64.0 caller that looks the code up in PUBLIC_CHECKOUT_ADDON_ERROR_STATUS still compiles", () => {
  assert.deepEqual(compileText([
    'import { type PublicCheckoutErrorBody, PUBLIC_CHECKOUT_ADDON_ERROR_STATUS } from "../../dist/index.js";',
    "export function statusFor(body: PublicCheckoutErrorBody) {",
    "  return body.code ? PUBLIC_CHECKOUT_ADDON_ERROR_STATUS[body.code] : 400;",
    "}",
  ].join("\n")), []);
});

test("5387: the same lookup over every refusal is PublicCheckoutAnyErrorBody with PUBLIC_CHECKOUT_ERROR_STATUS", () => {
  assert.deepEqual(compileText([
    'import { type PublicCheckoutAnyErrorBody, type PublicCheckoutErrorBody, PUBLIC_CHECKOUT_ERROR_STATUS } from "../../dist/index.js";',
    "export function statusFor(body: PublicCheckoutAnyErrorBody): 400 | 409 | 503 {",
    "  return body.code ? PUBLIC_CHECKOUT_ERROR_STATUS[body.code] : 400;",
    "}",
    "export const widened = (body: PublicCheckoutErrorBody): PublicCheckoutAnyErrorBody => body;",
  ].join("\n")), []);
});

function compile(name) {
  return diagnose(fileURLToPath(new URL(`./types/${name}`, import.meta.url)));
}

// A fixture that is only text: never written to disk, read as if it sat beside the others in tests/types/.
function compileText(text) {
  return diagnose(fileURLToPath(new URL("./types/rello-answer.virtual.ts", import.meta.url)), text);
}

function diagnose(fixture, text) {
  const options = {
    strict: true, noEmit: true, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2020.d.ts", "lib.dom.d.ts"], skipLibCheck: true, types: [],
  };
  const host = ts.createCompilerHost(options);
  if (text !== undefined) {
    const { getSourceFile, fileExists, readFile } = host;
    host.getSourceFile = (file, ...rest) => (file === fixture ? ts.createSourceFile(file, text, ts.ScriptTarget.ES2020) : getSourceFile.call(host, file, ...rest));
    host.fileExists = (file) => file === fixture || fileExists.call(host, file);
    host.readFile = (file) => (file === fixture ? text : readFile.call(host, file));
  }
  const program = ts.createProgram([fixture], options, host);
  return ts.getPreEmitDiagnostics(program).map((d) => {
    const where = d.file && d.start !== undefined ? `${d.file.getLineAndCharacterOfPosition(d.start).line + 1}` : "?";
    return `${where} TS${d.code}`;
  });
}

test("type, 5333: a reader of PublicCheckoutAnyErrorBody accepts demo_code_doesnt_fit; a request carries demoCode", () => {
  assert.deepEqual(compile("demo-code-5229.fixture.ts"), []);
});

test("type: the refusal code stays a closed list, demoCode stays text, and a demo code is not in the v2.64.0 body", () => {
  // TS2820 is TS2322 with "Did you mean": the made-up code is now near a real one (demo_code_used_up).
  assert.deepEqual(compile("demo-code-5229-wrong.fixture.ts"), ["5 TS2820", "7 TS2322", "9 TS2322"]);
});
