// Platform KA 6138: createOrFind can ask "does THIS agent already have the person?" ({ matchWithin: "owner" }).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRelloClient, RelloValidationError, RelloUnavailableError, RelloError } from "../dist/index.js";
import { CASES, record } from "./fixtures/create-or-find-2.64.0/record.mjs";

const recorded = JSON.parse(readFileSync(new URL("./fixtures/create-or-find-2.64.0/recorded.json", import.meta.url), "utf8"));
const plain = (value) => JSON.parse(JSON.stringify(value));

// ── Without the option: v2.64.0's requests and answers, to the byte ──────────
test("without the option, every request and answer is the one v2.64.0 made", async () => {
  assert.equal(recorded.length, CASES.length);
  for (const [i, [name, data, replies]] of CASES.entries()) {
    assert.equal(JSON.stringify(plain(await record(name, data, replies))), JSON.stringify(recorded[i]), name);
  }
});

test("an option that names no matchWithin is the same as no option", async () => {
  for (const options of [undefined, null, {}, { matchWithin: undefined }]) {
    for (const [i, [name, data, replies]] of CASES.entries()) {
      if (name.startsWith("network failure")) continue; // covered above; each one waits out the retries
      assert.equal(JSON.stringify(plain(await record(name, data, replies, [options]))), JSON.stringify(recorded[i]), `${name} with ${JSON.stringify(options)}`);
    }
  }
});

// ── With it ──────────────────────────────────────────────────────────────────
const OWNER = "user_a";
const PERSON = { firstName: "Jane", lastName: "Doe", email: "Buyer@Example.com", ownerId: OWNER };
const MINE = { id: "lead_mine", email: "buyer@example.com", ownerId: OWNER };
const THEIRS = { id: "lead_theirs", email: "buyer@example.com", ownerId: "user_b" };
const NOBODYS = { id: "lead_nobodys", email: "buyer@example.com", ownerId: null };
const OWN_ONLY = { matchWithin: "owner" };

const reply = (status, body) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const answered = (lead, created) => reply(201, { success: true, data: { lead, created } });
const listed = (...leads) => reply(200, { success: true, data: leads });
const refused = (status, code, details) => reply(status, { success: false, error: "No", code, ...(details ? { details } : {}) });
const down = () => { throw new TypeError("fetch failed"); };

/** createOrFind against these replies; the last one answers every further request. */
async function run(replies, data = PERSON, options = OWN_ONLY) {
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    requests.push({ method: init.method, path: pathname, query: Object.fromEntries(searchParams), body: init.body ? JSON.parse(init.body) : null });
    return replies[Math.min(requests.length, replies.length) - 1]();
  };
  try {
    const client = createRelloClient({ baseUrl: "https://rello.invalid", apiKey: "test-key", appSlug: "home-ready" });
    try {
      return { requests, result: await client.leads.createOrFind("tenant_1", data, options) };
    } catch (error) {
      return { requests, error };
    }
  } finally {
    globalThis.fetch = realFetch;
  }
}

/** Everything a caller can print or read off an error. */
const everything = (error) => [error.message, error.stack, String(error), JSON.stringify(error), JSON.stringify(error.body), JSON.stringify(error.details), String(error.cause)].join("\n");

test("one POST with matchWithin and the caller's ownerId, no lookup first; created is Rello's", async () => {
  const { requests, result, error } = await run([answered(MINE, true)]);
  assert.equal(error, undefined);
  assert.deepEqual(requests, [{ method: "POST", path: "/api/v1/leads", query: {}, body: { ...PERSON, matchWithin: "owner" } }]);
  assert.deepEqual(result, { lead: MINE, created: true });
});

test("the agent already had the person: created is false", async () => {
  const { requests, result } = await run([answered(MINE, false)]);
  assert.equal(requests.length, 1);
  assert.deepEqual(result, { lead: MINE, created: false });
});

test("a person with no email goes the same way", async () => {
  const data = { firstName: "Jane", lastName: "Doe", phone: "8015551234", ownerId: OWNER };
  const { requests, result } = await run([answered({ id: "lead_p", ownerId: OWNER }, true)], data);
  assert.deepEqual(requests.map((r) => [r.method, r.body]), [["POST", { ...data, matchWithin: "owner" }]]);
  assert.equal(result.created, true);
});

test("an ownerId typed with spaces round it matches the lead Rello made for it", async () => {
  const { result, error } = await run([answered(MINE, true)], { ...PERSON, ownerId: ` ${OWNER} ` });
  assert.equal(error, undefined);
  assert.equal(result.lead.id, "lead_mine");
});

test("no ownerId: refused before any request, and never the account-wide search", async () => {
  for (const ownerId of [undefined, null, "", "   ", 42, ["user_a"]]) {
    const { requests, error } = await run([listed(THEIRS)], { ...PERSON, ownerId });
    assert.deepEqual(requests, [], `ownerId ${JSON.stringify(ownerId)}`);
    assert.ok(error instanceof RelloError);
    assert.equal(error.statusCode, 400);
    assert.equal(error.body.code, "OWNER_REQUIRED");
    assert.match(error.message, /needs data\.ownerId.*Nothing was sent/);
  }
});

