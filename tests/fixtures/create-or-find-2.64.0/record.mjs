// What createOrFind WITHOUT its option sends and answers, one entry per case. `recorded.json` beside this file was
// written by this code against v2.64.0's build (main 74fe2fb4), before createOrFind took an option:
//   node tests/fixtures/create-or-find-2.64.0/record.mjs > tests/fixtures/create-or-find-2.64.0/recorded.json
// Don't re-record it from a later build: it is the proof that a caller who names no option sees no change.
import { createRelloClient } from "../../../dist/index.js";

const EMAIL = "Buyer@Example.com";
const LEAD = { id: "lead_1", email: "buyer@example.com", firstName: "Jane", ownerId: "user_b" };
const PERSON = { firstName: "Jane", lastName: "Doe", email: EMAIL, ownerId: "user_a" };
const found = { success: true, data: [LEAD] };
const none = { success: true, data: [] };
const made = { success: true, data: { lead: { ...LEAD, id: "lead_new" }, created: true } };
const conflict = { success: false, error: "A lead with this contact info already exists", code: "DUPLICATE_LEAD", details: { existingLeadId: "lead_1" } };
const invalid = { success: false, error: "Invalid lead data", code: "VALIDATION_ERROR" };
const down = () => { throw new TypeError("fetch failed"); };
const reply = (status, body) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export const CASES = [
  ["found", PERSON, [reply(200, found)]],
  ["not found", PERSON, [reply(200, none), reply(201, made)]],
  ["not found, and Rello says it was already there", PERSON, [reply(200, none), reply(201, { success: true, data: { lead: LEAD, created: false } })]],
  ["lookup answers 404", PERSON, [reply(404, {}), reply(201, made)]],
  ["409, then found", PERSON, [reply(200, none), reply(409, conflict), reply(200, found)]],
  ["409, then not found", PERSON, [reply(200, none), reply(409, conflict), reply(200, none)]],
  ["400, then found", PERSON, [reply(200, none), reply(400, invalid), reply(200, found)]],
  ["400, then not found", PERSON, [reply(200, none), reply(400, invalid), reply(200, none)]],
  ["no email", { firstName: "Jane", lastName: "Doe", phone: "8015551234" }, [reply(201, made)]],
  ["no email, 409", { firstName: "Jane", lastName: "Doe", phone: "8015551234" }, [reply(409, conflict)]],
  ["network failure on the lookup", PERSON, [down]],
  ["network failure on the create", PERSON, [reply(200, none), down]],
];

/** The last reply answers every further request (the client tries a failed request again). */
export async function record(name, data, replies, extraArgs = []) {
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const headers = Object.entries(init.headers).map(([k, v]) => [k, k === "X-Request-Id" ? "<id>" : v]);
    requests.push({ url, method: init.method, headers, body: init.body ?? null, options: Object.keys(init) });
    return replies[Math.min(requests.length, replies.length) - 1]();
  };
  try {
    const client = createRelloClient({ baseUrl: "https://rello.invalid", apiKey: "test-key", appSlug: "home-ready" });
    let answer;
    try {
      answer = { returned: await client.leads.createOrFind("tenant_1", data, ...extraArgs) };
    } catch (error) {
      const { name: kind, message, statusCode, path, body, retryAfter } = error;
      answer = { threw: { kind, message, statusCode, path, body, retryAfter } };
    }
    return { name, requests, answer };
  } finally {
    globalThis.fetch = realFetch;
  }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const out = [];
  for (const [name, data, replies] of CASES) out.push(await record(name, data, replies));
  process.stdout.write(JSON.stringify(out, null, 1) + "\n");
}
