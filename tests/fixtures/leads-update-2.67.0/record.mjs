// What leads.update sends, answers and throws, one entry per case. `recorded.json` beside this file was written by this code
// against v2.67.0's build (main 79f16bb5), before updateWithMeta:
//   node tests/fixtures/leads-update-2.67.0/record.mjs > tests/fixtures/leads-update-2.67.0/recorded.json
// Don't re-record it from a later build: it is the proof that update() didn't change.
import { createRelloClient } from "../../../dist/index.js";

const LEAD = { id: "lead_1", email: "a@example.test", firstName: "Jane" };
export const KEPT = {
  outcome: "kept", reason: "proven", email: "b@example.test", stillWritingTo: "a@example.test",
  message: "b@example.test was not saved as this lead's email: the lead gave or confirmed another address. The lead's email is still a@example.test.",
};
export const PUT_BACK = {
  outcome: "put_back", reason: "bounced", email: "b@example.test", replaced: "a@example.test",
  message: "b@example.test is this lead's email again, but no email goes to it: mail to it bounced. a@example.test isn't used any more.",
};
const EDIT = { firstName: "Jane", email: "b@example.test" };
const enveloped = (data, meta) => ({ success: true, data, ...(meta === undefined ? {} : { meta }) });
const refused = (error, code) => ({ success: false, error, code });
export const reply = (status, body, headers = {}) => () =>
  new Response(body === null ? null : typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
export const down = () => { throw new TypeError("fetch failed"); };

export const CASES = [
  ["the lead", EDIT, [reply(200, enveloped(LEAD))]],
  ["the lead, with a meta", EDIT, [reply(200, enveloped(LEAD, { emailChange: KEPT }))]],
  ["a lead inside the envelope", EDIT, [reply(200, enveloped({ lead: LEAD }))]],
  ["no envelope", EDIT, [reply(200, LEAD)]],
  ["no envelope, { lead }", EDIT, [reply(200, { lead: LEAD, meta: { emailChange: KEPT } })]],
  ["with emailWas", { ...EDIT, emailWas: "a@example.test" }, [reply(200, enveloped({ ...LEAD, email: "b@example.test" }))]],
  ["data is null", EDIT, [reply(200, enveloped(null))]],
  ["204", EDIT, [reply(204, null)]],
  ["400", EDIT, [reply(400, refused("Invalid lead data", "VALIDATION_ERROR"))]],
  ["401", EDIT, [reply(401, refused("Unauthorized", "UNAUTHORIZED"))]],
  ["403", EDIT, [reply(403, refused("Forbidden", "FORBIDDEN"))]],
  ["404", EDIT, [reply(404, refused("Lead not found", "LEAD_NOT_FOUND"))]],
  ["409", EDIT, [reply(409, refused("Conflict", "LEAD_WRITE_CONFLICT"))]],
  ["429", EDIT, [reply(429, {}, { "retry-after": "7" })]],
  ["500, then the lead", EDIT, [reply(500, refused("Failed to update lead", "INTERNAL_ERROR")), reply(200, enveloped(LEAD))]],
  ["503 with a page for a body", EDIT, [reply(503, "<html>down</html>")]],
  ["a 200 that isn't JSON", EDIT, [reply(200, "<html>ok</html>")]],
  ["network failure", EDIT, [down]],
];

/** One call against these replies. The last one answers every further request (the client tries a failed request again). */
export async function record(name, data, replies, method = "update") {
  const requests = [];
  const realFetch = globalThis.fetch, realTimeout = globalThis.setTimeout, waits = [];
  globalThis.fetch = async (url, init) => {
    const headers = Object.entries(init.headers).map(([k, v]) => [k, k === "X-Request-Id" ? "<id>" : v]);
    requests.push({ url, method: init.method, headers, body: init.body ?? null, options: Object.keys(init) });
    return replies[Math.min(requests.length, replies.length) - 1]();
  };
  // The waits between two tries are written down and not waited for.
  globalThis.setTimeout = (fn, ms, ...rest) => { waits.push(ms); return realTimeout(fn, 0, ...rest); };
  try {
    const client = createRelloClient({ baseUrl: "https://rello.invalid", apiKey: "test-key", appSlug: "home-ready" });
    let answer;
    try {
      const returned = await client.leads[method]("tenant_1", "lead_1", data);
      answer = returned === undefined ? { returnedNothing: true } : { returned };
    } catch (error) {
      const { name: kind, message, statusCode, path, body, retryAfter } = error;
      answer = { threw: { kind, message, statusCode, path, body, retryAfter } };
    }
    return { name, requests, waits, answer };
  } finally {
    globalThis.fetch = realFetch;
    globalThis.setTimeout = realTimeout;
  }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const out = [];
  for (const [name, data, replies] of CASES) out.push(await record(name, data, replies));
  process.stdout.write(JSON.stringify(out, null, 1) + "\n");
}
