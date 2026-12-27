import WebSocket from 'ws';
import { WebSocketServer } from 'ws';
import { execFile } from 'node:child_process';

import { logger as getLogger } from '../utils/logger.js';
import { syncManager } from '../runtime/sync-manager.js';
import { SubInputReplicator } from './sub-input-replicator.js';

import type { RuntimeContext } from '../runtime/profile-runtime-manager.interface.js';

const logger = getLogger('core');

interface RuntimeProfile {
  id?: string | undefined;
}

interface RuntimeHost {
  cdpPort?: number | undefined;
  display?: number | string | undefined;
  id: string;
  runtimeDisplay?: unknown;
}

interface RuntimeInfo {
  _nativeMode?: boolean | undefined;
  browserContextId?: string | null | undefined;
  cdpPort?: number | undefined;
  contextId?: string | undefined;
  display?: number | string | undefined;
  hostId?: string | undefined;
  nativeFingerprint?: unknown | undefined;
  profile?: RuntimeProfile | undefined;
  profileId?: string | undefined;
  runtimeDisplay?: unknown;
}

interface RuntimeContextManager {
  contexts?: Map<string, RuntimeContext> | undefined;
}

interface RuntimeHostManager {
  get(hostId: string): RuntimeHost | null | undefined;
}

interface RuntimeManager {
  _contextManager?: RuntimeContextManager | null | undefined;
  _hostManager?: RuntimeHostManager | null | undefined;
  profiles?: { get(profileId: string): unknown } | Map<string, RuntimeProfile> | null | undefined;
  get(profileId: string): RuntimeInfo | null | undefined;
}

interface SubInputReplicatorLike {
  mirrorEnter(mainProfileId: string, subProfileIds: string[]): Promise<void>;
  mirrorText(mainProfileId: string, subProfileIds: string[], text: string, backspaceCount: number): Promise<void>;
}

interface UpgradeRequest {
  url: string;
}

interface UpgradeSocket {
  destroy(): void;
  write(data: string): void;
}

interface CdpTargetInfo {
  browserContextId?: string;
  targetId: string;
  type: string;
  url: string;
}

interface InputTarget {
  editable?: boolean;
  frontmost?: boolean;
  hasFocus?: boolean;
  sessionId: string;
  targetId?: string;
  visible?: boolean;
}

interface CdpResponse {
  result?: { value?: unknown };
  sessionId?: string;
  targetInfos?: CdpTargetInfo[];
}

interface CdpMessage {
  error?: { message?: string };
  id?: number;
  result?: unknown;
}

interface ClipboardMessage {
  backspaceCount?: unknown;
  key?: string;
  requestId?: unknown;
  text?: string;
  type?: string;
}

type CdpSend = <T = CdpResponse>(method: string, params?: Record<string, unknown>, sessionId?: string) => Promise<T>;

interface PendingRequest {
  timer: NodeJS.Timeout;
  reject: (reason?: unknown) => void;
  resolve: (value: unknown) => void;
}

const CDP_CONNECT_TIMEOUT_MS = 3_000;
const CDP_COMMAND_TIMEOUT_MS = 3_000;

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


const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));


function pollClipboard(display: string, onText: (text: string) => void): () => void {
  let lastText: string | null = null;
  let stopped = false;

  const poll = (): void => {
    if (stopped) return;

    execFile(
      'xclip',
      ['-o', '-selection', 'clipboard'],
      { env: { ...process.env, DISPLAY: display }, timeout: 1000 },
      (error, stdout) => {
        if (stopped) return;

        if (!error && stdout && stdout !== lastText) {
          lastText = stdout;
          onText(stdout);
        }
        setTimeout(poll, 600);
      },
    );
  };

  poll();

  return () => {
    stopped = true;
  };
}


function setClipboard(display: string, text: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let inputWritten = false;
    const child = execFile(
      'xclip',
      ['-i', '-selection', 'clipboard'],
      { env: { ...process.env, DISPLAY: display }, timeout: 2000 },
      (error) => {
        if (error && !inputWritten) reject(error);
      },
    );
    child.once('error', reject);
    child.stdin?.end(text, () => {
      inputWritten = true;
      resolve();
    });
  });
}


