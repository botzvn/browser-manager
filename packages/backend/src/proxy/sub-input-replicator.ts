import WebSocket from 'ws';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

import { logger as getLogger } from '../utils/logger.js';

const logger = getLogger('core');

const execFileAsync = promisify(execFile);

const MAX_BACKSPACE = 200;
const XDOTOOL_TIMEOUT_MS = 3000;
const XCLIP_TIMEOUT_MS = 3000;
const CDP_IDLE_MS = 5_000;
const CDP_CONNECT_TIMEOUT_MS = 3_000;
const CDP_COMMAND_TIMEOUT_MS = 3_000;

interface RuntimeInfo {
  cdpPort?: number | undefined;
  display?: number | string | undefined;
}

interface RuntimeManager {
  get(profileId: string): RuntimeInfo | null | undefined;
}

interface CdpTargetInfo {
  targetId: string;
  type: string;
  url: string;
}

interface CdpFocusValue {
  editable?: boolean;
  hasFocus?: boolean;
  visible?: boolean;
}

interface CdpResponse {
  result?: { value?: CdpFocusValue };
  targetInfos?: CdpTargetInfo[];
}

interface CdpMessage {
  error?: { message?: string };
  id?: number;
  result?: unknown;
}

type CdpSend = <T = CdpResponse>(method: string, params?: Record<string, unknown>, sessionId?: string) => Promise<T>;

interface PendingRequest {
  timer: NodeJS.Timeout;
  reject: (reason?: unknown) => void;
  resolve: (value: unknown) => void;
}

class AsyncQueue {
  private promise: Promise<void> = Promise.resolve();

  enqueue<T>(fn: () => Promise<T> | T): Promise<T> {
    const next = this.promise.then(fn);

    this.promise = next.then(
      () => undefined,
      () => undefined,
    );

    return next;
  }
}


function runXdotool(args: string[], display: string): Promise<{ stderr: string; stdout: string }> {
  return execFileAsync('xdotool', args, {
    env: { ...process.env, DISPLAY: display },
    timeout: XDOTOOL_TIMEOUT_MS,
  });
}


function writeClipboard(text: string, display: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = execFile(
      'xclip',
      ['-i', '-selection', 'clipboard'],
      {
        env: { ...process.env, DISPLAY: display },
        timeout: XCLIP_TIMEOUT_MS,
      },
      (error) => {
        if (error) reject(error);
        else resolve();
      },
    );
    child.stdin?.end(text, 'utf8');
  });
}

class CdpSession {
  declare _cdpPort: number;
  declare _connecting: Promise<void> | null;
  declare _idleTimer: NodeJS.Timeout | null;
  declare _nextId: number;
  declare _pending: Map<number, PendingRequest>;
  declare _sessionId: string | null;
  declare _ws: WebSocket | null;

  constructor(cdpPort: number) {
    this._cdpPort = cdpPort;
    this._ws = null;
    this._nextId = 1;
    this._pending = new Map();
    this._idleTimer = null;
    this._connecting = null;
    this._sessionId = null;
  }

  _resetIdle(): void {
    if (this._idleTimer) clearTimeout(this._idleTimer);
    this._idleTimer = setTimeout(() => this._close(), CDP_IDLE_MS);
  }

