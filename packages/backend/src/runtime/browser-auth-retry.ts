import { randomUUID } from "node:crypto";

import type { DelegatedLaunchAuth } from "./runtime-host-manager.interface.js";

const REFRESHABLE_LAUNCH_AUTH_CODES = new Set(["ERR_0X20_20", "ERR_0X20_24"]);

export const DELEGATED_AUTH_ENV_KEYS = Object.freeze([
  "BOTZVN_AUTH_CERT",
  "BOTZVN_AUTH_URL",
  "BOTZVN_INSTANCE_ID",
  "BOTZVN_LAUNCH_GRANT",
  "BOTZVN_LEASE_TOKEN",
  "BOTZVN_OFFLINE_RESERVATION",
  "BOTZVN_REVOCATION_BUNDLE",
  "BOTZVN_WORKER_POP_KEY_PATH",
] as const);

interface LaunchAuthError {
  code?: unknown;
}

interface LaunchAuthRetryOptions {
  hasRefreshHook?: boolean;
  refreshable?: boolean;
}

export function stripDelegatedAuthEnv(env: NodeJS.ProcessEnv): void {
  for (const key of DELEGATED_AUTH_ENV_KEYS) {
    delete env[key];
  }
}

export function extractDelegatedLaunchAuth(raw: unknown): DelegatedLaunchAuth | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const authCert = typeof record.authCert === "string" ? record.authCert.trim() : "";
  const launchGrant = typeof record.launchGrant === "string" ? record.launchGrant.trim() : "";
  if (!authCert || !launchGrant) return undefined;

  const authUrl = typeof record.authUrl === "string" ? record.authUrl.trim() : "";
  const instanceId = typeof record.instanceId === "string" ? record.instanceId.trim() : "";
  const revocationBundle = typeof record.revocationBundle === "string" ? record.revocationBundle.trim() : "";
  const workerPopKeyPath = typeof record.workerPopKeyPath === "string" ? record.workerPopKeyPath.trim() : "";

  return {
    authCert,
    launchGrant,
    ...(authUrl ? { authUrl } : {}),
    ...(instanceId ? { instanceId } : {}),
    ...(revocationBundle ? { revocationBundle } : {}),
    ...(workerPopKeyPath ? { workerPopKeyPath } : {}),
  };
}

export function applyDelegatedAuthEnv(env: NodeJS.ProcessEnv, delegatedAuth?: DelegatedLaunchAuth): void {
  stripDelegatedAuthEnv(env);
  if (!delegatedAuth?.authCert || !delegatedAuth?.launchGrant) return;

  env.BOTZVN_AUTH_CERT = delegatedAuth.authCert;
  env.BOTZVN_LAUNCH_GRANT = delegatedAuth.launchGrant;
  env.BOTZVN_INSTANCE_ID = delegatedAuth.instanceId || randomUUID();
  if (delegatedAuth.authUrl) {
    env.BOTZVN_AUTH_URL = delegatedAuth.authUrl;
  }
  if (delegatedAuth.revocationBundle) {
    env.BOTZVN_REVOCATION_BUNDLE = delegatedAuth.revocationBundle;
  }
  if (delegatedAuth.workerPopKeyPath) {
    env.BOTZVN_WORKER_POP_KEY_PATH = delegatedAuth.workerPopKeyPath;
  }
}

export function shouldRefreshLaunchEntitlement(
  error: LaunchAuthError | null | undefined,
  { hasRefreshHook, refreshable }: LaunchAuthRetryOptions = {},
): boolean {
  return (
    typeof error?.code === "string" &&
    REFRESHABLE_LAUNCH_AUTH_CODES.has(error.code) &&
    hasRefreshHook === true &&
    refreshable === true
  );
}
