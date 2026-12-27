import { AppError } from '../errors.js';

export const CONCURRENCY_PRESETS = [
  'single_window',
  'multi_tab_single_window',
  'multi_window_multi_slot',
  'multi_window_single_slot',
  'multi_context_multi_slot',
  'multi_context_single_slot',
] as const;

export type ConcurrencyPreset = (typeof CONCURRENCY_PRESETS)[number];
export type ContextIsolation = 'shared' | 'isolated_seeded' | 'isolated_clean';
export type WindowMode = 'exclusive_window' | 'shared_window_tabs' | 'separate_windows';
export type SlotMode = 'single_slot' | 'multi_slot';

export interface ConcurrencyConfig {
  contextIsolation?: ContextIsolation;
  preset?: ConcurrencyPreset;
  slotMode?: SlotMode;
  windowMode?: WindowMode;
}

export interface ConcurrencySlotDimensions {
  height: number;
  width: number;
}

export interface RuntimeConcurrencyDisplay {
  capacity: number;
  height: number;
  maxWindowsPerSlot: number;
  width: number;
}

export const DEFAULT_CONCURRENCY_SLOT_DIMENSIONS: Readonly<ConcurrencySlotDimensions> = Object.freeze({
  height: 900,
  width: 1440,
});

const MIN_CASCADED_DESKTOP_WINDOW_WIDTH = 500;

export interface EffectiveConcurrencyPolicy {
  contextIsolation: ContextIsolation;
  display: RuntimeConcurrencyDisplay;
  preset: ConcurrencyPreset;
  requiresExclusiveProfileWindow: boolean;
  slotMode: SlotMode;
  windowMode: WindowMode;
}

export class ConcurrencyPolicyError extends AppError {
  constructor(message: string, code: string, details?: Record<string, unknown>) {
    super(message, 400, code);
    this.name = 'ConcurrencyPolicyError';
    if (details) this.details = details;
  }

  declare details?: Record<string, unknown>;
}

const PRESET_AXES: Readonly<Record<ConcurrencyPreset, Omit<EffectiveConcurrencyPolicy, 'display' | 'preset' | 'requiresExclusiveProfileWindow'>>> = {
  multi_context_multi_slot: {
    contextIsolation: 'isolated_seeded',
    slotMode: 'multi_slot',
    windowMode: 'separate_windows',
  },
  multi_context_single_slot: {
    contextIsolation: 'isolated_seeded',
    slotMode: 'single_slot',
    windowMode: 'separate_windows',
  },
  multi_tab_single_window: {
    contextIsolation: 'shared',
    slotMode: 'single_slot',
    windowMode: 'shared_window_tabs',
  },
  multi_window_multi_slot: {
    contextIsolation: 'shared',
    slotMode: 'multi_slot',
    windowMode: 'separate_windows',
  },
  multi_window_single_slot: {
    contextIsolation: 'shared',
    slotMode: 'single_slot',
    windowMode: 'separate_windows',
  },
  single_window: {
    contextIsolation: 'shared',
    slotMode: 'single_slot',
    windowMode: 'exclusive_window',
  },
};

const CONFIG_KEYS = ['preset', 'contextIsolation', 'windowMode', 'slotMode'] as const;


function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}


export function parseConcurrencyConfig(value: unknown, source = 'config'): ConcurrencyConfig | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) {
    throw new ConcurrencyPolicyError(`${source} concurrencyConfig must be an object`, 'RUNTIME_CONCURRENCY_CONFIG_INVALID', {
      source,
    });
  }

  const unknownKeys = Object.keys(value).filter((key) => !CONFIG_KEYS.includes(key as (typeof CONFIG_KEYS)[number]));
  if (unknownKeys.length > 0) {
    throw new ConcurrencyPolicyError(`Unsupported concurrencyConfig field: ${unknownKeys[0]}`, 'RUNTIME_CONCURRENCY_FIELD_UNSUPPORTED', {
      source,
      field: unknownKeys[0],
    });
  }

  const contextIsolation = normalizeAxis(value.contextIsolation, ['shared', 'isolated_seeded', 'isolated_clean'], 'contextIsolation', source);
  const preset = normalizePreset(value.preset, source);
  const slotMode = normalizeAxis(value.slotMode, ['single_slot', 'multi_slot'], 'slotMode', source);
  const windowMode = normalizeAxis(value.windowMode, ['exclusive_window', 'shared_window_tabs', 'separate_windows'], 'windowMode', source);
  const config: ConcurrencyConfig = {};
  if (contextIsolation !== undefined) config.contextIsolation = contextIsolation;
  if (preset !== undefined) config.preset = preset;
  if (slotMode !== undefined) config.slotMode = slotMode;
  if (windowMode !== undefined) config.windowMode = windowMode;
  return config;
}


function readConfig(value: unknown, source: string): ConcurrencyConfig {
  return parseConcurrencyConfig(value, source) || {};
}


function normalizePreset(value: unknown, source: string): ConcurrencyPreset | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !CONCURRENCY_PRESETS.includes(value as ConcurrencyPreset)) {
    throw new ConcurrencyPolicyError(`Unsupported concurrency preset: ${String(value)}`, 'RUNTIME_CONCURRENCY_PRESET_INVALID', {
      source,
      preset: value,
    });
  }
  return value as ConcurrencyPreset;
}


function normalizeAxis<T extends string>(value: unknown, values: readonly T[], name: string, source: string): T | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !values.includes(value as T)) {
    throw new ConcurrencyPolicyError(`Unsupported concurrency ${name}: ${String(value)}`, 'RUNTIME_CONCURRENCY_AXIS_INVALID', {
      source,
      value,
      axis: name,
    });
  }
  return value as T;
}


