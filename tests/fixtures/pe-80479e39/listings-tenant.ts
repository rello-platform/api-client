// Shared listing import (SL-1, Platform KA prompt 5266) — which tenant a listings request acts for (spec §3.1, KA
// ruling O-3).
//
// - A tenant-scoped key fixes the tenant. A request naming another tenant is 403; naming none, or the same one, is that
//   tenant.
// - A platform key (no tenant: Newsletter Studio, Open House Hub and Home Scout are multi-tenant apps) MUST name the
//   tenant; missing is 400. The calling app's server has authenticated its own user. Never a default tenant.
// - A key whose scope could not be read (`undefined`: the registry answer carried no tenantId) is refused, never read
//   as platform scope (unknown-is-not-absent).
import { callerTenantScope } from "@rello-platform/api-client";
import type { PlatformCaller } from "@rello-platform/api-client";

export const MAX_ID_LENGTH = 128;

export type TenantResolution =
  | { ok: true; tenantId: string }
  | { ok: false; status: 400 | 403; error: string; code: string; field?: string };

/** `requested` is the request's own `tenantId` (query or body), as received: anything, or absent. */
export function resolveListingTenant(caller: Pick<PlatformCaller, "tenantId">, requested: unknown): TenantResolution {
  if (requested !== undefined && requested !== null && typeof requested !== "string") {
    return { ok: false, status: 400, error: "tenantId must be a string", code: "INVALID_FIELD", field: "tenantId" };
  }
  const asked = typeof requested === "string" ? requested.trim() : "";
  if (asked.length > MAX_ID_LENGTH) {
    return { ok: false, status: 400, error: `tenantId must be at most ${MAX_ID_LENGTH} characters`, code: "INVALID_FIELD", field: "tenantId" };
  }

  const scope = callerTenantScope(caller);
  if (scope.kind === "tenant") {
    if (asked !== "" && asked !== scope.tenantId) {
      return { ok: false, status: 403, error: "This key belongs to another tenant", code: "TENANT_MISMATCH", field: "tenantId" };
    }
    return { ok: true, tenantId: scope.tenantId };
  }
  if (scope.kind === "platform") {
    if (asked === "") {
      return { ok: false, status: 400, error: "tenantId is required for a platform key", code: "TENANT_REQUIRED", field: "tenantId" };
    }
    return { ok: true, tenantId: asked };
  }
  return {
    ok: false,
    status: 403,
    error: "This key's tenant scope could not be read; it is not treated as a platform key",
    code: "TENANT_SCOPE_UNKNOWN",
  };
}
