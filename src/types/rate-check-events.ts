/**
 * Rate Check by Text → PFP (S-35 + S-37): the two events Rello sends PathfinderPro about a real
 * estate agent's RATE CHECK text and the officer's monthly count. One contract for Rello's sender
 * and PFP's receiver.
 *
 * Source: RATE-CHECK-EVENTS-CONTRACT-261203.md v1 (NURTURE KA 1391, ruling R-1103), built by
 * Nurture Agent 1 (unit 1392). Field names, types, lanes and nullability are the contract's; this
 * file is the authority once released.
 *
 * Transport: Rello's billing outbox (HMAC-SHA256 over the raw body, `RELLO_WEBHOOK_SIGNING_SECRET`),
 * targetAppSlug "pathfinder-pro", the same envelope as billing.setup_charge_changed. The tenant is
 * the envelope's; `data.tenantId` always equals it. Envelope occurredAt = data.occurredAt.
 *
 * Two lanes, each ordered by `rev` (apply a snapshot only when its rev is strictly greater than the
 * one held for that lane):
 *   rate_check.changed        lane (tenantId, sessionId): one full snapshot of one rate check
 *   rate_check.usage_changed  lane (tenantId, relloUserId): the officer's count for one month
 *
 * Every key in `data` is always present; `null` is sent where the contract allows it, never an
 * absent key. Unknown keys are refused at every level (strict). Beyond the tables, the schemas check
 * only what the contract's §7 names (R-1109, R-1111): E.164 phones, non-empty ids, nothing negative, rev ≥ 1,
 * month YYYY-MM, thread ≤ 30, uuid, ISO times, and the envelope's tenant equal to data's. No upper
 * limits: a receiver that refuses a real event loses that rate check.
 *
 * Module-level helpers carry a `rateCheckEvt` prefix so tsup renames nothing else in the bundle.
 */
import { z } from "zod";

/** §7: every id is a non-empty string, no other limit. */
const rateCheckEvtId = z.string().min(1);
const rateCheckEvtTime = z.iso.datetime({ offset: true });
/** E.164, as Rello stores both numbers of a rate check. */
const rateCheckEvtPhone = z.string().regex(/^\+[1-9]\d{7,14}$/);
/** A calendar month, `YYYY-MM`. Rello computes it; PFP never recomputes it. */
export const rateCheckMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
/** Strictly increasing per lane, never reset, never repeated. */
const rateCheckEvtRev = z.number().int().min(1);
const rateCheckEvtCount = z.number().int().min(0);

// ═══ rate_check.changed ═════════════════════════════════════════════════════

/** Rello's task state. Chip: OPEN, ACKNOWLEDGED, WAITING_ON_AGENT → New; ANSWERED → Answered; CLOSED → Closed. */
export const rateCheckTaskState = z.enum(["OPEN", "ACKNOWLEDGED", "WAITING_ON_AGENT", "ANSWERED", "CLOSED"]);
export type RateCheckTaskState = z.infer<typeof rateCheckTaskState>;

/** The conversation's state; display only. */
export const rateCheckSessionState = z.enum(["AWAITING_INPUTS", "HANDED_OFF", "CLOSED", "TRIAGE"]);
export type RateCheckSessionState = z.infer<typeof rateCheckSessionState>;

/** Why the rate check reached the officer. */
export const rateCheckReason = z.enum(["complete_request", "review", "clarification_fallback"]);
export type RateCheckReason = z.infer<typeof rateCheckReason>;

/** Home Scout's pricing answer. "priced" means a quote link went back. */
export const rateCheckPricingOutcome = z.enum(["priced", "unpriced", "stale", "no_lender", "not_licensed", "unknown"]);
export type RateCheckPricingOutcome = z.infer<typeof rateCheckPricingOutcome>;

export const rateCheckOccupancy = z.enum(["primary", "second_home", "investment"]);
export type RateCheckOccupancy = z.infer<typeof rateCheckOccupancy>;

