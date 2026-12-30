// PFP GATEWAY 3231: leads.updateWithMeta gives what Rello says about a corrected email beside the lead, and update() stays as it was.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { CASES, KEPT, PUT_BACK, record, reply } from "./fixtures/leads-update-2.67.0/record.mjs";

const recorded = JSON.parse(readFileSync(new URL("./fixtures/leads-update-2.67.0/recorded.json", import.meta.url), "utf8"));
const plain = (value) => JSON.parse(JSON.stringify(value));
const LEAD = { id: "lead_1", email: "a@example.test" };
const EDIT = { firstName: "Jane", email: "b@example.test", emailWas: "a@example.test" };
const withMeta = (body, data = EDIT) => record("", data, [reply(200, body)], "updateWithMeta");
const answered = async (meta) => (await withMeta({ success: true, data: LEAD, ...(meta === undefined ? {} : { meta }) })).answer.returned;

test("update(): every request, wait, answer and error is the one v2.67.0 made", async () => {
  assert.equal(recorded.length, CASES.length);
  for (const [i, [name, data, replies]] of CASES.entries()) {
    assert.equal(JSON.stringify(plain(await record(name, data, replies))), JSON.stringify(recorded[i]), name);
  }
});

test("updateWithMeta(): the same requests, waits and errors as update(), and the same lead", async () => {
  for (const [i, [name, data, replies]] of CASES.entries()) {
    const now = plain(await record(name, data, replies, "updateWithMeta")), was = recorded[i];
    assert.deepEqual([now.requests, now.waits], [was.requests, was.waits], name);
    if (was.answer.threw) assert.deepEqual(now.answer, was.answer, name);
    else assert.deepEqual(now.answer.returned.lead, was.answer.returned, name);
  }
});

test("emailWas goes out as it was given, in both calls", async () => {
  for (const method of ["update", "updateWithMeta"]) {
    const { requests } = await record("", EDIT, [reply(200, { success: true, data: LEAD })], method);
    assert.deepEqual(requests.map((r) => [r.method, r.url, JSON.parse(r.body)]), [["PATCH", "https://rello.invalid/api/v1/leads/lead_1", EDIT]]);
  }
});

test("meta.emailChange comes back as Rello said it, for every reason", async () => {
  for (const reason of ["bounced", "undeliverable", "suppressed", "replaced", "proven"]) {
    assert.deepEqual(await answered({ emailChange: { ...KEPT, reason } }), { lead: LEAD, meta: { emailChange: { ...KEPT, reason } } });
  }
  for (const reason of ["bounced", "undeliverable", "suppressed"]) {
    assert.deepEqual(await answered({ emailChange: { ...PUT_BACK, reason } }), { lead: LEAD, meta: { emailChange: { ...PUT_BACK, reason } } });
  }
  assert.deepEqual((await answered({ emailChange: { ...KEPT, stillWritingTo: null } })).meta.emailChange.stillWritingTo, null);
  assert.deepEqual((await answered({ emailChange: { ...PUT_BACK, replaced: null } })).meta.emailChange.replaced, null);
});

test("a meta that is missing or odd is missing: no error, and never \"kept\"", async () => {
  const without = (key) => { const { [key]: _gone, ...rest } = KEPT; return rest; };
  const odd = [
    undefined, null, {}, [], "kept", 7, { requestId: "r" }, { emailChange: null }, { emailChange: "kept" }, { emailChange: [] }, { emailChange: {} },
    { emailChange: { ...KEPT, outcome: "KEPT" } }, { emailChange: { ...KEPT, outcome: "taken" } }, { emailChange: { ...KEPT, reason: "unheard_of" } },
    { emailChange: { ...KEPT, email: null } }, { emailChange: { ...KEPT, stillWritingTo: 5 } }, { emailChange: { ...PUT_BACK, reason: "proven" } },
    ...["outcome", "reason", "email", "stillWritingTo", "message"].map((key) => ({ emailChange: without(key) })),
  ];
  for (const meta of odd) {
    const result = await answered(meta);
    assert.deepEqual(result, { lead: LEAD }, JSON.stringify(meta));
    assert.equal("meta" in result, false);
  }
  // Beside a lead without the envelope, `meta` is a field of whatever came, not Rello's word about the update.
  assert.deepEqual((await withMeta({ lead: LEAD, meta: { emailChange: KEPT } })).answer.returned, { lead: LEAD });
  assert.deepEqual((await withMeta({ ...LEAD, meta: { emailChange: KEPT } })).answer.returned, { lead: { ...LEAD, meta: { emailChange: KEPT } } });
});

test("as a consumer sees it: the types take a right use, and refuse a wrong one", () => {
  const errorsOf = (name) => {
    const file = fileURLToPath(new URL(`./types/${name}`, import.meta.url));
    const program = ts.createProgram([file], { noEmit: true, strict: true, skipLibCheck: true, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2020.d.ts", "lib.dom.d.ts"], types: [] });
    return ts.getPreEmitDiagnostics(program).filter((d) => d.file?.fileName === file).map((d) => d.file.getLineAndCharacterOfPosition(d.start).line + 1);
  };
  assert.deepEqual(errorsOf("leads-update-with-meta.fixture.ts"), []);
  const wrong = readFileSync(new URL("./types/leads-update-with-meta-wrong.fixture.ts", import.meta.url), "utf8").split("\n");
  assert.deepEqual([...new Set(errorsOf("leads-update-with-meta-wrong.fixture.ts"))], wrong.flatMap((line, i) => (line.startsWith("export const") ? [i + 1] : [])));
});