test("a matchWithin that isn't \"owner\" is refused before any request", async () => {
  for (const matchWithin of ["Owner", "account", "", null, true]) {
    const { requests, error } = await run([listed(THEIRS)], PERSON, { matchWithin });
    assert.deepEqual(requests, [], `matchWithin ${JSON.stringify(matchWithin)}`);
    assert.equal(error.statusCode, 400);
    assert.equal(error.body.code, "MATCH_WITHIN_UNKNOWN");
  }
});

test("a lead that isn't this agent's is never returned, and no error names it (a Rello that ignores matchWithin)", async () => {
  for (const lead of [THEIRS, NOBODYS, { id: "lead_noowner", email: "buyer@example.com" }]) {
    for (const created of [true, false]) {
      const { requests, result, error } = await run([answered(lead, created)]);
      assert.equal(result, undefined, lead.id);
      assert.equal(requests.length, 1);
      assert.ok(error instanceof RelloError);
      assert.equal(error.statusCode, 422);
      assert.equal(error.body.code, "OWNER_MISMATCH");
      assert.ok(!everything(error).includes(lead.id), everything(error));
      assert.ok(!everything(error).includes("user_b"), everything(error));
    }
  }
});

test("an answer that doesn't say whether the lead was created is not guessed at", async () => {
  const bodies = [{ success: true, data: { lead: MINE } }, { success: true, data: { lead: MINE, created: "false" } }, { lead: MINE }, MINE, { success: true, data: { created: true } }, { success: true, data: null }];
  for (const body of bodies) {
    const { result, error } = await run([reply(201, body)]);
    assert.equal(result, undefined, JSON.stringify(body));
    assert.equal(error.statusCode, 422);
    assert.equal(error.body.code, "CREATE_ANSWER_UNREADABLE");
    assert.ok(!everything(error).includes("lead_mine"));
  }
});

test("after a 409: asked by email and owner, and this agent's lead is returned", async () => {
  const { requests, result, error } = await run([refused(409, "DUPLICATE_LEAD"), listed(THEIRS, MINE)]);
  assert.equal(error, undefined);
  assert.deepEqual(result, { lead: MINE, created: false });
  assert.deepEqual(requests.map((r) => [r.method, r.path, r.query]), [
    ["POST", "/api/v1/leads", {}],
    ["GET", "/api/v1/leads", { limit: "25", ownerId: OWNER, email: PERSON.email, search: PERSON.email }],
  ]);
});

test("after a 409 with no lead of this agent's: the 409 goes on, without any lead id", async () => {
  for (const found of [[], [THEIRS], [NOBODYS], [THEIRS, { ...MINE, email: "other.buyer@example.com" }]]) {
    const { result, error } = await run([refused(409, "DUPLICATE_LEAD", { target: "email", existingLeadId: "lead_theirs" }), listed(...found)]);
    assert.equal(result, undefined, JSON.stringify(found));
    assert.equal(error.statusCode, 409);
    assert.equal(error.message, "Rello API error 409: /leads");
    assert.deepEqual(error.body, { success: false, error: "No", code: "DUPLICATE_LEAD", details: { target: "email" } });
    assert.ok(!everything(error).includes("lead_theirs"), everything(error));
  }
});

test("a 409 that names no lead goes on as it came", async () => {
  const { error } = await run([refused(409, "LEAD_WRITE_CONFLICT"), listed()]);
  assert.deepEqual(error.body, { success: false, error: "No", code: "LEAD_WRITE_CONFLICT" });
  assert.equal(error.path, "/leads");
});

test("a 409 for a person with no email goes on, with no lookup and no lead id", async () => {
  const data = { firstName: "Jane", lastName: "Doe", phone: "8015551234", ownerId: OWNER };
  const { requests, error } = await run([refused(409, "DUPLICATE_LEAD", { existingLeadId: "lead_theirs" })], data);
  assert.equal(requests.length, 1);
  assert.equal(error.statusCode, 409);
  assert.ok(!everything(error).includes("lead_theirs"));
});

test("when the lookup after a 409 fails, the caller gets that failure, not \"none\"", async () => {
  const { result, error } = await run([refused(409, "DUPLICATE_LEAD", { existingLeadId: "lead_theirs" }), down]);
  assert.equal(result, undefined);
  assert.ok(error instanceof RelloUnavailableError);
  assert.ok(!everything(error).includes("lead_theirs"));
});

test("a 400 goes on as it is, with its code, and nothing is looked up", async () => {
  for (const code of ["OWNER_REQUIRED", "PERSON_REQUIRED", "MATCH_WITHIN_CONFLICT", "MATCH_WITHIN_NOT_ALLOWED", "INVALID_OWNER"]) {
    const { requests, error } = await run([refused(400, code), listed(MINE)]);
    assert.ok(error instanceof RelloValidationError, code);
    assert.equal(error.body.code, code);
    assert.equal(requests.length, 1);
  }
});

