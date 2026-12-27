import type { DispatchState, ErrorFamily } from './browser-api.schema.js';
import type { BrowserErrorEnvelope, BrowserStatusCode } from './browser-api.schema.js';

const TARGETING_CODES = new Set([
  'ACTIVE_SURFACE_SCOPE_MISMATCH',
  'BROWSER_REOBSERVATION_REQUIRED',
  'COORDINATE_OUTSIDE_VIEWPORT',
  'INVALID_SNAPSHOT_META_SELECTOR',
  'LOCATOR_NOT_FOUND',
  'LOCATOR_NOT_UNIQUE',
  'LOCATOR_SCOPE_MISS',
  'OFFSCREEN_CONTROL',
  'REF_EXPIRED',
  'REF_RECOVERY_AMBIGUOUS',
  'STALE_DOM_CUA_NODE',
  'STALE_INTERACTION_GROUNDING',
  'STALE_REF',
  'STALE_TARGET',
  'STRICT_MODE_VIOLATION',
  'TARGET_AMBIGUOUS',
  'TARGET_NOT_FOUND',
]);

const TIMEOUT_CODES = new Set([
  'ACTION_DISPATCHED_UNVERIFIED',
  'BROWSER_ACTION_TIMEOUT',
  'BROWSER_DOM_READY_TIMEOUT',
  'BROWSER_NAVIGATION_COMMIT_TIMEOUT',
  'BROWSER_NAVIGATION_TIMEOUT',
  'BROWSER_SCRIPT_TIMEOUT',
  'BROWSER_SNAPSHOT_TIMEOUT',
  'PLAYWRIGHT_TIMEOUT',
  'TIMEOUT',
]);

const INFRASTRUCTURE_CODES = new Set([
  'BROWSER_CDP_TRANSPORT_FAILED',
  'BROWSER_LEASE_HELD',
  'BROWSER_PAGE_CLOSED',
  'BROWSER_RUNTIME_UNAVAILABLE',
  'BROWSER_SESSION_STALE',
  'BROWSER_START_FAILED',
  'EXECUTION_CONTEXT_DESTROYED',
  'EXECUTION_CONTEXT_NOT_FOUND',
  'INFRASTRUCTURE_ERROR',
  'RANGEERROR',
  'REFERENCEERROR',
  'SYNTAXERROR',
  'TYPEERROR',
]);

const TOOL_CONTRACT_CODES = new Set([
  'API_SCHEMA_VIOLATION',
  'BROWSER_MUTATION_ERROR_SWALLOWED',
  'BROWSER_RUNTIME_CONTRACT_DRIFT',
  'BROWSER_SCRIPT_HARDCODED_RECORDS',
  'INVALID_PLAYWRIGHT_ACTION_API',
  'PUBLIC_API_VIOLATION',
  'SANDBOX_POLICY_VIOLATION',
  'UNSCOPED_LOCATOR_DOM_READ',
]);

const HUMAN_GATE_CODES = new Set([
  'AUTH_REQUIRED',
  'CAPTCHA_REQUIRED',
  'HUMAN_GATE_REQUIRED',
  'PAYMENT_REQUIRED',
  'SITE_TRAFFIC_VERIFICATION',
  'USER_TAKEOVER',
]);


const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export class BrowserRuntimeError extends Error {
  readonly actionDispatched: boolean;
  readonly code: BrowserStatusCode | string;
  readonly details?: Record<string, unknown> | undefined;
  readonly dispatchState: DispatchState;
  readonly recoveryHint?: string | undefined;
  readonly validMembers?: readonly string[] | undefined;

  constructor(
    code: BrowserStatusCode | string,
    message: string,
    options: {
      actionDispatched?: boolean | undefined;
      details?: Record<string, unknown> | undefined;
      dispatchState?: DispatchState | undefined;
      recoveryHint?: string | undefined;
      validMembers?: readonly string[] | undefined;
    } = {},
  ) {
    super(message);
    this.name = 'BrowserRuntimeError';
    this.code = code;
    this.actionDispatched = Boolean(options.actionDispatched);
    this.dispatchState =
      options.dispatchState ?? (this.actionDispatched ? 'DISPATCHED_UNVERIFIED' : 'NOT_DISPATCHED');
    this.details = options.details;
    this.recoveryHint = options.recoveryHint;
    this.validMembers = options.validMembers;
  }
}


export function classifyErrorFamily(code: string): ErrorFamily {
  const normalized = String(code || 'UNKNOWN').toUpperCase();
  if (TARGETING_CODES.has(normalized)) return 'targeting';
  if (TIMEOUT_CODES.has(normalized)) return 'timeout';
  if (INFRASTRUCTURE_CODES.has(normalized)) return 'infrastructure';
  if (TOOL_CONTRACT_CODES.has(normalized)) return 'tool_contract';
  if (normalized === 'INTERACTION_INTERCEPTED' || normalized === 'ACTION_NOT_DISPATCHED') return 'transient';
  if (HUMAN_GATE_CODES.has(normalized)) return 'human_gate';
  return 'unknown';
}


