# Changelog

Version rule for api-client #10 (`createWithOutcome`): its branch still says
2.29.0, but #10 takes the next free version when it merges (2.33.0 after
v2.32.0), built on top of main, so its tag contains every earlier release.
(Replaces the v2.31.0 note that 2.29.0 belonged to #10 alone; GD-1661,
AUDIT 99.)

## v2.66.0 — unreleased

### Added — `listings.import`: an agent's listing filled from a pasted link (SL-2's route, Platform KA 5415)

Additive: no export, type or method is removed, retyped or made required. For Property Engine's `POST /api/listings/import` (PE main 80479e39, PR #243; the key needs `listings:write`). Built on v2.65.0.

- `ServiceClient.listings.import({ tenantId, agentId, url, requestKey, agentName? })` answers a `ListingImportOutcome`, told apart by `outcome`: `done` (200: `import.state` is READ, PARTIAL, NOT_A_LISTING or UNREADABLE, with `import.reason`, the `listing` or null, and `missingFields`), `reading` (202: PE is still reading the page; send the same input with the same key again) and `request_key_reused` (409). None of the three is thrown.
- `requestKey` is required, unlike a hand entry's: make it with `newListingRequestKey()` before the call and keep it. PE takes any text of 1 to 128 characters here (`LISTING_IMPORT_REQUEST_KEY_MAX_LENGTH`).
- Everything else throws as the other listings methods do, with PE's body (`{ error, code, field? }`): 400 `RelloValidationError`, 401 `RelloAuthError`, 403 `RelloForbiddenError`, any other 409 and 5xx `RelloError`, no answer `RelloUnavailableError`. Each carries the key as `listingRequestKey`. A 2xx whose body isn't the route's answer, or whose state doesn't fit its status, throws `RelloError`. No tenant, agent, url or requestKey, or a key over 128 characters, is a `ListingInputError` before anything is sent.
- The call waits 20 seconds where every other call waits 10: PE may spend 10 on the page and 5 storing what it read. A `timeoutMs` given to the client still applies to every call.
- New exports: `ListingImportInput`, `ListingImportOutcome`, `ListingImportDoneState`, `LISTING_IMPORT_FIELDS`, `LISTING_IMPORT_REQUEST_KEY_MAX_LENGTH`. `ListingImportResult` is unchanged since v2.64.0. `ListingsSend`'s options take an optional `defaultTimeoutMs`.
- The pinned copy of PE's files moves to 80479e39 (tests/fixtures/pe-80479e39/: `types.ts`, `validate.ts`, and `tenant.ts` for the key's longest length). No listing type changed between the two commits.

## v2.65.0 — unreleased

Built on v2.64.0. There is no v2.63.0: this work carried that number until v2.64.0 was published first.

**When you re-pin** (Platform KA 5391). A minor version may add optional fields to an existing type; it never removes, renames or retypes one, or makes one required (README, "What a version promises"). This one adds `trialDays` to the add-on types and `demoCode` to the request, so two kinds of caller need a line:

- A `Record<keyof PublicCheckoutPricingAddOn, …>` (or `keyof V1AddOnRead`): add `trialDays`, or pick the columns you show.
- A `PublicCheckoutRequest` built with `demoCode: string | null`: send `code ?? undefined`, or return the schema's parsed output.

### Added — trial lengths on the add-on readers, and what a demo code gave on a checkout's answer (Platform KA 5193, 5194)

Additive: every key is optional, so a body from a Rello without them still parses to what it did.

- `v1AddOnReadSchema` (`GET /api/v1/billing/add-ons`) and `publicCheckoutPricingAddOnSchema` (an add-on in `GET /api/public/pricing`) keep `trialDays`, a whole number from 1 to 730. Earlier versions stripped it. Absent means no trial, or a length Rello could not read: never assume 14.
- `publicCheckoutDemoSchema` and `publicCheckoutDemoAnswerSchema`: the optional `demo: { code, days, trialEndsAt, covers }` on the success answer of `POST /api/public/checkout`. Show `trialEndsAt` as sent.

### Added — the buyer's demo code on the public checkout's request, and its refusals (Platform KA 5229, 5333, 5379, 5387)

