// Negative type fixture (v2.65.0, Platform KA 5229 + 5333): the list stays closed. Each line must be an error.
import type { PublicCheckoutAnyErrorBody, PublicCheckoutErrorBody, PublicCheckoutRequest } from "../../dist/index.js";

// a code Rello never answers
export const a: PublicCheckoutAnyErrorBody = { error: "x", code: "demo_code_made_up" };
// a demo code is text, not a number
export const b: Pick<PublicCheckoutRequest, "demoCode"> = { demoCode: 30 };
// 5387: the demo refusals are opt-in; v2.64.0's body takes the add-on codes only
export const c: PublicCheckoutErrorBody = { error: "x", code: "demo_code_expired" };
