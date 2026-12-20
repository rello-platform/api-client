// Shared listing import (SL-1, Platform KA prompt 5266) — the hand-entry body rules (spec §2.2).
//
// Field names are whitelisted: anything else is 400 naming the field. Values are checked at runtime, never trusted from
// the type: prices are positive whole dollars up to 1,000,000,000; bedrooms 0-99; bathrooms 0-99 in steps of 0.25;
// square feet 1-1,000,000; year built 1700 to next year; state a 2-letter code; ZIP 5 or 9 digits; text trimmed, at
// most 200 characters (remarks 10,000), control characters removed.
import { createHash } from "node:crypto";
import { urlShapeProblem } from "@/lib/net/safe-public-url";
import { askedPageAddress, keptPageAddress } from "./page-address";
import { LISTING_STATUSES, type ListingStatus } from "./types";
import { MAX_ID_LENGTH } from "./tenant";

export const MAX_PRICE = 1_000_000_000;
export const MAX_TEXT = 200;
export const MAX_REMARKS = 10_000;
/** URE listing numbers: 5 to 9 digits (the URL's last path segment, spec §2.4). */
export const MLS_NUMBER_RE = /^\d{5,9}$/;
/** O-2 (RULED): utahrealestate.com listings are keyed "URE-<n>". One constant. */
export const URE_KEY_SOURCE = "URE";
export const HAND_KEY_SOURCE = "HAND";

/** The listing facts an owner can type, with the column each writes. */
export const FACT_FIELDS = [
  "streetAddress",
  "unit",
  "city",
  "state",
  "zipCode",
  "propertyType",
  "listPrice",
  "soldPrice",
  "soldDate",
  "bedrooms",
  "bathrooms",
  "squareFeet",
  "yearBuilt",
  "lotSizeAcres",
  "publicRemarks",
] as const;
export type FactField = (typeof FACT_FIELDS)[number];
const REQUIRED_FACTS: readonly FactField[] = ["streetAddress", "city", "state", "zipCode"];

export interface ListingFacts {
  streetAddress?: string;
  unit?: string | null;
  city?: string;
  state?: string;
  zipCode?: string;
  propertyType?: string | null;
  listPrice?: number | null;
  soldPrice?: number | null;
  soldDate?: Date | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  squareFeet?: number | null;
  yearBuilt?: number | null;
  lotSizeAcres?: number | null;
  publicRemarks?: string | null;
}

export interface CreateListingInput {
  tenantId: unknown;
  agentId: string;
  /** Prompt 5286: the caller's key for this one entry (null = none sent). The same tenant and key again is this entry. */
  requestKey: string | null;
  mlsNumber: string | null;
  status: ListingStatus;
  facts: ListingFacts & Required<Pick<ListingFacts, "streetAddress" | "city" | "state" | "zipCode">>;
}

export interface PatchListingInput {
  tenantId: unknown;
  agentId: string | null;
  rowVersion: number;
  mlsNumber: string | null;
  status: ListingStatus | null;
  facts: ListingFacts;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string; field?: string };

const bad = (field: string, error: string): { ok: false; error: string; field: string } => ({ ok: false, error, field });

// C0 and C1 control characters and DEL. Newlines and tabs are kept only in remarks.
const CONTROL_NO_NEWLINES = /[\u0000-\u001f\u007f-\u009f]/g;
const CONTROL_KEEP_NEWLINES = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

function cleanText(value: unknown, field: string, max: number, keepNewlines = false): Parsed<string> {
  if (typeof value !== "string") return bad(field, `${field} must be a string`);
  const cleaned = value.replace(keepNewlines ? CONTROL_KEEP_NEWLINES : CONTROL_NO_NEWLINES, "").trim();
  if (cleaned.length > max) return bad(field, `${field} must be at most ${max} characters`);
  return { ok: true, value: cleaned };
}

