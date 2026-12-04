/**
 * Shared provisioning payload types for Rello ↔ spoke app communication.
 *
 * These schemas define the EXACT shapes that flow across the HTTP boundary
 * when Rello provisions tenants/agents into spoke apps. Both the Rello
 * sender and spoke receivers should validate against these schemas.
 *
 * PROVISIONING-AUDIT-2026-04-08: This file was created to close the
 * "type lies across HTTP boundaries" root-cause finding (Stage 7 #5).
 * Prior to this, each spoke had its own type definitions that had drifted
 * from what Rello actually sends, causing 8+ CRITICALs across 3 spokes.
 *
 * Schema updates MUST be coordinated: changing a field here requires
 * updating the Rello sender AND rebuilding every spoke that imports it.
 * CI will catch mismatches at build time.
 */

import { z } from "zod";
import { HUB_DOMAINS } from "@rello-platform/slugs";
import { planTrialStateSchema } from "./plan-trial.js";

// ---------------------------------------------------------------------------
// Agent shape (shared between tenant-enable and agent-provision payloads)
// ---------------------------------------------------------------------------

/**
 * Agent fields sent by Rello in provisioning payloads.
 *
 * This is the CANONICAL shape. Spoke receivers must NOT assume fields
 * beyond what's listed here (e.g., HH's old `name` field or `territories`
 * were never sent by Rello — they were type lies).
 */
export const provisionedAgentSchema = z.object({
  relloAgentId: z.string(),
  email: z.string().email(),
  firstName: z.string(),
  lastName: z.string(),
  slug: z.string(),
  role: z.string(), // "MLO" | "BROKER" | "AGENT" — kept as string for forward-compat
  // Rello omits an empty phone on the enable push (PFP Gateway A-195); other
  // senders still send null. Accept all three.
  phone: z.string().nullable().optional(),

  // Optional profile fields — present when the agent has filled them in
  photoUrl: z.string().optional(),
  bio: z.string().optional(),
  title: z.string().optional(),
  tagline: z.string().optional(),
  brokerageName: z.string().optional(),
  brokerageLogoUrl: z.string().optional(),
  brokerageLicenseNumber: z.string().optional(),
  licenseNumber: z.string().optional(),
  licenseState: z.string().optional(),
  nmlsNumber: z.string().optional(),
  websiteUrl: z.string().optional(),
  applicationUrl: z.string().optional(),
  social: z.unknown().optional(),

  // Tenant-owner MLO info — applied to ALL agents in the tenant-enable payload.
  // For solo MLOs this is the agent's own NMLS; for brokerages it's the owner's.
  mloName: z.string().optional(),
  mloNmls: z.string().optional(),

  // PTA-013 F-06: Milo profile + wizard answers per agent in tenant-enable payloads.
  // Present when agent has completed the Rello Start Wizard. Only sent in
  // tenant-enable (bulk) — per-agent provision carries these at the top level.
  agentProfile: z.lazy(() => agentProfileSchema).optional(),
  wizardAnswers: z.array(z.lazy(() => wizardAnswerSchema)).optional(),

  // PFP Gateway G-6a-pre (spec §G-8 (a) [B8, K-178]; KA prompts 1105/1106).
  // Optional: absent means the sender did not say, never false.
  // hasLinkedUser — the Rello Agent has a linked User (Agent.userId set).
  //   Home Scout's page editor uses it to say a loan officer needs a Rello
  //   login before their page can own leads. A setup message, never a hold.
  hasLinkedUser: z.boolean().optional(),
  // isTenantOwner — the agent's linked User holds an owner role. PathfinderPro
  //   uses it to pick the account's shared rate source at write time.
  isTenantOwner: z.boolean().optional(),
  // PFP Gateway X2a (spec rev 10.30 §6 [D30]; KA prompts 1153/1155).
  // loginless — a D30 extra-signature loan officer: a Rello Agent that never has
  //   a login (Agent.loginless, CHECK-guarded to userId NULL). Rello always sends
  //   it, true or false; absent (an older Rello) is UNKNOWN, never "has a login".
  loginless: z.boolean().optional(),
});

