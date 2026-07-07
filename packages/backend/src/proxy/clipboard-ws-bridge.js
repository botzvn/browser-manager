import { execFile } from "node:child_process";
import WebSocket, { WebSocketServer } from "ws";

import { syncManager } from "../runtime/sync-manager.js";
import { SubInputReplicator } from "./sub-input-replicator.js";
import { logger as getLogger } from "../utils/logger.js";

const logger = getLogger("core");

class AsyncQueue {
  constructor() {
    this.promise = Promise.resolve();
  }

  enqueue(fn) {
    this.promise = this.promise.then(() => fn()).catch(() => {});
    return this.promise;
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function pollClipboard(display, onText) {
  let lastText = null;
  let stopped = false;

  const poll = () => {
    if (stopped) return;
    execFile("xclip", ["-o", "-selection", "clipboard"], { env: { ...process.env, DISPLAY: display }, timeout: 1000 }, (err, stdout) => {
      if (stopped) return;
      if (!err && stdout && stdout !== lastText) {
        lastText = stdout;
        onText(stdout);
      }
      setTimeout(poll, 600);
    });
  };

  poll();
  return () => {
    stopped = true;
  };
}

function setClipboard(display, text) {
  return new Promise((resolve, reject) => {
    let inputWritten = false;
    const child = execFile("xclip", ["-i", "-selection", "clipboard"], { env: { ...process.env, DISPLAY: display }, timeout: 2000 }, (err) => {
      if (err && !inputWritten) reject(err);
    });
    child.once("error", reject);
    child.stdin?.end(text, () => {
      inputWritten = true;
      resolve();
    });
  });
}

function readClipboard(display) {
  return new Promise((resolve, reject) => {
    execFile("xclip", ["-o", "-selection", "clipboard"], { env: { ...process.env, DISPLAY: display }, timeout: 1000 }, (err, stdout) => {
      if (err) {
        reject(err);
      } else {
        resolve(stdout);
      }
    });
  });
}

async function waitForClipboard(display, expectedText, timeoutMs = 1000) {
  const startedAt = Date.now();
  let lastText = "";
  while (Date.now() - startedAt < timeoutMs) {
    try {
      lastText = await readClipboard(display);
      if (lastText === expectedText) return;
    } catch {}
    await delay(25);
  }
  throw new Error(`Clipboard did not settle before paste; expected ${expectedText.length} chars, got ${lastText.length}`);
}

async function withCdp(cdpPort, fn) {
  if (!cdpPort) return false;
  const version = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json();
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  let nextId = 1;
  const pending = new Map();

  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });

  ws.on("message", (data) => {
    const msg = JSON.parse(data.toString());
    const item = pending.get(msg.id);
    if (!item) return;
    pending.delete(msg.id);
    if (msg.error) item.reject(new Error(msg.error.message || "CDP command failed"));
    else item.resolve(msg.result);
  });

  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) {
        payload.sessionId = sessionId;
      }
      ws.send(JSON.stringify(payload));
    });

  try {
    return await fn(send);
  } finally {
    try {
      ws.close();
    } catch {}
  }
}

