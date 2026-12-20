// Type fixture for tests/demo-code-request-5229.test.mjs (v2.65.0, Platform KA 5229 + 5333). Compiled with the
// TypeScript API against the BUILT dist/index.d.ts, as a consumer sees it.
import type { PublicCheckoutAnyErrorBody, PublicCheckoutRequest } from "../../dist/index.js";
import { PUBLIC_CHECKOUT_DEMO_CODE_ERROR_WORDS } from "../../dist/index.js";

// A request built with a demo code (Rello #3350 reads `demoCode` beside the plan).
export const request: PublicCheckoutRequest = {
  appSlug: "pathfinder-pro",
  planSlug: "pathfinder-pro-signature",
  billingCycle: "MONTHLY",
  customer: { email: "buyer@example.test" },
  idempotencyKey: "idem-5229-0001",
  demoCode: "SPRING-30",
};

// 5333: Rello #3350's refusal when the purchase's approved words with this code can't fit (all four checkouts, 400).
export const doesntFit: PublicCheckoutAnyErrorBody = {
  error: PUBLIC_CHECKOUT_DEMO_CODE_ERROR_WORDS.demo_code_doesnt_fit,
  code: "demo_code_doesnt_fit",
};
// The schema's own refusal of a code that can't be one.
export const invalid: PublicCheckoutAnyErrorBody = { error: PUBLIC_CHECKOUT_DEMO_CODE_ERROR_WORDS.demo_code_invalid, code: "demo_code_invalid" };
// The add-on codes still read as before.
export const addOn: PublicCheckoutAnyErrorBody = { error: "addOns: x", code: "addon_duplicate" };