function wholeNumber(value: unknown, field: string, min: number, max: number): Parsed<number> {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) {
    return bad(field, `${field} must be a whole number`);
  }
  if (value < min || value > max) return bad(field, `${field} must be between ${min} and ${max}`);
  return { ok: true, value };
}

/** One fact's value, typed by an agent or read from a page (SL-2: a page's value passes the same checks or is left out).
 *  `null` clears an optional fact; the four address facts can't be cleared. */
export function parseFact(field: FactField, value: unknown, now: Date): Parsed<unknown> {
  if (value === null) {
    if (REQUIRED_FACTS.includes(field)) return bad(field, `${field} is required`);
    return { ok: true, value: null };
  }
  switch (field) {
    case "streetAddress":
    case "city": {
      const t = cleanText(value, field, MAX_TEXT);
      if (!t.ok) return t;
      if (t.value === "") return bad(field, `${field} is required`);
      return t;
    }
    case "unit":
    case "propertyType": {
      const t = cleanText(value, field, MAX_TEXT);
      if (!t.ok) return t;
      return { ok: true, value: t.value === "" ? null : t.value };
    }
    case "publicRemarks": {
      const t = cleanText(value, field, MAX_REMARKS, true);
      if (!t.ok) return t;
      return { ok: true, value: t.value === "" ? null : t.value };
    }
    case "state": {
      if (typeof value !== "string" || !/^[A-Za-z]{2}$/.test(value.trim())) {
        return bad(field, "state must be a 2-letter code");
      }
      return { ok: true, value: value.trim().toUpperCase() };
    }
    case "zipCode": {
      if (typeof value !== "string") return bad(field, "zipCode must be a string");
      const m = /^(\d{5})(?:-?(\d{4}))?$/.exec(value.trim());
      if (!m) return bad(field, "zipCode must be 5 or 9 digits");
      return { ok: true, value: m[2] ? `${m[1]}-${m[2]}` : m[1] };
    }
    case "listPrice":
    case "soldPrice":
      return wholeNumber(value, field, 1, MAX_PRICE);
    case "bedrooms":
      return wholeNumber(value, field, 0, 99);
    case "squareFeet":
      return wholeNumber(value, field, 1, 1_000_000);
    case "yearBuilt":
      return wholeNumber(value, field, 1700, now.getUTCFullYear() + 1);
    case "bathrooms": {
      if (typeof value !== "number" || !Number.isFinite(value)) return bad(field, "bathrooms must be a number");
      if (value < 0 || value > 99) return bad(field, "bathrooms must be between 0 and 99");
      if (!Number.isInteger(value * 4)) return bad(field, "bathrooms must be in steps of 0.25");
      return { ok: true, value };
    }
    case "lotSizeAcres": {
      if (typeof value !== "number" || !Number.isFinite(value)) return bad(field, "lotSizeAcres must be a number");
      if (value <= 0 || value > 100_000) return bad(field, "lotSizeAcres must be more than 0 and at most 100000");
      return { ok: true, value };
    }
    case "soldDate": {
      // A day, not a moment: a time with an offset would land on another calendar day in UTC.
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return bad(field, "soldDate must be a date (YYYY-MM-DD)");
      }
      const d = new Date(`${value}T00:00:00.000Z`);
      // Date rolls 2026-02-30 over to March 2: the day written must be the day read back.
      if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
        return bad(field, "soldDate is not a real date");
      }
      if (d.getUTCFullYear() < 1900 || d.getTime() > now.getTime() + 366 * 86_400_000) {
        return bad(field, "soldDate must be between 1900 and next year");
      }
      return { ok: true, value: d };
    }
  }
}

function parseId(value: unknown, field: string, required: boolean): Parsed<string | null> {
  if (value === undefined || value === null) {
    return required ? bad(field, `${field} is required`) : { ok: true, value: null };
  }
  if (typeof value !== "string") return bad(field, `${field} must be a string`);
  const v = value.trim();
  if (v === "") return required ? bad(field, `${field} is required`) : { ok: true, value: null };
  if (v.length > MAX_ID_LENGTH) return bad(field, `${field} must be at most ${MAX_ID_LENGTH} characters`);
  return { ok: true, value: v };
}