export type ProvisionedAgent = z.infer<typeof provisionedAgentSchema>;

// ---------------------------------------------------------------------------
// Tenant enable payload
// ---------------------------------------------------------------------------

export const tenantEnablePayloadSchema = z.object({
  action: z.literal("enable"),
  relloTenantId: z.string(),
  tenant: z.object({
    name: z.string(),
    slug: z.string(),
    // Omitted on Rello's enable push when the tenant has no logo (A-195).
    logoUrl: z.string().nullable().optional(),
    primaryColor: z.string().nullable(),
    physicalAddress: z.string().nullable(),
    applicationUrl: z.string().nullable(),
    type: z.string(), // Rello TenantType enum
    plan: z.string(), // Rello Plan enum
    // PFP Gateway §4.2 (G-2): "pfp-gateway" for a tenant created by a PFP
    // gateway checkout; null for every other tenant. Sticky once set.
    billingOrigin: z.string().nullable().optional(),
    // Home Insight HI-21 (spec RELLO-HOME-INSIGHT §9, X-34, L-2): the account's
    // hub domain, Rello `Tenant.hubDomain`, one of HUB_DOMAINS from
    // @rello-platform/slugs. Set once at Home Insight sign-up and never
    // cleared. Absent = an older Rello (unknown, never a default domain); a
    // value outside HUB_DOMAINS is refused. Before v2.49.0 this plain z.object
    // stripped the key, so it never left Rello.
    hubDomain: z.enum(HUB_DOMAINS).optional(),
  }),
  agents: z.array(provisionedAgentSchema),
  // PFP Gateway §4.2 (G-2): the tenant's plan grants, from Rello's
  // TenantPlanGrantState. null when the tenant has no grant state. A receiver
  // applies it only when `rev` is newer than the one it holds.
  planGrants: z.lazy(() => tenantPlanGrantsSchema).nullable().optional(),
  // PFP Gateway §4.2 / §4.3 [A-14] (G-2): the effective Check Your Rate record,
  // the same fields as `billing.addon_changed`. null when the tenant never
  // held it. A receiver applies it only when strictly newer (seq, else occurredAt).
  cyr: z.lazy(() => tenantCyrStateSchema).nullable().optional(),
  // PFP Gateway G-EXTRAS (PKG-2): every add-on state record the tenant holds
  // (Check Your Rate, Refi Radar, ...), one per featureSlug, same shape as `cyr`.
  // Absent = an older Rello (unknown, never "no add-ons"); none held = [].
  addOns: z.array(z.lazy(() => tenantCyrStateSchema)).optional(),
  // HH-specific: initial credit grant for new tenants. Optional — only
  // sent when the spoke app has a credit system (currently only HH).
  // Spokes without credits ignore this field.
  creditAllocation: z.object({
    initialBalance: z.number().optional(),
    poolSize: z.number().nullable().optional(),
  }).optional(),
});

export type TenantEnablePayload = z.infer<typeof tenantEnablePayloadSchema>;

/**
 * PFP Gateway §4.2 — a tenant's plan grants. `grants` holds feature slugs
 * (`FEATURE_SLUGS` in @rello-platform/slugs); kept as plain strings here so a
 * receiver on an older slugs release still parses a newer feature.
 */
