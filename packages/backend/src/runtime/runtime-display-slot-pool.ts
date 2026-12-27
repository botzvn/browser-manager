import { AppError } from '../errors.js';
import { normalizeNativeDisplayStrategy } from './runtime-native-display.js';

import type { NativeDisplayStrategy } from './runtime-native-display.js';

export interface DisplaySlot {
  height: number;
  index: number;
  monitorName?: string;
  outputName?: string;
  width: number;
  x: number;
  y: number;
}

export interface WindowDisplayAllocation extends DisplaySlot {
  stackOrder: number;
}

export interface WindowDisplayAllocationOptions {
  allocationMode?: 'isolated' | 'shared';
}

export interface DisplaySlotState {
  assignments: Map<string, DisplaySlot>;
  capacity: number;
  columns: number;
  framebufferHeight: number;
  framebufferWidth: number;
  isolated: boolean;
  rows: number;
  slotHeight: number;
  slotWidth: number;
  strategy: NativeDisplayStrategy;
  windowAllocationModes: Map<string, WindowDisplayAllocationOptions['allocationMode']>;
  windowAssignments: Set<string>;
}

export interface PublicDisplaySlotState {
  allocated: number;
  capacity: number;
  columns: number;
  framebufferHeight: number;
  framebufferWidth: number;
  isolated: boolean;
  rows: number;
  slotHeight: number;
  slotWidth: number;
  strategy: NativeDisplayStrategy;
}

interface CreateDisplaySlotStateOptions {
  capacity?: unknown;
  columns?: unknown;
  slotHeight?: unknown;
  slotWidth?: unknown;
  strategy?: unknown;
}


