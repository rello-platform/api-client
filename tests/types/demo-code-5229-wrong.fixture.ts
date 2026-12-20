// Negative type fixture (v2.63.0, Platform KA 5229 + 5333): the list stays closed. Each line must be an error.
import type { PublicCheckoutErrorBody, PublicCheckoutRequest } from "../../dist/index.js";

// a code Rello never answers
export const a: PublicCheckoutErrorBody = { error: "x", code: "demo_code_made_up" };
// a demo code is text, not a number
export const b: Pick<PublicCheckoutRequest, "demoCode"> = { demoCode: 30 };