test("Rello's 422 for a lead it could not make goes on, and nothing is looked up", async () => {
  const { requests, error } = await run([refused(422, "LEAD_NOT_CREATED"), listed(MINE)]);
  assert.equal(error.statusCode, 422);
  assert.equal(error.body.code, "LEAD_NOT_CREATED");
  assert.equal(requests.length, 1);
});

test("a create that fails is retried with matchWithin every time and never falls back to a search", async () => {
  const { requests, error } = await run([down]);
  assert.ok(error instanceof RelloUnavailableError);
  assert.deepEqual(requests.map((r) => [r.method, r.body.matchWithin]), [["POST", "owner"], ["POST", "owner"], ["POST", "owner"]]);
});

// Every underscore field Rello's create answer carries (queries.ts createLead). Two of them can name other leads.
const ABOUT_OTHERS = {
  _forkedFrom: [{ leadId: "lead_theirs", ownerId: "user_b" }],
  _duplicates: [{ id: "lead_theirs", matchedOn: "email" }],
};
const ABOUT_ITSELF = {
  ...MINE,
  isDuplicate: true,
  matchedOn: "email",
  customFields: { _duplicates: "the caller's own key" },
  _created: false,
  _homeReadyInviteSent: false,
  _homeReadyMloName: null,
};

test("with the option, the lead answered to the POST carries no data about other leads; every other field is as sent", async () => {
  const { result, error } = await run([answered({ ...ABOUT_ITSELF, ...ABOUT_OTHERS }, false)]);
  assert.equal(error, undefined);
  assert.deepEqual(result, { lead: ABOUT_ITSELF, created: false });
});

test("with the option, the lead found after a 409 carries no data about other leads either", async () => {
  const { result, error } = await run([refused(409, "DUPLICATE_LEAD"), listed({ ...ABOUT_ITSELF, ...ABOUT_OTHERS })]);
  assert.equal(error, undefined);
  assert.deepEqual(result, { lead: ABOUT_ITSELF, created: false });
});

test("without the option nothing is left off the lead", async () => {
  const lead = { ...ABOUT_ITSELF, ...ABOUT_OTHERS };
  const hit = await run([listed(lead)], PERSON, {});
  assert.deepEqual(hit.result, { lead, created: false });
  const posted = await run([listed(), answered(lead, true)], PERSON, {});
  assert.deepEqual(posted.result, { lead, created: true });
});

test("after a 409 the email looked up is the one that was sent, even if the caller has changed its object since", async () => {
  const data = { ...PERSON };
  const next = { id: "lead_next", email: "next@example.com", ownerId: OWNER };
  const changeThenRefuse = () => {
    data.email = "next@example.com";
    return refused(409, "DUPLICATE_LEAD")();
  };
  const { requests, result, error } = await run([changeThenRefuse, listed(next, MINE)], data);
  assert.equal(error, undefined);
  assert.equal(requests[0].body.email, PERSON.email);
  assert.equal(requests[1].query.email, PERSON.email);
  assert.deepEqual(result, { lead: MINE, created: false });
});

test("after a 409 the owner looked up is the one that was sent, even if the caller has changed its object since", async () => {
  const data = { ...PERSON };
  const changeThenRefuse = () => {
    data.ownerId = "user_b";
    return refused(409, "DUPLICATE_LEAD")();
  };
  const { requests, result, error } = await run([changeThenRefuse, listed(THEIRS, MINE)], data);
  assert.equal(error, undefined);
  assert.equal(requests[1].query.ownerId, OWNER);
  assert.deepEqual(result, { lead: MINE, created: false });
});

test("after a 409, an email that is blank after trimming matches nothing: the 409 goes on", async () => {
  for (const email of ["", "   ", " \t\n", 42]) {
    const blank = { id: "lead_blank", email: "", ownerId: OWNER };
    const { requests, result, error } = await run([refused(409, "DUPLICATE_LEAD", { existingLeadId: "lead_theirs" }), listed(blank)], { ...PERSON, email });
    assert.equal(result, undefined, JSON.stringify(email));
    assert.equal(error.statusCode, 409, JSON.stringify(email));
    assert.equal(requests.length, 1, JSON.stringify(email));
    assert.ok(!everything(error).includes("lead_theirs"));
  }
});

test("the option's type is exported", () => {
  const types = readFileSync(new URL("../dist/index.d.ts", import.meta.url), "utf8");
  assert.match(types, /interface CreateOrFindOptions \{[\s\S]*?matchWithin\?: "owner";/);
  assert.match(types, /createOrFind\(tenantId: string, data: CreateLeadInput, options\?: CreateOrFindOptions\)/);
  assert.match(types, /export \{[^}]*\btype CreateOrFindOptions\b/);
});