  _close(): void {
    if (this._idleTimer) clearTimeout(this._idleTimer);
    this._idleTimer = null;
    this._sessionId = null;
    for (const pending of this._pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('CDP connection closed'));
    }
    this._pending.clear();
    if (this._ws) {
      try {
        this._ws.close();
      } catch {
        // Ignore socket close failures while resetting the session.
      }
      this._ws = null;
    }
    this._connecting = null;
  }

  close(): void {
    this._close();
  }

  async _connect(): Promise<void> {
    if (this._ws && this._ws.readyState === WebSocket.OPEN) return;

    if (this._connecting) {
      await this._connecting;

      return;
    }

    this._connecting = (async () => {
      const response = await fetch(`http://127.0.0.1:${this._cdpPort}/json/version`, {
        signal: AbortSignal.timeout(CDP_CONNECT_TIMEOUT_MS),
      });

      if (!response.ok) {
        throw new Error(`CDP version endpoint returned HTTP ${response.status}`);
      }
      const version = (await response.json()) as { webSocketDebuggerUrl?: unknown };
      if (typeof version.webSocketDebuggerUrl !== 'string') {
        throw new Error('CDP version response has no browser WebSocket URL');
      }

      const ws = new WebSocket(version.webSocketDebuggerUrl);

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          ws.terminate();
          reject(new Error('CDP WebSocket open timed out'));
        }, CDP_CONNECT_TIMEOUT_MS);

        ws.once('open', () => {
          clearTimeout(timer);
          resolve();
        });

        ws.once('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
      });

      ws.on('message', (data) => {
        const message = JSON.parse(data.toString()) as CdpMessage;
        if (message.id === undefined) return;

        const item = this._pending.get(message.id);
        if (!item) return;

        this._pending.delete(message.id);
        clearTimeout(item.timer);
        if (message.error) item.reject(new Error(message.error.message || 'CDP command failed'));
        else item.resolve(message.result);
      });

      ws.once('close', () => {
        this._ws = null;
        this._sessionId = null;
        this._connecting = null;
        for (const pending of this._pending.values()) {
          clearTimeout(pending.timer);
          pending.reject(new Error('CDP connection closed'));
        }
        this._pending.clear();
      });

      this._ws = ws;
    })();

    try {
      await this._connecting;
    } finally {
      this._connecting = null;
    }
  }

  send<T = CdpResponse>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    if (!this._ws || this._ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP connection is not open'));
    }

    return new Promise<T>((resolve, reject) => {
      const id = this._nextId++;

      const timer = setTimeout(() => {
        this._pending.delete(id);
        reject(new Error(`CDP ${method} timed out`));
      }, CDP_COMMAND_TIMEOUT_MS);

      this._pending.set(id, { reject, resolve: resolve as (value: unknown) => void, timer });
      const payload: Record<string, unknown> = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      this._ws?.send(JSON.stringify(payload));
    });
  }

  async run<T>(fn: (send: CdpSend) => Promise<T>): Promise<T> {
    await this._connect();
    this._resetIdle();

    return fn(this.send.bind(this));
  }
}


async function attachToEditablePage(_runtime: RuntimeInfo, send: CdpSend): Promise<string | null> {
  const response = await send<{ targetInfos?: CdpTargetInfo[] }>('Target.getTargets');
  const targetInfos = response.targetInfos ?? [];
  const pages = targetInfos.filter((target) => target.type === 'page' && !target.url.startsWith('chrome-extension://'));
  if (pages.length === 0) return null;

  let selectedSessionId: string | null = null;
  let editableFallback: string | null = null;
  const attachedSessions: string[] = [];

  try {
    for (const page of pages) {
      const { sessionId } = await send<{ sessionId?: string }>('Target.attachToTarget', {
        targetId: page.targetId,
        flatten: true,
      }).catch(() => ({ sessionId: undefined }));

      if (!sessionId) continue;
      attachedSessions.push(sessionId);

      const focus = await send<CdpResponse>(
        'Runtime.evaluate',
        {
          expression: `(() => {
            const el = document.activeElement;
            const editable = Boolean(el && (
              el.isContentEditable ||
              el.tagName === "TEXTAREA" ||
              (el.tagName === "INPUT" && !["button","checkbox","file","hidden","image","radio","range","reset","submit"].includes((el.type || "").toLowerCase()))
            ));
            return {
              editable,
              visible: document.visibilityState === "visible",
              hasFocus: document.hasFocus()
            };
          })()`,
          returnByValue: true,
        },
        sessionId,
      ).catch(() => null);

      const value = focus?.result?.value;
      if (value?.visible && value.editable) {
        selectedSessionId = sessionId;
        break;
      }

      if (value?.editable) editableFallback ??= sessionId;
    }

    selectedSessionId ??= editableFallback;
    return selectedSessionId;
  } finally {
    await Promise.allSettled(
      attachedSessions
        .filter((sessionId) => sessionId !== selectedSessionId)
        .map((sessionId) => send('Target.detachFromTarget', { sessionId })),
    );
  }
}

export class SubInputReplicator {
  declare cdpSessions: Map<string, CdpSession>;
  declare runtimeManager: RuntimeManager;
  declare subQueues: Map<string, AsyncQueue>;

  constructor(runtimeManager: RuntimeManager) {
    this.runtimeManager = runtimeManager;
    this.subQueues = new Map();
    this.cdpSessions = new Map();
  }

  getSubQueue(subId: string): AsyncQueue {
    let queue = this.subQueues.get(subId);
    if (!queue) {
      queue = new AsyncQueue();
      this.subQueues.set(subId, queue);
    }
    return queue;
  }

