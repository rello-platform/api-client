export type {
  Lead,
  CreateLeadInput,
  UpdateLeadInput,
  ListLeadsParams,
  ConversionScore,
  LeadsPage,
  NurtureDecision,
  NurtureDecisionParams,
  FindByTagsInput,
  FindByTagsResult,
  BatchTagsResult,
  ContextCacheResponse,
  RecordOfflineInteractionInput,
  OfflineInteractionResponse,
  EntityType,
} from "./lead.js";

export type {
  EmitSignalInput,
  EmitSignalBatchResult,
} from "./signal.js";

export type {
  CreateEventInput,
  Event,
} from "./event.js";

export type {
  EnrollFlowInput,
  EnrollJourneyInput,
  Enrollment,
  Journey,
  JourneyListParams,
} from "./flow.js";

export type {
  CheckoutInput,
  UsageInput,
  BillingStatus,
  EntitlementResult,
} from "./billing.js";

export type {
  EffectiveSettings,
} from "./settings.js";

export type {
  CanSendInput,
  CanSendResult,
} from "./communication.js";

export type {
  CreateActivityInput,
} from "./activity.js";

export type {
  AppInfo,
} from "./platform.js";

export type {
  UpdateAgentInput,
  Agent,
} from "./agent.js";

export type {
  Tag,
  TagsListParams,
  TagSearchParams,
} from "./tag.js";

export type {
  Segment,
  SegmentRules,
  CreateSegmentInput,
} from "./segment.js";

export type {
  MiloOptimizationInput,
  MiloOptimizationResponse,
  MiloContentInput,
  MiloContentResponse,
} from "./milo.js";

export type {
  LeadShare,
  LeadShareOwner,
  LeadShareLead,
  LeadSharesListParams,
} from "./lead-share.js";

export type {
  TeamAgent,
  TeamStats,
} from "./team.js";

export type {
  ReportIngestInput,
} from "./report.js";

export type {
  ProvisionedAgent,
  TenantEnablePayload,
  TenantPlanGrants,
  TenantCyrState,
  TenantDisablePayload,
  TenantProvisioningPayload,
  AgentProvisionPayload,
} from "./provisioning.js";

export type {
  ValidateSessionInput,
  ValidateSessionResponse,
  ValidateSessionError,
  ValidatedUser,
  ValidatedTenant,
} from "./auth.js";

export type {
  LogAiUsageInput,
  LogAiUsageResponse,
} from "./admin.js";

export type {
  AddressNormalizeFreeFormInput,
  AddressNormalizePreSplitInput,
  AddressNormalizeRequest,
  AddressNormalizeMatchedBy,
  AddressNormalizeResponse,
} from "./address-normalize.js";

export type {
  PropertyAutofillFreeFormInput,
  PropertyAutofillPreSplitInput,
  PropertyAutofillRequest,
  PropertyAutofillFieldKey,
  PropertyAutofillPropertyStatus,
  PropertyAutofillPropertyType,
  PropertyAutofillListing,
  PropertyAutofillFieldShape,
  PropertyAutofillAttomSummary,
  PropertyAutofillResponseSuccess,
  PropertyAutofillResponseError,
  PropertyAutofillResponse,
} from "./property-autofill.js";

export { PROPERTY_AUTOFILL_FIELD_KEYS } from "./property-autofill.js";

export {
  provisionedAgentSchema,
  tenantEnablePayloadSchema,
  tenantPlanGrantsSchema,
  tenantCyrStateSchema,
  tenantDisablePayloadSchema,
  tenantProvisioningPayloadSchema,
  agentProvisionPayloadSchema,
  parseTenantPayload,
  parseAgentPayload,
} from "./provisioning.js";