async function attachToBestPage(runtime, send) {
  const { targetInfos } = await send("Target.getTargets");
  const pages = targetInfos.filter((target) => target.type === "page" && !target.url.startsWith("chrome-extension://"));
  if (pages.length === 0) {
    const created = await send("Target.createTarget", { url: "about:blank" });
    pages.push({ targetId: created.targetId, url: "about:blank" });
  }

  let fallback = null;
  let editableFallback = null;
  let firstSessionId = null;

  for (const page of pages) {
    const { sessionId } = await send("Target.attachToTarget", {
      targetId: page.targetId,
      flatten: true,
    }).catch(() => ({}));
    if (!sessionId) continue;
    firstSessionId ??= sessionId;

    const focus = await send(
      "Runtime.evaluate",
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
    if (value?.visible) {
      if (value.editable) return { sessionId, editable: true };
      fallback = sessionId;
    } else if (value?.editable) {
      editableFallback ??= sessionId;
    }
  }

  if (fallback) return { sessionId: fallback, editable: false };
  if (editableFallback) return { sessionId: editableFallback, editable: false };
  return { sessionId: firstSessionId, editable: false };
}

async function cdpInputText(runtime, text, backspaceCount) {
  return withCdp(runtime.cdpPort, async (send) => {
    const target = await attachToBestPage(runtime, send);
    if (!target.sessionId || !target.editable) return false;
    for (let i = 0; i < backspaceCount; i += 1) {
      await send(
        "Input.dispatchKeyEvent",
        {
          type: "rawKeyDown",
          key: "Backspace",
          code: "Backspace",
          windowsVirtualKeyCode: 8,
          nativeVirtualKeyCode: 8,
        },
        target.sessionId,
      );
      await send(
        "Input.dispatchKeyEvent",
        {
          type: "keyUp",
          key: "Backspace",
          code: "Backspace",
          windowsVirtualKeyCode: 8,
          nativeVirtualKeyCode: 8,
        },
        target.sessionId,
      );
    }
    if (text) await send("Input.insertText", { text }, target.sessionId);
    return true;
  }).catch(() => false);
}

async function cdpDispatchEnter(runtime) {
  return withCdp(runtime.cdpPort, async (send) => {
    const target = await attachToBestPage(runtime, send);
    if (!target.sessionId) return false;
    for (const type of ["rawKeyDown", "keyUp"]) {
      await send(
        "Input.dispatchKeyEvent",
        {
          type,
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
          nativeVirtualKeyCode: 13,
        },
        target.sessionId,
      );
    }
    return true;
  }).catch(() => false);
}

export class ClipboardWsBridge {
  constructor(runtimeManager, subReplicator) {
    this.runtimeManager = runtimeManager;
    this.subReplicator = subReplicator ?? new SubInputReplicator(runtimeManager);
    this.wss = new WebSocketServer({ noServer: true });
    this.wss.on("connection", (ws, _request, runtime) => {
      this.handle(ws, runtime);
    });
  }

  handleUpgrade(request, socket, head) {
    const url = new URL(request.url, "http://localhost");
    const match = url.pathname.match(/^\/api\/profiles\/([^/]+)\/clipboard$/);
    if (!match) return false;
    const profileId = decodeURIComponent(match[1]);
    const runtime = this.runtimeManager.get(profileId);
    if (!runtime) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return true;
    }
    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.wss.emit("connection", ws, request, runtime);
    });
    return true;
  }

  handle(ws, runtime) {
    const display = `:${runtime.display}`;
    const inputQueue = new AsyncQueue();
    const recentSentTexts = new Set();

    const stopPoll = pollClipboard(display, (text) => {
      if (recentSentTexts.has(text)) {
        recentSentTexts.delete(text);
        return;
      }
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "clipboard", text }));
      }
    });

    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(data.toString());

        if (msg.type === "clipboard" && typeof msg.text === "string") {
          inputQueue.enqueue(async () => {
            recentSentTexts.add(msg.text);
            await setClipboard(display, msg.text).catch(() => {});
          });
          return;
        }

        if (msg.type === "blur-dom") {
          inputQueue.enqueue(async () => {
            await withCdp(runtime.cdpPort, async (send) => {
              const target = await attachToBestPage(runtime, send);
              if (target.sessionId) {
                await send(
                  "Runtime.evaluate",
                  {
                    expression: "document.activeElement && document.activeElement.blur?.()",
                  },
                  target.sessionId,
                ).catch(() => null);
              }
            }).catch(() => {});
          });
          return;
        }

        if (msg.type === "input-clipboard" && typeof msg.text === "string" && msg.text.length <= 100_000) {
          inputQueue.enqueue(async () => {
            let ok = false;
            let applied = false;
            let addressBar = false;
            const backspaceCount = Math.min(10_000, Math.max(0, Number(msg.backspaceCount) || 0));

            try {
              applied = await cdpInputText(runtime, msg.text, backspaceCount);
              addressBar = !applied;
              if (msg.text) {
                recentSentTexts.add(msg.text);
                if (!applied) {
                  await setClipboard(display, msg.text);
                  await waitForClipboard(display, msg.text);
                }
              }
              ok = true;
            } catch (err) {
              recentSentTexts.delete(msg.text);
              logger.error("[IME] Clipboard input error:", err.message);
            }

            if (ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: "input-ack",
                  requestId: msg.requestId ?? 0,
                  ok,
                  applied,
                  addressBar,
                }),
              );
            }

            if (ok) {
              const subIds = syncManager.getSubProfileIds(runtime.profile.id);
              if (subIds.length > 0) {
                this.subReplicator.mirrorText(runtime.profile.id, subIds, msg.text, backspaceCount).catch((err) => logger.error("[Mirror] mirrorText error:", err.message));
              }
            }
          });
          return;
        }

        if (msg.type === "input-key" && msg.key === "Enter") {
          inputQueue.enqueue(async () => {
            const ok = await cdpDispatchEnter(runtime);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: "input-ack",
                  requestId: msg.requestId ?? 0,
                  ok,
                  applied: ok,
                }),
              );
            }
          });
        }
      } catch {}
    });

    const cleanUp = () => {
      stopPoll();
    };

    ws.on("close", cleanUp);
    ws.on("error", cleanUp);
  }
}
