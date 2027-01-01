import { z } from 'zod';

import { BROWSER_RUNTIME_LIMITS } from './browser-runtime-config.js';

export { BROWSER_RUNTIME_LIMITS };

export const BROWSER_STATUS_CODES = [
  'SUCCESS',
  'PARTIAL_FAILURE',
  'STALE_REF',
  'TARGET_NOT_FOUND',
  'TARGET_AMBIGUOUS',
  'ACTION_NOT_DISPATCHED',
  'ACTION_DISPATCHED_UNVERIFIED',
  'API_SCHEMA_VIOLATION',
  'HUMAN_GATE_REQUIRED',
  'BROWSER_LEASE_HELD',
  'TIMEOUT',
  'INFRASTRUCTURE_ERROR',
] as const;

export type BrowserStatusCode = (typeof BROWSER_STATUS_CODES)[number];

export const DISPATCH_STATES = ['NOT_DISPATCHED', 'DISPATCHED_UNVERIFIED', 'VERIFIED', 'UNKNOWN'] as const;

export type DispatchState = (typeof DISPATCH_STATES)[number];

export const ERROR_FAMILIES = [
  'targeting',
  'timeout',
  'infrastructure',
  'tool_contract',
  'transient',
  'human_gate',
  'unknown',
] as const;

export type ErrorFamily = (typeof ERROR_FAMILIES)[number];

export const OBSERVE_MODES = ['interactive', 'overview', 'scoped', 'full'] as const;
export type ObserveMode = (typeof OBSERVE_MODES)[number];

export const POST_ACTION_OBSERVE_MODES = ['diff', 'summary', 'none'] as const;
export type PostActionObserveMode = (typeof POST_ACTION_OBSERVE_MODES)[number];

export const SETTLE_STATES = ['settled', 'still_loading', 'navigated'] as const;
export type SettleState = (typeof SETTLE_STATES)[number];

export const BrowserSessionInputSchema = z.object({
  action: z.enum(['attach', 'create', 'info', 'close', 'list_profiles', 'auth_status']),
  ephemeral: z.boolean().optional(),
  exclusive: z.boolean().optional(),
  goal: z.string().max(500).optional(),
  name: z.string().max(80).optional(),
  profileId: z.string().optional(),
  recordTrace: z.boolean().optional(),
  serverId: z.string().optional(),
  sessionId: z.string().optional(),
  successCriteria: z.string().max(500).optional(),
});

export type BrowserSessionInput = z.infer<typeof BrowserSessionInputSchema>;

export const BrowserTabsInputSchema = z.object({
  action: z.enum(['list', 'new', 'select', 'close']),
  maxChars: z
    .number()
    .int()
    .min(BROWSER_RUNTIME_LIMITS.MAX_CHARS_MIN)
    .max(BROWSER_RUNTIME_LIMITS.MAX_CHARS_CEILING)
    .optional(),
  observe: z.enum(['none', 'interactive', 'overview']).optional(),
  sessionId: z.string().optional(),
  tabId: z.string().optional(),
  url: z.string().url().optional(),
});

export type BrowserTabsInput = z.infer<typeof BrowserTabsInputSchema>;

export const BrowserNavigateInputSchema = z.object({
  action: z.enum(['goto', 'reload', 'back', 'forward']).default('goto'),
  forceReloadIfSameUrl: z.boolean().optional(),
  maxChars: z
    .number()
    .int()
    .min(BROWSER_RUNTIME_LIMITS.MAX_CHARS_MIN)
    .max(BROWSER_RUNTIME_LIMITS.MAX_CHARS_CEILING)
    .optional(),
  observe: z.enum(['interactive', 'overview', 'none']).optional(),
  sessionId: z.string().optional(),
  tabId: z.string().optional(),
  timeoutMs: z
    .number()
    .int()
    .min(BROWSER_RUNTIME_LIMITS.NAVIGATE_TIMEOUT_MIN_MS)
    .max(BROWSER_RUNTIME_LIMITS.NAVIGATE_TIMEOUT_MAX_MS)
    .optional(),
  url: z.string().url().optional(),
});

export type BrowserNavigateInput = z.infer<typeof BrowserNavigateInputSchema>;

