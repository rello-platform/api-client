/**
 * v2.51.0 (Platform KA prompt 2504, PFP one checkout): the request of Rello's
 * `POST /api/public/checkout`, so a buyer can take a plan, extra signatures and
 * Check Your Rate in ONE checkout. Rello's route validates with this schema; a
 * spoke (PathfinderPro's /checkout) builds its body with it.
 *
 * Auth: `Authorization: Bearer <ApiKey>` holding `public-checkout:write`.
 *
 * `addOns` is optional. Absent or `[]` is today's request exactly: one line
 * (the plan), the same session, the same answers.
 *
 *   - `pfp-extra-signature` is a second line on the checkout's plan
 *     subscription (its price × quantity), where the in-app quantity PATCH keeps
 *     it. 1..{@link PUBLIC_CHECKOUT_ADDON_MAX_QUANTITY}; Rello also refuses more
 *     than the add-on's own `metadata.maxQuantity` when one is set.
 *   - `check-your-rate` is never a Checkout line: it lives on its own
 *     subscription. Rello starts it after the payment, exactly as the in-app
 *     start does. Quantity exactly 1 (one page at signup).
 *   - `refi-radar` (v2.53.0, Platform KA prompt 2663, N-8) is a second line on
 *     the checkout's plan subscription, as the in-app start puts it there.
 *     Quantity exactly {@link PUBLIC_CHECKOUT_REFI_RADAR_QUANTITY} (a feature
 *     toggle). Listed and sold only on a plan whose grants lack it.
 *
 * The request never carries a price: Rello prices every line from its own
 * catalog by the plan's price family and the request's billing cycle.
 *
 * Answers (unchanged shapes): 200 `{ status: "ok", checkoutUrl, sessionId }` or
 * `{ status: "existing_account_detected", … }`; a refusal is `{ error, code? }`
 * with the codes in {@link PUBLIC_CHECKOUT_ADDON_ERROR_CODES} (400 unless the
 * code's own note says 409). None of them has charged anything.
 *
 * Same `idempotencyKey` again: the same body gets the first answer back; a
 * different body is 409 `idempotency_key_reused`.
 */
import { z } from "zod";

export const PUBLIC_CHECKOUT_ADDON_KEYS = ["check-your-rate", "pfp-extra-signature", "refi-radar"] as const;
export type PublicCheckoutAddOnKey = (typeof PUBLIC_CHECKOUT_ADDON_KEYS)[number];

/** The most of one add-on a checkout line can carry, whatever the catalog says. */
export const PUBLIC_CHECKOUT_ADDON_MAX_QUANTITY = 100;

/** Check Your Rate at signup: one page. */
export const PUBLIC_CHECKOUT_CYR_QUANTITY = 1;

/** Refi Radar at checkout (v2.53.0): a feature toggle, one per account. */
export const PUBLIC_CHECKOUT_REFI_RADAR_QUANTITY = 1;

/**
 * Refusals of the add-on lines. None charges anything.
 *   addon_not_offered            400  a key outside PUBLIC_CHECKOUT_ADDON_KEYS, or not an active recurring add-on of the plan's app
 *   addon_included_in_plan       400  Check Your Rate or Refi Radar on a plan whose grants include it
 *   addon_quantity_out_of_range  400  < 1, > 100, > the add-on's metadata.maxQuantity, or Check Your Rate / Refi Radar ≠ 1
 *   addon_price_not_configured   409  no price for the plan's price family at the request's billing cycle
 *   addon_duplicate              400  the same catalogKey twice
 *   idempotency_key_reused       409  the same idempotencyKey with a different body
 *   addon_already_active         409  (v2.53.0) the buyer's existing account already has this add-on (Refi Radar:
 *                                     a comp, or a live item); decided by Rello only, never by this schema
 */
export const PUBLIC_CHECKOUT_ADDON_ERROR_CODES = [
  "addon_not_offered",
  "addon_included_in_plan",
  "addon_quantity_out_of_range",
  "addon_price_not_configured",
  "addon_duplicate",
  "idempotency_key_reused",
  "addon_already_active",
] as const;
export type PublicCheckoutAddOnErrorCode = (typeof PUBLIC_CHECKOUT_ADDON_ERROR_CODES)[number];

/** HTTP status of each refusal code. */
export const PUBLIC_CHECKOUT_ADDON_ERROR_STATUS: Record<PublicCheckoutAddOnErrorCode, 400 | 409> = {
  addon_not_offered: 400,
  addon_included_in_plan: 400,
  addon_quantity_out_of_range: 400,
  addon_price_not_configured: 409,
  addon_duplicate: 400,
  idempotency_key_reused: 409,
  addon_already_active: 409,
};

export interface PublicCheckoutErrorBody {
  error: string;
  code?: PublicCheckoutAddOnErrorCode;
}

export const publicCheckoutAddOnSchema = z
  .object({
    catalogKey: z.enum(PUBLIC_CHECKOUT_ADDON_KEYS),
    quantity: z.number().int().min(1).max(PUBLIC_CHECKOUT_ADDON_MAX_QUANTITY),
  })
  .strict();
export type PublicCheckoutAddOn = z.infer<typeof publicCheckoutAddOnSchema>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BROWSER_BINDING_RE = /^[0-9a-f]{64}$/;

/** The issue param that names an add-on refusal code (set by this schema's own checks). */
const CODE_PARAM = "publicCheckoutCode";