function parseStatus(value: unknown): Parsed<ListingStatus> {
  if (typeof value !== "string" || !(LISTING_STATUSES as readonly string[]).includes(value)) {
    return bad("status", `status must be one of ${LISTING_STATUSES.join(", ")}`);
  }
  return { ok: true, value: value as ListingStatus };
}

function parseMlsNumber(value: unknown): Parsed<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") return bad("mlsNumber", "mlsNumber must be a string");
  const v = value.trim();
  if (v === "") return { ok: true, value: null };
  if (!MLS_NUMBER_RE.test(v)) return bad("mlsNumber", "mlsNumber must be 5 to 9 digits");
  return { ok: true, value: v };
}

function asObject(body: unknown): Parsed<Record<string, unknown>> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Body must be a JSON object" };
  }
  return { ok: true, value: body as Record<string, unknown> };
}

function unknownField(obj: Record<string, unknown>, allowed: ReadonlySet<string>): Parsed<never> | null {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return bad(key, `Unknown field: ${key}`);
  }
  return null;
}

const CREATE_FIELDS = new Set<string>(["tenantId", "agentId", "requestKey", "mlsNumber", "status", ...FACT_FIELDS]);

/** Prompt 5286: a hand entry's request key. */
export const REQUEST_KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;

/** Absent = no key. Sent, it must be 8-100 of A-Z a-z 0-9 _ - (null or "" is refused: a key the caller meant to send is never dropped). */
function parseRequestKey(value: unknown): Parsed<string | null> {
  if (value === undefined) return { ok: true, value: null };
  if (typeof value !== "string" || !REQUEST_KEY_RE.test(value)) {
    return bad("requestKey", "requestKey must be 8 to 100 characters of A-Z, a-z, 0-9, _ or -");
  }
  return { ok: true, value };
}

/**
 * Prompt 5286: what makes two hand entries the same request: the agent, the MLS number, the status and the facts AS
 * PARSED (so field order, an omitted default status, and a fact sent as null are all the same request). The tenant is
 * not in it: the key is already the tenant's own.
 */
export function createRequestHash(input: CreateListingInput): string {
  const facts: Record<string, unknown> = {};
  for (const f of [...FACT_FIELDS].sort()) {
    const v = (input.facts as unknown as Record<string, unknown>)[f];
    if (v === undefined || v === null) continue;
    facts[f] = v instanceof Date ? v.toISOString() : v;
  }
  const canonical = JSON.stringify({ agentId: input.agentId, mlsNumber: input.mlsNumber, status: input.status, facts });
  return createHash("sha256").update(canonical).digest("hex");
}
const PATCH_FIELDS = new Set<string>(["tenantId", "agentId", "rowVersion", "mlsNumber", "status", ...FACT_FIELDS]);

function parseFacts(obj: Record<string, unknown>, now: Date): Parsed<ListingFacts> {
  const facts: Record<string, unknown> = {};
  for (const field of FACT_FIELDS) {
    if (!(field in obj) || obj[field] === undefined) continue;
    const r = parseFact(field, obj[field], now);
    if (!r.ok) return r;
    facts[field] = r.value;
  }
  return { ok: true, value: facts as ListingFacts };
}

