/**
 * Rate Check by Text M-2 handle actions (Nurture KA prompts 1394 + 1398, ruling R-1107): what PathfinderPro's
 * rate-check detail dialog asks Rello to do. One contract for Rello's routes and PathfinderPro's caller.
 * Contract: RATE-CHECK-EVENTS-CONTRACT-261203.md §5a (FINAL).
 *
 *   POST /api/v1/rate-checks/:workItemId/reply        permission rate-check:reply
 *   POST /api/v1/rate-checks/:workItemId/release      permission rate-check:release
 *   POST /api/v1/rate-checks/:workItemId/agent-name   permission rate-check:save-agent-name
 *
 * (The three slugs: @rello-platform/permissions v0.74.0.) `:workItemId` is `rate_check.changed`'s `workItemId`.
 *
 * Auth: `Authorization: Bearer <ApiKey>` (Rello's ApiKey table, appSource pathfinder-pro, targetApp RELLO). The tenant
 * is the key's own, or `X-Tenant-Id` for a tenant-null key (PFP's TenantApp enabled); never a body. `relloUserId` is
 * the acting officer's Rello User id (`rate_check.changed`'s `relloUserId`): they must be a user of that tenant and
 * own the work item, else 404 `work_item_not_found` (the same for another tenant's, another officer's and an unknown
 * work item).
 *
 * A click does what the officer's text does (the relay, "R7 RELEASE"), and PFP learns the result from the next
 * `rate_check.changed`, never by polling these routes. A click never texts the officer's own cell.
 *
 * IDEMPOTENCY (reply, release): header `X-Idempotency-Key`, 8–128 characters, one per click. A repeat answers what
 * the first did (header `Idempotent-Replayed: true`) and sends nothing new; the same key for another request is 422
 * `idempotency_key_conflict`. A reply's `delivery` and `taskState` are read when the answer is built, so a repeat
 * can show a later delivery state than the first answer did (pending → sent), never a different action.
 *
 * ANSWERS:
 *   reply       200 RateCheckReplyAnswer
 *   release     200 RateCheckReleaseAnswer
 *   agent-name  201 created / 200 updated RateCheckAgentNameAnswer
 *   400 { error: "invalid_field", field, message }   a bad body, an unknown key, a bad X-Idempotency-Key; on reply,
 *                                                   words that are only "RELEASE" (field "words": use release)
 *   401 / 403 / 429 as every Rello v1 route
 *   404 { error: "work_item_not_found" }
 *   409 { error: "task_closed", taskState: "CLOSED" }   reply or release on a closed task; nothing written or sent
 *   422 { error: "idempotency_key_conflict" }
 *   500 { error: "internal", requestId }
 * A network failure or a 5xx is not "not sent": retry with the SAME idempotency key.
 */
import { z } from "zod";

export const RATE_CHECK_ACTION_IDEMPOTENCY_HEADER = "X-Idempotency-Key";
export const RATE_CHECK_ACTION_REPLAYED_HEADER = "Idempotent-Replayed";
/** Twilio's limit on one message: no texted relay can be longer, so neither can a click's. */
export const RATE_CHECK_REPLY_WORDS_MAX = 1600;
export const RATE_CHECK_AGENT_NAME_MAX = 100;

/** One click's idempotency key, trimmed, 8–128 characters. */
export const rateCheckActionIdempotencyKeySchema = z.string().trim().min(8).max(128);

const relloUserId = z.string().trim().min(1).max(64);
const name = z.string().trim().min(1).max(RATE_CHECK_AGENT_NAME_MAX);

/** POST …/reply body (strict). `words` go to the agent verbatim; Rello refuses words that are only "RELEASE". */
export const rateCheckReplyRequestSchema = z
  .object({ relloUserId, words: z.string().trim().min(1).max(RATE_CHECK_REPLY_WORDS_MAX) })
  .strict();
export type RateCheckReplyRequest = z.infer<typeof rateCheckReplyRequestSchema>;

/** POST …/release body (strict). */
export const rateCheckReleaseRequestSchema = z.object({ relloUserId }).strict();
export type RateCheckReleaseRequest = z.infer<typeof rateCheckReleaseRequestSchema>;

/** POST …/agent-name body (strict). No idempotency key: the same name twice writes the same values. */
export const rateCheckAgentNameRequestSchema = z.object({ relloUserId, firstName: name, lastName: name }).strict();
export type RateCheckAgentNameRequest = z.infer<typeof rateCheckAgentNameRequestSchema>;

export const rateCheckTaskStateSchema = z.enum(["OPEN", "ACKNOWLEDGED", "WAITING_ON_AGENT", "ANSWERED", "CLOSED"]);
/** sent; pending = owed, Rello keeps trying; unknown = the provider's answer isn't known yet, Rello reads Twilio's record before any retry; refused = it will never send. */
export const rateCheckDeliverySchema = z.enum(["sent", "pending", "refused", "unknown"]);
export const rateCheckDeliveryReasonSchema = z.enum(["realtor_opted_out", "number_not_officers"]).nullable();

/** reply 200. */
export const rateCheckReplyAnswerSchema = z
  .object({
    workItemId: z.string(),
    sessionId: z.string(),
    code: z.number().int().nullable(),
    outcome: z.literal("relayed"),
    delivery: rateCheckDeliverySchema,
    deliveryReason: rateCheckDeliveryReasonSchema,
    taskState: rateCheckTaskStateSchema,
  })
  .strict();
export type RateCheckReplyAnswer = z.infer<typeof rateCheckReplyAnswerSchema>;

/** release 200. */
export const rateCheckReleaseAnswerSchema = z
  .object({
    workItemId: z.string(),
    sessionId: z.string(),
    code: z.number().int().nullable(),
    outcome: z.literal("released"),
    taskState: z.literal("CLOSED"),
  })
  .strict();
export type RateCheckReleaseAnswer = z.infer<typeof rateCheckReleaseAnswerSchema>;

/** agent-name 201/200. `agentName` is what the next `rate_check.changed` carries for this session. */
export const rateCheckAgentNameAnswerSchema = z
  .object({
    workItemId: z.string(),
    sessionId: z.string(),
    realtorProspectIds: z.array(z.string()).min(1),
    agentName: z.string().nullable(),
  })
  .strict();
export type RateCheckAgentNameAnswer = z.infer<typeof rateCheckAgentNameAnswerSchema>;

/** Every refusal body these routes write themselves (the 401/403/429 keep the client's existing shapes). */
export const rateCheckActionErrorSchema = z.union([
  z.object({ error: z.literal("invalid_field"), field: z.string(), message: z.string() }).strict(),
  z.object({ error: z.literal("work_item_not_found") }).strict(),
  z.object({ error: z.literal("task_closed"), taskState: z.literal("CLOSED") }).strict(),
  z.object({ error: z.literal("idempotency_key_conflict") }).strict(),
  z.object({ error: z.literal("internal"), requestId: z.string() }).strict(),
]);
export type RateCheckActionError = z.infer<typeof rateCheckActionErrorSchema>;
