// Type fixture (v2.68.0, PFP GATEWAY 3231): a corrected email as an app writes it. Compiled against the BUILT dist/index.d.ts.
import type { Lead, LeadEmailChange, LeadUpdateMeta, LeadUpdateResult, RelloClient, UpdateLeadInput } from "../../dist/index.js";

const edit: UpdateLeadInput = { email: "b@example.test", emailWas: "a@example.test" };

export async function correct(rello: RelloClient): Promise<string | null> {
  const lead: Lead = await rello.leads.update("t", "l", edit);
  await rello.leads.update("t", "l", { email: "b@example.test", emailWas: null }); // nothing said, as main's type let it through
  const result: LeadUpdateResult = await rello.leads.updateWithMeta("t", "l", edit);
  const meta: LeadUpdateMeta | undefined = result.meta;
  const change: LeadEmailChange | undefined = meta?.emailChange;
  if (change?.outcome === "kept") return change.stillWritingTo;
  if (change?.outcome === "put_back") return change.replaced;
  return lead.id;
}