// PFP Gateway X2 roster routes (loginless agent, team member)
export {
  loginlessAgentCreateRequestSchema,
  loginlessAgentRemoveRequestSchema,
  teamMemberCreateRequestSchema,
  teamMemberSignInLinkRequestSchema,
  teamMemberRemoveRequestSchema,
  teamLoginRosterQuerySchema,
  ROSTER_ERROR_CODES,
  loginlessAgentCreateResponseSchema,
  loginlessAgentRemoveResponseSchema,
  teamMemberCreateResponseSchema,
  teamMemberSignInLinkResponseSchema,
  teamMemberRemoveResponseSchema,
  teamLoginRosterMemberSchema,
  teamLoginRosterResponseSchema,
  rosterErrorSchema,
  isRosterErrorCode,
  signatureQuantityNeededSchema,
  alreadyMemberSchema,
  loginQuantityNeededSchema,
  TEAM_LOGIN_ADD_ON_CATALOG_KEYS,
  teamLoginAddOnCatalogKeySchema,
} from "./roster.js";
export type {
  LoginlessAgentCreateRequest,
  LoginlessAgentCreateResponse,
  LoginlessAgentRemoveRequest,
  LoginlessAgentRemoveResponse,
  TeamMemberCreateRequest,
  TeamMemberCreateResponse,
  TeamMemberSignInLinkRequest,
  TeamMemberSignInLinkResponse,
  TeamMemberRemoveRequest,
  TeamMemberRemoveResponse,
  TeamLoginRosterQuery,
  TeamLoginRosterMember,
  TeamLoginRosterResponse,
  RosterErrorCode,
  RosterError,
  SignatureQuantityNeeded,
  AlreadyMember,
  LoginQuantityNeeded,
  RosterErrorParsed,
  TeamLoginAddOnCatalogKey,
} from "./roster.js";

// PFP Gateway G-SETUP + G-A2P (setup charge, texting registration)
export {
  quoteVersion,
  setupChargeRequest,
  setupChargeStatus,
  setupChargeEnvelope,
  chargeConflict,
  feeSlugQuery,
  oneTimeFeeQuote,
  rateCheckTextFeeQuote,
  companySetupFeeFact,
  setupFeeQuoteWithIncludes,
  FEE_QUOTE_INCLUDES,
  feeQuoteIncludes,
  feeQuoteIncludeParam,
  feeChangedConflict,
  feeNotFound,
  internalError,
  businessType,
  businessIndustry,
  smsRegistrationRequest,
  smsOtpRequest,
  smsRegistrationStatus,
  smsRegistrationEnvelope,
  registrationConflict,
  setupChargeChangedEvent,
  smsRegistrationChangedEvent,
} from "./sms-setup.js";
export type {
  SetupChargeRequest,
  SetupChargeStatus,
  SetupChargeEnvelope,
  ChargeConflict,
  FeeSlugQuery,
  OneTimeFeeQuote,
  RateCheckTextFeeQuote,
  CompanySetupFeeFact,
  SetupFeeQuoteWithIncludes,
  FeeQuoteInclude,
  FeeChangedConflict,
  FeeNotFound,
  InternalError,
  BusinessType,
  BusinessIndustry,
  SmsRegistrationRequest,
  SmsOtpRequest,
  SmsRegistrationStatus,
  SmsRegistrationEnvelope,
  RegistrationConflict,
  SetupChargeChangedEvent,
  SmsRegistrationChangedEvent,
} from "./sms-setup.js";

// Rate Check by Text → PFP (S-35 + S-37): rate_check.changed + rate_check.usage_changed (Nurture KA 1392)
export {
  rateCheckMonth,
  rateCheckTaskState,
  rateCheckSessionState,
  rateCheckReason,
  rateCheckPricingOutcome,
  rateCheckOccupancy,
  rateCheckProperty,
  rateCheckScenario,
  rateCheckThreadKind,
  rateCheckThreadItem,
  RATE_CHECK_THREAD_MAX,
  rateCheckSnapshot,
  rateCheckChangedEvent,
  rateCheckChargeStatus,
  rateCheckUsageCharge,
  rateCheckUsageSnapshot,
  rateCheckUsageChangedEvent,
} from "./rate-check-events.js";
export type {
  RateCheckTaskState,
  RateCheckSessionState,
  RateCheckReason,
  RateCheckPricingOutcome,
  RateCheckOccupancy,
  RateCheckProperty,
  RateCheckScenario,
  RateCheckThreadKind,
  RateCheckThreadItem,
  RateCheckSnapshot,
  RateCheckChangedEvent,
  RateCheckChargeStatus,
  RateCheckUsageCharge,
  RateCheckUsageSnapshot,
  RateCheckUsageChangedEvent,
} from "./rate-check-events.js";

