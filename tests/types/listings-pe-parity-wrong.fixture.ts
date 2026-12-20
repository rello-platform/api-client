// The checker in listings-pe-parity.fixture.ts is not vacuous: each near miss below is refused on its own line.
import type * as PE from "../fixtures/pe-80479e39/listings-types.js";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Same<A, B> = Equal<A, B> extends true ? true : never;

type Renamed = Omit<PE.ListingSummary, "soldPrice"> & { salePrice: number | null };
type MadeOptional = Omit<PE.ListingCreateResponse, "replayed"> & { replayed?: boolean };
type Widened = Omit<PE.ListingConflictResponse, "code"> & { code: string };
type Extra = PE.ListingOwnerRemovedResponse & { at: string };

export const renamed: Same<PE.ListingSummary, Renamed> = true;
export const madeOptional: Same<PE.ListingCreateResponse, MadeOptional> = true;
export const widened: Same<PE.ListingConflictResponse, Widened> = true;
export const extra: Same<PE.ListingOwnerRemovedResponse, Extra> = true;
export const same: Same<PE.ListingSummary, PE.ListingSummary> = true;