function positiveInteger(value: unknown, fallback: number): number {
  const parsed = Math.trunc(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}


/** Build a compact grid so the X framebuffer does not grow in one long row. */
export function createDisplaySlotState({
  capacity,
  columns,
  slotHeight,
  slotWidth,
  strategy,
}: CreateDisplaySlotStateOptions = {}): DisplaySlotState {
  const normalizedCapacity = positiveInteger(capacity, 1);

  const normalizedColumns = Math.min(
    normalizedCapacity,
    positiveInteger(columns, Math.ceil(Math.sqrt(normalizedCapacity))),
  );

  const rows = Math.ceil(normalizedCapacity / normalizedColumns);
  const width = positiveInteger(slotWidth, 1366);
  const height = positiveInteger(slotHeight, 768);

  return {
    capacity: normalizedCapacity,
    columns: normalizedColumns,
    rows,
    slotWidth: width,
    slotHeight: height,
    framebufferWidth: width * normalizedColumns,
    framebufferHeight: height * rows,
    assignments: new Map(),
    windowAssignments: new Set(),
    isolated: normalizedCapacity > 1,
    strategy: normalizeNativeDisplayStrategy(strategy),
    windowAllocationModes: new Map(),
  };
}


export function slotBounds(state: DisplaySlotState | null | undefined, index: unknown): DisplaySlot | null {
  const slotIndex = Math.trunc(Number(index));
  if (!state || slotIndex < 0 || slotIndex >= state.capacity) return null;

  const slot: DisplaySlot = {
    index: slotIndex,
    x: (slotIndex % state.columns) * state.slotWidth,
    y: Math.floor(slotIndex / state.columns) * state.slotHeight,
    width: state.slotWidth,
    height: state.slotHeight,
  };

  if (state.strategy === 'virtual_monitors') {
    slot.monitorName = `DUMMY${slotIndex}`;
    slot.outputName = `DUMMY${slotIndex}`;
  }
  return slot;
}


export function isSlotWithinFramebuffer(
  slot: DisplaySlot | null | undefined,
  state: DisplaySlotState | null | undefined,
): boolean {
  if (!slot || !state) return false;

  return (
    Number.isFinite(slot.x) &&
    Number.isFinite(slot.y) &&
    Number.isFinite(slot.width) &&
    Number.isFinite(slot.height) &&
    slot.x >= 0 &&
    slot.y >= 0 &&
    slot.x + slot.width <= state.framebufferWidth &&
    slot.y + slot.height <= state.framebufferHeight
  );
}


export function assignDisplaySlot(
  state: DisplaySlotState | null | undefined,
  contextId: string,
  preferredIndex: number | null = null,
): DisplaySlot {
  if (!state)

    throw new AppError(
      'Runtime host was started before Native Display Slots were enabled. Stop and start the profile once, then open the session again.',
      409,
      'DISPLAY_SLOT_HOST_RESTART_REQUIRED',
    );

  const existing = state.assignments.get(contextId);
  if (existing) return existing;

  const used = new Set([...state.assignments.values()].map((slot) => slot.index));
  const preferred = preferredIndex === null ? null : Math.trunc(Number(preferredIndex));

  const index =
    preferred !== null && preferred >= 0 && preferred < state.capacity && !used.has(preferred)
      ? preferred
      : Array.from({ length: state.capacity }, (_, candidate) => candidate).find((candidate) => !used.has(candidate));

  if (index === undefined) {
    throw new AppError(
      `Runtime host has reached its Interactive display-slot limit (${state.capacity})`,
      429,
      'INTERACTIVE_SLOT_LIMIT',
      {
        retryable: false,
      },
    );
  }

  const slot = slotBounds(state, index);
  if (!slot || !isSlotWithinFramebuffer(slot, state)) {
    throw new AppError(
      'Allocated Interactive display slot is out of framebuffer bounds. Stop and start the profile once, then open the session again.',
      409,
      'DISPLAY_SLOT_OUT_OF_BOUNDS',
    );
  }

  state.assignments.set(contextId, slot);

  return slot;
}


export function assignWindowDisplaySlot(
  state: DisplaySlotState | null | undefined,
  assignmentId: string,
  preferredIndex: number | null = null,
  { allocationMode = 'shared' }: WindowDisplayAllocationOptions = {},
): WindowDisplayAllocation {
  if (!state) {
    throw new AppError(
      'Runtime host was started before Native Display Slots were enabled. Stop and start the profile once, then open the session again.',
      409,
      'DISPLAY_SLOT_HOST_RESTART_REQUIRED',
    );
  }

  const existing = state.assignments.get(assignmentId);
  if (existing) {
    const effectiveAllocationMode = state.windowAllocationModes.get(assignmentId) || allocationMode;

    const stackOrder =
      [...state.assignments.entries()].filter(
        ([id, slot]) =>
          slot.index === existing.index &&
          (effectiveAllocationMode === 'isolated'
            ? state.windowAssignments.has(id) && state.windowAllocationModes.get(id) === 'isolated'
            : true),
      ).length - 1;

    return { ...existing, stackOrder: Math.max(0, stackOrder) };
  }

  const assignmentsByIndex = new Map<number, number>();

  const assignments =
    allocationMode === 'isolated'
      ? [...state.assignments.entries()]
          .filter(([id]) => state.windowAssignments.has(id) && state.windowAllocationModes.get(id) === 'isolated')
          .map(([, slot]) => slot)
      : [...state.assignments.values()];

  for (const slot of assignments) {
    assignmentsByIndex.set(slot.index, (assignmentsByIndex.get(slot.index) || 0) + 1);
  }

  const preferred = preferredIndex === null ? null : Math.trunc(Number(preferredIndex));

  const freeIndex = Array.from({ length: state.capacity }, (_, candidate) => candidate).find(
    (candidate) => !assignmentsByIndex.has(candidate),
  );

  const index = preferred !== null && preferred >= 0 && preferred < state.capacity ? preferred : freeIndex;

  const selectedIndex = index ?? [...assignmentsByIndex.entries()].sort((left, right) => left[1] - right[1])[0]?.[0];
  const stackOrder = selectedIndex === undefined ? 0 : assignmentsByIndex.get(selectedIndex) || 0;
  if (selectedIndex === undefined || stackOrder >= 5) {
    throw new AppError(
      'Runtime host has reached its per-slot window limit (5)',
      429,
      'PROFILE_DISPLAY_CAPACITY_EXCEEDED',
      { retryable: false },
    );
  }

  const slot = slotBounds(state, selectedIndex);
  if (!slot || !isSlotWithinFramebuffer(slot, state)) {
    throw new AppError(
      'Allocated Interactive display slot is out of framebuffer bounds. Stop and start the profile once, then open the session again.',
      409,
      'DISPLAY_SLOT_OUT_OF_BOUNDS',
    );
  }

  state.assignments.set(assignmentId, slot);
  state.windowAssignments.add(assignmentId);
  state.windowAllocationModes.set(assignmentId, allocationMode);

  return { ...slot, stackOrder };
}


export function restoreDisplaySlot(
  state: DisplaySlotState | null | undefined,
  contextId: string,
  persistedSlot: Pick<DisplaySlot, 'index'> | null | undefined,
): DisplaySlot {
  if (!state)

    throw new AppError(
      'Runtime host was started before Native Display Slots were enabled. Stop and start the profile once, then open the session again.',
      409,
      'DISPLAY_SLOT_HOST_RESTART_REQUIRED',
    );

  const index = Math.trunc(Number(persistedSlot?.index));
  if (!Number.isFinite(index) || index < 0 || index >= state.capacity) {
    throw new AppError('Persisted Interactive display slot is invalid', 409, 'DISPLAY_SLOT_INVALID');
  }

  const existing = state.assignments.get(contextId);
  if (existing) return existing;

  const occupied = [...state.assignments.entries()].find(([, slot]) => slot.index === index);
  if (occupied) {
    throw new AppError(
      `Interactive display slot ${index} is already owned by context ${occupied[0]}`,
      409,
      'DISPLAY_SLOT_COLLISION',
    );
  }

  const slot = slotBounds(state, index);
  if (!slot || !isSlotWithinFramebuffer(slot, state)) {
    throw new AppError(
      'Persisted Interactive display slot is out of framebuffer bounds. Stop and start the profile once, then open the session again.',
      409,
      'DISPLAY_SLOT_OUT_OF_BOUNDS',
    );
  }

  state.assignments.set(contextId, slot);

  return slot;
}


export function releaseDisplaySlot(state: DisplaySlotState | null | undefined, contextId: string): void {
  if (!state) return;

  const prefix = `${contextId}:`;
  for (const assignmentId of state.assignments.keys()) {
    if (assignmentId === contextId || assignmentId.startsWith(prefix)) {
      state.assignments.delete(assignmentId);
      state.windowAssignments.delete(assignmentId);
      state.windowAllocationModes.delete(assignmentId);
    }
  }
  for (const assignmentId of state.windowAssignments) {
    if (assignmentId === contextId || assignmentId.startsWith(prefix)) {
      state.windowAssignments.delete(assignmentId);
      state.windowAllocationModes.delete(assignmentId);
    }
  }
}


export function releaseWindowDisplaySlot(state: DisplaySlotState | null | undefined, assignmentId: string): void {
  state?.assignments.delete(assignmentId);
  state?.windowAssignments.delete(assignmentId);
  state?.windowAllocationModes.delete(assignmentId);
}


export function publicDisplaySlotState(state: DisplaySlotState | null | undefined): PublicDisplaySlotState | null {
  if (!state) return null;

  return {
    capacity: state.capacity,
    allocated: state.assignments.size,
    columns: state.columns,
    rows: state.rows,
    slotWidth: state.slotWidth,
    slotHeight: state.slotHeight,
    framebufferWidth: state.framebufferWidth,
    framebufferHeight: state.framebufferHeight,
    isolated: state.isolated,
    strategy: state.strategy,
  };
}