// PFP Gateway G-10R + G-EXTRAS (PKG-2): plan switch and add-on quantity
export {
  PLAN_SWITCH_INTERVALS,
  PLAN_SWITCH_KEEP_ADDONS,
  PLAN_SWITCH_PROMOTION_CODE_MAX_LENGTH,
  planSwitchPreviewQuerySchema,
  planSwitchRequestSchema,
  PLAN_SWITCH_ERROR_CODES,
  PREVIEW_STALE_REASONS,
  previewStaleErrorSchema,
  addOnQuantityRequestSchema,
  ADDON_QUANTITY_ERROR_CODES,
  ADDON_QUANTITY_IDEMPOTENCY_HEADER,
  ADDON_QUANTITY_IDEMPOTENCY_KEY_LENGTH,
  addOnQuantityResponseSchema,
  ADDON_QUANTITY_IDEMPOTENCY_ERROR_CODES,
  extraMlosExceedQuantityErrorSchema,
  membersExceedQuantityErrorSchema,
  addOnQuantityOtherErrorSchema,
  addOnQuantityErrorSchema,
  isExtraMlosExceedQuantityError,
  isMembersExceedQuantityError,
  membersExceedTargetErrorSchema,
  planSwitchPreviewLineSchema,
  planSwitchPreviewSubscriptionSchema,
  planSwitchPreviewResponseSchema,
  planSwitchStepSchema,
  planSwitchAppliedResponseSchema,
  planSwitchOpenResponseSchema,
  planSwitchResponseSchema,
  planSwitchOperationResponseSchema,
  switchInProgressErrorSchema,
  planSwitchOtherErrorSchema,
  addOnNotUsableOnPlanErrorSchema,
  planTrialActiveErrorSchema,
  PLAN_SWITCH_UNIT_B_ERROR_CODES,
  PLAN_SWITCH_DEDICATED_ERROR_CODES,
  planSwitchErrorSchema,
  isMembersExceedTargetError,
  isAddOnNotUsableOnPlanError,
  isPlanTrialActiveError,
} from "./billing-switch.js";
export type {
  PlanSwitchInterval,
  PlanSwitchKeepAddOn,
  PlanSwitchApps,
  PlanSwitchPreviewQuery,
  PlanSwitchPreviewLine,
  PlanSwitchPreviewSubscription,
  PlanSwitchPreviewResponse,
  PlanSwitchPreviewPromotion,
  PlanSwitchPromotionCouponTerms,
  PlanSwitchRequestParsed,
  PlanSwitchRequest,
  PlanSwitchOperationStatus,
  PlanSwitchStepState,
  PlanSwitchStep,
  PlanSwitchAppliedResponse,
  PlanSwitchOpenResponse,
  PlanSwitchResponse,
  PlanSwitchOperationResponse,
  PlanSwitchErrorCode,
  PreviewStaleReason,
  PreviewStaleError,
  PlanSwitchError,
  AddOnQuantityRequest,
  AddOnQuantityResponse,
  AddOnQuantityErrorCode,
  AddOnQuantityError,
  AddOnQuantityIdempotencyErrorCode,
  ExtraMlosExceedQuantityError,
  MembersExceedQuantityError,
  AddOnQuantityOtherError,
  MembersExceedTargetError,
  SwitchInProgressError,
  PlanSwitchOtherError,
  AddOnNotUsableOnPlanError,
  PlanTrialActiveError,
  PlanSwitchUnitBErrorCode,
} from "./billing-switch.js";