export const BrowserSnapshotInputSchema = z.object({
  maxChars: z
    .number()
    .int()
    .min(BROWSER_RUNTIME_LIMITS.MAX_CHARS_MIN)
    .max(BROWSER_RUNTIME_LIMITS.MAX_CHARS_CEILING)
    .optional(),
  maxDepth: z.number().int().min(1).max(32).optional(),
  mode: z.enum(OBSERVE_MODES).default('interactive'),
  offsetLines: z.number().int().min(0).optional(),
  sessionId: z.string().optional(),
  tabId: z.string().optional(),
  withinRef: z.string().optional(),
});

export type BrowserSnapshotInput = z.infer<typeof BrowserSnapshotInputSchema>;

export const BrowserActionItemSchema = z.object({
  amount: z.number().optional(),
  checked: z.boolean().optional(),
  dialogAction: z.enum(['accept', 'dismiss']).optional(),
  direction: z.enum(['up', 'down', 'left', 'right']).optional(),
  key: z.string().optional(),
  promptText: z.string().optional(),
  redactInTrace: z.boolean().optional(),
  ref: z.string().optional(),
  state: z.enum(['visible', 'hidden', 'settled']).optional(),
  text: z.string().optional(),
  timeoutMs: z
    .number()
    .int()
    .min(BROWSER_RUNTIME_LIMITS.ACTION_TIMEOUT_MIN_MS)
    .max(BROWSER_RUNTIME_LIMITS.ACTION_TIMEOUT_MAX_MS)
    .optional(),
  type: z.enum([
    'click',
    'dblclick',
    'hover',
    'fill',
    'type',
    'press',
    'select',
    'check',
    'scroll',
    'waitFor',
    'dialog',
  ]),
  value: z.union([z.string(), z.array(z.string())]).optional(),
});

export type BrowserActionItem = z.infer<typeof BrowserActionItemSchema>;

export const BrowserActInputSchema = z.object({
  actions: z.array(BrowserActionItemSchema).min(1).max(BROWSER_RUNTIME_LIMITS.ACTIONS_BATCH_MAX),
  maxChars: z
    .number()
    .int()
    .min(BROWSER_RUNTIME_LIMITS.MAX_CHARS_MIN)
    .max(BROWSER_RUNTIME_LIMITS.MAX_CHARS_CEILING)
    .optional(),
  observe: z.enum(POST_ACTION_OBSERVE_MODES).optional(),
  sessionId: z.string().optional(),
  tabId: z.string().optional(),
});

export type BrowserActInput = z.infer<typeof BrowserActInputSchema>;

export const BrowserReadInputSchema = z.object({
  maxChars: z
    .number()
    .int()
    .min(BROWSER_RUNTIME_LIMITS.READ_MAX_CHARS_MIN)
    .max(BROWSER_RUNTIME_LIMITS.MAX_CHARS_CEILING)
    .optional(),
  mode: z.enum(['markdown', 'text', 'grep', 'structured', 'spill']).default('markdown'),
  offset: z.number().int().min(0).optional(),
  outputRef: z.string().optional(),
  pattern: z.string().optional(),
  sessionId: z.string().optional(),
  tabId: z.string().optional(),
  withinRef: z.string().optional(),
});

export type BrowserReadInput = z.infer<typeof BrowserReadInputSchema>;

export const BrowserRunInputSchema = z.object({
  code: z.string().min(1).max(BROWSER_RUNTIME_LIMITS.RUN_CODE_MAX_CHARS),
  maxChars: z
    .number()
    .int()
    .min(BROWSER_RUNTIME_LIMITS.MAX_CHARS_MIN)
    .max(BROWSER_RUNTIME_LIMITS.MAX_CHARS_CEILING)
    .optional(),
  sessionId: z.string().optional(),
  tabId: z.string().optional(),
  timeoutMs: z
    .number()
    .int()
    .min(BROWSER_RUNTIME_LIMITS.RUN_TIMEOUT_MIN_MS)
    .max(BROWSER_RUNTIME_LIMITS.RUN_TIMEOUT_MAX_MS)
    .optional(),
});

export type BrowserRunInput = z.infer<typeof BrowserRunInputSchema>;

export const BrowserMediaInputSchema = z.object({
  action: z.enum(['screenshot', 'pdf', 'upload']),
  filePaths: z.array(z.string()).optional(),
  fullPage: z.boolean().optional(),
  inlineBase64: z.boolean().optional(),
  ref: z.string().optional(),
  sessionId: z.string().optional(),
  tabId: z.string().optional(),
});

