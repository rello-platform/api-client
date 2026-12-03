// Nurture KA 1394/1398 (R-1107): the request and answer schemas of PathfinderPro's three rate-check action routes.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as api from "../dist/index.js";

const ok = (s, v) => assert.equal(s.safeParse(v).success, true, JSON.stringify(v));
const bad = (s, v) => assert.equal(s.safeParse(v).success, false, JSON.stringify(v));

test("reply request: officer + words, strict, trimmed, 1–1600", () => {
  ok(api.rateCheckReplyRequestSchema, { relloUserId: "u1", words: "6.25% with 1 point" });
  assert.equal(api.rateCheckReplyRequestSchema.parse({ relloUserId: " u1 ", words: "  hi  " }).words, "hi");
  ok(api.rateCheckReplyRequestSchema, { relloUserId: "u1", words: "x".repeat(1600) });
  bad(api.rateCheckReplyRequestSchema, { relloUserId: "u1", words: "x".repeat(1601) });
  bad(api.rateCheckReplyRequestSchema, { relloUserId: "u1", words: "   " });
  bad(api.rateCheckReplyRequestSchema, { relloUserId: "", words: "hi" });
  bad(api.rateCheckReplyRequestSchema, { relloUserId: "u1", words: "hi", tenantId: "t" });
});

test("release and agent-name requests are strict; names 1–100 trimmed", () => {
  ok(api.rateCheckReleaseRequestSchema, { relloUserId: "u1" });
  bad(api.rateCheckReleaseRequestSchema, { relloUserId: "u1", words: "RELEASE" });
  ok(api.rateCheckAgentNameRequestSchema, { relloUserId: "u1", firstName: "Jane", lastName: "Ortiz" });
  bad(api.rateCheckAgentNameRequestSchema, { relloUserId: "u1", firstName: " ", lastName: "Ortiz" });
  bad(api.rateCheckAgentNameRequestSchema, { relloUserId: "u1", firstName: "Jane", lastName: "y".repeat(101) });
});

test("idempotency key 8–128 after trim", () => {
  ok(api.rateCheckActionIdempotencyKeySchema, "12345678");
  bad(api.rateCheckActionIdempotencyKeySchema, " 1234567 ");
  bad(api.rateCheckActionIdempotencyKeySchema, "k".repeat(129));
  assert.equal(api.RATE_CHECK_ACTION_IDEMPOTENCY_HEADER, "X-Idempotency-Key");
  assert.equal(api.RATE_CHECK_ACTION_REPLAYED_HEADER, "Idempotent-Replayed");
});

test("answers: Rello's exact shapes, strict", () => {
  const reply = { workItemId: "w", sessionId: "s", code: 7, outcome: "relayed", delivery: "refused", deliveryReason: "realtor_opted_out", taskState: "OPEN" };
  ok(api.rateCheckReplyAnswerSchema, reply);
  ok(api.rateCheckReplyAnswerSchema, { ...reply, delivery: "sent", deliveryReason: null, taskState: "ANSWERED" });
  bad(api.rateCheckReplyAnswerSchema, { ...reply, delivery: "delivered" });
  bad(api.rateCheckReplyAnswerSchema, { ...reply, extra: 1 });
  ok(api.rateCheckReleaseAnswerSchema, { workItemId: "w", sessionId: "s", code: null, outcome: "released", taskState: "CLOSED" });
  bad(api.rateCheckReleaseAnswerSchema, { workItemId: "w", sessionId: "s", code: 7, outcome: "released", taskState: "OPEN" });
  ok(api.rateCheckAgentNameAnswerSchema, { workItemId: "w", sessionId: "s", realtorProspectIds: ["p"], agentName: "Jane Ortiz" });
  bad(api.rateCheckAgentNameAnswerSchema, { workItemId: "w", sessionId: "s", realtorProspectIds: [], agentName: null });
});

test("refusals", () => {
  for (const e of [
    { error: "invalid_field", field: "words", message: "m" },
    { error: "work_item_not_found" },
    { error: "task_closed", taskState: "CLOSED" },
    { error: "idempotency_key_conflict" },
    { error: "internal", requestId: "r" },
  ]) ok(api.rateCheckActionErrorSchema, e);
  bad(api.rateCheckActionErrorSchema, { error: "task_closed" });
  bad(api.rateCheckActionErrorSchema, { error: "nope" });
});

test("N8-273 (R-1118): relloUserId has no length cap (§5a, §7): a 65-character id parses in all three requests; empty is still refused", () => {
  const long = "u".repeat(65);
  ok(api.rateCheckReplyRequestSchema, { relloUserId: long, words: "hi" });
  ok(api.rateCheckReleaseRequestSchema, { relloUserId: long });
  ok(api.rateCheckAgentNameRequestSchema, { relloUserId: long, firstName: "Jane", lastName: "Ortiz" });
  for (const id of ["", "   "]) {
    bad(api.rateCheckReplyRequestSchema, { relloUserId: id, words: "hi" });
    bad(api.rateCheckReleaseRequestSchema, { relloUserId: id });
    bad(api.rateCheckAgentNameRequestSchema, { relloUserId: id, firstName: "Jane", lastName: "Ortiz" });
  }
});