// PFP Gateway P-1: tenant-bound v1 billing reads (plan grants)
export {
  V1_TENANT_MATCH_ERRORS,
  appNotEnabledForTenantError,
  v1TenantMatchErrorSchema,
  planGrantsReadResponseSchema,
  PLAN_GRANTS_READ_ERROR_CODES,
  planGrantsReadErrorSchema,
  addOnUnitPriceSchema,
  addOnOneTimePriceSchema,
  TENANT_ADD_ON_STATUSES,
  v1AddOnTenantSubscriptionSchema,
  v1AddOnReadSchema,
  v1AddOnsReadResponseSchema,
  ADD_ONS_READ_ERROR_CODES,
  addOnsReadErrorSchema,
  ADD_ON_START_IDEMPOTENCY_HEADER,
  addOnStartRequestSchema,
  addOnStartResponseSchema,
  addOnStartErrorSchema,
  ADD_ON_START_ERROR_CODES,
  addOnStartCardReturnSchema,
  ADD_ON_START_REQUIRES_PAYMENT_METHOD,
  addOnStartRequiresPaymentMethodSchema,
  addOnStartResultSchema,
} from "./v1-billing-reads.js";
export type {
  V1TenantMatchError,
  PlanGrantsReadResponse,
  PlanGrantsReadErrorCode,
  PlanGrantsReadError,
  AddOnUnitPrice,
  AddOnOneTimePrice,
  V1AddOnTenantSubscription,
  V1AddOnRead,
  V1AddOnsReadResponse,
  AddOnsReadErrorCode,
  AddOnsReadError,
  AddOnStartRequest,
  AddOnStartResponse,
  AddOnStartError,
  AddOnStartErrorCode,
  AddOnStartCardReturn,
  AddOnStartRequiresPaymentMethod,
  AddOnStartResult,
} from "./v1-billing-reads.js";

// PFP Gateway "Match my design": the one-time add-on charge (KA prompt 1419)
export {
  ADD_ON_CHARGE_ONCE_IDEMPOTENCY_HEADER,
  ADD_ON_CHARGE_ONCE_IDEMPOTENCY_HEADER_ALIAS,
  addOnChargeOnceRequestIdSchema,
  addOnChargeOnceRequestSchema,
  addOnChargeOnceQuerySchema,
  addOnChargeOnceChargedSchema,
  addOnChargeOnceDeclinedSchema,
  addOnChargeOnceUnknownSchema,
  ADD_ON_CHARGE_ONCE_MANUAL_REASONS,
  addOnChargeOnceManualSchema,
  addOnChargeOnceAnswerSchema,
  ADD_ON_CHARGE_ONCE_ERROR_CODES,
  addOnChargeOnceErrorSchema,
} from "./addon-charge-once.js";
export type {
  AddOnChargeOnceRequest,
  AddOnChargeOnceQuery,
  AddOnChargeOnceManualReason,
  AddOnChargeOnceAnswer,
  AddOnChargeOnceCharged,
  AddOnChargeOnceDeclined,
  AddOnChargeOnceUnknown,
  AddOnChargeOnceManual,
  AddOnChargeOnceErrorCode,
  AddOnChargeOnceError,
} from "./addon-charge-once.js";

// PFP Gateway G-10R-2t-A: the once-per-tenant Full PFP plan trial (KA prompt 1451)
export {
  planTrialStateSchema,
  planTrialStartRequestSchema,
  planTrialStartResponseSchema,
  PLAN_TRIAL_START_ERROR_CODES,
  planTrialStartErrorSchema,
} from "./plan-trial.js";
export type {
  PlanTrialState,
  PlanTrialStartRequest,
  PlanTrialStartResponse,
  PlanTrialStartErrorCode,
  PlanTrialStartError,
} from "./plan-trial.js";

// UPGRADE-TO-RELLO (KA prompt 1545): the plan class on the plan-grants shapes
export { PLAN_CLASSES, isPlanClass } from "./plan-class.js";
export type { PlanClass } from "./plan-class.js";

