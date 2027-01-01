export type BrowserWorkerSource = 'env' | 'join' | 'settings' | 'ui';

export interface BrowserWorkerRow {
  createdAt: string;
  id: string;
  isDefault: boolean | number;
  labelsJson: string;
  maxSessions: number;
  name: string;
  source: string;
  token: string | null;
  updatedAt: string;
  url: string;
}

export interface BrowserWorkerWithSecret {
  createdAt: string;
  id: string;
  isDefault: boolean;
  labels: Record<string, boolean | number | string>;
  maxSessions: number;
  name: string;
  source: BrowserWorkerSource;
  token: string;
  updatedAt: string;
  url: string;
}

export interface PublicBrowserWorker {
  createdAt: string;
  hasToken: boolean;
  id: string;
  isDefault: boolean;
  labels: Record<string, boolean | number | string>;
  maxSessions: number;
  name: string;
  placement: 'loopback' | 'remote';
  source: BrowserWorkerSource;
  updatedAt: string;
  url: string;
}

export interface CreateBrowserWorkerInput {
  id?: string | undefined;
  isDefault?: boolean | undefined;
  labels?: Record<string, boolean | number | string> | undefined;
  maxSessions?: number | undefined;
  name: string;
  source?: BrowserWorkerSource | undefined;
  token?: string | undefined;
  url: string;
}

export interface UpdateBrowserWorkerInput {
  clearToken?: boolean | undefined;
  isDefault?: boolean | undefined;
  labels?: Record<string, boolean | number | string> | undefined;
  maxSessions?: number | undefined;
  name?: string | undefined;
  source?: BrowserWorkerSource | undefined;
  token?: string | undefined;
  url?: string | undefined;
}

export interface WorkerHealthResult {
  error?: string | undefined;
  healthOk: boolean;
  ok: boolean;
  readyOk: boolean;
  service?: string | undefined;
  workerUrl: string;
}

export interface WorkerPoolPolicy {
  maxWorkers: number;
  poolActive: boolean;
}

export interface WorkerListResponse {
  canAddMore: boolean;
  maxWorkers: number;
  poolActive: boolean;
  workers: PublicBrowserWorker[];
}
