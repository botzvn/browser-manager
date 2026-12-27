import type { ProfileRecord } from '../profiles/profiles.interface.js';
import type { ViewerCursorHub } from '../../runtime/viewer-cursor-hub.js';
import type { RuntimeHostManager } from '../../runtime/runtime-host-manager.js';
import type { RuntimeHostScheduler } from '../../runtime/runtime-host-scheduler.js';
import type { ProfileRuntimeManager } from '../../runtime/profile-runtime-manager.js';
import type { RuntimeContextManager } from '../../runtime/runtime-context-manager.js';

export type DynamicRecord = Record<string, unknown>;


export type HandlerResult = void | RuntimeResponse | Promise<void | RuntimeResponse>;


export type NextFunction = (error?: unknown) => void;


export interface HostManagerLeaseAccess {
  leaseManager: { getCount(hostId: string): number };
}


export type ContextHost = Parameters<RuntimeContextManager['createContext']>[0];


export type HostManagerRecord = NonNullable<ReturnType<RuntimeHostManager['get']>>;


export interface ProfileAccessContext {
  includeGuestProfiles: boolean;
  mode: string;
  permissions: Set<string>;
  userId: string | null;
}


export interface RuntimeRequest {
  body: DynamicRecord;
  headers: DynamicRecord;
  ip: string;
  params: Record<string, string> & {
    contextId: string;
    hostId: string;
    profileId: string;
    targetId: string;
    tid: string;
  };
  profileAccessContext?: ProfileAccessContext;
  profileLaunchContext?: DynamicRecord;
  protocol: string;
  query: DynamicRecord;
  get(name: string): string | undefined;
  on(event: string, listener: () => void): RuntimeRequest;
  once(event: string, listener: () => void): void;
}


export interface RuntimeResponse {
  end(): RuntimeResponse;
  flushHeaders(): void;
  json(body: unknown): RuntimeResponse;
  on(event: string, listener: () => void): RuntimeResponse;
  setHeader(name: string, value: string): void;
  status(code: number): RuntimeResponse;
  write(chunk: string): boolean;
}


export type RuntimeContextManagerLike = RuntimeContextManager;


export type RuntimeHostManagerLike = RuntimeHostManager;


export type RuntimeManagerLike = ProfileRuntimeManager | null;


export type SchedulerLike = RuntimeHostScheduler | null;


export type ViewerCursorHubLike = ViewerCursorHub | null;


export interface RuntimeRouteDependencies {
  contextManager: RuntimeContextManagerLike;
  hostManager: RuntimeHostManagerLike;
  runtimeManager?: RuntimeManagerLike;
  scheduler?: SchedulerLike;
  viewerCursorHub?: ViewerCursorHubLike;
  getProfileById: (profileId: string, req: RuntimeRequest) => Promise<ProfileRecord | null>;
}
