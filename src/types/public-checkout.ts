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
 * code's own note says 409) or, for a demo code, in
 * {@link PUBLIC_CHECKOUT_DEMO_CODE_ERROR_CODES}. {@link PublicCheckoutAnyErrorBody} reads
 * both. None of them has charged anything.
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
 *   officer_count_not_offered    400  (Platform KA 2914) `officerCount` sent on a plan where the company does not pay
 *                                     each officer's texting setup; decided by Rello only (the plan's grants)
 *   officer_count_out_of_range   400  (Platform KA 2914) `officerCount` above the plan's included logins plus its
 *                                     extra-login add-on's maxQuantity (capped at 100); decided by Rello only. Below 1
 *                                     or not a whole number is refused by this schema as a field issue on
 *                                     `officerCount`, which {@link publicCheckoutAddOnIssueCode} leaves to Rello (null)
 * Rello sends the two officer_count_* codes only to a request that carried `officerCount`.
 */
export const PUBLIC_CHECKOUT_ADDON_ERROR_CODES = [
  "addon_not_offered",
  "addon_included_in_plan",
  "addon_quantity_out_of_range",
  "addon_price_not_configured",
  "addon_duplicate",
  "idempotency_key_reused",
  "addon_already_active",
  "officer_count_not_offered",
  "officer_count_out_of_range",
] as const;
export type PublicCheckoutAddOnErrorCode = (typeof PUBLIC_CHECKOUT_ADDON_ERROR_CODES)[number];