// PFP Gateway P-2: the embed token (mint, verify) and F2 tenant app access
export {
  EMBED_SURFACES,
  EMBED_TOKEN_SCOPES,
  EMBED_SURFACE_SCOPE,
  EMBED_TOKEN_AUDIENCE,
  EMBED_TOKEN_PREFIX,
  embedTokenMintRequestSchema,
  embedTokenMintResponseSchema,
  embedTokenVerifyRequestSchema,
  EMBED_TOKEN_INVALID_REASONS,
  embedTokenVerifyValidSchema,
  embedTokenVerifyInvalidSchema,
  embedTokenVerifyResponseSchema,
  tenantAppAccessResponseSchema,
  EMBED_TOKEN_ERRORS,
  EMBED_TOKEN_ERROR_STATUS,
  EMBED_TOKEN_REFRESH_MESSAGE,
  EMBED_TOKEN_MESSAGE,
  EMBED_SESSION_EXPIRED_MESSAGE,
} from "./embed-token.js";
export type {
  EmbedSurface,
  EmbedTokenScope,
  EmbedTokenMintRequest,
  EmbedTokenMintResponse,
  EmbedTokenVerifyRequest,
  EmbedTokenInvalidReason,
  EmbedTokenVerifyValid,
  EmbedTokenVerifyInvalid,
  EmbedTokenVerifyResponse,
  TenantAppAccessResponse,
  EmbedTokenErrorCode,
} from "./embed-token.js";

// v2.51.0 (Platform KA prompt 2504, PFP one checkout): the public checkout request with add-on lines
export {
  PUBLIC_CHECKOUT_ADDON_KEYS,
  PUBLIC_CHECKOUT_ADDON_MAX_QUANTITY,
  PUBLIC_CHECKOUT_CYR_QUANTITY,
  PUBLIC_CHECKOUT_REFI_RADAR_QUANTITY,
  PUBLIC_CHECKOUT_ADDON_ERROR_CODES,
  PUBLIC_CHECKOUT_ADDON_ERROR_STATUS,
  publicCheckoutAddOnSchema,
  publicCheckoutRequestSchema,
  publicCheckoutAddOnIssueCode,
  PUBLIC_CHECKOUT_DEMO_CODE_MIN,
  PUBLIC_CHECKOUT_DEMO_CODE_MAX,
  publicCheckoutDemoCodeIssueCode,
  PUBLIC_CHECKOUT_DEMO_CODE_ERROR_CODES,
  PUBLIC_CHECKOUT_DEMO_CODE_ERROR_WORDS,
  PUBLIC_CHECKOUT_DEMO_CODE_ERROR_STATUS,
  PUBLIC_CHECKOUT_ERROR_STATUS,
  publicCheckoutPricingAddOnSchema,
  publicCheckoutDemoSchema,
  publicCheckoutDemoAnswerSchema,
  publicPricingCompanyPaidTextingSetupSchema,
  publicPricingPlanCompanySetupSchema,
} from "./public-checkout.js";
export type {
  PublicCheckoutAddOnKey,
  PublicCheckoutAddOnErrorCode,
  PublicCheckoutDemoCodeErrorCode,
  PublicCheckoutErrorBody,
  PublicCheckoutAnyErrorBody,
  PublicCheckoutAddOn,
  PublicCheckoutRequest,
  PublicCheckoutPricingAddOn,
  PublicCheckoutDemo,
  PublicCheckoutDemoAnswer,
  PublicPricingCompanyPaidTextingSetup,
  PublicPricingPlanCompanySetup,
} from "./public-checkout.js";

// Rate Check by Text M-2: PathfinderPro's handle actions on Rello (Nurture KA 1394/1398, R-1107; contract §5a)
export {
  RATE_CHECK_ACTION_IDEMPOTENCY_HEADER,
  RATE_CHECK_ACTION_REPLAYED_HEADER,
  RATE_CHECK_REPLY_WORDS_MAX,
  RATE_CHECK_AGENT_NAME_MAX,
  rateCheckActionIdempotencyKeySchema,
  rateCheckReplyRequestSchema,
  rateCheckReleaseRequestSchema,
  rateCheckAgentNameRequestSchema,
  rateCheckTaskStateSchema,
  rateCheckDeliverySchema,
  rateCheckDeliveryReasonSchema,
  rateCheckReplyAnswerSchema,
  rateCheckReleaseAnswerSchema,
  rateCheckAgentNameAnswerSchema,
  rateCheckActionErrorSchema,
} from "./rate-check-actions.js";
export type {
  RateCheckReplyRequest,
  RateCheckReleaseRequest,
  RateCheckAgentNameRequest,
  RateCheckReplyAnswer,
  RateCheckReleaseAnswer,
  RateCheckAgentNameAnswer,
  RateCheckActionError,
} from "./rate-check-actions.js";
