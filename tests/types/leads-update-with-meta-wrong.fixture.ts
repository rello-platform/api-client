// Negative type fixture (v2.68.0): each `export const` line must be an error.
import type { LeadEmailKept, LeadEmailPutBack, LeadUpdateResult, UpdateLeadInput } from "../../dist/index.js";

export const a: UpdateLeadInput = { email: "b@example.test", emailWas: 5 };
export const b: LeadEmailKept["reason"] = "gone";
export const c: LeadEmailPutBack["reason"] = "proven";
export const d = (r: LeadUpdateResult): string => r.meta.emailChange.message;