export const rateCheckProperty = z.enum(["single_family", "condo", "townhome", "manufactured", "multi_unit"]);
export type RateCheckProperty = z.infer<typeof rateCheckProperty>;

/**
 * The facts as Rello read them; each null when the agent didn't give it. `assumed` / `derived` name
 * the facts that were not stated (e.g. ["occupancy"]). Rello stores no loan type, so there is none.
 */
export const rateCheckScenario = z.strictObject({
  priceDollars: z.number().int().min(0).nullable(),
  loanDollars: z.number().int().min(0).nullable(),
  downDollars: z.number().int().min(0).nullable(),
  downPercent: z.number().min(0).nullable(),
  ltvPercent: z.number().min(0).nullable(),
  creditScore: z.number().int().min(0).nullable(),
  creditReported: z.string().nullable(),
  zip: z.string().nullable(),
  occupancy: rateCheckOccupancy.nullable(),
  property: rateCheckProperty.nullable(),
  termYears: z.number().int().min(0).nullable(),
  assumed: z.array(z.string()),
  derived: z.array(z.string()),
});
export type RateCheckScenario = z.infer<typeof rateCheckScenario>;

/**
 * One text of the thread. agent_text = the agent's texts in; agent_reply = what Rello texted the
 * agent; mlo_alert = the alert to the officer's cell; mlo_relay = the officer's words relayed to the
 * agent; mlo_note = a note to the officer.
 */
export const rateCheckThreadKind = z.enum(["agent_text", "agent_reply", "mlo_alert", "mlo_relay", "mlo_note"]);
export type RateCheckThreadKind = z.infer<typeof rateCheckThreadKind>;

export const rateCheckThreadItem = z.strictObject({
  direction: z.enum(["in", "out"]),
  kind: rateCheckThreadKind,
  body: z.string(),
  at: rateCheckEvtTime,
});
export type RateCheckThreadItem = z.infer<typeof rateCheckThreadItem>;

/** The most texts a snapshot carries: the last 30, oldest first. */
export const RATE_CHECK_THREAD_MAX = 30;

/** rate_check.changed `data`: one full snapshot of one rate check (lane tenantId + sessionId). */
export const rateCheckSnapshot = z.strictObject({
  tenantId: rateCheckEvtId,
  /** Rello ProfessionalRateSession.id; PFP's key with the tenant. */
  sessionId: rateCheckEvtId,
  /** Rello ProfessionalWorkItem.id; the id the M-2 action routes take. */
  workItemId: rateCheckEvtId,
  /** Shows as `R<code>`; null only on a task from before codes existed. */
  code: z.number().int().min(0).nullable(),
  /** The officer's Rello User id (the task's owner). */
  relloUserId: rateCheckEvtId,
  /** The officer's Rello Agent id; null only when Rello can't resolve one. */
  relloAgentId: rateCheckEvtId.nullable(),
  receivingNumber: rateCheckEvtPhone,
  agentNumber: rateCheckEvtPhone,
  /** Exactly one Rello RealtorProspect in this tenant matches the number; else null (PFP shows the phone). */
  agentName: z.string().nullable(),
  taskState: rateCheckTaskState,
  sessionState: rateCheckSessionState,
  reason: rateCheckReason,
  agentQuestion: z.string(),
  scenario: rateCheckScenario.nullable(),
  /** null = not priced yet. */
  pricingOutcome: rateCheckPricingOutcome.nullable(),
  quoteUrl: z.string().nullable(),
  /** Percent. Null until Home Scout returns it (M-2). */
  rate: z.number().min(0).nullable(),
  /** Percent. Null until Home Scout returns it (M-2). */
  apr: z.number().min(0).nullable(),
  thread: z.array(rateCheckThreadItem).max(RATE_CHECK_THREAD_MAX),
  handedOffAt: rateCheckEvtTime,
  answeredAt: rateCheckEvtTime.nullable(),
  closedAt: rateCheckEvtTime.nullable(),
  receivedAt: rateCheckEvtTime,
  /** The usage month this rate check counts in (§2). One rate check counts once, in one month, forever. */
  countedMonth: rateCheckMonth,
  rev: rateCheckEvtRev,
  /** Display only; order by `rev`. */
  occurredAt: rateCheckEvtTime,
});
export type RateCheckSnapshot = z.infer<typeof rateCheckSnapshot>;