- `publicCheckoutRequestSchema` keeps an optional `demoCode` (Rello #3350 reads it beside the plan). Earlier versions dropped it, so an app that sent the parsed body lost the code. It takes exactly what Rello takes: trimmed and in capitals, 3 to 40 letters, numbers and hyphens, starting and ending with a letter or number (`PUBLIC_CHECKOUT_DEMO_CODE_MIN`, `PUBLIC_CHECKOUT_DEMO_CODE_MAX`). The parsed value is only trimmed. Absent, `null` or blank is no code, as in Rello: the key comes out undefined, never `""`. Anything else is one issue on `demoCode` with words that say the shape; `publicCheckoutDemoCodeIssueCode(issue)` gives Rello's `demo_code_invalid` for it, and null for any other field.
- `PUBLIC_CHECKOUT_DEMO_CODE_ERROR_CODES`, `…_WORDS` and `…_STATUS`: all ten ways Rello refuses a demo code, each with Rello's words and status. 400: `demo_code_invalid`, `demo_code_inactive`, `demo_code_expired`, `demo_code_wrong_plan`, `demo_code_used_up`, `demo_code_in_use`, `demo_code_already_used`, `demo_code_open_checkout`, `demo_code_doesnt_fit` (the purchase's approved words with the code's trial don't fit the checkout page; the same purchase without the code is sold). 503: `demo_code_unreadable` (Rello couldn't check it just now; a retry may work). (Platform KA 5379, PLATFORM AUDIT 469 GD-8278.)
- Demo refusals: use `PublicCheckoutAnyErrorBody`, whose `code` is an add-on code or one of the ten above (a closed list), and `PUBLIC_CHECKOUT_ERROR_STATUS`, the status of every one of them. They are opt-in: `PublicCheckoutErrorBody` and `PUBLIC_CHECKOUT_ADDON_ERROR_STATUS` are exactly v2.64.0's, add-on codes only, so a caller that looks a refusal up in them compiles here as it did (Platform KA 5387, AUDIT 469 GD-8290). In the new map each code has its own status as its type, 400, 409 or 503 (Platform KA 5391).
- Only the public checkout's request has a schema here. Rello's `POST /api/billing/checkout`, `/api/billing/upgrade-checkout` and `/api/v1/billing/checkout` take `demoCode` as well, and this package has no request schema for them.

## v2.64.0 — 2026-12-20

### Added — Property Engine's listings routes, with PE's own types (SL-4, prompt 1515, KA 1494; built on a Home Insight seat for Platform)

Additive: no existing export, type or method changes meaning. v2.63.0 is Platform's PR #47; this release follows it. For Rello's Mailings › Listings tab (Home Insight), then Newsletter Studio, Open House Hub and Home Scout (spec _SPEC-SHARED-LISTING-IMPORT-261219.md §3.3). The routes are Property-Engine main d20a77a6 (PR #242, SL-1); the import door (SL-2) is not live and has no method.

- `ServiceClient.listings` (`rello.service("property-engine").listings`): `list`, `get`, `create` (hand entry), `update` (with `rowVersion`), `uploadPhoto` (multipart), `updatePhoto`, `removeFromMyList` (`DELETE /api/listings/{id}/owner`: the agent's own list, never the listing). Sent with `getPropertyEngineHeaders(apiKey)` through the client's retry, circuit breaker and error classes. `tenantId` is required on every call; `agentId` where PE requires it (create, remove).
- PE's types exactly as PE declares them in `src/lib/listings/types.ts`: `ListingSummary`, `ListingDetail`, `ListingPhotoView`, `ListingImportResult`, `ListingStatusEventPayload`, each route's answer (`ListingListResponse`, `ListingCreateResponse`, `ListingPatchResponse`, `ListingConflictResponse`, …), `LISTING_STATUSES`. Request shapes whose keys are PE's whitelists: `LISTING_FACT_FIELDS`, `LISTING_CREATE_FIELDS`, `LISTING_PATCH_FIELDS`, `LISTING_PHOTO_PATCH_FIELDS`; `LISTING_REQUEST_KEY_PATTERN`; `LISTING_LIST_MAX_LIMIT` (100).
- Hand entry always sends a `requestKey` (made when the caller gives none: `newListingRequestKey()`), returned in every outcome and, when `create` throws after sending, on the error as `listingRequestKey` (a `ListingInputError` thrown before sending carries none).
- Outcomes, never thrown: `ListingCreateOutcome` (`created`, `joined`, `replayed`, `request_key_reused`) and `ListingUpdateOutcome` (`updated`, `merged`, `row_version_conflict`, `rekey_conflict`; a conflict carries the current listing). Any other 409 throws `RelloError` as it came. `create` and `update` check the outline of a 2xx answer only (a `listing` with a string `id` and a number `rowVersion`, the route's flags, `notApplied`) and throw `RelloError` when it is missing; the other calls return PE's 2xx body unchecked.
- `ListingInputError` (`field`): a call PE would refuse for want of a tenant, an agent, a valid requestKey, limit, status or rowVersion, or a photo, is refused before any fetch.
- Pinned to PE: tests/fixtures/pe-d20a77a6/ holds PE's `types.ts` and `validate.ts` at d20a77a6, verbatim, with their sha256 in SOURCE.json. `tests/listings-pe-types-sl4.test.mjs` fails, naming the type, field list or pattern, when the client differs from them. To follow a PE change, copy the new files there and update SOURCE.json.
- `ListingPhotoUploadErrorResponse` (`ListingErrorResponse & { retryable?: boolean }`), the client's own type for uploadPhoto's error body: PE's photo route sends `retryable: true` with 503 `PHOTO_STORE_FAILED`, which PE's `ListingErrorResponse` doesn't declare (PLATFORM AUDIT 464 GD-8235). The pinned copy of PE's file stays verbatim.
- `ServiceClient.delete(path, tenantId?)`. Only `listings.uploadPhoto` sends multipart (a private option of the transport); the public `post` and `patch` send every body as before, a `FormData` included (`JSON.stringify` with `application/json`: PLATFORM AUDIT 464 GD-8234). Every existing call sends exactly what it sent before.

## v2.62.0 — 2026-12-16

### Fixed — the service-bearer guard answers 503, not 401, when it cannot check a key (Platform KA 4721; PLATFORM AUDIT 373 CLEAR WITH FOLLOW-UPS)

Fixes DISCOVERED-API-CLIENT-SERVICE-BEARER-GUARD-ANSWERS-401-WHEN-THE-KEY-REGISTRY-IS-UNREADABLE-261214. `createServiceBearerGuard`'s signature, return type and `ServiceBearerGuardConfig` are unchanged. Only the answer to "I could not check your key" changes.

- **503 `KEY_STORE_UNAVAILABLE`** with `Retry-After: 60` when:
  - `getValidator()` returns null (was 401 `BEARER_UNAVAILABLE`);
  - the validator throws (was 401 `BEARER_VALIDATION_ERROR`);
  - the validator returns null and its `reasonFor(request)` reports a store reason: `no-cache`, `auth-refused` or `stale-cap-exceeded` (was 401 `BEARER_INVALID`).
- The body keeps the old code as `legacyCode`.
- Each 503 logs one `console.error` with the reason and path, never the token. A `reasonFor` that throws is logged by class name only.
- **Unchanged:**
  - 401 `BEARER_MISSING`.
  - 401 `BEARER_INVALID` for `no-key-match` and `no-bearer`, and for a null from a validator that reports no reason.
  - 403 `PERMISSION_DENIED`.
- `ValidatorNullReason` is sorted by a `Record` over the whole union, so a new reason does not compile until it is classed.
- Takes effect per app at its repin. HomeReady goes first, for its suppression sender: a 503 is retried in minutes where a 401 was parked until the daily floor.

## v2.61.0 — 2026-12-11

### Added — Property Engine's farm-area routes, each carrying PE's own limits (FARMS F-P3a, Platform KA 3422)

Additive: no existing export, type or method changes. For Rello's "Find a farm" and "Review & buy" (FARMS F-07, HOME INSIGHT KA). The routes are PE #205 (F-04, b16e93c37).

- Four `ServiceClient` methods (bind the client to Property Engine; the caller's platform key, which needs `farm-areas:read`). None takes a tenant: PE reads platform-wide public parcel records and refuses an unknown body key, a `tenantId` among them.
  - `farmAreaSearch(q)` → `GET /api/farm-areas/search?q=` (a 5-digit ZIP or a city).
  - `farmAreaStreets(zip)` → `GET /api/farm-areas/streets?zip=`.
  - `farmAreaSummary({ zip, streetKeys })` → `POST /api/farm-areas/summary`.
  - `farmAreaHomes({ zip, streetKeys, cursor? })` → `POST /api/farm-areas/homes`, one page of at most 500, `nextCursor` until the last.
- PE's limits as constants, each citing its PE file and line at b16e93c37: `FARM_AREA_MAX_STREETS` (1000), `FARM_AREA_MIN_STREETS` (1), `FARM_AREA_MAX_STREET_KEY_LENGTH` (200), `FARM_AREA_MAX_BODY_BYTES` (262144), `FARM_AREA_MAX_HOMES_PER_PAGE` (500), `FARM_AREA_MAX_SEARCH_ZIPS` (30), `FARM_AREA_MAX_QUERY_LENGTH` (100), `FARM_AREA_MAX_CURSOR_LENGTH` (1000), `FARM_AREA_RETRY_AFTER_SECONDS` (30), `FARM_AREA_ERROR_CODES`.
- A request over or under one of them throws `FarmAreaLimitError` (`field`, `limit`, `actual`) before any fetch. Split a selection over 1000 streets.
- A non-2xx answer throws `FarmAreaApiError`: `status`, PE's `code` (null when the body has none, e.g. an auth refusal), `field`, and the transport error as `cause`. No HTTP answer at all stays `RelloUnavailableError`.
- A 2xx is returned only when the whole answer is the route's shape at PE b16e93c37 (AUDIT 242 GD-4853): the loaded / not_loaded branch, every required field, and every list member (search results, streets, homes and their addresses, summary coverage counts and reasons). Optional fields may be absent; present, they must be their type. Anything else, a 2xx body that is not JSON included (GD-4855), throws `FarmAreaApiError` with `status` 200 and `code` and `field` null, whatever the body says. No partial object and no failed read comes back as data or as an empty area.
- Every index of `streetKeys` is checked, holes included (GD-4854): `new Array(1)` or a non-string member throws `FarmAreaLimitError` before any fetch, instead of being sent as `null`.
- PE's request and response types, written out beside the methods (`FarmAreaSearchResponse`, `FarmAreaStreetsResponse`, `FarmAreaSummaryResponse`, `FarmAreaHomesResponse`, `FarmAreaHome`, …).
- `farmAreaSearchIsPartial(answer)`: GD-4829. A city over 30 ZIPs answers 200 with the first 30; `zipsMatched` carries the true count. Callers check this until PE answers 400.
- Not in this release: Harvest Home's farm-batch constants (`MAX_BATCH_SIZE`, `MIN_INTERVAL_SECONDS`): F-P3b, once F-08 merges.

## v2.60.0 — 2026-12-05

### Added — Check Your Rate Team's company-paid texting setup, shapes only (Platform KA 2914, PFP Gateway CT-2 U1)

Additive: every key is optional. Every body the previous release accepted still parses, except one carrying an `officerCount` that is not a whole number ≥ 1: v2.59.0 dropped that unknown key, and this release refuses it as a field issue (PLATFORM AUDIT 208, GD-4348). The setup fee GET's `include` also accepts more values (below). No existing type's required keys or existing code's meaning change.

- `PublicCheckoutRequest` gains optional `officerCount` (an integer ≥ 1: the loan officers signing up, the buyer included). Absent is today's request exactly. Below 1 or not a whole number is a field issue on `officerCount` (`publicCheckoutAddOnIssueCode` returns null for it, as for every non-`addOns` field).
- Two refusal codes in `PUBLIC_CHECKOUT_ADDON_ERROR_CODES`, each 400 in `PUBLIC_CHECKOUT_ADDON_ERROR_STATUS`: `officer_count_not_offered` (the count on a plan where the company does not pay the setup) and `officer_count_out_of_range` (above the plan's limit). Both are Rello's to decide, and Rello sends them only to a request that carried `officerCount`. A reader with an exhaustive `Record<PublicCheckoutAddOnErrorCode, …>` (PFP's `REFUSAL_LINES`) needs a line for each when it re-pins.
- The setup fee GET: `feeSlugQuery.include` accepts `company_setup` beside `usage_terms`, alone or both comma-joined in either order (`usage_terms,company_setup`); no spaces, no repeats, nothing else. A single part stays the bare string, so `include === "usage_terms"` means what it meant. New `FEE_QUOTE_INCLUDES`, type `FeeQuoteInclude`, `feeQuoteIncludes(include, part)` (read a part) and `feeQuoteIncludeParam(parts)` (build the value). Comma-joined because Rello reads the query with `Object.fromEntries`, which keeps only the last repeated key.
- New `companySetupFeeFact` (`{ companyPays: boolean }`, strict) and `setupFeeQuoteWithIncludes`: the 200 when any `include` was sent, i.e. `rateCheckTextFeeQuote` plus optional `companySetup`. ABSENT = unknown (an older Rello, not asked, or a failed read), never null and never defaulted to false. `oneTimeFeeQuote` and `rateCheckTextFeeQuote` are unchanged and still refuse `companySetup`. Opt-in because PFP parses the plain 200 strictly.
- Public pricing: new `publicPricingCompanyPaidTextingSetupSchema` (`{ feeSlug, amountCents, currency }`) for a plan row's optional `companyPaidTextingSetup`, and `publicPricingPlanCompanySetupSchema` to pick that key off a plan row. Plain, not opt-in: PathfinderPro's `parsePricingResponse` and rello-sites' public-pricing read both pick known keys off each plan row and drop the rest (origin/main, 2026-12-05).

## v2.59.0 — 2026-12-04

### Changed (additive) — the roster's login add-on key is the plan's own: Team's, Check Your Rate Team's, or null (Platform KA 2892, PFP Gateway ask 2026-12-04 19:48Z)

For Check Your Rate Team (Platform KA 2886: $249 for 5 loan officers, $39 for each after 5, its own extra-login add-on `pfp-extra-cyr-login`). Every body v2.58.0 accepted still parses.

- `TeamLoginRosterResponse.addOnCatalogKey` and `LoginQuantityNeeded.addOnCatalogKey` (and their schemas `teamLoginRosterResponseSchema`, `loginQuantityNeededSchema`) widen from the literal `"pfp-extra-team-login"` to `TeamLoginAddOnCatalogKey | null`: Team → `"pfp-extra-team-login"`, Check Your Rate Team → `"pfp-extra-cyr-login"`, a plan that sells no extra login (one login, such as Check Your Rate $99 or Pro: its next login is a change of plan) → `null`. The field stays required; any other string is still refused.
- New exports: `TEAM_LOGIN_ADD_ON_CATALOG_KEYS`, `teamLoginAddOnCatalogKeySchema`, type `TeamLoginAddOnCatalogKey`.
- A reader that compared the field to `"pfp-extra-team-login"` must now accept the other key and null before Rello sends them (Rello sends them from the PR that pins v2.59.0).

## v2.58.0 — 2026-12-04

### Added — Rate Check by text's monthly terms on the setup fee GET, opt-in (Platform KA 2891, PFP Gateway S-37)

An officer with no usage row yet (every officer at setup) saw "100 free" with no price: PFP learns the overage price only from `rate_check.usage_changed` rows. Additive: no existing field, schema, type or pinned shape changes.

- `feeSlugQuery` gains an optional `include` (`"usage_terms"` only). Another value, or any other key, is still refused (the schema stays strict).
- New `rateCheckTextFeeQuote` (+ type `RateCheckTextFeeQuote`): `oneTimeFeeQuote` plus two optional keys. `freeAllowance` (an integer above zero; today 100) and `overagePriceCents` (an integer above zero, the active `rate-check-text-overage` fee row read live; `null` = that row is missing or inactive, the same contract as `rate_check.usage_changed`). ABSENT = unknown (an older Rello, or a read that failed): never defaulted.
- Why opt-in: PFP parses the fee GET's 200 with the strict `oneTimeFeeQuote`, so a key it did not ask for would make its fee read "unusable, try again". `oneTimeFeeQuote` is unchanged and still refuses both keys; the 409 `fee_changed` quote is unchanged. A Rello older than v2.58.0 answers `include` with 400 `invalid_field` (field `include`); the caller asks again without it.

## v2.57.0 — 2026-12-04

### Added — `interval`, `amountCents` and `currency` on the Check Your Rate record, for the plan trial's reminder (Platform KA 2888, PFP Gateway ask 2026-12-04 18:55Z)

For PathfinderPro's S-41 plan-trial reminder, which must state "[PRICE] plus applicable tax per [BILLING INTERVAL]", the price shown at enrollment. Additive: no existing field, schema, type or pinned list changes.

- `tenantCyrStateSchema` gains three optional keys beside `trialSource`: `interval` (`"month"` or `"year"`, the billing interval the buyer picked), `amountCents` (an integer above zero, the price shown for that interval, minor units) and `currency` (a non-empty string, `"usd"` today; a plain string so a later currency never refuses the record).
  That one schema is the package's mirror of `billing.addon_changed`, the `cyr` of `GET /api/v1/billing/plan-grants` and the enable push's `cyr` and `addOns`, so the three keys are kept on all of them instead of stripped.
- Sent together or not at all, only while `trialSource` is `"plan"`. A Rello that does not send them yet still parses, and each key stays absent (never defaulted: ABSENT = unknown). A value outside the types above is refused.
- The figures are the ones Rello's checkout recorded at enrollment, so a later change to the plan's price does not change them.

## v2.56.0 — 2026-12-04

### Added — `trialSource` on the Check Your Rate record, and the two Unit B plan-switch refusals (Platform KA 2852, PFP Gateway ask 2026-12-04 13:02Z)

The package side of Rello #2889 (CYR alone Unit B), for PathfinderPro's S-41 unit 4. Additive: no existing field, schema,
type or pinned list changes.

- `tenantCyrStateSchema` keeps `trialSource: "addon" | "plan" | null`, optional on read, instead of stripping it. That
  one schema is the package's mirror of `billing.addon_changed`, the `cyr` of `GET /api/v1/billing/plan-grants`, and
  the enable push's `cyr` and `addOns`. A Rello that does not send it yet still parses, and the key stays absent
  (never defaulted to null); a value other than `addon`, `plan` or null is refused.
- `addOnNotUsableOnPlanErrorSchema` (`409 addon_not_usable_on_plan`, `{ error, message, addOn, needs }`) and
  `planTrialActiveErrorSchema` (`409 plan_trial_active`, `{ error, message }`), with guards
  `isAddOnNotUsableOnPlanError` and `isPlanTrialActiveError`, the code list `PLAN_SWITCH_UNIT_B_ERROR_CODES`, the types
  `AddOnNotUsableOnPlanError`, `PlanTrialActiveError`, `PlanSwitchUnitBErrorCode`, and both added to `PlanSwitchError`.
  Both schemas keep extra fields and require every named field as a non-empty string. They sit ahead of the open
  branch in `planSwitchErrorSchema`, which stays: a malformed body of either code, and any future code, still parses as
  an open refusal. `PLAN_SWITCH_ERROR_CODES` and `PLAN_SWITCH_DEDICATED_ERROR_CODES` are unchanged (existing tests pin
  both).
- Test: `tests/unit-b-codes-trial-source-2852.test.mjs`.

## v2.54.0 — 2026-12-03

### Added — Rate Check by Text → PFP: `rate_check.changed` and `rate_check.usage_changed` (Nurture KA prompt 1392, R-1103)

Kelly, 2026-12-02: a real estate agent's RATE CHECK text shows in PFP (Check Your Rate step 5 and a Pipeline "Rate
Checks" tab, S-35) and each officer gets 100 free a month, then a per-rate-check charge (S-37). Contract:
`RATE-CHECK-EVENTS-CONTRACT-261203.md` v1 (Nurture KA 1391). Additive: no existing schema, type or export changes.

- `rateCheckChangedEvent` (`type: "rate_check.changed"`, `data: rateCheckSnapshot`): one full snapshot of one rate
  check, lane `(tenantId, sessionId)`, `rev` ≥ 1. With `rateCheckScenario`, `rateCheckThreadItem` (at most
  `RATE_CHECK_THREAD_MAX` = 30, oldest first) and the enums `rateCheckTaskState`, `rateCheckSessionState`,
  `rateCheckReason`, `rateCheckPricingOutcome`, `rateCheckOccupancy`, `rateCheckProperty`, `rateCheckThreadKind`.
- `rateCheckUsageChangedEvent` (`type: "rate_check.usage_changed"`, `data: rateCheckUsageSnapshot`): the officer's
  count for one month, lane `(tenantId, relloUserId)`, with `rateCheckUsageCharge` and `rateCheckChargeStatus`.
- `rateCheckMonth`: `YYYY-MM`.
- Every object is strict, and every key is always present (`null` where the contract allows it, never absent). The
  envelope is the billing outbox's, as `setupChargeChangedEvent`.
- Types: `RateCheckSnapshot`, `RateCheckChangedEvent`, `RateCheckUsageSnapshot`, `RateCheckUsageChangedEvent`,
  `RateCheckScenario`, `RateCheckThreadItem`, `RateCheckUsageCharge` and one per enum. Exported from the package root
  (ESM and CJS).
- Test: `tests/rate-check-events-1392.test.mjs` (both entries).

### Changed in review (NURTURE AUDIT 34 HOLD N8-270 / N8-271; contract §7, Nurture KA R-1109)

- The schemas check only what the contract names: ids are non-empty strings (no alphabet, no 64 cap); `code` is an int
  ≥ 0; `agentName`, `charge.message` and the `assumed`/`derived` items have no length limits; `quoteUrl` is a non-empty
  string (no URL parse, no 2048 cap); `rate`/`apr` are ≥ 0 with no upper limit; `currency` is a non-empty string. Kept:
  E.164 phones, nothing negative, rev ≥ 1, month `YYYY-MM`, thread ≤ 30, uuid, ISO times, strict objects.
- Both envelopes refuse an event whose `tenantId` differs from `data.tenantId` (the issue names both).
- (AUDIT 34 N8-272, R-1111) `quoteUrl` is a string or null and `currency` a string, an empty one included: §7 names
  "non-empty" for ids only. The sender sends `quoteUrl: null`, never `""`, when no link went back.

## v2.53.0 — 2026-12-02 (draft; untagged)

### Added — Refi Radar bought at checkout with the plan (Platform KA prompt 2663, N-8)

Kelly, 2026-12-01: Refi Radar is bought at checkout with the plan ("when someone toggles on refi radar, it needs to
change the total at the top like it does for add check your rate" / "not added from the dashboard"). Map: PFP Gateway
`MAP-N8-REFI-RADAR-AT-CHECKOUT-261202.md` §3 row 1. Additive for a body that does not carry Refi Radar.

- `PUBLIC_CHECKOUT_ADDON_KEYS` gains `"refi-radar"` (appended: `["check-your-rate", "pfp-extra-signature",
  "refi-radar"]`). The request's `addOns.max(keys.length)` and the pricing listing's `catalogKey` enum follow it.
- `PUBLIC_CHECKOUT_REFI_RADAR_QUANTITY` = 1, exported from the package root (ESM and CJS) for spokes to import.
  `publicCheckoutRequestSchema` refuses a `refi-radar` line whose quantity is not exactly 1 as
  `addon_quantity_out_of_range`, like Check Your Rate's rule.
- `PUBLIC_CHECKOUT_ADDON_ERROR_CODES` gains `addon_already_active` (409, `PUBLIC_CHECKOUT_ADDON_ERROR_STATUS`): Rello
  answers it when the buyer's existing account already has the add-on (Refi Radar: a comp or a live item). The schema
  never decides it.
- Test: `tests/public-checkout-refi-radar-2663.test.mjs` (both entries); `public-checkout-addons-2504.test.mjs`'s key
  and code lists follow.

## v2.52.0 — 2026-12-01 (draft; untagged)

### Added — a card at Check Your Rate trial start for an account with no card (Platform KA prompt 2605)

Kelly, 2026-12-01: a Check Your Rate trial started on an account with no card on file takes the card when the trial
starts. Contract: Platform `CONTRACT-CYR-CARD-AT-TRIAL-START.md` §2.8, accepted by PFP Gateway (K-1966). Additive:
no existing schema, type or export changes.

- `addOnStartRequestSchema` (still `.strict()`) gains optional `cardReturn`: `addOnStartCardReturnSchema`
  `{ successUrl, cancelUrl }`, each a URL of at most 2048 characters, strict. Sent on every Check Your Rate trial
  start; Rello uses it only when there is no card (https on the calling app's own host, passed to Stripe verbatim).
- `ADD_ON_START_REQUIRES_PAYMENT_METHOD` = `"REQUIRES_PAYMENT_METHOD"`, and
  `addOnStartRequiresPaymentMethodSchema`: the 200 `{ success: true, data: { status: "REQUIRES_PAYMENT_METHOD",
  checkoutUrl, checkoutSessionId, expiresAt } }` (`expiresAt` an ISO datetime with offset). Nothing was started; the
  buyer goes to `checkoutUrl` (a Stripe-hosted setup-mode page), and Rello starts the trial when Stripe reports the card
  saved (`billing.addon_changed`, TRIALING, as for any start).
- `addOnStartResultSchema` = `z.union([addOnStartRequiresPaymentMethodSchema, addOnStartResponseSchema])`, the
  requires-payment arm first. `addOnStartResponseSchema` is unchanged and requires `tenantAddOnId`, so no body matches
  both arms.
- `ADD_ON_START_ERROR_CODES` gains `card_return_url_refused` (400, with `field`). New reasons on existing codes ride on
  `addOnStartErrorSchema`'s `.loose()`, with no reason enum: `payment_method_required` + `reason: "card_return_missing"`
  (402), and `addon_state_unknown` + `reason: "card_state_unknown"` (409; unknown, never "no card").
- Types: `AddOnStartCardReturn`, `AddOnStartRequiresPaymentMethod`, `AddOnStartResult`. Exported from the package root
  (ESM and CJS) beside the existing add-on start exports.
- Test: `tests/cyr-card-at-trial-start-2605.test.mjs` (both entries).

## v2.51.0 — 2026-11-30 (draft; untagged)

### Changed in review (PLATFORM AUDIT 186, GD-4000; Platform KA prompt 2543)

- `publicCheckoutRequestSchema.metadata` is `z.unknown().optional()`: it passes through in any
  shape, never refused and never dropped. The first draft dropped a non-object `metadata`, which
  broke Rello's base behaviour for an array or a string (its route enumerates `metadata ?? {}`, so
  `["campaign"]` reached Stripe as `caller_0`). The inferred type of `metadata` is now `unknown`.

### Added — the public checkout request with add-on lines (PFP one checkout, Platform KA prompt 2504)

- `publicCheckoutRequestSchema`: the body of Rello's `POST /api/public/checkout`, which Rello now
  validates with this schema instead of a hand parser. The fields it had before read exactly as
  before (unknown top-level keys dropped, a non-string `customer.name` ignored, `metadata` any keys,
  `homeownerTier` checked by Rello). New: optional `addOns`, a list of `{ catalogKey, quantity }`
  (`publicCheckoutAddOnSchema`, strict, so a line can never carry a price). Absent or `[]` is
  today's request.
- `PUBLIC_CHECKOUT_ADDON_KEYS` = `check-your-rate` (quantity exactly 1, started by Rello after the
  payment on its own subscription) and `pfp-extra-signature` (1..`PUBLIC_CHECKOUT_ADDON_MAX_QUANTITY`
  = 100, a second line on the plan subscription; Rello also refuses above the add-on's
  `metadata.maxQuantity` when set).
- `PUBLIC_CHECKOUT_ADDON_ERROR_CODES` and `PUBLIC_CHECKOUT_ADDON_ERROR_STATUS`: `addon_not_offered`,
  `addon_included_in_plan`, `addon_quantity_out_of_range`, `addon_duplicate` (400),
  `addon_price_not_configured`, `idempotency_key_reused` (409). `publicCheckoutAddOnIssueCode(issue)`
  names the code of a schema issue inside `addOns` (null for other fields).
- `publicCheckoutPricingAddOnSchema`: one add-on on one plan of `GET /api/public/pricing`
  (catalogKey, name, monthly/yearly cents or null, maxQuantity or null).

## v2.50.0 — 2026-11-28 (draft; untagged)

### Added — the licensed-agent batch match contract (Home Insight HI-22, Platform KA prompt 2408)

- `LicensedAgentMatchRequest`, `LicensedAgentMatchResult`, `LicensedAgentMatchResponse` (with
  `LicensedAgentMatchInput`, `LicensedAgentMatchCandidate`, `LicensedAgentMatchConfidence`,
  `LicensedAgentMatchLicenseStatus`): the contract of Property Engine's
  `POST /api/licensed-agents/match` (`licensed-agents:read`), for Rello's HI-40. Types only:
  `dist/index.js` and `dist/index.cjs` gain no code.
- `src/types/licensed-agent-match.ts` holds the block copied verbatim from Property Engine
  `src/lib/licensed-directory/api-types.ts`; PE's
  `scripts/check-licensed-agent-match-contract.mjs` fails when the two differ after whitespace is
  normalized. Change the contract in PE first.
- Tag after the PE route merges (the merge unit), so the tag never names a contract PE does not serve.

## v2.49.0 — 2026-11-28 (draft; untagged)

### Added — `tenant.hubDomain` on the tenant-enable payload (Home Insight HI-21)

- `tenantEnablePayloadSchema.tenant.hubDomain`: `z.enum(HUB_DOMAINS).optional()`,
  `HUB_DOMAINS` from `@rello-platform/slugs` (`THEHOMESCOUT`, `HOMEINSIGHT`).
  Rello's tenant push returns `safeParse(payload).data`, and `tenant` is a plain
  `z.object`, so before this release the key was stripped and never reached a
  spoke. Absent stays absent (an older Rello is unknown, never a default); a
  value outside `HUB_DOMAINS` is refused.
- `@rello-platform/slugs` moves from `#v0.7.0` to `#v0.15.0` (HI-01, merge
  commit `0f1891547375135d3fae2aaba85b8fe13ad69ec4`), the first slugs release
  with `HUB_DOMAINS`. The draft first pinned the untagged PR head
  `9a397b1c8c532172a46dbf8fe182bbfb7eaba148`; the tag's tree is identical.
- api-client now imports a VALUE from slugs (before: types only, erased at
  build), so `dist/` requires `@rello-platform/slugs` at runtime in both the ESM
  and the CJS build. slugs was already in `dependencies`.

## v2.48.0 — 2026-11-23

### Added — an optional discount code on the plan switch (D65 step 3, Platform KA prompts 1694 and 1735)

- `planSwitchPreviewQuerySchema` and `planSwitchRequestSchema` take an optional
  `promotionCode`: the human-typed code, trimmed, at most
  `PLAN_SWITCH_PROMOTION_CODE_MAX_LENGTH` (200) characters. Empty or blank is
  absent, so a caller that sends nothing (or `""`) gets exactly today's answer.
  `PlanSwitchRequest.promotionCode` for callers. A POST code needs the
  `previewId` of the preview asked with the same code.
- `PlanSwitchPreviewResponse.promotion` (optional; schema too): `{ code,
  discountAmount, coupon }`, Stripe's spelling, Stripe's discount amount on the
  preview invoice, and the coupon's terms as Stripe states them.
  `subscriptions[].total` and `amountDueNow` are already Stripe's discounted
  totals; PFP computes nothing.
- `PLAN_SWITCH_ERROR_CODES` adds the code refusals (400): `code_not_found`,
  `code_expired`, `code_inactive`, `code_used_up`, `code_not_for_plan`,
  `code_not_for_account`, `code_not_applicable`,
  `promotion_code_requires_preview`. Each refuses the code only; the same
  switch without a code is unaffected. They parse through the open branch of
  `planSwitchErrorSchema`, as every non-dedicated code does.
- `PREVIEW_STALE_REASONS` adds `promotion_code_changed` (409 `preview_stale`):
  the POST's code is not the code the preview was quoted with.
- Rello side: kellydavidsansom/Rello #2623 (D65 step 3). It pins this version
  and deletes its local bridge (`promotion-contract.ts`) in the same PR.
- Additive, on top of v2.47.0 (the add-on `key`). Nothing else changes.

## v2.47.0 — 2026-11-22

### Added — each add-on's catalog key on the add-ons read (PFP Gateway U6 matching; Platform KA prompt 1697)

- `v1AddOnReadSchema` items (RECURRING and ONE_TIME) gain `key`: the row's
  stable catalog key, Rello's `addOnCatalogKeyOf(metadata)` (metadata.catalogKey,
  else metadata.featureSlug, trimmed). Match add-ons on `key`, never on `name`:
  a rename in Platform Admin keeps the key (the Gateway KA found
  "Extra Team Login" where a spec said "Extra Team login").
- Three states, never collapsed: a string is the key; `null` means Rello
  answered and the row has none (never `""`, which is refused); **absent** means
  a Rello that predates the field. The field is `.optional()` so the served
  bodies captured at Rello dd8e6c00c, and any Rello not yet deployed with it,
  still parse. Absent is NOT "no key": a caller that needs a key treats absent
  as unknown.
- Rello side: kellydavidsansom/Rello branch billing/addons-read-catalog-key
  (DRAFT). Deploy order: Rello first, then consumers bump to this version.
- Additive. Nothing else changes.

## v2.46.2 — 2026-11-22

### Fixed — the backstop cap counts ids a flush is carrying (GD-2825, PLATFORM AUDIT 131 prompt 1623; Platform KA prompt 1625)

- v2.46.1 took the flushed ids out of the pending map before the request
  settled, and the add site judged "existing id" and "room under the cap" from
  that map alone. During a flush, an in-flight id's next use could be refused
  at a full map, and new ids took its slot (10,500 distinct ids pending after
  a 503).
- The ids of the in-flight snapshot are now held in a set until the flush
  settles: cleared on 2xx, and after the put-back on failure. An id that is
  pending OR in flight always counts. A new id is admitted only while fewer
  than `USAGE_MAX_PENDING_KEYS` distinct ids are unacknowledged (pending ∪ in
  flight), so that bound holds at every moment, including after a failed
  flush's put-back.
- Everything else from v2.46.1 is unchanged.

## v2.46.1 — 2026-11-22

### Fixed — a registry refresh no longer deletes pending usage (GD-2803, PLATFORM AUDIT 131; Platform KA prompt 1620)

- v2.46.0's registry refresh dropped every pending count whose key id was no
  longer listed. A key revoked, expired or retargeted after it was used still
  had those successful uses, and after a failed or overlapping flush they were
  gone for good. A refresh now never reads or changes the pending map: the
  registry decides whether a NEW check succeeds, never whether past uses are
  reported. Counts leave the map only in a flush Rello acknowledged (2xx); a
  failure puts them back, as before.
- Backstop: `USAGE_MAX_PENDING_KEYS` (exported, 10,000) distinct pending key
  ids. A NEW id arriving at the cap is not added (the check itself still
  succeeds). Those uses are named in one `console.warn` per flush and returned
  as the new `UsageFlushResult.notRecorded`. Ids already pending keep counting
  past the cap, and a put-back is never dropped. Ids enter only through a
  successful check, so in practice the cap is never reached; it bounds the map
  while Rello refuses every flush.
- Per-request mode is unchanged.

## v2.46.0 — 2026-11-22

### Added — batched key-usage reporting and the caller's tenant (tracking S2b part 1, Platform KA prompt 1613)

Plan: PLATFORM-TRACKING-SYSTEM `PLAN-PLATFORM-TRACKING-SYSTEM-261120.md` §9.1, §9.2. Version read at
2026-11-22: v2.45.0 tagged (newest). Additive: a validator built without `usage` behaves exactly as
v2.45.0, so Property Engine and every other consumer are untouched until they opt in.

- `createPlatformKeyValidator({ …, usage })` — `usage: { mode: "per-request" | "batched", windowMs?
  (900000), alignToAnchorWindows? (true), defer? }` (`PlatformKeyUsageConfig`). Default
  `"per-request"` keeps one `POST /service-keys/touch` per successful check.
- `"batched"`: a successful check adds `keyId → count` to an in-memory map and makes no request.
  `validator.flushUsage()` sends every pending key in ONE `POST /api/v1/platform/service-keys/touch-batch`
  (`{ entries: [{ keyId, count }] }`, ≤ 500 entries, each count ≤ 1,000,000; any excess stays pending).
  Nothing pending sends nothing. A non-2xx answer or no answer puts the counts back for the next window.
  The map holds only ids in the current registry (a key that leaves the registry has its pending counts
  dropped, with one warning), so it is bounded by the registered key count. Returns `UsageFlushResult`
  (`outcome: "disabled" | "empty" | "sent" | "failed"`, `entries`, `total`, `httpStatus`); never rejects.
- The flush is request-driven, never a timer: the first successful check ≥ `windowMs` after the last
  attempt (or creation) that falls inside an anchor window (UTC :00–04, :15–19, :30–34, :45–49, Rello's
  `auth-buffer-flush` windows) hands `flushUsage()` to `defer`. The validator call takes an optional
  second argument `{ defer }` that overrides `usage.defer`: a Worker's `ctx` belongs to one request.
- Batched mode only: after `cacheTtlMs` the registry refresh waits for the next anchor window and serves
  the cached keys until then. A validator that has never loaded the registry still fetches at once.
- `CachedKey` (now exported) and `PlatformCaller` gain `tenantId: string | null | undefined`: a string =
  tenant scope, `null` = platform scope, `undefined` = the registry answer carried no usable `tenantId`
  (scope UNKNOWN, never platform). `callerTenantScope(caller)` returns `tenant | platform | unknown`.
  `isInAnchorWindow(ms)` exported.

## v2.45.0 — 2026-11-20

### Added — the plan switch as client methods, for UPGRADE-TO-RELLO (Platform KA prompt 1545)

Design: PLATFORM-UPGRADE-TO-RELLO `DESIGN-UPGRADE-TO-RELLO-SHARED-261120.md` §D6 (with §D3 preview.ts, §D3(ii)
G-1, §D7), KA ruling 1541. Version read at 2026-11-20: v2.44.0 tagged (newest), no open PR claims v2.45.0
(the only open PR is #10, which takes the next free version when it merges). Additive.

- `billing.previewPlanSwitch(tenantId, q)` → `GET /api/v1/billing/plan-switch/preview`;
  `billing.switchPlan(tenantId, body)` → `POST /api/v1/billing/plan-switch` (APPLIED 200 or OPEN 202);
  `billing.getPlanSwitch(tenantId, operationId)` → `GET /api/v1/billing/plan-switch/[operationId]`.
  `tenantId` is the first argument and travels as `X-Tenant-Id`, like every billing method. Inputs are checked
  with the existing schemas first (a refused input sends nothing; RelloValidationError). Answers are parsed
  with the existing answer schemas; an unreadable 2xx body is thrown as a RelloError carrying it.
  Timeouts: the preview and the POST use the "long" preset (30 s; Rello runs the switch inline for up to 25 s).
- `PlanSwitchApiError` (extends RelloError): every 4xx/5xx answer of those three methods. `status`; `body` =
  `planSwitchErrorSchema` parse of the answer, or `null` when it is not a plan-switch refusal (never a made-up
  code); `raw` = the body as received; `cause` = the transport's original error. A request with no HTTP answer
  stays RelloUnavailableError.
- `PlanSwitchPreviewResponse.apps?: { kept, added, dropped }` (type `PlanSwitchApps`) and `amountDueNow?`
  (minor units; negative = a credit). `PlanSwitchAppliedResponse.relloUrl?` and
  `PlanSwitchOperationResponse.relloUrl?`: `string | null`. Absent stays absent in every case.
- `planClass?` on `tenantPlanGrantsSchema` (the push's `planGrants`) and `planGrantsReadResponseSchema`
  (`GET /api/v1/billing/plan-grants`): a non-empty plain string like `cause` on the same shape, so a class Rello
  adds later never refuses the grants. `PLAN_CLASSES` (`["rello", "app"]`), type `PlanClass`, `isPlanClass()`.
  This package has no schema for `billing.plan_grants_changed` data (Rello defines it locally); these are the two
  plan-grants shapes v2.43.0's `trial` went to.
- `PLAN_SWITCH_ERROR_CODES` gains `no_plan_subscription` (400; 20 codes, the first 19 unchanged). It parses
  through the open branch, as every non-dedicated code does.

### Changed — a non-JSON error body is kept (transport)

`Transport` read an error body with `res.json()` and, on failure, `res.text()`. The failed `json()` had already
consumed the stream, so the fallback always threw and the body was `null` (measured on Node 22: "Body has
already been read"). It now reads the text once and tries JSON. A JSON body is the same value as before; an
empty body is still `null`; a non-empty non-JSON body (an HTML 502) is now its text on `RelloError.body`, for
every method.

Test `tests/plan-switch-methods-1545.test.mjs`. `tests/plan-switch-keep-addons-1446.test.mjs`: the exact count of
19 codes becomes "the 19 stay" (the new file pins all 20).

## v2.44.0 — 2026-11-19

### Changed — the plan-trial refusal's `error` is an open string (PFP Gateway, KA 1457)

Platform KA prompt 1457, KA ruling. Version read at 2026-11-19: v2.43.0 tagged, no open PR claims
v2.44.0 (the only open PR is #10, which takes the next free version when it merges).

- `planTrialStartErrorSchema`'s `error` goes from `z.enum(PLAN_TRIAL_START_ERROR_CODES)` to
  `z.string().min(1)`, the pattern of `addOnChargeOnceErrorSchema` and the plan-switch open branch. v2.43.0's
  enum meant a code Rello adds later did not parse, so PathfinderPro could not read that refusal at all.
  `trial?` and `.loose()` are unchanged; every body that parsed in v2.43.0 parses identically (same
  output); the only new bodies that parse are ones whose `error` is a non-empty string outside the list.
- `PLAN_TRIAL_START_ERROR_CODES` stays the list of nine known codes, and `PlanTrialStartErrorCode` is
  unchanged. Compare `error` against the list; a code not in it is a refusal you cannot name, never "no trial".
- Type-level: `PlanTrialStartError["error"]` is now `string` (was the nine-code union). A caller that
  switched exhaustively on it needs a default branch; no runtime behaviour of a known code changes.
- Unchanged by ruling: timestamps stay strict ISO datetimes; `trial` is accepted on any code.
- Test `tests/plan-trial-error-open-1457.test.mjs`. `tests/plan-trial-1451.test.mjs`: the one assertion
  that an unlisted code is refused is now the opposite (it pinned the enum this version removes).

## v2.43.0 — 2026-11-19

### Added — the once-per-tenant Full PFP plan trial (PFP Gateway G-10R-2t-A, ruling K11a)

Platform KA prompt 1451, built to Agent 5's spec (a5-1450 §(b)). Version read at
2026-11-19: v2.42.0 tagged, no open PR claims v2.43.0 (the only open PR is #10, which
takes the next free version when it merges). Permission: `billing:plan-trial:write`,
@rello-platform/permissions v0.67.0. Additive only: no exported name is removed, an old
body parses unchanged, and an absent `trial` stays absent (never defaulted to `null`).

- `src/types/plan-trial.ts` (new):
  - `planTrialStateSchema` `{ planSlug, startedAt, endsAt }` (ISO instants with an offset allowed).
  - `planTrialStartRequestSchema` `{ trialPlanSlug? }`, strict, 1–100 characters when sent. The slug is
    OPTIONAL (KA amendment 1454: the trial plan is pinned by the pfp-full grant, not by slug), so `{}` parses.
  - `planTrialStartResponseSchema` `{ trialId, trialPlanSlug, startedAt, endsAt, rev }`, `rev` an integer ≥ 0.
  - `PLAN_TRIAL_START_ERROR_CODES` (nine codes: `trial_already_used`, `already_entitled`,
    `not_gateway_tenant`, `switch_in_progress`, `switch_not_allowed`, `unknown_trial_plan` (400: the slug
    sent does not match), `trial_plan_unknown` (409: zero or several Plans carry the pfp-full grant, so the
    server cannot tell which is Full; amendment 1454), `invalid_body`, `plan_trial_unavailable`) and `planTrialStartErrorSchema`
    `{ error, trial? }`, loose. `error` is an enum: an unlisted code does not parse and
    must be treated as unreadable (unknown), never as "no trial". `trial` carries its `status`.
  - Types `PlanTrialState`, `PlanTrialStartRequest`, `PlanTrialStartResponse`,
    `PlanTrialStartErrorCode`, `PlanTrialStartError`.
- `trial: planTrialStateSchema.nullable().optional()` on `planGrantsReadResponseSchema` and on
  `tenantPlanGrantsSchema` (the `plan_grants_changed` data). `null` = no trial; absent = an older
  Rello that does not say.
- Re-exported through `src/types/index.ts` and `src/index.ts`.
- Test `tests/plan-trial-1451.test.mjs`.

## v2.42.0 — 2026-11-19

### Added — keep Refi Radar through a plan switch (PFP gateway G-10R-2b, K1)

Platform KA prompt 1446, built to Agent 1's plan (a1-1442 §(b)). Version read at
2026-11-19: v2.41.0 tagged, no open PR claims v2.42.0 (the only open PR is #10, which
takes the next free version when it merges). Additive only; every new field is
optional, so an old caller's request and an old server's response still parse and
nothing is added to either.

- `planSwitchPreviewQuerySchema` gains `keepAddOns` (`"refi-radar"`, optional; the param may be
  repeated in the URL, each value checked; absent = drop).
- `planSwitchRequestSchema` gains `keepAddOns: ["refi-radar"]` (array, `.max(1)`, optional);
  `PlanSwitchRequest` gains `keepAddOns?: PlanSwitchKeepAddOn[]`.
- The preview response's `chargeChange` gains optional `refiRadarKept: boolean` (interface and
  zod). Absent is not `false`: an old server's answer parses and the key stays absent.
- `PLAN_SWITCH_ERROR_CODES` gains `addon_not_offered` (400: the tenant doesn't hold Refi Radar,
  or the target plan can't carry it). It is not a dedicated code, so it parses through
  `planSwitchOtherErrorSchema` like every other plain refusal.
- New exports: `PLAN_SWITCH_KEEP_ADDONS` (`["refi-radar"]`) and the type `PlanSwitchKeepAddOn`.
- Prose fix (GD-2346): the `provider_changed` stale reason said "One GET, 0 mutations"; it now says
  the shared reader's two reads, each ≤ 1 bounded retry; 0 mutations. Comment only.
- Test `tests/plan-switch-keep-addons-1446.test.mjs` pins both directions. `tests/pkg2-plan-switch-addon-quantity.test.mjs`
  pinned the exact 18-code list; it now asserts the 18 are still present, and the new file pins all 19.

## v2.41.0 — 2026-11-19

### Added — four named charge-once refusals (PFP Gateway "Match my design")

Platform KA prompt 1440 (ruling 1439). Version read at 2026-11-19: v2.40.0 tagged,
no open PR claims v2.41.0 (the only open PR is #10, which takes the next free
version when it merges). Additive only: the three v2.40.0 codes are unchanged.

- `ADD_ON_CHARGE_ONCE_ERROR_CODES` gains four codes that Rello's route (Rello PR #2519) answers:
  - `request_id_in_use` — 422: one request id reused for a different add-on; nothing charged.
  - `request_id_ambiguous` — 409, GET only: a rare race.
  - `billing_unavailable` — 503: Stripe not configured; nothing claimed.
  - `add_on_not_priced` — 409: a ONE_TIME add-on with no one-time price (distinct from `price_changed`).
- No new error class and no transport change. The client already maps these statuses like every
  other method: a 4xx is thrown at once as `RelloError` with the body kept and is not retried; the
  503 is retried by the transport (three attempts, the same idempotency key each time, so a retry
  is the same charge) and then thrown as `RelloError` 503 with the body. Compare `err.body.error`
  with `ADD_ON_CHARGE_ONCE_ERROR_CODES`.
- `addOnChargeOnceErrorSchema` is unchanged (`error` stays a plain string, `.loose()`), so a code
  added later still parses.
- Test `tests/addon-charge-once-codes-1440.test.mjs` pins the seven-code list and one round trip per
  new code through the client. `tests/addon-charge-once-1419.test.mjs` pinned the exact three-code
  list; it now asserts the three are still present.

## v2.40.0 — 2026-11-19

### Added — the one-time add-on charge (PFP Gateway "Match my design")

Platform KA prompt 1419 (Kelly D55: a $99 one-time charge per request). Version
read at 2026-11-19: v2.39.0 tagged, no open PR claims v2.40.0. Permission:
`billing:addon-charge:write`, @rello-platform/permissions v0.66.0. Rello's route
is built separately; this is the contract it and PathfinderPro import.

- `src/types/addon-charge-once.ts`: `POST` and `GET /api/v1/billing/add-on/charge-once`.
  - `addOnChargeOnceRequestSchema` (strict `{ addOnId, quoteCents }`, integer cents >= 0),
    `addOnChargeOnceRequestIdSchema` (8–128 chars; the idempotency key; one charge per
    request id), `addOnChargeOnceQuerySchema` (`{ requestId }`).
  - `addOnChargeOnceAnswerSchema`, discriminated on `status`: `charged`
    `{ chargeId, amountCents, paidAt }` (200), `declined` `{ message }` (402), `unknown`
    `{ chargeId }` (202: never charge again, read by request id), `manual`
    `{ reason: "no_stripe_customer" | "no_payment_method" }` (200: nothing charged).
  - `addOnChargeOnceErrorSchema` (`{ error }`, `.loose()`) and
    `ADD_ON_CHARGE_ONCE_ERROR_CODES` (409 `price_changed` | `add_on_not_one_time`, 404
    `add_on_not_found`).
  - `ADD_ON_CHARGE_ONCE_IDEMPOTENCY_HEADER` is "X-Idempotency-Key", the name Rello's
    other v1 billing mutations read; the client also sends "Idempotency-Key"
    (`ADD_ON_CHARGE_ONCE_IDEMPOTENCY_HEADER_ALIAS`) with the same value.
- `BillingResource.chargeOneTimeAddOn(tenantId, { addOnId, quoteCents }, requestId)` and
  `getOneTimeAddOnCharge(tenantId, requestId)`: validate before sending, return the answer
  (a 402 `declined` is returned, not thrown), throw the existing RelloError family for 409 /
  404 / 400 / 401 / 403 / 5xx, and throw a RelloError, never an answer, for a body that is not
  one of the four. A throw after the request left the process is unknown, not "not charged":
  read by the same request id.
- Additive only: no existing export, type, method or version line changed.

## v2.39.0 — 2026-11-18

The next minor after v2.38.0 (#19, P-2), set by Platform KA prompt 1335. Built
on main 8903daa8a (v2.38.0) merged into this branch; dist rebuilt from the
combined source. Tag only after Rello's `once` producer is deployed.

### Added — a ONE_TIME add-on's one-time price on the add-ons read (PFP Gateway G-LR Part B)

Platform KA prompts 1323 / 1329; map MAP-ADD-LENDER-REQUEST-261117 §3a / §9.
Rello side: branch a5/glr-partb-billing-read-1323 (GET /api/v1/billing/add-ons).

- `src/types/v1-billing-reads.ts`:
  - `addOnOneTimePriceSchema` { monthly: null, yearly: null, once } — `once` is
    integer cents for one purchase (the price Kelly sets on the add-on), `null`
    only when no one-time price is set (unknown, never $0). The key is always
    present on a ONE_TIME item. Type `AddOnOneTimePrice`.
  - `v1AddOnReadSchema` is now discriminated on `type`: RECURRING keeps
    `price: addOnUnitPriceSchema` exactly as before (no `once` key); ONE_TIME
    takes `price: addOnOneTimePriceSchema`. Before this, zod's default object
    stripped an unknown `once`, so a caller parsing Rello's answer would have
    lost the price silently.
- Test: `tests/glr-partb-add-on-once-price.test.mjs` (red at v2.37.0 on 3
  assertions + 1 missing export; green 5/5; full suite 238/238 at v2.37.0,
  250/250 after main v2.38.0 was merged in).

## v2.38.0 — unpublished (not tagged)

### Added — the embed token and F2 tenant app access (PFP Gateway P-2)

`package.json` reads 2.38.0; no tag is cut here. The tag waits for the Rello
P-2 PR's re-audit (AUDIT 114, round 2) and the KA. Merged onto main after
v2.37.0 (#18) was tagged (Platform KA prompt 1328); dist rebuilt from the
merged sources.

Map MAP-P2-EMBED-TOKEN-F2-261118.md (sha256
114f1378ecda0a07cf5c5ba402c9481ffd8b99ea5453465e16746d7f046d7768), Platform
KA prompt 1306. New `src/types/embed-token.ts`:

- Mint, PathfinderPro → Rello `POST /api/v1/embed-tokens`:
  `embedTokenMintRequestSchema` (strict; `agentId`, `surface` identity |
  rate-widget) and `embedTokenMintResponseSchema` (strict; `token` starting
  `rpe_`, ISO `expiresAt`, `audience` "home-scout", `scope`, `tenantId`,
  `agentId`). `EMBED_SURFACE_SCOPE` maps identity → hs:identity-editor and
  rate-widget → hs:rate-widget.
- Verify, Home Scout → Rello `POST /api/v1/embed-tokens/verify`:
  `embedTokenVerifyRequestSchema` (strict; `token`) and
  `embedTokenVerifyResponseSchema`, a union on `valid` (`true` with tenantId,
  agentId, scope, expiresAt; `false` with reason expired | revoked |
  unknown_token). A 503, a timeout or an unparseable body is UNKNOWN, never
  `valid: false`.
- F2, Home Scout → Rello `GET /api/v1/platform/tenant-app-access?tenantId=`:
  `tenantAppAccessResponseSchema` (strict; `tenantId`, `servable`).
- `EMBED_TOKEN_ERRORS` (six `{ error }` codes) and `EMBED_TOKEN_ERROR_STATUS`;
  postMessage types `EMBED_TOKEN_REFRESH_MESSAGE` ("pfp-embed:token-refresh"),
  `EMBED_TOKEN_MESSAGE` ("pfp-embed:token") and `EMBED_SESSION_EXPIRED_MESSAGE`
  ("pfp-embed:session-expired").

Tests: tests/p2-embed-token-f2.test.mjs, red 9/9 before the schemas existed,
green 9/9 after; full suite 219/219.

GD-2256 (PLATFORM AUDIT 114, KA 1328): `EMBED_TOKEN_ERRORS` now also names the
routes' two 400s, `UNKNOWN_FIELD` (body carries `field`) and `invalid_body`
(body carries `message`); `EMBED_TOKEN_ERROR_STATUS` maps both to 400 and its
type is `400 | 404 | 409 | 503`. The shared v1 auth answers (401
Unauthorized; 403 Forbidden / caller app not allowed / tenant header mismatch /
app not enabled for tenant; mint's 429) stay out of the map and are documented
beside it. tests/gd2256-embed-token-400-codes.test.mjs: red 0/3, green 3/3;
full suite 245/245.

## v2.37.0 — 2026-11-17

### Added — Rello's tenant-bound v1 billing reads, the add-on start, and zod for the v2.36.0 answers (PFP Gateway P-1)

Platform KA prompt 1221, rulings 1247 / 1248 / 1261; spec SPEC-PFP-GATEWAY.md
§4.2 / §4.3. Rello side: P-1's PR (requireV1TenantMatch, GET
/api/v1/billing/plan-grants, GET /api/v1/billing/add-ons). Version read at
2026-11-17: v2.36.0 tagged (#17), no open PR claims v2.37.0 (#10 takes the
next free version when it merges).

- `src/types/v1-billing-reads.ts`, one contract for Rello's routes and
  PathfinderPro's callers:
  - The §4.2 tenant 403 texts: `V1_TENANT_MATCH_ERRORS`,
    `appNotEnabledForTenantError(slug)`, `v1TenantMatchErrorSchema`.
  - Plan-grants read: `planGrantsReadResponseSchema` { rev, grants, planSlug,
    cyr }. `cyr` is REQUIRED and nullable (the tenant's effective Check Your
    Rate record, the `tenantCyrStateSchema` shape; null = never held; a body
    without the key is refused, A-286). `canceledAt` is null on this read,
    CANCELED included (ruling 1261): use `occurredAt` as the cancel time.
    `PLAN_GRANTS_READ_ERROR_CODES` (404 `no_plan_grants`, 503
    `plan_grants_unavailable`).
  - Add-ons read: `v1AddOnsReadResponseSchema` — the caller's add-ons with
    `price` { monthly, yearly } in integer cents (null = unknown, never $0; a
    determined 0 is a real 0) and this tenant's `tenantAddOn` or null, whose
    `quantityRev` is a decimal string (a BIGINT). `ADD_ONS_READ_ERROR_CODES`
    (503 `add_ons_unavailable`). Needs `billing:read` granted to pathfinder-pro
    and carried on PFP's key before PFP can call it.
  - The add-on start (R1, as served at Rello 0ae41a132):
    `addOnStartRequestSchema` (strict: addOnId, quantity?, trial?,
    quantityRev? as an integer or a 1–18 digit string),
    `ADD_ON_START_IDEMPOTENCY_HEADER` ("X-Idempotency-Key"),
    `addOnStartResponseSchema` ({ success: true, data: { tenantAddOnId,
    status, trialEndsAt? } }), `addOnStartErrorSchema` (`.loose()`, so a code's
    fields like `needsPaymentMethod` / `coveredSeats` are kept) and
    `ADD_ON_START_ERROR_CODES` (R1's ten, with `addon_price_not_configured`
    the 409 for a missing TEAM/DEFAULT price, carrying `family`, `interval`
    and `addOnId`; see GD-2250 below).
  - GD-2250 (AUDIT 111, KA 1325): the list named `addon_pricing_not_configured`
    and omitted `addon_price_not_configured`, the code Rello main sends
    (`src/lib/billing/cyr-price.ts`, forwarded by `POST /api/v1/billing/add-on`).
    The list now names `addon_price_not_configured`. `addon_pricing_not_configured`
    is removed: at Rello origin/main a8cf79a8e (contains b654fdafe) nothing
    sends it; its only occurrence is a comment in
    `src/lib/billing/v1/add-on-unit-price.ts`. The list was introduced in this
    unreleased version, so v2.36.0 callers lose nothing. `code` stays an open
    string, so a body carrying the old spelling still parses.
- Zod for the answers v2.36.0 shipped as types only:
  - Roster (`src/types/roster.ts`): the six answers, `rosterErrorSchema`
    (`code` a plain string, `.loose()`), `isRosterErrorCode`, and the three
    exact refusals.
  - Plan switch (`src/types/billing-switch.ts`): preview, applied / open
    (discriminated on `status`), operation, `switch_in_progress`, the other
    refusals, and `planSwitchErrorSchema`.
  - 409 `members_exceed_target`: `{ error: "members_exceed_target",
    activeMembers, targetLimit, message? }`, strict, non-negative integers —
    the plan-switch envelope with X1's counts (ruling 1248 Q2).
  - `planSwitchErrorSchema` parses a dedicated code only through its own
    schema (AUDIT 111 GD-2146, KA 1275). `planSwitchOtherErrorSchema`, the open
    branch, refuses `members_exceed_target`, `preview_stale` and
    `switch_in_progress` (`PLAN_SWITCH_DEDICATED_ERROR_CODES`), so a malformed
    one is refused rather than accepted. Every other code parses there,
    including a future one.

### Changed — `PlanSwitchError` (type only; no known consumer)

- `PlanSwitchError`'s `members_exceed_target` branch now requires
  `activeMembers` and `targetLimit`: the envelope ruled in 1248. In v2.36.0 it
  was part of the generic `{ error, message? }` branch. A value assigned as
  `{ error: "members_exceed_target", message }` with no counts no longer
  compiles (AUDIT 111 GD-2147).
- KA compatibility exception (1275): the KA checked every app's origin/main for
  `PlanSwitchError` outside tests and found 0 consumers.
- Every schema is `satisfies z.ZodType<Interface>`, so it can't drift from its
  type.

Tests, red on v2.36.0's dist (16 of 16) and green on this one (plus
`tests/gd2146-plan-switch-error-family.test.mjs`: the auditor's five malformed
bodies are refused, and well-formed, non-dedicated and future codes still
parse; red 3 of 4 on the first v2.37.0 head):
- `tests/p1-v1-billing-served.test.mjs` parses Rello's REAL served bodies
  (`tests/fixtures/rello-v1-billing-served-dd8e6c00c.json`, captured from
  Rello's own route tests on real Postgres). It covers plan-grants 200s in
  every cyr status, the refusals, the 403s, the add-ons read, and the start's
  200s and refusals.
- `tests/p1-v1-billing-reads-zod.test.mjs` covers the roster against
  `tests/fixtures/rello-roster-served-c4fceb59e.json` (real bodies). Its
  plan-switch fixtures are HAND-WRITTEN, because no Rello route serves plan
  switch yet.

## v2.36.0 — 2026-11-16

### Added — the G-10R + G-EXTRAS contract: plan switch and add-on quantity (PFP Gateway PKG-2)

Plan a7-1147 §F/§H/§P (AUDIT 106 CLEAR WITH FOLLOW-UPS, KA ruling 1163),
spec SPEC-PFP-GATEWAY.md G-10R (D47, K-248, H-172), Platform KA prompt 1199.
One contract for Rello's v1 billing routes and PathfinderPro's callers:
`src/types/billing-switch.ts`. Version read at 2026-11-16T23:24:48Z: v2.35.0
tagged (#15), no open PR claims v2.36.0 (#10 takes the next free version when
it merges, per the rule above).

- Preview: `planSwitchPreviewQuerySchema` (strict; `targetPlanSlug`, optional
  `interval`) and `PlanSwitchPreviewResponse` with `previewId`, `expiresAt`,
  `prorationDate`, `requiresConfirmation`, per-subscription lines and
  `chargeChange`.
- POST: `planSwitchRequestSchema` (strict: no tenant, no D47 options) with
  `previewId` and `confirmedChargeChange`. The latter parses as `unknown` on
  purpose: a non-boolean reaches switchPlan()'s `=== true` check and answers
  `confirmation_required`, never `invalid_body`. Callers type the body as
  `PlanSwitchRequest` (`confirmedChargeChange?: true`). Responses: 200 APPLIED,
  202 OPEN, and the operation GET.
- `PLAN_SWITCH_ERROR_CODES` (18): `confirmation_required`, `preview_stale`,
  `preview_consumed`, `use_plan_switch`, `stale_switch`, `switch_in_progress`,
  `not_armed`, `provider_unreadable`, … ; `PREVIEW_STALE_REASONS`
  (`inputs_changed` | `provider_changed` | `expired`) and
  `previewStaleErrorSchema`, whose `reason` is optional and a plain string on
  the wire, so a later reason never makes an older PFP refuse the answer.
- `tenantEnablePayloadSchema.addOns`: an optional array of add-on state
  records (the `cyr` shape), one per feature. Absent = an older Rello; none = [].
- Add-on quantity PATCH (R1's route, generalized by X1), typed exactly as R1
  serves it (#2381 @ 8afad20dc5; fix round 1202, AUDIT 106 GD-1971..1973):
  - `addOnQuantityRequestSchema` (strict; `quantity` ≥ 0, `quantityRev` a
    non-negative number or a digit string). The key travels in the
    `X-Idempotency-Key` header, 8–128 characters
    (`ADDON_QUANTITY_IDEMPOTENCY_HEADER`, `ADDON_QUANTITY_IDEMPOTENCY_KEY_LENGTH`).
  - `addOnQuantityResponseSchema` / `AddOnQuantityResponse`: R1's five fields
    (`tenantAddOnId`, `quantity`, `quantityRev` as a string, `billedQuantity`,
    `superseded`); `status` and `subscriptionCanceled` are optional, added by X1.
  - `ADDON_QUANTITY_ERROR_CODES` (12 domain codes) and
    `ADDON_QUANTITY_IDEMPOTENCY_ERROR_CODES` (`IDEMPOTENCY_KEY_REQUIRED`,
    `_INVALID`, `_CONFLICT`).
  - `addOnQuantityErrorSchema` / `AddOnQuantityError` parse every refusal the
    route gives, including the codeless ones (`{ success: false, error }` for
    400 invalid body, 404, 403, 500, 503; `{ error }` from the auth and
    tenant-app guards) and an unknown later code; extra fields are kept. The
    exact domain branches: `extraMlosExceedQuantityErrorSchema`
    (`{ activeLoginless, quantity }`) and `membersExceedQuantityErrorSchema`
    (`{ activeMembers, quantity }`), narrowed with
    `isExtraMlosExceedQuantityError` / `isMembersExceedQuantityError`.
  The envelope is R1's: `{ success: false, error: <message>, code, ...extra }`.

Tests: tests/pkg2-plan-switch-addon-quantity.test.mjs, red 8/8 on the v2.35.0
dist, green after compile; 10 mutants, each killed by a named test.
Fix round (prompt 1202): tests/pkg2-addon-quantity-wire-1202.test.mjs and
tests/types/pkg2-addon-quantity-wire.fixture.ts, red 6/6 at ddc94cde2, green
after; 4 mutants (one or two per finding), each killed.

## v2.35.0 — 2026-11-16

Rebased onto v2.34.0 (#16, the G-SETUP + G-A2P contract, Platform KA prompt
1197). It contains every earlier release, and #16's exports and types are unchanged.

### Added / changed — the X2b team-member contract (PFP Gateway X2b, D33)

Platform KA prompt 1171 (plan a4-1151 ruled: "keep everyone working, derive
'over by N' on read, one AdminNotification, never auto-deactivate or delete").

- `teamMemberSignInLinkRequestSchema` now requires `requestId` (8–200 chars).
  A resend is one owner click and one email: a retry after a lost answer
  replays with the same requestId and sends nothing more. BREAKING against
  v2.33.0's shape, which nothing called yet (PathfinderPro's caller is not built).
- `TeamMemberSignInLinkResponse` `{ userId, signInEmail: "queued", replayed }`.
- `GET /api/provisioning/team-member` — the logins read:
  `teamLoginRosterQuerySchema` `{ tenantId, actingRelloUserId }` (strict), and
  `TeamLoginRosterResponse` `{ included, purchased, capacity, members, overBy,
  addOnCatalogKey: "pfp-extra-team-login", people }` with
  `TeamLoginRosterMember` rows. Everything is derived when read; nothing is stored.
- `ROSTER_ERROR_CODES` gains `cannot_remove_owner` (409): an owner's login is not
  removed through the roster route.
- `AlreadyMember` `{ code: "already_member", userId, isActive }`.

## v2.34.0 — 2026-11-16

### Added — the G-SETUP + G-A2P contract: setup charge and texting registration (PFP Gateway)

Plan a6-1143 §D (Platform KA prompts 1143 / 1160 / 1172), spec
SPEC-PFP-GATEWAY.md rev 10.31 §4.12d item 6, the Platform KA's 2044Z contract
pins, H-173, GD-1761 and GD-1763. One contract for Rello's routes and
PathfinderPro's callers and receivers: `src/types/sms-setup.ts`.

- Charge lane: `setupChargeRequest` (strict, no amount, `quoteVersion`
  required), `setupChargeStatus` (7 values incl. `voided`),
  `setupChargeEnvelope`, `chargeConflict`.
- The fee GET (`GET /api/provisioning/setup-charge/fee`) is contract:
  `feeSlugQuery` (the tenant comes from the key, never a parameter),
  `oneTimeFeeQuote` (with `quoteVersion`), `feeNotFound`, `internalError`
  (`requestId` required).
- H-173: `quoteVersion` on the quote and on the POST body;
  `feeChangedConflict` = `409 { error: "fee_changed", quote }` with the CURRENT
  quote (also when `isActive: false`). It replaces `fee_inactive`.
- GD-1763: `business_suspension_final` is a code in both `chargeConflict` and
  `registrationConflict`, with that lane's envelope or `null` when the MLO has
  no row in it (POST sms-registration, POST setup-charge, POST …/otp). No new
  wire status: waiting MLOs read `rejected`, then `refunded`.
- Registration lane: `smsRegistrationRequest` (strict; `attachToBusiness` and
  any other unknown key are refused; a bare 2nd+ MLO STANDARD body parses and the
  route decides CREATE 400 field `business` / ATTACH server-side; the business
  pair travels together; an LLC as a sole proprietor names `brandType`),
  `smsOtpRequest`, `smsRegistrationStatus` (13 values incl. `number_pending`
  and `suspended`; a LIVE MLO on a suspended business displays `suspended` with
  `phoneNumber: null`), `smsRegistrationEnvelope`, `registrationConflict`,
  `businessType`, `businessIndustry`.
- GD-1761: an ambiguous provider create has no wire status.
- Events: `setupChargeChangedEvent` (`billing.setup_charge_changed`) and
  `smsRegistrationChangedEvent` (`sms.registration_changed`).
- Rello's admin bodies (§D.3) are Rello-internal and are not exported.

### Changed — the package's own `@rello-platform/permissions` re-pinned v0.60.0 → v0.62.0

Additive only (+3 slugs, none removed): `billing:setup-charge:write` and
`sms:registration:write` (v0.61.0), `billing:plan-switch:write` (v0.62.0).
`createServiceBearerGuard` / `callerHasPermission` are typed against this
package's own copy, which npm nests under api-client, so a consumer's newer pin
does not reach the guard's union (the v2.32.0 lesson). No billing-client bump.

Version: v2.34.0 was free when this opened (latest tag v2.33.0; open PR #10
still names 2.29.0 and takes the next free number when it merges). Whichever
PR merges second re-versions.

Test: `tests/g-a2p-setup-charge-sms-registration.test.mjs` (12 tests). Red at
v2.33.0 (11 of 12 fail; the 12th asserts the admin bodies are NOT exported),
green here. Mutants, each red then restored: `quoteVersion` dropped from the
POST body; `attachToBusiness` let through; `fee_changed`'s `quote` made optional.

## v2.33.0 — 2026-11-15

### Added — `loginless` on the provisioned agent, and the X2 roster route contract (PFP Gateway X2)

Spec SPEC-PFP-GATEWAY.md rev 10.30 §6 "[D30] Extra-signature MLOs", G-EXTRAS and
D33; Platform KA prompts 1152/1153/1155 (plan a4-1151 ruled).

- `provisionedAgentSchema.loginless`: an optional boolean. `true` marks a D30
  extra-signature loan officer, a Rello Agent that never has a login. Rello
  sends it on every tenant-enable push, true or false. An absent key (an older
  Rello) is UNKNOWN, never "has a login". The schema is a plain `z.object`, which
  strips unknown keys, and Rello sends the parsed payload, so at v2.32.0 the
  flag never reached the wire. The per-agent push carries the same field through
  `@rello-platform/agent-provisioning` v0.10.0.
- `src/types/roster.ts`: request schemas (strict), answers and the closed
  `ROSTER_ERROR_CODES` list for
  - `POST /api/provisioning/loginless-agent` and `.../[agentId]/remove` (X2a);
  - `POST /api/provisioning/team-member`, `.../[userId]/sign-in-link` and
    `.../[userId]/remove` (X2b).

  The two quantity refusals carry their fix: `signature_quantity_needed` names
  `pfp-extra-signature`, and `login_quantity_needed` names `pfp-extra-team-login`.

Version: v2.33.0 was free when this opened (latest tag v2.32.0; open PR #10
still names 2.29.0 and takes the next free number when it merges). Agent 7's
PKG-2 and Agent 6's G-A2P also planned v2.33.0 and take the next free one.
The package's own permissions pin stays v0.60.0: the X2 routes are validated
by Rello's ApiKey table, not by `createServiceBearerGuard`.

Test: `tests/x2-roster-loginless.test.mjs` (4 tests). Red at v2.32.0 (4 of 4
fail), green here. Mutant: `loginless` dropped from `provisionedAgentSchema` →
the tenant-enable test fails; restored byte-for-byte.

## v2.32.0 — 2026-11-14

### Changed — the package's own `@rello-platform/permissions` re-pinned v0.54.0 → v0.60.0

`createServiceBearerGuard`, `callerHasPermission` and `PlatformCaller` are
typed against `PermissionSlug` from api-client's OWN dependency. At v2.31.0
that was permissions v0.54.0, so a consumer route passing a newer slug failed
tsc even after the consumer bumped its top-level permissions: npm nests the
older copy under api-client and the guard keeps its union. Home Scout's
`POST /api/internal/rate-check/price` passing `"rate-check:price"`
(permissions v0.60.0; PFP Gateway G-RC, spec rev 10.20 §4.12d item 4) hit
TS2322 (Platform AUDIT 99, prompt 1118).

The pin is now `github:rello-platform/permissions#v0.60.0` (resolved
`2a2b0159`), so the guard's union includes `rate-check:price`,
`agents:contact:write` (v0.59.0) and `billing:plan-grants:read` (v0.58.0).
Runtime behaviour is unchanged: the guard still refuses a key without the
required permission (403 `PERMISSION_DENIED`). A consumer typing a permission
must keep its own permissions pin at or above this one.

Test: `tests/permissions-repin-rate-check-price.test.mjs` type-checks
`tests/types/rate-check-price.fixture.ts` against the built `dist/` with the
TypeScript API (red at v2.31.0: TS2322 and TS2345), plus a runtime refusal and
a runtime pass for `rate-check:price`.

## v2.31.0 — 2026-11-14

### Added — per-agent link and owner flags on the provisioned agent (PFP Gateway G-6a-pre)

`provisionedAgentSchema` is a plain `z.object`, which strips unknown keys,
and Rello sends the parsed payload, so it could not tell a spoke whether an
agent can own leads or which agent owns the tenant. Two optional booleans:

- `hasLinkedUser: boolean`: the Rello Agent has a linked User. Home Scout's
  page editor uses it to tell an owner a loan officer needs a Rello login
  before their page can own leads (a setup message, never a hold).
- `isTenantOwner: boolean`: the agent's linked User holds an owner role.
  PathfinderPro uses it to set the account's shared rate source at write time.

### Changed — `planGrants.planSlug` may be null (KA ruling G-15)

A cancelled tenant's plan-grant state is `grants: []` with `planSlug: null`.
At v2.30.0 `planSlug` was `z.string()`, so Rello's push parse would refuse the
whole enable body. It is now `z.string().nullable()` and stays a required key.
A string `planSlug` parses exactly as before; the inferred type gains `| null`.

### Added — optional `cause` on `planGrants` and on the `cyr` block (KA amendment 1109)

`tenantPlanGrantsSchema` and `tenantCyrStateSchema` each gain
`cause: z.string().optional()`. `"plan_change"` means the grant set (or Check
Your Rate record) changed because of a plan switch; absent means any other
change. Read it as `cause === "plan_change"`, never as "present", because the
cyr block's source event, `billing.addon_changed`, may carry other cause values.
It is a plain string, not an enum, so a later value never makes an older
receiver refuse the push. At v2.30.0 `cause` was dropped from the cyr block, as
GD-1582 recorded; it is now kept. `previousStatus`, `addOnId` and
`tenantAddOnId` are still accepted and dropped. A body without `cause` parses
exactly as at v2.30.0.

### Notes on the agent flags

Both are optional: absent means the sender did not say (never false), and a
payload without them parses exactly as at v2.30.0. The schema still strips
any key it does not name. The fields ride on `agentProvisionPayloadSchema`
too, since it shares the agent schema; Rello does not send them there.

## v2.30.0 — 2026-11-13

Version note: api-client #10 (`createWithOutcome`) also claimed 2.29.0; this
release is 2.30.0 whatever the merge order (Platform KA ruling, 1087), so
2.29.0 belongs to #10 alone.

### Added — gateway fields on the tenant enable payload (PFP Gateway G-2, §4.2)

`tenantEnablePayloadSchema` stripped unknown keys, so Rello could not send
PFP the gateway state it needs at tenant create. Three optional fields:

- `tenant.billingOrigin: string | null`: `"pfp-gateway"` for a tenant a PFP
  gateway checkout created, null otherwise.
- `planGrants: { rev, grants, planSlug } | null` (`tenantPlanGrantsSchema`,
  type `TenantPlanGrants`). `rev` is a non-negative integer, `grants` is plain
  strings (feature slugs from `@rello-platform/slugs` `FEATURE_SLUGS`, kept
  as strings so an older slugs release still parses a newer feature).
- `cyr: { featureSlug, status, quantity, trialEndsAt, canceledAt, occurredAt, seq, source } | null`
  (`tenantCyrStateSchema`, type `TenantCyrState`): the effective Check Your
  Rate record, the eight named fields of `billing.addon_changed` (§4.3 rule 3).
  `featureSlug` is a non-empty string. The schema is not strict: the event's
  other keys (`previousStatus`, `addOnId`, `tenantAddOnId`, `cause`) are
  accepted and dropped.

All are optional, so a payload from an older sender parses as before.

### Changed — `phone` and `tenant.logoUrl` may be absent (A-195)

Rello's enable push now omits an empty agent phone and an empty tenant logo
instead of sending null. The schema accepts absent, null or a string for
both. Parsing is strictly more permissive. The inferred type gains `?` on
the two keys: a consumer that compared them `=== null` should treat
`undefined` the same.

## v2.28.1 — 2026-09-29

### Fixed — the key validator fails closed only on 401/403 (ruling D-83)

`createPlatformKeyValidator` failed closed on **any** 4xx from the
service-keys refresh, discarding a good key cache. At 2026-09-29T15:30:07Z a
single edge 409 on Milo's refresh (the request never reached Rello's app,
which logged no 4xx) made Milo refuse every inbound platform token for 5
minutes: 165 refusals, 1 scheduled decision and 1 compose-now lost.

- **401 / 403** → fail closed, as before. They are the only answers about our
  credential; serving past them would mask credential drift.
  `lastFetchStatus = "auth-refused"`.
- **Any other 4xx** (409, 404, 429, 400, …) → stale-serve within the existing
  `cacheTtlMs + staleServeMaxMs` cap, exactly like a 5xx.
  `lastFetchStatus = "4xx-other"`, a value it shares with neither `5xx` nor
  `auth-refused`.
- No cache yet → still fail closed, whatever the status.
- The stale-serve and cap warnings now name the real status:
  `reason=upstream-4xx-other status=409`.

### Added — `validator.reasonFor(request)`: why a call returned null

Until now all six null returns were the same bare `null`, so a consumer could
not tell "no key matched this token" from "the validator refused every token".
Milo logged "did not match any active key" through the 2026-09-29 refusal
episode, when the token did match the cached key.

`createPlatformKeyValidator` now returns a `PlatformKeyValidator`: the same
callable, plus `reasonFor(request)` →
`{ reason: "no-bearer" | "no-key-match" | "auth-refused" | "no-cache" | "stale-cap-exceeded", httpStatus }`,
or `undefined` when that request got a caller or was never validated. It is
keyed by the Request object (a WeakMap), so concurrent requests never read each
other's reason, and it never changes what the call returns. New exported
types: `PlatformKeyValidator`, `ValidatorNullReason`, `ValidatorNullReport`.

Additive and source-compatible: the returned value is still assignable to
`(request: Request) => Promise<PlatformCaller | null>`. Consumers need only the
pin bump; reading the reason is opt-in.

## v2.18.0 — 2026-05-13

### Added — `ServiceClient.propertyAutofill()` for SPEC-PE-PFP-PROPERTY-AUTOFILL

Adds one method on `ServiceClient` mirroring the existing `addressNormalize`
precedent verbatim. Un-gates PFP-side consumption of
`POST /api/property-autofill` (PE Phase 1 shipped at PE SHA `b2b8e0b`
2026-05-13).

#### New method

```ts
async propertyAutofill(
  input: PropertyAutofillRequest,
  tenantId: string,
): Promise<PropertyAutofillResponse>
```

Unified composer endpoint that wraps address-normalize + Parcel resolution +
MLS listing lookup + (optional) ATTOM enrichment behind one call. Eliminates
2-3 sequential round-trips for cross-app callers (PFP Cockpit Section 2,
future spokes).

`tenantId` is REQUIRED — Property Engine returns 400 if the `X-Tenant-Id`
header is absent. Property data (Parcel + listing + ATTOM) is platform-shared
/ external-keyed; `tenantId` exists for the audit trail dimension and to pass
the receiver's auth gate (`lookups:read` permission).

#### New type exports

- `PROPERTY_AUTOFILL_FIELD_KEYS` const array (9 caller-declarable fields)
- `PropertyAutofillFieldKey` union
- `PropertyAutofillFreeFormInput` / `PropertyAutofillPreSplitInput` /
  `PropertyAutofillRequest`
- `PropertyAutofillPropertyStatus` / `PropertyAutofillPropertyType` (Prisma
  enum mirrors — inlined as string-literal unions; no `@prisma/client`
  dependency)
- `PropertyAutofillListing` / `PropertyAutofillFieldShape` /
  `PropertyAutofillAttomSummary`
- `PropertyAutofillResponseSuccess` / `PropertyAutofillResponseError` /
  `PropertyAutofillResponse`

Type contract sourced verbatim from PE
`src/app/api/property-autofill/route.ts` at SHA `b2b8e0b` lines 63-187.
Prisma enum mirrors source from PE `prisma/schema.prisma:1059-1084`.

#### TRID guardrail (Design Call #2 lock)

Response describes the borrower's CURRENT RESIDENCE only — never implies
subject-property speculation. Consumers MUST NOT wire this to subject-
property intake. PFP's TRID stance is that subject-property addresses are
never captured pre-LOS-export.

### Provenance

SPEC-PE-PFP-PROPERTY-AUTOFILL Design Call #4 LOCKED. T4-PE Phase 1
close-report (2026-05-13) deferred 200 happy-path smoke to Phase 2;
this release un-gates PFP-side consumer-pin work.

Consumer pin bumps (PFP / Scout / Drumbeat / MarketIntel / Rello) fan out
as separate per-consumer dispatches per `feedback-shared-file-wave-build-gate`.

## v2.15.0 — 2026-05-12

### Added — `LeadsResource.getClosedLoans` for HHUB Phase 7 ClosingTransaction read path

`LeadsResource.getClosedLoans(tenantId, id)` exposes Rello's
`GET /api/leads/:id/closed-loans` endpoint (non-v1 route — uses
`transport.getRaw` with the `/api` prefix). Server filters by
`status: "CLOSING_COMPLETED"`, orders by `closedAt` desc with
`actualClosingDate` desc fallback, and returns the Hub-rendered field
projection. Method returns `ClosedLoan[] | null` — null when no
closed-loan row exists for the lead.

First consumer: HS Hub data-assembly `fetchMortgageBlock` per HHUB B-04
amended two-source mortgage lock. ClosingTransaction is the highest-
fidelity mortgage source (real ARIVE LOS data); Flueid `hh_lien1_*`
customFields remain the secondary public-records fallback.

#### New export

```ts
export interface ClosedLoan {
  id: string;
  lender: string | null;
  originalBalance: number | null;
  currentBalance: number | null;
  rate: number | null;
  termMonths: number | null;
  monthsRemaining: number | null;
  closedAt: string | null;
  propertyAddress: string;
}
```

`closedAt` falls back to `actualClosingDate` server-side during the
ARIVE writer dual-populate transition window (Lock S-2). Both are
ISO-8601 strings.

### Provenance

Closes HHUB Phase 7 ClosingTransaction read path. The Rello endpoint
`GET /api/leads/:id/closed-loans` was shipped on Rello origin/main
prior to this release; this version exposes a typed client for spokes.
HS is the first consumer; future consumers per HHUB B-04 may include
Milo composition + Oven CTA selector. ARIVE writer extension to
populate the columns is an out-of-scope follow-up — at release time
the prod `ClosingTransaction` table has 0 rows total, so this method
returns null for every existing lead until ARIVE writeback ships.

## v2.11.0 — 2026-05-08

### Added — `createPlatformKeyValidator` stale-serve fallback for upstream 5xx resilience

`createPlatformKeyValidator` now serves last-good cache when the upstream
`Rello /api/v1/platform/service-keys` endpoint returns 5xx, has a network error,
or times out — capped at `cacheTtlMs + staleServeMaxMs` of staleness from the
last successful fetch.

Before v2.11.0, every spoke that adopted the validator hard-rejected 100% of
inbound `Bearer` calls for the duration of any Rello deploy storm or DB blip.
The 84-min Property-Engine outage 2026-05-08 13:54–15:18 MDT (PE deployment
`4eb17054-4052-4aaa-bee2-1fb822e07922`) demonstrated the platform-wide blast
radius — every adopting spoke (PE, CE, JE, NS, Drumbeat, Home Scout, Oven,
Harvest Home, HomeReady, TheHomeStretch, OHH, PFP, MI = 13 confirmed) inherited
the cache-nuke behavior. See
`PLATFORM ADMIN BUILD/DISCOVERED/DISCOVERED-RELLO-SERVICE-KEYS-DEPLOY-THRASH-RESILIENCE-050826.md`
for the full evidence trail.

#### New config field

```ts
interface PlatformKeyValidatorConfig {
  // existing…
  /** Default: 30 * 60 * 1000 (30 min). Set to 0 to disable stale-serve. */
  staleServeMaxMs?: number;
}
```

Worst-case staleness window with default `cacheTtlMs` (5 min) is 35 min from
the last successful fetch. After the cap, the validator fails closed.

#### Decision tree at the read site

| Cache state | Last fetch status | Behavior |
|---|---|---|
| empty (`lastSuccessTime === 0`) | any | fail-closed — no cache to serve |
| populated | `ok` | normal lookup |
| populated | `5xx`, `network`, `timeout` & age ≤ cap | serve stale + emit `WARN serving stale cache` once per failure boundary |
| populated | `5xx`, `network`, `timeout` & age > cap | fail-closed + emit `WARN cache exceeded stale-serve cap` once per cap-exceed boundary |
| populated | `4xx` | fail-closed — masks credential drift if served stale |

#### New telemetry prefixes

- `[platform-key-validator] WARN serving stale cache age_ms=<N> reason=upstream-<5xx|network|timeout>`
- `[platform-key-validator] WARN cache exceeded stale-serve cap age_ms=<N> capMs=<N> reason=upstream-<...>`

Emit gating is once-per-failure-boundary (not per inbound request) — the next
successful refresh resets both flags.

#### Backward compatibility

Zero-touch upgrade. Existing v2.10.0 callers without `staleServeMaxMs` get the
30-min default. Behavior on the fresh-cache path is unchanged. 4xx fetch
failures fail-closed as in v2.10.0 (no new credential-drift masking surface).