/** POST /api/listings */
export function parseCreateListing(body: unknown, now: Date = new Date()): Parsed<CreateListingInput> {
  const o = asObject(body);
  if (!o.ok) return o;
  const obj = o.value;
  const unknown = unknownField(obj, CREATE_FIELDS);
  if (unknown) return unknown;

  const agentId = parseId(obj.agentId, "agentId", true);
  if (!agentId.ok) return agentId;
  const requestKey = parseRequestKey(obj.requestKey);
  if (!requestKey.ok) return requestKey;
  const mlsNumber = parseMlsNumber(obj.mlsNumber);
  if (!mlsNumber.ok) return mlsNumber;
  let status: ListingStatus = "ACTIVE";
  if (obj.status !== undefined) {
    const s = parseStatus(obj.status);
    if (!s.ok) return s;
    status = s.value;
  }
  for (const field of REQUIRED_FACTS) {
    if (obj[field] === undefined || obj[field] === null) return bad(field, `${field} is required`);
  }
  const facts = parseFacts(obj, now);
  if (!facts.ok) return facts;

  return {
    ok: true,
    value: {
      tenantId: obj.tenantId,
      agentId: agentId.value as string,
      requestKey: requestKey.value,
      mlsNumber: mlsNumber.value,
      status,
      facts: facts.value as CreateListingInput["facts"],
    },
  };
}

/** PATCH /api/listings/{id} */
export function parsePatchListing(body: unknown, now: Date = new Date()): Parsed<PatchListingInput> {
  const o = asObject(body);
  if (!o.ok) return o;
  const obj = o.value;
  const unknown = unknownField(obj, PATCH_FIELDS);
  if (unknown) return unknown;

  if (obj.rowVersion === undefined) return bad("rowVersion", "rowVersion is required");
  const rowVersion = wholeNumber(obj.rowVersion, "rowVersion", 1, 2_147_483_647);
  if (!rowVersion.ok) return rowVersion;
  const agentId = parseId(obj.agentId, "agentId", false);
  if (!agentId.ok) return agentId;
  const mlsNumber = parseMlsNumber(obj.mlsNumber);
  if (!mlsNumber.ok) return mlsNumber;
  let status: ListingStatus | null = null;
  if (obj.status !== undefined) {
    const s = parseStatus(obj.status);
    if (!s.ok) return s;
    status = s.value;
  }
  const facts = parseFacts(obj, now);
  if (!facts.ok) return facts;
  if (Object.keys(facts.value).length === 0 && status === null && mlsNumber.value === null) {
    return { ok: false, error: "Nothing to change: send at least one listing field, status or mlsNumber" };
  }

  return {
    ok: true,
    value: {
      tenantId: obj.tenantId,
      agentId: agentId.value,
      rowVersion: rowVersion.value,
      mlsNumber: mlsNumber.value,
      status,
      facts: facts.value,
    },
  };
}

export interface PatchPhotoInput {
  tenantId: unknown;
  agentId: string | null;
  position: number | null;
  roomLabel: string | null | undefined;
  isPrimary: boolean | null;
}

const PHOTO_PATCH_FIELDS = new Set<string>(["tenantId", "agentId", "position", "roomLabel", "isPrimary"]);

/** PATCH /api/listings/{id}/photos/{photoId} */
export function parsePatchPhoto(body: unknown): Parsed<PatchPhotoInput> {
  const o = asObject(body);
  if (!o.ok) return o;
  const obj = o.value;
  const unknown = unknownField(obj, PHOTO_PATCH_FIELDS);
  if (unknown) return unknown;

  const agentId = parseId(obj.agentId, "agentId", false);
  if (!agentId.ok) return agentId;
  let position: number | null = null;
  if (obj.position !== undefined) {
    const p = wholeNumber(obj.position, "position", 0, 999);
    if (!p.ok) return p;
    position = p.value;
  }
  let roomLabel: string | null | undefined = undefined;
  if (obj.roomLabel === null) roomLabel = null;
  else if (obj.roomLabel !== undefined) {
    const t = cleanText(obj.roomLabel, "roomLabel", 60);
    if (!t.ok) return t;
    roomLabel = t.value === "" ? null : t.value;
  }
  let isPrimary: boolean | null = null;
  if (obj.isPrimary !== undefined) {
    if (obj.isPrimary !== true) return bad("isPrimary", "isPrimary can only be set to true (choose the new primary photo)");
    isPrimary = true;
  }
  if (position === null && roomLabel === undefined && isPrimary === null) {
    return { ok: false, error: "Nothing to change: send position, roomLabel or isPrimary" };
  }
  return { ok: true, value: { tenantId: obj.tenantId, agentId: agentId.value, position, roomLabel, isPrimary } };
}