const ADDON_ERROR_STATUS = {
  addon_not_offered: 400,
  addon_included_in_plan: 400,
  addon_quantity_out_of_range: 400,
  addon_price_not_configured: 409,
  addon_duplicate: 400,
  idempotency_key_reused: 409,
  addon_already_active: 409,
  officer_count_not_offered: 400,
  officer_count_out_of_range: 400,
} as const satisfies Record<PublicCheckoutAddOnErrorCode, 400 | 409>;
/** HTTP status of each refusal code. Typed `400 | 409` for every code, as v2.64.0 published it. */
export const PUBLIC_CHECKOUT_ADDON_ERROR_STATUS: Record<PublicCheckoutAddOnErrorCode, 400 | 409> = { ...ADDON_ERROR_STATUS };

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
 * v2.65.0 (Platform KA 5229): the demo code a buyer typed, `demoCode` beside the plan (Rello #3350). Rello's own rule
 * (src/lib/billing/demo-codes/rules.ts `normalizeDemoCode`): trimmed and in capitals, 3 to 40 letters, numbers and
 * hyphens, starting and ending with a letter or number. Rello stores and looks it up in capitals; a code here is only
 * trimmed, so what Rello reads is what the buyer typed.
 */
export const PUBLIC_CHECKOUT_DEMO_CODE_MIN = 3;
export const PUBLIC_CHECKOUT_DEMO_CODE_MAX = 40;
const DEMO_CODE_SHAPE = /^[A-Z0-9][A-Z0-9-]{1,38}[A-Z0-9]$/;
const DEMO_CODE_WORDS = `demoCode: a code is ${PUBLIC_CHECKOUT_DEMO_CODE_MIN} to ${PUBLIC_CHECKOUT_DEMO_CODE_MAX} letters, numbers and hyphens, and starts and ends with a letter or number`;
/**
 * Every refusal Rello gives a demo code (rules.ts `DemoCodeRefusalCode` on #3350): `{ error, code }`, 400, or 503 when
 * the code couldn't be read. Nothing is charged, and the sale can always go on without the code.
 *   demo_code_invalid        a code nobody made, or one that can't be one; this schema refuses the second kind too
 *                            ({@link publicCheckoutDemoCodeIssueCode})
 *   demo_code_inactive       turned off
 *   demo_code_expired        past its last day
 *   demo_code_wrong_plan     it covers neither this plan nor an add-on in the purchase
 *   demo_code_used_up        every use it allows is taken
 *   demo_code_in_use         its last use is held by a checkout that isn't finished; a later try may work
 *   demo_code_already_used   this company has had it for what it is buying
 *   demo_code_open_checkout  this buyer already has a checkout open with it
 *   demo_code_unreadable     503: Rello couldn't check it just now; a retry may work
 *   demo_code_doesnt_fit     (Platform KA 5333) the purchase's approved words with this code's trial don't fit the checkout
 *                            page, on all four checkouts; the same purchase without the code is sold
 */
export const PUBLIC_CHECKOUT_DEMO_CODE_ERROR_CODES = [
  "demo_code_invalid",
  "demo_code_inactive",
  "demo_code_expired",
  "demo_code_wrong_plan",
  "demo_code_used_up",
  "demo_code_in_use",
  "demo_code_already_used",
  "demo_code_open_checkout",
  "demo_code_unreadable",
  "demo_code_doesnt_fit",
] as const;
export type PublicCheckoutDemoCodeErrorCode = (typeof PUBLIC_CHECKOUT_DEMO_CODE_ERROR_CODES)[number];
/** Rello's words for each, word for word. */
export const PUBLIC_CHECKOUT_DEMO_CODE_ERROR_WORDS: Record<PublicCheckoutDemoCodeErrorCode, string> = {
  demo_code_invalid: "We don't recognize that demo code. Check it and try again, or continue without it.",
  demo_code_inactive: "That demo code has been turned off. You can continue without it.",
  demo_code_expired: "That demo code has expired. You can continue without it.",
  demo_code_wrong_plan: "That demo code doesn't work for this plan. Pick the plan it is for, or continue without it.",
  demo_code_used_up: "That demo code has been used as many times as it allows. You can continue without it.",
  demo_code_in_use:
    "The last use of that demo code is being held by a checkout that isn't finished. Try again in a couple of hours, or continue without it.",
  demo_code_already_used: "Your company has already used that demo code for this. You can continue without it.",
  demo_code_open_checkout:
    "You already have a checkout open with that demo code. Finish that one, try again in a couple of hours, or continue without it.",
  demo_code_unreadable: "We couldn't check that demo code just now. Try again in a moment, or continue without it.",
  demo_code_doesnt_fit: "This demo code can't be used with this combination. You can continue without it.",
};
/** HTTP status of each, typed per code. */
export const PUBLIC_CHECKOUT_DEMO_CODE_ERROR_STATUS = {
  demo_code_invalid: 400,
  demo_code_inactive: 400,
  demo_code_expired: 400,
  demo_code_wrong_plan: 400,
  demo_code_used_up: 400,
  demo_code_in_use: 400,
  demo_code_already_used: 400,
  demo_code_open_checkout: 400,
  demo_code_unreadable: 503,
  demo_code_doesnt_fit: 400,
} as const satisfies Record<PublicCheckoutDemoCodeErrorCode, 400 | 503>;
/**
 * Any refusal of POST /api/public/checkout: the add-on codes and the demo codes (v2.65.0, Platform KA 5387). A caller that
 * sends `demoCode` reads the refusal as this, with {@link PUBLIC_CHECKOUT_ERROR_STATUS}. {@link PublicCheckoutErrorBody}
 * keeps the add-on codes only, as v2.64.0 had it, so a caller written for v2.64.0 still compiles.
 */
export interface PublicCheckoutAnyErrorBody {
  error: string;
  code?: PublicCheckoutAddOnErrorCode | PublicCheckoutDemoCodeErrorCode;
}
/** HTTP status of every code a {@link PublicCheckoutAnyErrorBody} can carry, typed per code. */
export const PUBLIC_CHECKOUT_ERROR_STATUS = {
  ...ADDON_ERROR_STATUS,
  ...PUBLIC_CHECKOUT_DEMO_CODE_ERROR_STATUS,
} as const satisfies Record<NonNullable<PublicCheckoutAnyErrorBody["code"]>, 400 | 409 | 503>;
const DEMO_CODE_INVALID: PublicCheckoutDemoCodeErrorCode = "demo_code_invalid";
const DEMO_CODE_PARAMS = { [CODE_PARAM]: DEMO_CODE_INVALID };

/**
 * Nothing, null, or only spaces is no code, as Rello reads it (`checkDemoCode`: "none", and the sale goes on): the key
 * comes out undefined, so a body built from the parse never sends `""`. Anything else must be a string of Rello's shape,
 * else one issue on `demoCode` with the words above and `demo_code_invalid` ({@link publicCheckoutDemoCodeIssueCode}).
 */
const demoCodeSchema = z.preprocess(
  (v) => (v === null || (typeof v === "string" && v.trim() === "") ? undefined : v),
  z
    .string({ error: DEMO_CODE_WORDS })
    .refine((s) => DEMO_CODE_SHAPE.test(s.trim().toUpperCase()), { message: DEMO_CODE_WORDS, params: DEMO_CODE_PARAMS })
    .transform((s) => s.trim())
    .optional(),
).optional(); // the outer one makes the key optional in z.input as well; the inner one takes a null or blank code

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
    /**
     * Platform KA 2914 (CYR Team, the company pays every officer's texting setup): how many loan officers the buyer is
     * signing up, the buyer included. Optional: absent is today's request exactly (the plan line only, no prepaid
     * setups). Rello derives every line from it (the extra logins past the plan's own and one texting setup per
     * officer); the request never carries a price or a line. Accepted only on a plan where the company pays the setup
     * (else 400 `officer_count_not_offered`); the upper bound is Rello's (400 `officer_count_out_of_range`). Rello
     * hashes it with the rest of the body, so the same `idempotencyKey` with another count is 409
     * `idempotency_key_reused`.
     */
    officerCount: z.number().int().min(1).optional(),
    /**
     * v2.65.0 (Platform KA 5229): the buyer's demo code (Rello #3350), optional. Absent, null or blank: no code, and
     * the request is today's. Rello hashes it with the rest of the body (in capitals), so the same `idempotencyKey`
     * with another code is 409 `idempotency_key_reused`. See {@link PUBLIC_CHECKOUT_DEMO_CODE_MIN}.
     */
    demoCode: demoCodeSchema,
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
 * v2.65.0 (Platform KA 5229): Rello's refusal code for one validation issue about `demoCode` (`demo_code_invalid`: a
 * code that can't be one), or null for an issue about any other field. Rello answers it with its own words for that
 * code, as it does for a well-shaped code nobody made.
 */
export function publicCheckoutDemoCodeIssueCode(issue: {
  path: ReadonlyArray<PropertyKey>;
}): "demo_code_invalid" | null {
  return issue.path[0] === "demoCode" ? "demo_code_invalid" : null;
}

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
  /** The add-on's free trial, in whole days (Platform KA 5186/5193). Absent: no trial, or Rello could not read its length. Never assume one. */
  trialDays: z.number().int().min(1).max(730).optional(),
});
export type PublicCheckoutPricingAddOn = z.infer<typeof publicCheckoutPricingAddOnSchema>;

