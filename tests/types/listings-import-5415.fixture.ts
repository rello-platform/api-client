// Type fixture for tests/listings-pe-types-sl4.test.mjs (Platform KA 5415). Compiled against the BUILT dist/index.d.ts.
import type * as PE from "../fixtures/pe-80479e39/listings-types.js";
import type * as C from "../../dist/index.js";

declare const peListing: PE.ListingDetail;

// Property Engine's answer in each state, compiled through PE's own type and through the client's.
const read = { import: { id: "imp_1", state: "READ", reader: "ure-v1", fieldsRead: ["city"] }, listing: peListing, missingFields: ["status"] } satisfies PE.ListingImportResult satisfies C.ListingImportResult;
const partial = { import: { id: "imp_1", state: "PARTIAL", reader: "generic-v1", fieldsRead: ["city"] }, listing: peListing, missingFields: ["listPrice", "status"] } satisfies PE.ListingImportResult satisfies C.ListingImportResult;
const notAListing = { import: { id: "imp_1", state: "NOT_A_LISTING", reader: "generic-v1", fieldsRead: [], reason: "no listing on it" }, listing: null, missingFields: ["city", "status"] } satisfies PE.ListingImportResult satisfies C.ListingImportResult;
const unreadable = { import: { id: "imp_1", state: "UNREADABLE", reader: null, fieldsRead: [], reason: "the page took too long" }, listing: null, missingFields: ["city", "status"] } satisfies PE.ListingImportResult satisfies C.ListingImportResult;
const reading = { import: { id: "imp_1", state: "READING", reader: null, fieldsRead: [] }, listing: null, missingFields: [] } satisfies PE.ListingImportResult satisfies C.ListingImportResult;

// Each is the body of exactly one outcome.
export const outcomes: C.ListingImportOutcome[] = [
  { outcome: "done", requestKey: "k", ...read },
  { outcome: "done", requestKey: "k", ...partial },
  { outcome: "done", requestKey: "k", ...notAListing },
  { outcome: "done", requestKey: "k", ...unreadable },
  { outcome: "reading", requestKey: "k", ...reading },
];

export const inputs: C.ListingImportInput[] = [
  { tenantId: "t", agentId: "a", url: "https://example.com/1", requestKey: "k" },
  { tenantId: "t", agentId: "a", url: "https://example.com/1", requestKey: "k", agentName: "Pat Doe" },
  { tenantId: "t", agentId: "a", url: "https://example.com/1", requestKey: "k", agentName: null },
];

export function importLine(o: C.ListingImportOutcome): string {
  switch (o.outcome) {
    case "done":
      return `${o.import.state} ${o.import.reason} ${o.listing?.id} ${o.missingFields.join(",")}`;
    case "reading":
      return `${o.import.id} ${o.requestKey}`;
    case "request_key_reused":
      return `${o.requestKey} ${o.code} ${o.error}`;
    default: {
      const none: never = o;
      return none;
    }
  }
}
export function stateLine(state: C.ListingImportDoneState): string {
  switch (state) {
    case "READ":
    case "PARTIAL":
    case "NOT_A_LISTING":
    case "UNREADABLE":
      return state;
    default: {
      const none: never = state;
      return none;
    }
  }
}
