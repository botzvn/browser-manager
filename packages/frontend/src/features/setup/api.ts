import { request } from '@/lib/request';

export type DatabaseSetupStatus = {
  configured: boolean;
  required?: boolean;
  source?: string;
  client?: 'sqlite' | 'postgres';
  filename?: string;
  connection?: string;
  recommended?: {
    client: 'auto';
    label: string;
    description: string;
    sqliteFile: string;
  };
  options?: Array<'auto' | 'sqlite' | 'postgres'>;
};

export type SetupStatusResponse = {
  ok: boolean;
  database: DatabaseSetupStatus;
  worker?: {
    configured: boolean;
    hasToken: boolean;
    source: 'env' | 'none' | 'settings';
    workerUrl: string;
  };
  defaults?: {
    experimentalMode?: boolean;
    memoryMode: string;
    renderingStrategy: string;
    resourceSavingMode: string;
    runtimeMode?: string;
  };
};

export type ConfigureDatabasePayload =
  { client: 'auto' } | { client: 'sqlite'; filename: string } | { client: 'postgres'; connection: string };


let setupStatus: Promise<SetupStatusResponse> | null = null;


/** The status only changes through the two configure calls below, so one response serves the whole page lifetime. */
export function fetchSetupStatus() {
  setupStatus ??= request<SetupStatusResponse>('/setup/status').catch((error: unknown) => {
    setupStatus = null;
    throw error;
  });

  return setupStatus;
}


function forgetSetupStatus() {
  setupStatus = null;
}


export function configureDatabase(payload: ConfigureDatabasePayload) {
  return request<{ ok: boolean; restartRequired: boolean; setup: DatabaseSetupStatus }>('/setup/configure', {
    body: JSON.stringify(payload),
    method: 'POST',
  }).finally(forgetSetupStatus);
}

export type SystemInfoResponse = {
  ok: boolean;
  cores: number;
  memoryGB: number;
  platform: string;
  arch: string;
  recommendedResourceMode: string;
  recommendedRenderingStrategy: string;
  recommendedMemoryMode: string;
};


export function fetchSystemInfo() {
  return request<SystemInfoResponse>('/setup/system-info');
}

export type ConfigureSettingsPayload = {
  experimentalMode?: boolean;
  memoryMode?: string;
  renderingStrategy?: string;
  resourceSavingMode?: string;
  runtimeMode?: string;
};


export function configureSettings(payload: ConfigureSettingsPayload) {
  return request<{ ok: boolean }>('/setup/settings', {
    body: JSON.stringify(payload),
    method: 'POST',
  }).finally(forgetSetupStatus);
}

export type DiskStorageInfo = {
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  usedPercent: number;
  status: 'normal' | 'warning' | 'critical';
  path: string;
};

export type SystemStorageResponse = {
  ok: boolean;
  disk: DiskStorageInfo | null;
  memory: {
    totalBytes: number;
    freeBytes: number;
    usedBytes: number;
    usedPercent: number;
  };
  cpu: {
    cores: number;
    loadAvg: number[];
  };
  profiles: {
    total: number;
    running: number;
    trash: number;
  };
  serverTime: string;
};

export type WorkerConfigResponse = {
  ok: boolean;
  configured: boolean;
  workerUrl: string;
  hasToken: boolean;
  source: 'env' | 'none' | 'settings';
};

export type WorkerTestResponse = {
  ok: boolean;
  healthOk: boolean;
  readyOk: boolean;
  workerUrl: string;
  error?: string;
};


export function fetchWorkerConfig() {
  return request<WorkerConfigResponse>('/setup/worker');
}


export function configureWorker(payload: { clearToken?: boolean; workerToken?: string; workerUrl: string }) {
  return request<WorkerConfigResponse>('/setup/worker', {
    body: JSON.stringify(payload),
    method: 'POST',
  }).finally(forgetSetupStatus);
}


export function testWorkerConnection(payload?: { workerToken?: string; workerUrl?: string }) {
  return request<WorkerTestResponse>('/setup/worker/test', {
    body: JSON.stringify(payload ?? {}),
    method: 'POST',
  });
}


export function fetchSystemStorage() {
  return request<SystemStorageResponse>('/system/storage');
}


export function emptySystemTrash() {
  return request<{ ok: boolean; deletedCount: number }>('/system/storage/empty-trash', {
    method: 'POST',
  });
}
