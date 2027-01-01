import { request } from '@/lib/request';

export interface PublicBrowserWorker {
  createdAt: string;
  hasToken: boolean;
  id: string;
  isDefault: boolean;
  labels: Record<string, boolean | number | string>;
  maxSessions: number;
  name: string;
  placement: 'loopback' | 'remote';
  source: 'env' | 'join' | 'settings' | 'ui';
  updatedAt: string;
  url: string;
}

export interface WorkerListResponse {
  canAddMore: boolean;
  maxWorkers: number;
  poolActive: boolean;
  workers: PublicBrowserWorker[];
}

export interface WorkerHealthResult {
  error?: string;
  healthOk: boolean;
  ok: boolean;
  readyOk: boolean;
  service?: string;
  workerUrl: string;
}

export interface SaveWorkerInput {
  clearToken?: boolean;
  isDefault?: boolean;
  maxSessions?: number;
  name: string;
  token?: string;
  url: string;
}


export function fetchWorkers() {
  return request<WorkerListResponse>('/workers');
}


export function createWorker(input: SaveWorkerInput) {
  return request<{ worker: PublicBrowserWorker }>('/workers', {
    body: JSON.stringify(input),
    method: 'POST',
  });
}


export function updateWorker(id: string, input: Partial<SaveWorkerInput>) {
  return request<{ worker: PublicBrowserWorker }>(`/workers/${encodeURIComponent(id)}`, {
    body: JSON.stringify(input),
    method: 'PATCH',
  });
}


export function deleteWorker(id: string) {
  return request<{ deleted: boolean; id: string }>(`/workers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}


export function testUnsavedWorker(input: { token?: string; url: string }) {
  return request<WorkerHealthResult>('/workers/test', {
    body: JSON.stringify(input),
    method: 'POST',
  });
}


export function testSavedWorker(id: string, override?: { token?: string; url?: string }) {
  return request<WorkerHealthResult>(`/workers/${encodeURIComponent(id)}/test`, {
    body: JSON.stringify(override ?? {}),
    method: 'POST',
  });
}