function readClipboard(display: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    execFile(
      'xclip',
      ['-o', '-selection', 'clipboard'],
      { env: { ...process.env, DISPLAY: display }, timeout: 1000 },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(stdout);
      },
    );
  });
}


async function waitForClipboard(display: string, expectedText: string, timeoutMs = 1000): Promise<void> {
  const startedAt = Date.now();
  let lastText = '';
  while (Date.now() - startedAt < timeoutMs) {
    try {
      lastText = await readClipboard(display);
      if (lastText === expectedText) return;
    } catch {
      // Retry until the clipboard settles or the bounded timeout expires.
    }
    await delay(25);
  }

  throw new Error(
    `Clipboard did not settle before paste; expected ${expectedText.length} chars, got ${lastText.length}`,
  );
}


async function withCdp<T>(cdpPort: number | undefined, fn: (send: CdpSend) => Promise<T>): Promise<T | false> {
  if (!cdpPort) return false;

  const response = await fetch(`http://127.0.0.1:${cdpPort}/json/version`, {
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
  let nextId = 1;
  const pending = new Map<number, PendingRequest>();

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

    const item = pending.get(message.id);
    if (!item) return;

    pending.delete(message.id);
    clearTimeout(item.timer);
    if (message.error) item.reject(new Error(message.error.message || 'CDP command failed'));
    else item.resolve(message.result);
  });

  ws.once('close', () => {
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error('CDP connection closed'));
    }
    pending.clear();
  });

  const send: CdpSend = <T = CdpResponse>(method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
    new Promise<T>((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) {
        reject(new Error('CDP connection is not open'));
        return;
      }

      const id = nextId++;

      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP ${method} timed out`));
      }, CDP_COMMAND_TIMEOUT_MS);

      pending.set(id, { reject, resolve: resolve as (value: unknown) => void, timer });
      const payload: Record<string, unknown> = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      ws.send(JSON.stringify(payload));
    });

  try {
    return await fn(send);
  } finally {
    for (const item of pending.values()) {
      clearTimeout(item.timer);
    }
    pending.clear();
    try {
      ws.close();
    } catch {
      // Ignore socket close failures while settling the request.
    }
  }
}


async function attachToBestPage(runtime: RuntimeInfo, send: CdpSend): Promise<InputTarget> {
  const response = await send<{ targetInfos?: CdpTargetInfo[] }>('Target.getTargets');
  const targetInfos = response.targetInfos ?? [];

  const pages = targetInfos.filter(
    (target) =>
      target.type === 'page' &&
      (!runtime.browserContextId || target.browserContextId === runtime.browserContextId) &&
      !target.url.startsWith('chrome-extension://'),
  );

  if (pages.length === 0) return { editable: false, sessionId: '' };

  const frontmostResponse = await fetch(`http://127.0.0.1:${runtime.cdpPort}/json/list`, {
    signal: AbortSignal.timeout(CDP_CONNECT_TIMEOUT_MS),
  }).catch(() => null);

  const frontmostTargets = frontmostResponse?.ok ? ((await frontmostResponse.json()) as unknown) : [];
  const candidates: InputTarget[] = [];

  const frontmostTargetId = Array.isArray(frontmostTargets)
    ? (frontmostTargets as Array<{ id?: unknown; type?: unknown }>).find((target) => target?.type === 'page')?.id
    : null;

  for (const page of pages) {
    const { sessionId } = await send<{ sessionId?: string }>('Target.attachToTarget', {
      targetId: page.targetId,
      frontmost: page.targetId === frontmostTargetId,
      flatten: true,
    }).catch(() => ({ sessionId: undefined }));

    if (!sessionId) continue;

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

    const candidate: InputTarget = {
      editable: typeof value === 'object' && value !== null && 'editable' in value ? Boolean(value.editable) : false,
      frontmost: page.targetId === frontmostTargetId,
      hasFocus: typeof value === 'object' && value !== null && 'hasFocus' in value ? Boolean(value.hasFocus) : false,
      sessionId,
      targetId: page.targetId,
      visible: typeof value === 'object' && value !== null && 'visible' in value ? Boolean(value.visible) : false,
    };

    candidates.push(candidate);
  }

  const best = selectBestInputTarget(candidates);

  await Promise.allSettled(
    candidates
      .filter((candidate) => candidate.sessionId && candidate.sessionId !== best?.sessionId)
      .map((candidate) => send('Target.detachFromTarget', { sessionId: candidate.sessionId })),
  );

  return best || { editable: false, sessionId: '' };
}