export const tenantPlanGrantsSchema = z.object({
  /** Strictly increasing per tenant; Rello's TenantPlanGrantState.rev. */
  rev: z.number().int().nonnegative(),
  grants: z.array(z.string()),
  // Null for a tenant with no plan (a cancelled tenant: grants [] and planSlug
  // null; KA ruling G-15). Still a required key.
  planSlug: z.string().nullable(),
  // KA amendment 1109. plan_change = this grant set replaces another because of
  // a plan switch; absent = any other change. A plain string, never an enum, so
  // a later cause value never makes an older receiver refuse the push.
  cause: z.string().optional(),
  // PFP Gateway G-10R-2t-A (v2.43.0): the tenant's Full PFP plan trial. null = no trial;
  // ABSENT = an older Rello that does not say (unknown). Never defaulted to null.
  trial: planTrialStateSchema.nullable().optional(),
  // UPGRADE-TO-RELLO (v2.45.0, ./plan-class.ts): "rello" | "app" today. A plain string like `cause`, so a
  // later class never refuses the push; compare with isPlanClass(). ABSENT = an older Rello (today's meaning).
  planClass: z.string().min(1).optional(),
});

export type TenantPlanGrants = z.infer<typeof tenantPlanGrantsSchema>;

/**
 * PFP Gateway §4.3 rule 3 — the effective Check Your Rate record: the eight
 * named fields of `billing.addon_changed`. Non-strict on purpose (GD-1582): the
 * event's other keys (previousStatus, addOnId, tenantAddOnId) are accepted and
 * dropped. `cause` is kept (KA amendment 1109): plan_change = this record
 * changed because of a plan switch; absent = any other change.
 */
export const tenantCyrStateSchema = z.object({
  /** The feature this record is for (a `FEATURE_SLUGS` value, e.g. "check-your-rate"); a plain string so an older slugs release still parses. */
  featureSlug: z.string().min(1),
  status: z.enum(["ACTIVE", "TRIALING", "PAST_DUE", "CANCELED"]),
  quantity: z.number().int().nonnegative(),
  trialEndsAt: z.string().nullable(),
  canceledAt: z.string().nullable(),
  /** ISO with milliseconds. */
  occurredAt: z.string(),
  /** Strictly increasing integer per (tenant, feature). */
  seq: z.number().int().nonnegative(),
  /** Display only; never used to decide serving. */
  source: z.enum(["addon", "plan", "both"]),
  /** plan_change = changed because of a plan switch; absent = any other change. A plain string, never an enum. */
  cause: z.string().optional(),
  /**
   * v2.56.0 (CYR-alone Unit B R5, Platform KA 2835/2852): whose trial the record shows. "addon" = the Check Your Rate
   * add-on's own trial, "plan" = the plan's trial, null = no trial (Rello sends null unless status is TRIALING).
   * ABSENT = an older Rello that does not send it: unknown, never defaulted to null.
   */
  trialSource: z.enum(["addon", "plan"]).nullable().optional(),
  /**
   * v2.57.0 (S-41 plan-trial reminder, Platform KA 2888, PFP Gateway ask 2026-12-04 18:55Z): what the buyer was shown
   * and accepted at checkout for the PLAN's free trial. Sent together, only while `trialSource` is "plan", and only
   * when Rello's checkout record of that enrollment holds them: all three present or all three absent. The reminder
   * states "[price] plus applicable tax per [interval]" from them.
   *   interval    = the billing interval the buyer picked: "month" | "year".
   *   amountCents = the price shown for that interval, minor units, an integer above zero.
   *   currency    = lowercase ISO 4217 ("usd" today); a plain string, so a later currency never refuses the record.
   * ABSENT = an older Rello, or a plan trial whose checkout record does not hold them: unknown, never defaulted. The
   * figures are the ones recorded at enrollment, so a later change to the plan's price does not change them.
   */
  interval: z.enum(["month", "year"]).optional(),
  amountCents: z.number().int().positive().optional(),
  currency: z.string().min(1).optional(),
});

export type TenantCyrState = z.infer<typeof tenantCyrStateSchema>;

// ---------------------------------------------------------------------------
// Tenant disable payload
// ---------------------------------------------------------------------------

export const tenantDisablePayloadSchema = z.object({
  action: z.literal("disable"),
  relloTenantId: z.string(),
  reason: z.string().optional(),
});