/**
 * §7: an event naming two tenants is refused. The tenant is the signed envelope's; `data.tenantId` must equal it. Applied
 * to both envelopes.
 */
function rateCheckEvtSameTenant(event: { tenantId: string; data: { tenantId: string } }, ctx: z.RefinementCtx): void {
  if (event.tenantId !== event.data.tenantId) {
    ctx.addIssue({
      code: "custom",
      path: ["data", "tenantId"],
      message: "envelope tenantId and data.tenantId differ: the event names two tenants",
    });
  }
}

export const rateCheckChangedEvent = z
  .strictObject({
    id: z.uuid(),
    type: z.literal("rate_check.changed"),
    tenantId: rateCheckEvtId,
    occurredAt: rateCheckEvtTime,
    data: rateCheckSnapshot,
  })
  .superRefine(rateCheckEvtSameTenant);
export type RateCheckChangedEvent = z.infer<typeof rateCheckChangedEvent>;

// ═══ rate_check.usage_changed ═══════════════════════════════════════════════

/**
 * scheduled: the month is still open; billed after it closes. pending: in flight. paid. payment_needed:
 * the card was declined (texts and replies never stop). manual: Rello can't charge automatically
 * (`message` says why). unknown: Stripe's outcome isn't known yet.
 */
export const rateCheckChargeStatus = z.enum(["scheduled", "pending", "paid", "payment_needed", "manual", "unknown"]);
export type RateCheckChargeStatus = z.infer<typeof rateCheckChargeStatus>;

export const rateCheckUsageCharge = z.strictObject({
  status: rateCheckChargeStatus,
  extraCount: rateCheckEvtCount,
  amountCents: rateCheckEvtCount,
  message: z.string().nullable(),
  chargedAt: rateCheckEvtTime.nullable(),
});
export type RateCheckUsageCharge = z.infer<typeof rateCheckUsageCharge>;

/** rate_check.usage_changed `data`: the officer's count for one month (lane tenantId + relloUserId). */
export const rateCheckUsageSnapshot = z.strictObject({
  tenantId: rateCheckEvtId,
  relloUserId: rateCheckEvtId,
  relloAgentId: rateCheckEvtId.nullable(),
  month: rateCheckMonth,
  count: rateCheckEvtCount,
  /** 100 today. Sent so PFP never hardcodes it. */
  freeAllowance: rateCheckEvtCount,
  /** max(0, count − freeAllowance). */
  extraCount: rateCheckEvtCount,
  /** The live Platform Admin fee row `rate-check-text-overage`; null when it is missing or inactive. */
  overagePriceCents: rateCheckEvtCount.nullable(),
  /** "usd" (the sender's duty, §7; not checked here, an empty string included). */
  currency: z.string(),
  /** null until the month closes with extras. */
  charge: rateCheckUsageCharge.nullable(),
  rev: rateCheckEvtRev,
  /** Display only; order by `rev`. */
  occurredAt: rateCheckEvtTime,
});
export type RateCheckUsageSnapshot = z.infer<typeof rateCheckUsageSnapshot>;

export const rateCheckUsageChangedEvent = z
  .strictObject({
    id: z.uuid(),
    type: z.literal("rate_check.usage_changed"),
    tenantId: rateCheckEvtId,
    occurredAt: rateCheckEvtTime,
    data: rateCheckUsageSnapshot,
  })
  .superRefine(rateCheckEvtSameTenant);
export type RateCheckUsageChangedEvent = z.infer<typeof rateCheckUsageChangedEvent>;