export function selectBestInputTarget(candidates: InputTarget[]): InputTarget | null {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  return (
    [...candidates].sort((left, right) => {
      const score = (candidate: InputTarget): number =>
        (candidate.frontmost ? 1000 : 0) +
        (candidate.hasFocus ? 100 : 0) +
        (candidate.visible ? 10 : 0) +
        (candidate.editable ? 1 : 0);
      return score(right) - score(left);
    })[0] ?? null
  );
}


export async function cdpInputText(runtime: RuntimeInfo, text: string, backspaceCount: number): Promise<boolean> {
  return withCdp(runtime.cdpPort, async (send) => {
    const target = await attachToBestPage(runtime, send);
    if (!target.sessionId || !target.editable) return false;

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
        target.sessionId,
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
        target.sessionId,
      );
    }
    if (text) await send('Input.insertText', { text }, target.sessionId);
    return true;
  }).catch(() => false);
}


export async function cdpDispatchEnter(runtime: RuntimeInfo): Promise<boolean> {
  return withCdp(runtime.cdpPort, async (send) => {
    const target = await attachToBestPage(runtime, send);
    if (!target.sessionId) return false;

    for (const type of ['rawKeyDown', 'keyUp']) {
      await send(
        'Input.dispatchKeyEvent',
        {
          type,
          code: 'Enter',
          key: 'Enter',
          nativeVirtualKeyCode: 13,
          windowsVirtualKeyCode: 13,
        },
        target.sessionId,
      );
    }
    return true;
  }).catch(() => false);
}


function parseClipboardMessage(data: Buffer | ArrayBuffer | string): ClipboardMessage | null {
  try {
    const parsed = JSON.parse(data.toString()) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return null;

    return parsed as ClipboardMessage;
  } catch {
    return null;
  }
}

export class ClipboardWsBridge {
  declare runtimeManager: RuntimeManager;
  declare subReplicator: SubInputReplicatorLike;
  declare wss: WebSocketServer;

  constructor(runtimeManager: RuntimeManager, subReplicator?: SubInputReplicatorLike) {
    this.runtimeManager = runtimeManager;
    this.subReplicator = subReplicator ?? new SubInputReplicator(runtimeManager);
    this.wss = new WebSocketServer({ noServer: true });

    this.wss.on('connection', (ws, _request, runtime) => {
      this.handle(ws, runtime as RuntimeInfo);
    });
  }