export type BrowserMediaInput = z.infer<typeof BrowserMediaInputSchema>;

export interface BrowserErrorEnvelope {
  actionDispatched: boolean;
  code: BrowserStatusCode | string;
  details?: Record<string, unknown> | undefined;
  dispatchState: DispatchState;
  family: ErrorFamily;
  message: string;
  recoverableByModel: boolean;
  recoveryHint: string;
  retryable: boolean;
  validMembers?: readonly string[] | undefined;
}

export interface BrowserObservationPayload {
  content: string;
  filePath?: string | null | undefined;
  mode: ObserveMode | PostActionObserveMode;
  nextOffsetLines?: number | null | undefined;
  outputRef?: string | null | undefined;
  snapshotId: string;
  totalChars: number;
  truncated: boolean;
}

export const BROWSER_TOOL_PERMISSIONS = {
  ACT: 'browser:act',
  MEDIA: 'browser:media',
  READ: 'browser:read',
  RUN: 'browser:run',
  SESSION: 'browser:start',
} as const;

export interface BrowserViewportInfo {
  height: number;
  scrollHeight: number;
  width?: number | undefined;
  x?: number | undefined;
  y: number;
}

export interface BrowserToolSpec {
  description: string;

  name:
    | 'browser_session'
    | 'browser_tabs'
    | 'browser_navigate'
    | 'browser_snapshot'
    | 'browser_act'
    | 'browser_read'
    | 'browser_run'
    | 'browser_media';

  permission: string;
  schema: z.ZodObject<z.ZodRawShape>;
}

/**
 * Canonical, concise tool catalog shared by MCP, CLI, SDK, and Skill contract tests.
 * Descriptions are intentionally compact to keep idle MCP schema overhead < 2,000 tokens.
 */
export const BROWSER_TOOL_SPECS: readonly BrowserToolSpec[] = [
  {
    description:
      'Attach/create/close a session (optional serverId for remote workers), check UI vs browser auth_status, or list BotZVN profiles across servers.',
    name: 'browser_session',
    permission: BROWSER_TOOL_PERMISSIONS.SESSION,
    schema: BrowserSessionInputSchema,
  },
  {
    description: 'List, open (optionally navigating+observing), select, or close tabs in the session tab group.',
    name: 'browser_tabs',
    permission: BROWSER_TOOL_PERMISSIONS.ACT,
    schema: BrowserTabsInputSchema,
  },
  {
    description:
      'Navigate (goto/reload/back/forward) with auto-settle and optional initial interactive/overview snapshot.',
    name: 'browser_navigate',
    permission: BROWSER_TOOL_PERMISSIONS.ACT,
    schema: BrowserNavigateInputSchema,
  },
  {
    description:
      'Capture an ARIA snapshot (interactive, overview, scoped by withinRef, or full) with optional maxDepth and spill caps.',
    name: 'browser_snapshot',
    permission: BROWSER_TOOL_PERMISSIONS.READ,
    schema: BrowserSnapshotInputSchema,
  },
  {
    description:
      'Execute 1+ sequential actions[] (forms/clicks) using observed refs, auto-settle, and bounded diff.',
    name: 'browser_act',
    permission: BROWSER_TOOL_PERMISSIONS.ACT,
    schema: BrowserActInputSchema,
  },
  {
    description: 'Read page content (markdown/text/grep/structured) or read a spilled outputRef by grep/slice.',
    name: 'browser_read',
    permission: BROWSER_TOOL_PERMISSIONS.READ,
    schema: BrowserReadInputSchema,
  },
  {
    description:
      'Run multi-step browser_js (tab.playwright.* + dom_cua.*) in QuickJS WASM (default 45s, max 180s) sharing observed refs.',
    name: 'browser_run',
    permission: BROWSER_TOOL_PERMISSIONS.RUN,
    schema: BrowserRunInputSchema,
  },
  {
    description:
      'Capture screenshot/PDF (spilled to file/outputRef by default; inlineBase64 opt-in) or upload files.',
    name: 'browser_media',
    permission: BROWSER_TOOL_PERMISSIONS.MEDIA,
    schema: BrowserMediaInputSchema,
  },
] as const;
