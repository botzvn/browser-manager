import { execFile } from "node:child_process";
import { promisify } from "node:util";
import WebSocket from "ws";
import { logger as getLogger } from "../utils/logger.js";

const logger = getLogger("core");

const execFileAsync = promisify(execFile);

const MAX_BACKSPACE = 200;
const XDOTOOL_TIMEOUT_MS = 3000;
const XCLIP_TIMEOUT_MS = 3000;

class AsyncQueue {
  constructor() {
    this.promise = Promise.resolve();
  }

  enqueue(fn) {
    const next = this.promise.then(() => fn());
    this.promise = next.catch(() => {});
    return next;
  }
}

function runXdotool(args, display) {
  return execFileAsync("xdotool", args, {
    env: { ...process.env, DISPLAY: display },
    timeout: XDOTOOL_TIMEOUT_MS,
  });
}

function writeClipboard(text, display) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "xclip",
      ["-i", "-selection", "clipboard"],
      {
        env: { ...process.env, DISPLAY: display },
        timeout: XCLIP_TIMEOUT_MS,
      },
      (err) => {
        if (err) reject(err);
        else resolve();
      },
    );
    child.stdin.end(text, "utf8");
  });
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

async function attachToEditablePage(runtime, send) {
  const { targetInfos } = await send("Target.getTargets");
  const pages = targetInfos.filter((target) => target.type === "page" && !target.url.startsWith("chrome-extension://"));
  if (pages.length === 0) return null;

  let editableFallback = null;

  for (const page of pages) {
    const { sessionId } = await send("Target.attachToTarget", {
      targetId: page.targetId,
      flatten: true,
    }).catch(() => ({}));
    if (!sessionId) continue;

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
    if (value?.visible && value.editable) return sessionId;
    if (value?.editable) editableFallback ??= sessionId;
  }

  return editableFallback;
}

async function applyTextWithCdp(runtime, text, backspaceCount) {
  return withCdp(runtime.cdpPort, async (send) => {
    const sessionId = await attachToEditablePage(runtime, send);
    if (!sessionId) return false;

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
        sessionId,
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
        sessionId,
      );
    }

    if (text) await send("Input.insertText", { text }, sessionId);
    return true;
  }).catch(() => false);
}

async function applyEnterWithCdp(runtime) {
  return withCdp(runtime.cdpPort, async (send) => {
    const sessionId = await attachToEditablePage(runtime, send);
    if (!sessionId) return false;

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
        sessionId,
      );
    }
    return true;
  }).catch(() => false);
}

/*
 * Replicates text input to sub profiles without blocking the main profile.
 * Each sub profile has its own queue so IME diff chunks cannot overlap or
 * arrive out of order. Prefer CDP Input.insertText for IME-safe text; fallback
 * to xclip + xdotool when the sub does not currently expose an editable target.
 *
 * Fallback flow per sub:
 *   1. xdotool key BackSpace × backspaceCount (batched)
 *   2. xclip -i to write UTF-8 text to sub's clipboard
 *   3. xdotool key ctrl+v to paste
 */
export class SubInputReplicator {
  constructor(runtimeManager) {
    this.runtimeManager = runtimeManager;
    this.subQueues = new Map();
  }

  getSubQueue(subId) {
    let queue = this.subQueues.get(subId);
    if (!queue) {
      queue = new AsyncQueue();
      this.subQueues.set(subId, queue);
    }
    return queue;
  }

  async mirrorText(mainProfileId, subProfileIds, text, backspaceCount) {
    if (!subProfileIds.length) return;

    const safeBackspaceCount = Math.min(MAX_BACKSPACE, Math.max(0, Number(backspaceCount) || 0));

    await Promise.allSettled(subProfileIds.map((subId) => this.getSubQueue(subId).enqueue(() => this._applyTextToSub(subId, text, safeBackspaceCount))));
  }

  async mirrorEnter(mainProfileId, subProfileIds) {
    if (!subProfileIds.length) return;

    await Promise.allSettled(subProfileIds.map((subId) => this.getSubQueue(subId).enqueue(() => this._applyEnterToSub(subId))));
  }

  async _applyTextToSub(subId, text, backspaceCount) {
    const runtime = this.runtimeManager.get(subId);
    if (!runtime?.display) return;

    const display = `:${runtime.display}`;

    try {
      if (await applyTextWithCdp(runtime, text, backspaceCount)) return;

      if (backspaceCount > 0) {
        await runXdotool(["key", "--clearmodifiers", "--delay", "0", "--repeat", String(backspaceCount), "BackSpace"], display);
      }

      if (text) {
        await writeClipboard(text, display);
        await new Promise((r) => setTimeout(r, 30));
        await runXdotool(["key", "--clearmodifiers", "ctrl+v"], display);
      }
    } catch (err) {
      logger.error(`[SubInputReplicator] Error applying text to sub ${subId}:`, err.message);
    }
  }

  async _applyEnterToSub(subId) {
    const runtime = this.runtimeManager.get(subId);
    if (!runtime?.display) return;

    const display = `:${runtime.display}`;

    try {
      if (await applyEnterWithCdp(runtime)) return;
      await runXdotool(["key", "--clearmodifiers", "Return"], display);
    } catch (err) {
      logger.error(`[SubInputReplicator] Error applying Enter to sub ${subId}:`, err.message);
    }
  }
}
