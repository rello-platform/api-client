import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import ts from "typescript";
import {
  LISTING_STATUSES,
  LISTING_FACT_FIELDS,
  LISTING_CREATE_FIELDS,
  LISTING_PATCH_FIELDS,
  LISTING_PHOTO_PATCH_FIELDS,
  LISTING_REQUEST_KEY_PATTERN,
  LISTING_LIST_MAX_LIMIT,
  LISTING_IMPORT_FIELDS,
  LISTING_IMPORT_REQUEST_KEY_MAX_LENGTH,
} from "../dist/index.js";

// SL-4 (prompt 1515, KA 1494): the listing types the package exports are Property Engine's own, never invented. PE's
// types.ts, validate.ts and tenant.ts at 80479e39 (PR #243) are copied verbatim into tests/fixtures/pe-80479e39/ with their sha256
// in SOURCE.json. To follow a PE change, copy the new files there and update SOURCE.json: these tests then name every
// type, field list or pattern that no longer matches.

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const source = JSON.parse(readFileSync(here("./fixtures/pe-80479e39/SOURCE.json"), "utf8"));
const peFile = (path) => readFileSync(here(`../${source.files.find((f) => f.path === path).copiedTo}`), "utf8");

function diagnosticsOf(fixtureName) {
  const program = ts.createProgram([here(`./types/${fixtureName}`)], {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2020.d.ts", "lib.dom.d.ts"],
    skipLibCheck: true,
    types: [],
  });
  return ts.getPreEmitDiagnostics(program).map((d) => {
    const where = d.file && d.start !== undefined ? `${d.file.fileName.split("/").pop()}:${d.file.getLineAndCharacterOfPosition(d.start).line + 1} ` : "";
    return `${where}TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
  });
}

/** The string members of `const NAME = [ ... ]` or `new Set<string>([ ... ])` in PE's source, spreads expanded. */
function peList(text, name) {
  const m = new RegExp(`(?:const|export const) ${name} = (?:new Set<string>\\()?\\[([\\s\\S]*?)\\]`).exec(text);
  assert.ok(m, `${name} not found in PE's file`);
  return m[1].split(",").map((s) => s.trim()).filter(Boolean).flatMap((item) => {
    if (item.startsWith("...")) return peList(text, item.slice(3));
    const q = /^"([^"]+)"$/.exec(item);
    assert.ok(q, `${name}: unexpected member ${item}`);
    return [q[1]];
  });
}

test("the PE copies are the files at the pinned commit, byte for byte (sha256 in SOURCE.json)", () => {
  assert.equal(source.commit, "80479e39bcddb5dd0c1124948d98fd31b125e221");
  for (const f of source.files) {
    const got = createHash("sha256").update(readFileSync(here(`../${f.copiedTo}`))).digest("hex");
    assert.equal(got, f.sha256, `${f.copiedTo} is not PE's ${f.path} at ${source.commit}`);
  }
});

test("type: every exported listing type is exactly PE's, and the outcome switches are exhaustive", () => {
  assert.deepEqual(diagnosticsOf("listings-pe-parity.fixture.ts"), []);
});

test("type: the equality check refuses a renamed field, an optional one, a widened code and an extra key", () => {
  const d = diagnosticsOf("listings-pe-parity-wrong.fixture.ts");
  const lines = new Set(d.map((x) => Number(/:(\d+) /.exec(x)?.[1])));
  assert.deepEqual([...lines].sort((a, b) => a - b), [12, 13, 14, 15], d.join("\n"));
});

// Platform KA 5415: one import answer per state, written once, is both PE's type and the client's; the three outcomes are
// told apart by `outcome`, and a switch over them is exhaustive.
test("type: a PE import answer in each state compiles through PE's type and the client's, and the outcomes are exhaustive", () => {
  assert.deepEqual(diagnosticsOf("listings-import-5415.fixture.ts"), []);
});

test("type: an import without its requestKey, a reading answer taken for a finished one, and a reused key read as an import are refused", () => {
  const d = diagnosticsOf("listings-import-5415-wrong.fixture.ts");
  const lines = new Set(d.map((x) => Number(/:(\d+) /.exec(x)?.[1])));
  assert.deepEqual([...lines].sort((a, b) => a - b), [6, 7, 9, 13, 16], d.join("\n"));
});

// PLATFORM AUDIT 464 GD-8235: PE's photo route answers 503 PHOTO_STORE_FAILED with retryable: true (photos/route.ts:80-83),
// which PE's ListingErrorResponse does not declare. The pinned copy stays verbatim; the client owns the wider upload type.
test("type: ListingPhotoUploadErrorResponse is PE's ListingErrorResponse plus an optional retryable, and reads it", () => {
  assert.deepEqual(diagnosticsOf("listings-upload-error.fixture.ts"), []);
  assert.doesNotMatch(peFile("src/lib/listings/types.ts"), /retryable/);
});

test("the statuses, request whitelists, request-key pattern and list limit are PE's", () => {
  const types = peFile("src/lib/listings/types.ts");
  const validate = peFile("src/lib/listings/validate.ts");
  assert.deepEqual([...LISTING_STATUSES], peList(types, "LISTING_STATUSES"));
  assert.deepEqual([...LISTING_FACT_FIELDS], peList(validate, "FACT_FIELDS"));
  assert.deepEqual([...LISTING_CREATE_FIELDS].sort(), peList(validate, "CREATE_FIELDS").sort());
  assert.deepEqual([...LISTING_PATCH_FIELDS].sort(), peList(validate, "PATCH_FIELDS").sort());
  assert.deepEqual([...LISTING_PHOTO_PATCH_FIELDS].sort(), peList(validate, "PHOTO_PATCH_FIELDS").sort());
  assert.deepEqual([...LISTING_IMPORT_FIELDS].sort(), peList(validate, "IMPORT_FIELDS").sort());
  assert.match(validate, /parseId\(obj\.requestKey, "requestKey", true\)/);
  assert.equal(String(LISTING_IMPORT_REQUEST_KEY_MAX_LENGTH), /export const MAX_ID_LENGTH = (\d+);/.exec(peFile("src/lib/listings/tenant.ts"))?.[1]);
  const re = /export const REQUEST_KEY_RE = \/(.+)\/;/.exec(validate);
  assert.ok(re);
  assert.equal(LISTING_REQUEST_KEY_PATTERN.source, re[1]);
  assert.match(validate, /if \(n < 1 \|\| n > 100\) return bad\("limit"/);
  assert.equal(LISTING_LIST_MAX_LIMIT, 100);
});