  handleUpgrade(request: UpgradeRequest, socket: UpgradeSocket, head: Buffer): boolean {
    const url = new URL(request.url, 'http://localhost');
    const profileMatch = url.pathname.match(/^\/api\/(?:v1\/)?profiles\/([^/]+)\/clipboard$/);
    const contextMatch = url.pathname.match(/^\/api\/(?:v1\/)?runtime-contexts\/([^/]+)\/clipboard$/);
    if (!profileMatch && !contextMatch) return false;

    let runtime: RuntimeInfo | null | undefined = null;
    if (profileMatch) {
      const profileId = decodeURIComponent(profileMatch[1]!);
      runtime = this.runtimeManager.get(profileId);
    } else if (contextMatch) {
      const contextId = decodeURIComponent(contextMatch[1]!);
      const context = this.runtimeManager._contextManager?.contexts?.get(contextId);
      if (context?.profileId) runtime = this.runtimeManager.get(context.profileId);
      if (!runtime && context?.hostId) {
        const host = this.runtimeManager._hostManager?.get(context.hostId);
        if (host) {
          const profile = context.profileId
            ? this.runtimeManager.profiles?.get(context.profileId) || { id: context.profileId }
            : undefined;

          const nativeRuntime: RuntimeInfo = { _nativeMode: true, contextId: context.id, hostId: host.id };
          if (context.browserContextId !== undefined) nativeRuntime.browserContextId = context.browserContextId;
          if (host.cdpPort !== undefined) nativeRuntime.cdpPort = host.cdpPort;
          if (host.display !== undefined) nativeRuntime.display = host.display;
          if (context.nativeFingerprint !== undefined) nativeRuntime.nativeFingerprint = context.nativeFingerprint;
          if (host.runtimeDisplay !== undefined) nativeRuntime.runtimeDisplay = host.runtimeDisplay;

          if (profile) nativeRuntime.profile = profile;
          runtime = nativeRuntime;
        }
      }
    }

    if (!runtime) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();

      return true;
    }

    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.wss.emit('connection', ws, request, runtime);
    });

    return true;
  }

  handle(ws: WebSocket, runtime: RuntimeInfo): void {
    if (runtime.display === undefined || runtime.display === null) return;

    const display = `:${runtime.display}`;
    const inputQueue = new AsyncQueue();
    const recentSentTexts = new Set<string>();

    const stopPoll = pollClipboard(display, (text) => {
      if (recentSentTexts.has(text)) {
        recentSentTexts.delete(text);

        return;
      }

      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'clipboard', text }));
    });

    ws.on('message', (data) => {
      const message = parseClipboardMessage(data);
      if (!message) return;

      if (message.type === 'clipboard' && typeof message.text === 'string') {
        inputQueue.enqueue(async () => {
          recentSentTexts.add(message.text!);
          await setClipboard(display, message.text!).catch(() => {});
        });

        return;
      }

      if (message.type === 'blur-dom') {
        inputQueue.enqueue(async () => {
          await withCdp(runtime.cdpPort, async (send) => {
            const target = await attachToBestPage(runtime, send);
            if (target.sessionId) {
              await send(
                'Runtime.evaluate',
                { expression: 'document.activeElement && document.activeElement.blur?.()' },
                target.sessionId,
              ).catch(() => null);
            }
          }).catch(() => {});
        });

        return;
      }

      if (message.type === 'input-clipboard' && typeof message.text === 'string' && message.text.length <= 100_000) {
        inputQueue.enqueue(async () => {
          const text = message.text!;
          let ok = false;
          const applied = false;
          const addressBar = true;

          try {
            if (text) {
              recentSentTexts.add(text);
              await setClipboard(display, text);
              await waitForClipboard(display, text);
            }
            ok = true;
            const mainProfileId = runtime.profile?.id || runtime.profileId;
            const subIds = mainProfileId ? syncManager.getSubProfileIds(mainProfileId) : [];
            if (mainProfileId && subIds.length > 0) {
              void this.subReplicator
                .mirrorText(mainProfileId, subIds, text, Number(message.backspaceCount) || 0)
                .catch((error: unknown) => {
                  const errorMessage = error instanceof Error ? error.message : String(error);
                  logger.error('[Mirror] Text replication failed:', errorMessage);
                });
            }
          } catch (error) {
            recentSentTexts.delete(text);
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger.error('[IME] Clipboard input error:', errorMessage);
          }

          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'input-ack',
                requestId: message.requestId ?? 0,
                ok,
                applied,
                addressBar,
              }),
            );
          }
        });

        return;
      }

      if (message.type === 'input-key' && message.key === 'Enter') {
        inputQueue.enqueue(async () => {
          const mainProfileId = runtime.profile?.id || runtime.profileId;
          const subIds = mainProfileId ? syncManager.getSubProfileIds(mainProfileId) : [];
          if (mainProfileId && subIds.length > 0) {
            void this.subReplicator.mirrorEnter(mainProfileId, subIds).catch((error: unknown) => {
              const errorMessage = error instanceof Error ? error.message : String(error);
              logger.error('[Mirror] Enter replication failed:', errorMessage);
            });
          }
        });
      }
    });

    const cleanUp = (): void => {
      stopPoll();
    };

    ws.on('close', cleanUp);
    ws.on('error', cleanUp);
  }
}
