// RALLYROO U16: the developer script that regenerates the API types from the hub's live OpenAPI document
// must name the hub's public host (hellorallyroo.com), not the retired hellorello.app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

test("openapi:generate-remote reads the hub's OpenAPI document from hellorallyroo.com", () => {
  const script = pkg.scripts["openapi:generate-remote"];
  assert.equal(typeof script, "string");
  assert.match(script, /https:\/\/hellorallyroo\.com\/api\/openapi(\s|$)/);
  assert.doesNotMatch(script, /hellorello\.app/);
});
