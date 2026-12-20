// Each marked line below must be refused (tests/listings-pe-types-sl4.test.mjs, Platform KA 5415).
import type * as C from "../../dist/index.js";

declare const out: C.ListingImportOutcome;
const base = { tenantId: "t", agentId: "a", url: "https://example.com/1" };
export const noKey: C.ListingImportInput = base; // refused: requestKey is required
export const nullKey: C.ListingImportInput = { ...base, requestKey: null }; // refused

if (out.outcome === "done" && out.import.state === "READING") { // refused: a finished import is never READING
  throw new Error("unreachable");
}
if (out.outcome === "reading") {
  const finished: C.ListingImportDoneState = out.import.state; // refused: READING is not finished
  throw new Error(finished);
}
if (out.outcome === "request_key_reused") throw new Error(String(out.listing)); // refused: no import in it
