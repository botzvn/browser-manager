import { WorkerWsProxy } from './worker-ws-proxy.js';

import type { WorkerRuntimeClient } from '../runtime/worker-runtime-client.js';

export class VncWsBridge extends WorkerWsProxy {
  constructor(runtimeManager: WorkerRuntimeClient) {
    super(runtimeManager, 'vnc');
  }
}