/**
 * The request body. The fields before `addOns` are read exactly as Rello read
 * them before this schema: unknown top-level keys are dropped, a `customer.name`
 * that is not a string is ignored, `metadata` passes through in any shape (Rello
 * enumerates it and passes only short string values on to Stripe, prefixed
 * `caller_`: an array or a string enumerates by index), and `homeownerTier`
 * (a Home Insight sale) is checked by Rello against the plan.
 */
export const publicCheckoutRequestSchema = z
  .object({
    appSlug: z.string(),
    planSlug: z.string().refine((s) => s.trim().length > 0, { message: "planSlug must not be blank" }),
    billingCycle: z.enum(["MONTHLY", "ANNUAL"]),
    customer: z.object({
      email: z.string().refine((s) => s.trim().length > 0 && EMAIL_RE.test(s), { message: "customer.email must be a valid email" }),
      name: z.string().optional().catch(undefined),
    }),
    idempotencyKey: z.string().min(8).max(128),
    browserBinding: z.string().regex(BROWSER_BINDING_RE).optional(),
    // Passed through whatever its shape (never a refusal), exactly as Rello's hand parser read it: Rello takes
    // `metadata ?? {}` and enumerates it, so an object's string values go on as caller_<key>, an array or a string
    // enumerates into caller_<index>, and anything else adds nothing (GD-4000, KA 2543).
    metadata: z.unknown().optional(),
    homeownerTier: z.unknown().optional(),
    addOns: z.array(publicCheckoutAddOnSchema).max(PUBLIC_CHECKOUT_ADDON_KEYS.length).optional(),
  })
  .superRefine((body, ctx) => {
    const seen = new Set<string>();
    (body.addOns ?? []).forEach((line, i) => {
      if (seen.has(line.catalogKey)) {
        ctx.addIssue({
          code: "custom",
          path: ["addOns", i, "catalogKey"],
          message: `${line.catalogKey} is listed twice`,
          params: { [CODE_PARAM]: "addon_duplicate" },
        });
      }
      seen.add(line.catalogKey);
      if (line.catalogKey === "check-your-rate" && line.quantity !== PUBLIC_CHECKOUT_CYR_QUANTITY) {
        ctx.addIssue({
          code: "custom",
          path: ["addOns", i, "quantity"],
          message: `check-your-rate is bought one page at a time at signup (quantity ${PUBLIC_CHECKOUT_CYR_QUANTITY})`,
          params: { [CODE_PARAM]: "addon_quantity_out_of_range" },
        });
      }
      if (line.catalogKey === "refi-radar" && line.quantity !== PUBLIC_CHECKOUT_REFI_RADAR_QUANTITY) {
        ctx.addIssue({
          code: "custom",
          path: ["addOns", i, "quantity"],
          message: `refi-radar is one per account (quantity ${PUBLIC_CHECKOUT_REFI_RADAR_QUANTITY})`,
          params: { [CODE_PARAM]: "addon_quantity_out_of_range" },
        });
      }
    });
  });
export type PublicCheckoutRequest = z.infer<typeof publicCheckoutRequestSchema>;

/**
 * The add-on refusal code of one validation issue, or null when the issue is
 * about a field outside `addOns` (Rello answers those with today's messages).
 * Only codes the schema itself can decide come from here: addon_not_offered,
 * addon_quantity_out_of_range, addon_duplicate. More lines than there are keys
 * is addon_duplicate (some key repeats). Any other issue inside `addOns` (not a
 * list, a missing or extra field) is addon_not_offered.
 */
export function publicCheckoutAddOnIssueCode(issue: {
  code?: string;
  path: ReadonlyArray<PropertyKey>;
  params?: Record<string, unknown>;
}): PublicCheckoutAddOnErrorCode | null {
  if (issue.path[0] !== "addOns") return null;
  const named = issue.params?.[CODE_PARAM];
  if (typeof named === "string" && (PUBLIC_CHECKOUT_ADDON_ERROR_CODES as readonly string[]).includes(named)) {
    return named as PublicCheckoutAddOnErrorCode;
  }
  if (issue.path.length === 1 && issue.code === "too_big") return "addon_duplicate";
  if (issue.path.length === 3 && issue.path[2] === "quantity") return "addon_quantity_out_of_range";
  return "addon_not_offered";
}

/**
 * One add-on on one plan of `GET /api/public/pricing` (v2.51.0): what that
 * plan's buyer would pay per unit, at the plan's add-on price family. Cents are
 * null when no price is configured for that interval (unknown, never $0).
 * `maxQuantity` is the add-on's own `metadata.maxQuantity`, null when unset
 * (the checkout then allows up to {@link PUBLIC_CHECKOUT_ADDON_MAX_QUANTITY}).
 * Check Your Rate and Refi Radar are each listed only on a plan that does not include them.
 */
export const publicCheckoutPricingAddOnSchema = z.object({
  catalogKey: z.enum(PUBLIC_CHECKOUT_ADDON_KEYS),
  name: z.string(),
  monthlyPriceCents: z.number().int().nonnegative().nullable(),
  yearlyPriceCents: z.number().int().nonnegative().nullable(),
  maxQuantity: z.number().int().nonnegative().nullable(),
});
export type PublicCheckoutPricingAddOn = z.infer<typeof publicCheckoutPricingAddOnSchema>;