export function mapToCanonicalStatusCode(rawCode: string, actionDispatched: boolean): BrowserStatusCode {
  const code = String(rawCode || 'UNKNOWN').toUpperCase();
  if (code === 'STALE_REF' || code === 'STALE_TARGET' || code === 'REF_EXPIRED' || code === 'STALE_INTERACTION_GROUNDING') {
    return 'STALE_REF';
  }
  if (code === 'TARGET_NOT_FOUND' || code === 'LOCATOR_NOT_FOUND' || code === 'LOCATOR_SCOPE_MISS') {
    return 'TARGET_NOT_FOUND';
  }
  if (code === 'TARGET_AMBIGUOUS' || code === 'LOCATOR_NOT_UNIQUE' || code === 'STRICT_MODE_VIOLATION' || code === 'REF_RECOVERY_AMBIGUOUS') {
    return 'TARGET_AMBIGUOUS';
  }
  if (HUMAN_GATE_CODES.has(code)) return 'HUMAN_GATE_REQUIRED';
  if (TOOL_CONTRACT_CODES.has(code)) return 'API_SCHEMA_VIOLATION';
  if (code === 'BROWSER_LEASE_HELD') return 'BROWSER_LEASE_HELD';
  if (code === 'INTERACTION_INTERCEPTED' || code === 'ACTION_NOT_DISPATCHED') return 'ACTION_NOT_DISPATCHED';
  if (TIMEOUT_CODES.has(code)) {
    return actionDispatched ? 'ACTION_DISPATCHED_UNVERIFIED' : 'TIMEOUT';
  }
  if (INFRASTRUCTURE_CODES.has(code)) return 'INFRASTRUCTURE_ERROR';
  return actionDispatched ? 'ACTION_DISPATCHED_UNVERIFIED' : 'ACTION_NOT_DISPATCHED';
}


function defaultRecoveryHint(
  statusCode: BrowserStatusCode,
  actionDispatched: boolean,
  validMembers?: readonly string[],
): string {
  switch (statusCode) {
    case 'STALE_REF':
      return 'Call browser_snapshot (or tab.playwright.domSnapshot) to refresh refs, then retry on the new ref.';
    case 'TARGET_NOT_FOUND':
      return 'Verify the element exists in the latest browser_snapshot or scroll/wait for the section before acting.';
    case 'TARGET_AMBIGUOUS':
      return 'Narrow the target using an exact observed [ref=eN] or withinRef scope.';
    case 'ACTION_NOT_DISPATCHED':
      return 'Input was NOT dispatched (intercepted or preflight blocked). Dismiss obstructing overlays or adjust the target before retrying.';
    case 'ACTION_DISPATCHED_UNVERIFIED':
      return 'Input WAS already dispatched to Chromium. Do NOT blindly replay; call browser_snapshot to inspect the resulting state first.';
    case 'API_SCHEMA_VIOLATION':
      return validMembers && validMembers.length > 0
        ? `Fix the invalid call/argument using valid members: ${validMembers.slice(0, 20).join(', ')}`
        : 'Fix the invalid API call or arguments using the documented schema or browser.documentation().';
    case 'HUMAN_GATE_REQUIRED':
      return 'Stop automated interaction and ask the user to complete login, 2FA, CAPTCHA, payment, or resume control of the tab.';
    case 'BROWSER_LEASE_HELD':
      return 'Another session owns this tab or exclusive profile lock. Open a new tab with browser_tabs(action="new") or wait for release.';
    case 'TIMEOUT':
      return actionDispatched
        ? 'Operation timed out after dispatch. Inspect current state with browser_snapshot before retrying.'
        : 'Operation timed out before dispatch. Split work into smaller chunks or wait on a specific visible element.';
    default:
      return actionDispatched
        ? 'Inspect the page with browser_snapshot before deciding whether to retry.'
        : 'Inspect the error details and adjust inputs before retrying.';
  }
}


export function normalizeToBrowserError(
  error: unknown,
  context: {
    actionDispatched?: boolean | undefined;
    dispatchState?: DispatchState | undefined;
  } = {},
): Readonly<BrowserErrorEnvelope> {
  const errObj = error instanceof Error ? error : null;
  const source = isRecord(error) ? error : {};

  const rawCode = String(
    (error instanceof BrowserRuntimeError ? error.code : undefined) ??
      source['code'] ??
      (errObj?.name && errObj.name !== 'Error' ? errObj.name : undefined) ??
      'UNKNOWN',
  );

  const message =
    errObj?.message || (typeof source['message'] === 'string' ? source['message'] : String(error ?? 'Browser error'));

  const actionDispatched =
    context.actionDispatched ??
    (error instanceof BrowserRuntimeError
      ? error.actionDispatched
      : typeof source['actionDispatched'] === 'boolean'
        ? source['actionDispatched']
        : false);

  const canonicalCode = mapToCanonicalStatusCode(rawCode, actionDispatched);
  const family = classifyErrorFamily(rawCode === 'UNKNOWN' ? canonicalCode : rawCode);
  const recoverableByModel = family !== 'infrastructure' && family !== 'human_gate';
  const retryable = !actionDispatched && (family === 'targeting' || family === 'transient' || family === 'tool_contract');

  const dispatchState: DispatchState =
    context.dispatchState ??
    (error instanceof BrowserRuntimeError ? error.dispatchState : undefined) ??
    (actionDispatched ? 'DISPATCHED_UNVERIFIED' : 'NOT_DISPATCHED');

  const validMembers =
    (error instanceof BrowserRuntimeError ? error.validMembers : undefined) ??
    (Array.isArray(source['validMembers']) ? (source['validMembers'] as string[]) : undefined);

  const recoveryHint =
    (error instanceof BrowserRuntimeError ? error.recoveryHint : undefined) ??
    (typeof source['recoveryHint'] === 'string' ? source['recoveryHint'] : undefined) ??
    defaultRecoveryHint(canonicalCode, actionDispatched, validMembers);

  const details =
    (error instanceof BrowserRuntimeError ? error.details : undefined) ??
    (isRecord(source['details']) ? source['details'] : undefined);

  return Object.freeze({
    actionDispatched,
    dispatchState,
    family,
    message,
    recoverableByModel,
    recoveryHint,
    retryable,
    validMembers,
    code: canonicalCode,
    details: details ? structuredClone(details) : undefined,
  });
}