  getCdpSession(subId: string, cdpPort: number): CdpSession {
    let session = this.cdpSessions.get(subId);
    if (!session || session._cdpPort !== cdpPort) {
      session?.close();
      session = new CdpSession(cdpPort);
      this.cdpSessions.set(subId, session);
    }
    return session;
  }

  async mirrorText(
    _mainProfileId: string,
    subProfileIds: string[],
    text: string,
    backspaceCount: number,
  ): Promise<void> {
    if (!subProfileIds.length) return;

    const safeBackspaceCount = Math.min(MAX_BACKSPACE, Math.max(0, Number(backspaceCount) || 0));

    await Promise.allSettled(
      subProfileIds.map((subId) =>
        this.getSubQueue(subId).enqueue(() => this._applyTextToSub(subId, text, safeBackspaceCount)),
      ),
    );
  }

  async mirrorEnter(_mainProfileId: string, subProfileIds: string[]): Promise<void> {
    if (!subProfileIds.length) return;

    await Promise.allSettled(
      subProfileIds.map((subId) => this.getSubQueue(subId).enqueue(() => this._applyEnterToSub(subId))),
    );
  }

  async _applyTextToSub(subId: string, text: string, backspaceCount: number): Promise<void> {
    const runtime = this.runtimeManager.get(subId);
    if (!runtime?.display) return;

    const display = `:${runtime.display}`;

    try {
      if (runtime.cdpPort) {
        const session = this.getCdpSession(subId, runtime.cdpPort);
        const applied = await session
          .run(async (send) => {
            if (session._sessionId) {
              const stillValid = await send(
                'Runtime.evaluate',
                { expression: '!!document.activeElement', returnByValue: true },
                session._sessionId,
              )
                .then(() => true)
                .catch(() => false);

              if (!stillValid) session._sessionId = null;
            }

            if (!session._sessionId) session._sessionId = await attachToEditablePage(runtime, send).catch(() => null);

            const sessionId = session._sessionId;
            if (!sessionId) return false;

            for (let index = 0; index < backspaceCount; index += 1) {
              await send(
                'Input.dispatchKeyEvent',
                {
                  code: 'Backspace',
                  key: 'Backspace',
                  nativeVirtualKeyCode: 8,
                  type: 'rawKeyDown',
                  windowsVirtualKeyCode: 8,
                },
                sessionId,
              );

              await send(
                'Input.dispatchKeyEvent',
                {
                  code: 'Backspace',
                  key: 'Backspace',
                  nativeVirtualKeyCode: 8,
                  type: 'keyUp',
                  windowsVirtualKeyCode: 8,
                },
                sessionId,
              );
            }
            if (text) await send('Input.insertText', { text }, sessionId);
            return true;
          })
          .catch(() => false);

        if (applied) return;

        this.cdpSessions.delete(subId);
      }

      if (backspaceCount > 0) {
        await runXdotool(
          ['key', '--clearmodifiers', '--delay', '0', '--repeat', String(backspaceCount), 'BackSpace'],
          display,
        );
      }

      if (text) {
        await writeClipboard(text, display);
        await new Promise((resolve) => setTimeout(resolve, 30));
        await runXdotool(['key', '--clearmodifiers', 'ctrl+v'], display);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[SubInputReplicator] Error applying text to sub ${subId}:`, message);
    }
  }

  async _applyEnterToSub(subId: string): Promise<void> {
    const runtime = this.runtimeManager.get(subId);
    if (!runtime?.display) return;

    const display = `:${runtime.display}`;

    try {
      if (runtime.cdpPort) {
        const session = this.getCdpSession(subId, runtime.cdpPort);
        const applied = await session
          .run(async (send) => {
            const sessionId = session._sessionId ?? (await attachToEditablePage(runtime, send).catch(() => null));
            if (!sessionId) return false;

            session._sessionId = sessionId;

            for (const type of ['rawKeyDown', 'keyUp']) {
              await send(
                'Input.dispatchKeyEvent',
                { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 },
                sessionId,
              );
            }
            return true;
          })
          .catch(() => false);

        if (applied) return;

        this.cdpSessions.delete(subId);
      }

      await runXdotool(['key', '--clearmodifiers', 'Return'], display);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[SubInputReplicator] Error applying Enter to sub ${subId}:`, message);
    }
  }
}