export type TenantDisablePayload = z.infer<typeof tenantDisablePayloadSchema>;

// ---------------------------------------------------------------------------
// Combined tenant provisioning payload (discriminated union on `action`)
// ---------------------------------------------------------------------------

export const tenantProvisioningPayloadSchema = z.discriminatedUnion("action", [
  tenantEnablePayloadSchema,
  tenantDisablePayloadSchema,
]);

export type TenantProvisioningPayload = z.infer<typeof tenantProvisioningPayloadSchema>;

// ---------------------------------------------------------------------------
// Agent provisioning payload (per-agent sync via agent-provision-sync task)
// ---------------------------------------------------------------------------

export const agentProfileSchema = z.object({
  specialtySentence: z.string().optional(),
  experienceStatement: z.string().optional(),
  typicalClient: z.unknown().optional(),
  areasServed: z.unknown().optional(),
  designations: z.unknown().optional(),
  emailTone: z.string().optional(),
  soloOrTeam: z.string().optional(),
  preferredContactMethod: z.string().optional(),
  calendarLink: z.string().optional(),
  aboutMeFacts: z.unknown().optional(),
  avoidTopics: z.unknown().optional(),
  emphasizeTopics: z.unknown().optional(),
  sensitiveTopics: z.unknown().optional(),
  introductionDraft: z.string().optional(),
  signoffStyle: z.string().optional(),
  successStorySeeds: z.unknown().optional(),
  sendFrequency: z.string().optional(),
  newsletterTemplateId: z.string().optional(),
  brandColors: z.unknown().optional(),
  leadSourceContext: z.unknown().optional(),
});

export const wizardAnswerSchema = z.object({
  questionId: z.string(),
  question: z.string(),
  answer: z.unknown(),
});

export const agentProvisionPayloadSchema = z.object({
  action: z.enum(["add", "update", "remove"]),
  relloTenantId: z.string(),
  agent: provisionedAgentSchema,
  agentProfile: agentProfileSchema.optional(),
  wizardAnswers: z.array(wizardAnswerSchema).optional(),
  // PTA-013 F-05: Tenant physical address sent alongside per-agent sync.
  // CAN-SPAM compliance — spokes persist this on their local Tenant model.
  physicalAddress: z.unknown().nullable().optional(),
});

export type AgentProvisionPayload = z.infer<typeof agentProvisionPayloadSchema>;

// ---------------------------------------------------------------------------
// Validation helpers — for use at the spoke receiver boundary
// ---------------------------------------------------------------------------

/**
 * Parse and validate an incoming tenant provisioning request body.
 * Returns the typed payload on success, or an error message on failure.
 *
 * Usage in a spoke receiver:
 * ```ts
 * const result = parseTenantPayload(await req.json());
 * if (!result.success) return badRequestResponse(result.error);
 * const payload = result.data;
 * ```
 */
export function parseTenantPayload(body: unknown):
  | { success: true; data: TenantProvisioningPayload }
  | { success: false; error: string } {
  const result = tenantProvisioningPayloadSchema.safeParse(body);
  if (result.success) {
    return { success: true, data: result.data };
  }
  const issues = result.error.issues
    .map((i) => `${i.path.join(".")}: ${i.message}`)
    .join("; ");
  return { success: false, error: `Payload validation failed: ${issues}` };
}

/**
 * Parse and validate an incoming agent provisioning request body.
 */
export function parseAgentPayload(body: unknown):
  | { success: true; data: AgentProvisionPayload }
  | { success: false; error: string } {
  const result = agentProvisionPayloadSchema.safeParse(body);
  if (result.success) {
    return { success: true, data: result.data };
  }
  const issues = result.error.issues
    .map((i) => `${i.path.join(".")}: ${i.message}`)
    .join("; ");
  return { success: false, error: `Payload validation failed: ${issues}` };
}