function selectValue<T>(configs: Array<{ value: T | undefined }>, fallback: T): T {
  for (let index = configs.length - 1; index >= 0; index -= 1) {
    const candidate = configs[index];
    if (candidate?.value !== undefined) return candidate.value;
  }
  return fallback;
}


function presetForAxes(contextIsolation: ContextIsolation, windowMode: WindowMode, slotMode: SlotMode): ConcurrencyPreset {
  const match = CONCURRENCY_PRESETS.find((preset) => {
    const axes = PRESET_AXES[preset];
    const isolationMatches =
      axes.contextIsolation === contextIsolation ||
      (contextIsolation === 'isolated_clean' && axes.contextIsolation === 'isolated_seeded');
    return isolationMatches && axes.windowMode === windowMode && axes.slotMode === slotMode;
  });

  if (!match) {
    throw new ConcurrencyPolicyError('The requested concurrency axes are not supported together', 'RUNTIME_CONCURRENCY_COMBINATION_INVALID', {
      contextIsolation,
      slotMode,
      windowMode,
    });
  }
  return match;
}


export function resolveConcurrencyDisplay(
  slotMode: SlotMode,
  slotDimensions: ConcurrencySlotDimensions = DEFAULT_CONCURRENCY_SLOT_DIMENSIONS,
): RuntimeConcurrencyDisplay {
  const slotWidth = Math.max(320, Math.trunc(Number(slotDimensions?.width) || DEFAULT_CONCURRENCY_SLOT_DIMENSIONS.width));

  const slotHeight = Math.max(
    240,
    Math.trunc(Number(slotDimensions?.height) || DEFAULT_CONCURRENCY_SLOT_DIMENSIONS.height),
  );

  return slotMode === 'multi_slot'
    ? { capacity: 4, height: slotHeight * 2, maxWindowsPerSlot: 5, width: slotWidth * 2 }
    : { capacity: 1, height: slotHeight, maxWindowsPerSlot: 5, width: slotWidth };
}


function validateAxes(contextIsolation: ContextIsolation, windowMode: WindowMode, slotMode: SlotMode): void {
  if (contextIsolation !== 'shared' && windowMode !== 'separate_windows') {
    throw new ConcurrencyPolicyError(
      'Isolated browser contexts require separate windows',
      'RUNTIME_CONCURRENCY_COMBINATION_INVALID',
      { contextIsolation, slotMode, windowMode },
    );
  }
  if (windowMode === 'exclusive_window' && slotMode !== 'single_slot') {
    throw new ConcurrencyPolicyError(
      'An exclusive window cannot use multiple display slots',
      'RUNTIME_CONCURRENCY_COMBINATION_INVALID',
      { contextIsolation, slotMode, windowMode },
    );
  }
  if (windowMode === 'shared_window_tabs' && contextIsolation !== 'shared') {
    throw new ConcurrencyPolicyError(
      'Shared-window tabs require a shared browser context',
      'RUNTIME_CONCURRENCY_COMBINATION_INVALID',
      { contextIsolation, slotMode, windowMode },
    );
  }
}


export function resolveConcurrencyPolicy(
  globalConfig: unknown = {},
  profileConfig: unknown = {},
  sessionOrRunOverride: unknown = {},
  slotDimensions: ConcurrencySlotDimensions = DEFAULT_CONCURRENCY_SLOT_DIMENSIONS,
): EffectiveConcurrencyPolicy {
  const sources = [
    { config: readConfig(globalConfig, 'global'), source: 'global' },
    { config: readConfig(profileConfig, 'profile'), source: 'profile' },
    { config: readConfig(sessionOrRunOverride, 'session'), source: 'session' },
  ];

  const preset = selectValue(
    sources.map(({ config, source }) => ({ value: normalizePreset(config.preset, source) })),
    'single_window' as const,
  );

  const presetAxes = PRESET_AXES[preset];

  const contextIsolation = selectValue(
    sources.map(({ config }) => ({ value: config.contextIsolation })),
    presetAxes.contextIsolation,
  );

  const windowMode = selectValue(
    sources.map(({ config }) => ({ value: config.windowMode })),
    presetAxes.windowMode,
  );

  const slotMode = selectValue(
    sources.map(({ config }) => ({ value: config.slotMode })),
    presetAxes.slotMode,
  );

  validateAxes(contextIsolation, windowMode, slotMode);
  const effectivePreset = presetForAxes(contextIsolation, windowMode, slotMode);

  return {
    contextIsolation,
    slotMode,
    windowMode,
    display: resolveConcurrencyDisplay(slotMode, slotDimensions),
    preset: effectivePreset,
    requiresExclusiveProfileWindow: effectivePreset === 'single_window',
  };
}

export interface WindowSlot {
  height: number;
  width: number;
  x: number;
  y: number;
}


export function computeCascadedWindowBounds(slot: WindowSlot, stackOrder: number): WindowSlot {
  if (slot.width <= MIN_CASCADED_DESKTOP_WINDOW_WIDTH) {
    return {
      height: slot.height,
      width: slot.width,
      x: slot.x,
      y: slot.y,
    };
  }

  const order = Math.min(Math.max(Math.trunc(stackOrder), 0), 4);
  const dx = order * 32;
  const dy = order * 36;

  return {
    height: slot.height - dy,
    width: Math.max(MIN_CASCADED_DESKTOP_WINDOW_WIDTH, slot.width - dx),
    x: slot.x + dx,
    y: slot.y + dy,
  };
}