/**
 * Platform KA 5194: what a demo code gave a checkout, on the success answer of every Rello checkout that takes `demoCode`.
 *   code         the code as Rello stores it (capitals)
 *   days         the length of the free trial it gave
 *   trialEndsAt  the end, as an ISO instant: the one in the words beside the checkbox and the one Stripe has. Show this
 *                one; don't work one out from `days`.
 *   covers       the parts that got the days: "plan", and an add-on by its catalog key. A plain string, so a part added
 *                later never fails the read.
 */
export const publicCheckoutDemoSchema = z.object({
  code: z.string().min(1),
  days: z.number().int().min(1).max(730),
  trialEndsAt: z.string().datetime({ offset: true }),
  covers: z.array(z.string().min(1)).min(1),
});
export type PublicCheckoutDemo = z.infer<typeof publicCheckoutDemoSchema>;

/**
 * The one key of `POST /api/public/checkout`'s success answer that {@link publicCheckoutDemoSchema} adds, for a reader
 * that picks it off the answer (the rest of the answer is left out of the result, as in
 * {@link publicPricingPlanCompanySetupSchema}). Absent when no code was used, or from a Rello that predates it.
 */
export const publicCheckoutDemoAnswerSchema = z.object({ demo: publicCheckoutDemoSchema.optional() });
export type PublicCheckoutDemoAnswer = z.infer<typeof publicCheckoutDemoAnswerSchema>;

/**
 * Platform KA 2914 (CYR Team): one plan's per-officer texting setup on `GET /api/public/pricing`, the amount the
 * company pays at checkout for each officer it counts (`officerCount`). Optional per plan, as the plan row's
 * `companyPaidTextingSetup`: Rello lists it only on a plan where the company pays every officer's setup. ABSENT says
 * nothing more than "no amount to show": a plan where the company doesn't pay, an older Rello, or a fee row Rello
 * could not read (never defaulted, never $0). It is a price to show, never a line to send: the checkout derives the
 * line from `officerCount`, and Stripe's own page shows what is paid.
 *   feeSlug      the setup fee row's slug (Rello's one-time fee catalog)
 *   amountCents  that row's price per officer, read live (an integer above zero)
 *   currency     three lowercase letters (today "usd")
 * Not strict, like {@link publicCheckoutPricingAddOnSchema}: a reader keeps working if Rello adds a key later.
 */
export const publicPricingCompanyPaidTextingSetupSchema = z.object({
  feeSlug: z.string().min(1).max(64).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  amountCents: z.number().int().positive(),
  currency: z.string().regex(/^[a-z]{3}$/),
});
export type PublicPricingCompanyPaidTextingSetup = z.infer<typeof publicPricingCompanyPaidTextingSetupSchema>;

/**
 * The one plan-row key of `GET /api/public/pricing` that {@link publicPricingCompanyPaidTextingSetupSchema} adds, for a
 * reader that picks it off a plan row. Every other key of the row is left out of the result (this package does not
 * type the whole plan row). Plain, not opt-in: PathfinderPro's `parsePricingResponse` and rello-sites' public-pricing
 * read both pick the keys they know off each plan row and drop the rest (origin/main, 2026-12-05), so an extra key on
 * a plan row changes nothing for them.
 */
export const publicPricingPlanCompanySetupSchema = z.object({
  companyPaidTextingSetup: publicPricingCompanyPaidTextingSetupSchema.optional(),
});
export type PublicPricingPlanCompanySetup = z.infer<typeof publicPricingPlanCompanySetupSchema>;