/** Query parameters shared by the GET routes, DELETE …/owner and the photo upload. */
export function parseAgentQuery(value: string | null, required: boolean): Parsed<string | null> {
  return parseId(value, "agentId", required);
}

export function parseRoomLabel(value: unknown): Parsed<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  const t = cleanText(value, "roomLabel", 60);
  if (!t.ok) return t;
  return { ok: true, value: t.value === "" ? null : t.value };
}

export function parseStatusFilter(value: string | null): Parsed<ListingStatus | null> {
  if (value === null || value === "") return { ok: true, value: null };
  return parseStatus(value);
}

export function parseLimit(value: string | null): Parsed<number> {
  if (value === null || value === "") return { ok: true, value: 50 };
  if (!/^\d+$/.test(value)) return bad("limit", "limit must be a whole number from 1 to 100");
  const n = Number(value);
  if (n < 1 || n > 100) return bad("limit", "limit must be a whole number from 1 to 100");
  return { ok: true, value: n };
}

// ─── POST /api/listings/import (SL-2) ─────────────────────────────────────────────────────────────────────────────

export const MAX_IMPORT_URL = 2_048;
const IMPORT_FIELDS = new Set<string>(["tenantId", "agentId", "agentName", "url", "requestKey"]);

export interface ImportListingInput {
  tenantId: unknown;
  agentId: string;
  /** The agent's own name as the calling app knows it: compared with the page's agent, never stored. Null = not sent. */
  agentName: string | null;
  requestKey: string;
  /** What the site is asked for: https, lower-case host, no fragment, no tracking parameters. Never stored or logged: it
   *  may name a person. */
  askUrl: URL;
  /** The page's address as it is stored and hashed: `askUrl` without any contact detail (page-address.ts). */
  url: URL;
}

export function parseImportListing(body: unknown): Parsed<ImportListingInput> {
  const o = asObject(body);
  if (!o.ok) return o;
  const obj = o.value;
  const unknown = unknownField(obj, IMPORT_FIELDS);
  if (unknown) return unknown;

  const agentId = parseId(obj.agentId, "agentId", true);
  if (!agentId.ok) return agentId;
  const requestKey = parseId(obj.requestKey, "requestKey", true);
  if (!requestKey.ok) return requestKey;
  let agentName: string | null = null;
  if (obj.agentName !== undefined && obj.agentName !== null) {
    const t = cleanText(obj.agentName, "agentName", MAX_TEXT);
    if (!t.ok) return t;
    agentName = t.value === "" ? null : t.value;
  }
  const url = parseListingUrl(obj.url);
  if (!url.ok) return url;
  return {
    ok: true,
    value: { tenantId: obj.tenantId, agentId: agentId.value as string, agentName, requestKey: requestKey.value as string, askUrl: url.value, url: keptPageAddress(url.value) },
  };
}

function parseListingUrl(value: unknown): Parsed<URL> {
  if (value === undefined || value === null) return bad("url", "url is required");
  if (typeof value !== "string") return bad("url", "url must be a string");
  const text = value.trim();
  if (text === "") return bad("url", "url is required");
  if (text.length > MAX_IMPORT_URL) return bad("url", `url must be at most ${MAX_IMPORT_URL} characters`);
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return bad("url", "url must be a full web address, starting with https://");
  }
  const problem = urlShapeProblem(url);
  if (problem === "not-https") return bad("url", "url must start with https://");
  if (problem === "credentials") return bad("url", "url must not contain a user name or password");
  if (problem === "port") return bad("url", "url must not name a port");
  url = askedPageAddress(url);
  // Escaping can lengthen it; the stored and fetched form keeps the limit too.
  if (url.href.length > MAX_IMPORT_URL) return bad("url", `url must be at most ${MAX_IMPORT_URL} characters`);
  return { ok: true, value: url };
}
