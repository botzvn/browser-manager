import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";

export type RemoteInputRfb = {
  sendKey: (keysym: number, code: string, down?: boolean) => void;
  clipboardPasteFrom: (text: string) => void;
};

export type RemoteImeInputHandle = {
  sendText: (text: string) => void;
};

type Props = {
  enabled: boolean;
  profileId: string;
  targetRef: React.RefObject<HTMLDivElement | null>;
  rfbRef?: React.RefObject<RemoteInputRfb | null>;
  onRemoteClipboard?: (text: string) => void;
};

export const RemoteImeInput = forwardRef<RemoteImeInputHandle, Props>(function RemoteImeInput({ enabled, profileId, targetRef, rfbRef, onRemoteClipboard }, ref) {
  const wsRef = useRef<WebSocket | null>(null);
  const hiddenInputRef = useRef<HTMLTextAreaElement | null>(null);
  const inputQueueRef = useRef<Array<{ text: string; backspaceCount: number }>>([]);
  const inputInFlightRef = useRef<number | null>(null);
  const lastInputAppliedRef = useRef(false);
  const lastSyncedRemoteClipboardRef = useRef<string | null>(null);
  const lastRemoteClipboardRef = useRef<string | null>(null);

  const dispatchRemoteKey = useCallback(
    (type: "keydown" | "keyup", key: string, code: string, keyCode: number, modifiers: Partial<Pick<KeyboardEvent, "ctrlKey" | "shiftKey" | "altKey" | "metaKey">> = {}) => {
      const container = targetRef.current;
      const keyboardTarget = container?.querySelector("canvas") ?? container;
      keyboardTarget?.dispatchEvent(
        new KeyboardEvent(type, {
          key,
          code,
          keyCode,
          bubbles: true,
          cancelable: true,
          ...modifiers,
        }),
      );
    },
    [targetRef],
  );

  const sendRemoteKeyState = useCallback(
    (keysym: number, code: string, down: boolean) => {
      const rfb = rfbRef?.current;
      if (rfb) {
        rfb.sendKey(keysym, code, down);
      }
    },
    [rfbRef],
  );

  const sendRemoteKey = useCallback(
    (keysym: number, code: string) => {
      sendRemoteKeyState(keysym, code, true);
      sendRemoteKeyState(keysym, code, false);
    },
    [sendRemoteKeyState],
  );

  const applyRemoteInput = useCallback(
    (input: { text: string; backspaceCount: number }) => {
      for (let i = 0; i < input.backspaceCount; i += 1) {
        sendRemoteKey(0xff08, "Backspace");
      }

      if (input.text) {
        const rfb = rfbRef?.current;
        if (rfb) {
          rfb.sendKey(0xffe3, "ControlLeft", true);
          rfb.sendKey(0x0076, "KeyV", true);
          rfb.sendKey(0x0076, "KeyV", false);
          rfb.sendKey(0xffe3, "ControlLeft", false);
        } else {
          dispatchRemoteKey("keydown", "Control", "ControlLeft", 17, { ctrlKey: true });
          dispatchRemoteKey("keydown", "v", "KeyV", 86, { ctrlKey: true });
          dispatchRemoteKey("keyup", "v", "KeyV", 86, { ctrlKey: true });
          dispatchRemoteKey("keyup", "Control", "ControlLeft", 17);
        }
      }
    },
    [dispatchRemoteKey, rfbRef, sendRemoteKey],
  );

  const processInputQueue = useCallback(() => {
    if (inputInFlightRef.current !== null) return;
    const next = inputQueueRef.current[0];
    if (!next) return;

    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const requestId = Date.now() + Math.random();
    inputInFlightRef.current = requestId;
    ws.send(
      JSON.stringify({
        type: "input-clipboard",
        text: next.text,
        backspaceCount: next.backspaceCount,
        requestId,
      }),
    );
  }, []);

  useEffect(() => {
    if (!enabled || !profileId) return;

    let socket: WebSocket | null = null;
    let isAlive = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (!isAlive) return;
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${protocol}//${window.location.host}/api/profiles/${profileId}/clipboard`);
      wsRef.current = socket;

      socket.onopen = () => processInputQueue();
      socket.onclose = () => {
        inputInFlightRef.current = null;
        if (isAlive) {
          reconnectTimer = setTimeout(connect, 2000);
        }
      };
      socket.onerror = () => {
        socket?.close();
      };
      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "clipboard" && typeof msg.text === "string") {
            lastRemoteClipboardRef.current = msg.text;
            if (lastSyncedRemoteClipboardRef.current !== msg.text) {
              onRemoteClipboard?.(msg.text);
              navigator.clipboard
                ?.writeText?.(msg.text)
                .then(() => {
                  lastSyncedRemoteClipboardRef.current = msg.text;
                })
                .catch(() => {});
            }
          }
          if (msg.type === "input-ack" && msg.requestId === inputInFlightRef.current) {
            const completedInput = inputQueueRef.current[0];
            if (!msg.ok) {
              console.error("[IME-Client] Remote input command failed");
            } else {
              lastInputAppliedRef.current = msg.applied;
              if (!msg.applied && completedInput) {
                applyRemoteInput(completedInput);
              }
            }
            inputInFlightRef.current = null;
            inputQueueRef.current.shift();
            setTimeout(processInputQueue, 20);
          }
        } catch {}
      };
    };

    connect();

    return () => {
      isAlive = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (socket) socket.close();
      wsRef.current = null;
    };
  }, [applyRemoteInput, enabled, profileId, onRemoteClipboard, processInputQueue]);

  const sendText = useCallback(
    (text: string, backspaceCount = 0) => {
      if (!text && backspaceCount === 0) return;
      if (text) {
        lastSyncedRemoteClipboardRef.current = text;
      }
      inputQueueRef.current.push({ text, backspaceCount });
      processInputQueue();
    },
    [processInputQueue],
  );

  useImperativeHandle(ref, () => ({ sendText }), [sendText]);

  useEffect(() => {
    if (!enabled || !targetRef.current) return;
    const container = targetRef.current;

    const textarea = document.createElement("textarea");
    textarea.setAttribute("autocapitalize", "none");
    textarea.setAttribute("autocomplete", "off");
    textarea.setAttribute("autocorrect", "off");
    textarea.setAttribute("spellcheck", "false");
    textarea.style.cssText = `
        position: absolute;
        top: 0;
        left: 0;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: 0;
        border: none;
        outline: none;
        background: transparent;
        color: transparent;
        caret-color: transparent;
        resize: none;
        overflow: hidden;
        opacity: 0.01;
        z-index: 99999;
        pointer-events: none;
      `;
    container.appendChild(textarea);
    hiddenInputRef.current = textarea;

    let isComposing = false;
    let committedText = "";
    let inputFlushTimer: ReturnType<typeof setTimeout> | null = null;

    const keysyms: Record<string, number> = {
      Backspace: 0xff08,
      Tab: 0xff09,
      Enter: 0xff0d,
      Escape: 0xff1b,
      Home: 0xff50,
      ArrowLeft: 0xff51,
      ArrowUp: 0xff52,
      ArrowRight: 0xff53,
      ArrowDown: 0xff54,
      PageUp: 0xff55,
      PageDown: 0xff56,
      End: 0xff57,
      Insert: 0xff63,
      Delete: 0xffff,
      Shift: 0xffe1,
      Control: 0xffe3,
      Alt: 0xffe9,
      Meta: 0xffeb,
    };

    const forwardRemoteKey = (event: KeyboardEvent, down: boolean) => {
      if (event.key === "Meta" || event.key === "OS") return;
      const keysym = keysyms[event.key] ?? (event.key.length === 1 ? event.key.codePointAt(0) : undefined);
      if (keysym !== undefined && rfbRef?.current) {
        sendRemoteKeyState(keysym, event.code, down);
        return;
      }
      dispatchRemoteKey(down ? "keydown" : "keyup", event.key, event.code, event.keyCode, {
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
      });
    };

    const handleGlobalPointerDown = (event: MouseEvent | TouchEvent) => {
      if (!container.contains(event.target as Node)) return;
      lastInputAppliedRef.current = false;
      [0, 10, 50, 100, 200].forEach((delay) => {
        setTimeout(() => {
          if (hiddenInputRef.current && document.activeElement !== hiddenInputRef.current) {
            hiddenInputRef.current.focus({ preventScroll: true });
          }
        }, delay);
      });
    };

    const handleCanvasMouseDown = (event: MouseEvent) => {
      const canvas = container.querySelector("canvas");
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const framebufferHeight = (rfbRef?.current as any)?._fbHeight || 720;
      const remoteY = (event.clientY - rect.top) / (rect.height / framebufferHeight);
      if (remoteY < 90) {
        const ws = wsRef.current;
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "blur-dom" }));
        }
      }
    };

    const sendControlCommand = (payload: Record<string, unknown>) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      ws.send(JSON.stringify({ ...payload, requestId: Date.now() + Math.random() }));
      return true;
    };

    const onTextareaKeyDown = (event: KeyboardEvent) => {
      const isPasteShortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v";
      if (isPasteShortcut) {
        event.stopPropagation();
        return;
      }
      if (isComposing || event.isComposing) {
        event.stopPropagation();
        return;
      }

      const isShortcut = (event.ctrlKey || event.metaKey) && !event.altKey;
      if (isShortcut && event.key.length === 1) {
        event.preventDefault();
        event.stopPropagation();
        const keyKeysym = event.key.toLowerCase().codePointAt(0);
        if (keyKeysym !== undefined) {
          sendRemoteKeyState(0xffe3, "ControlLeft", true);
          if (event.shiftKey) sendRemoteKeyState(0xffe1, "ShiftLeft", true);
          sendRemoteKeyState(keyKeysym, event.code, true);
          sendRemoteKeyState(keyKeysym, event.code, false);
          if (event.shiftKey) sendRemoteKeyState(0xffe1, "ShiftLeft", false);
          sendRemoteKeyState(0xffe3, "ControlLeft", false);
        }
        return;
      }

      if (event.key === "Enter") {
        if (lastInputAppliedRef.current) {
          if (sendControlCommand({ type: "input-key", key: "Enter" })) {
            event.preventDefault();
            event.stopPropagation();
            committedText = "";
            textarea.value = "";
            return;
          }
        } else {
          event.preventDefault();
          event.stopPropagation();
          committedText = "";
          textarea.value = "";
          forwardRemoteKey(event, true);
          forwardRemoteKey(event, false);
          return;
        }
      }

      const isPrintable = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
      const isAsciiPrintable = isPrintable && event.key >= " " && event.key <= "~";
      const isBackspace = event.key === "Backspace";

      if (isAsciiPrintable) {
        event.stopPropagation();
        return;
      }
      event.stopPropagation();

      const shouldPassToVnc = !isPrintable && (!isBackspace || textarea.value.length === 0);

      if (shouldPassToVnc) {
        event.preventDefault();
        committedText = "";
        textarea.value = "";
        forwardRemoteKey(event, true);
      }
    };

    const onTextareaKeyUp = (event: KeyboardEvent) => {
      const isPasteShortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v";
      if (isPasteShortcut) {
        event.stopPropagation();
        return;
      }
      if (isComposing || event.isComposing) {
        event.stopPropagation();
        return;
      }
      if (((event.ctrlKey || event.metaKey) && !event.altKey) || event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      const isPrintable = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
      const isAsciiPrintable = isPrintable && event.key >= " " && event.key <= "~";
      const isBackspace = event.key === "Backspace";
      if (isAsciiPrintable) {
        event.stopPropagation();
        return;
      }
      event.stopPropagation();
      const shouldPassToVnc = !isPrintable && (!isBackspace || textarea.value.length === 0);

      if (shouldPassToVnc) {
        event.preventDefault();
        forwardRemoteKey(event, false);
      }
    };

    const flushInput = () => {
      inputFlushTimer = null;
      const currentValue = textarea.value;
      if (currentValue === committedText) return;

      let prefixLength = 0;
      const minimumLength = Math.min(committedText.length, currentValue.length);
      while (prefixLength < minimumLength && committedText[prefixLength] === currentValue[prefixLength]) {
        prefixLength += 1;
      }

      const deleteCount = committedText.length - prefixLength;
      const insertText = currentValue.substring(prefixLength);
      if (deleteCount > 0 || insertText.length > 0) {
        sendText(insertText, deleteCount);
      }
      committedText = currentValue;
    };

    const onCompositionStart = () => {
      isComposing = true;
    };
    const onCompositionUpdate = () => {
      isComposing = true;
    };
    const onCompositionEnd = () => {
      isComposing = false;
      scheduleInputFlush(0);
    };
    const scheduleInputFlush = (delay = 25) => {
      if (inputFlushTimer) clearTimeout(inputFlushTimer);
      inputFlushTimer = setTimeout(flushInput, delay);
    };
    const onInput = () => {
      if (!isComposing) scheduleInputFlush();
    };
    const onPaste = (event: ClipboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const pastedText = event.clipboardData?.getData("text/plain") ?? "";
      if (pastedText) sendText(pastedText);
    };

    const getRemoteCoords = (e: TouchEvent) => {
      const canvas = container.querySelector("canvas");
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      const rfb = rfbRef?.current as any;
      const fbWidth = rfb?._fbWidth || 1280;
      const fbHeight = rfb?._fbHeight || 800;

      const scaleX = fbWidth / rect.width;
      const scaleY = fbHeight / rect.height;

      const touch = e.touches.length > 0 ? e.touches[0] : e.changedTouches[0];
      const x = Math.round((touch.clientX - rect.left) * scaleX);
      const y = Math.round((touch.clientY - rect.top) * scaleY);
      return { x, y };
    };

    const sendMouse = (x: number, y: number, mask: number) => {
      const rfb = rfbRef?.current as any;
      if (rfb && rfb._sendMouse) {
        rfb._sendMouse(x, y, mask);
      }
    };

    let touchState: "idle" | "touching" | "scrolling" | "dragging" | "two_finger_touching" | "two_finger_scrolling" = "idle";
    let touchStartX = 0;
    let touchStartY = 0;
    let lastRemoteX = 0;
    let lastRemoteY = 0;
    let longPressTimer: ReturnType<typeof setTimeout> | null = null;

    const handleTouchStart = (e: TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const { x, y } = getRemoteCoords(e);
      lastRemoteX = x;
      lastRemoteY = y;

      if (longPressTimer) clearTimeout(longPressTimer);

      if (e.touches.length === 1) {
        touchState = "touching";
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;

        longPressTimer = setTimeout(() => {
          if (touchState === "touching") {
            touchState = "dragging";
            sendMouse(lastRemoteX, lastRemoteY, 1);
          }
        }, 300);
      } else if (e.touches.length === 2) {
        touchState = "two_finger_touching";
        touchStartX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        touchStartY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      }
    };

    const handleScrollDelta = (deltaX: number, deltaY: number, x: number, y: number) => {
      if (Math.abs(deltaY) > 8) {
        const steps = Math.max(1, Math.floor(Math.abs(deltaY) / 8));
        for (let i = 0; i < steps; i++) {
          const mask = deltaY > 0 ? 8 : 16;
          sendMouse(x, y, mask);
          sendMouse(x, y, 0);
        }
      }
      if (Math.abs(deltaX) > 8) {
        const steps = Math.max(1, Math.floor(Math.abs(deltaX) / 8));
        for (let i = 0; i < steps; i++) {
          const mask = deltaX > 0 ? 32 : 64;
          sendMouse(x, y, mask);
          sendMouse(x, y, 0);
        }
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const { x, y } = getRemoteCoords(e);
      lastRemoteX = x;
      lastRemoteY = y;

      if (touchState === "touching") {
        const deltaX = e.touches[0].clientX - touchStartX;
        const deltaY = e.touches[0].clientY - touchStartY;
        if (Math.abs(deltaX) > 10 || Math.abs(deltaY) > 10) {
          if (longPressTimer) clearTimeout(longPressTimer);
          touchState = "scrolling";
          touchStartX = e.touches[0].clientX;
          touchStartY = e.touches[0].clientY;
        }
      } else if (touchState === "two_finger_touching") {
        const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        const deltaX = cx - touchStartX;
        const deltaY = cy - touchStartY;
        if (Math.abs(deltaX) > 10 || Math.abs(deltaY) > 10) {
          touchState = "two_finger_scrolling";
          touchStartX = cx;
          touchStartY = cy;
        }
      }

      if (touchState === "scrolling" && e.touches.length === 1) {
        const currentY = e.touches[0].clientY;
        const currentX = e.touches[0].clientX;
        const deltaY = currentY - touchStartY;
        const deltaX = currentX - touchStartX;

        if (Math.abs(deltaY) > 8 || Math.abs(deltaX) > 8) {
          handleScrollDelta(deltaX, deltaY, x, y);
          if (Math.abs(deltaY) > 8) touchStartY = currentY;
          if (Math.abs(deltaX) > 8) touchStartX = currentX;
        }
      } else if (touchState === "two_finger_scrolling" && e.touches.length === 2) {
        const currentY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        const currentX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const deltaY = currentY - touchStartY;
        const deltaX = currentX - touchStartX;

        if (Math.abs(deltaY) > 8 || Math.abs(deltaX) > 8) {
          handleScrollDelta(deltaX, deltaY, x, y);
          if (Math.abs(deltaY) > 8) touchStartY = currentY;
          if (Math.abs(deltaX) > 8) touchStartX = currentX;
        }
      } else if (touchState === "dragging") {
        sendMouse(x, y, 1);
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (longPressTimer) clearTimeout(longPressTimer);

      if (touchState === "touching") {
        // Tap -> Left Click
        sendMouse(lastRemoteX, lastRemoteY, 1);
        sendMouse(lastRemoteX, lastRemoteY, 0);
      } else if (touchState === "two_finger_touching") {
        // Two-finger tap -> Right Click
        sendMouse(lastRemoteX, lastRemoteY, 4);
        sendMouse(lastRemoteX, lastRemoteY, 0);
      } else if (touchState === "dragging") {
        // Release drag
        sendMouse(lastRemoteX, lastRemoteY, 0);
      }

      if (e.touches.length === 0) {
        touchState = "idle";
      } else if (e.touches.length === 1 && (touchState === "two_finger_scrolling" || touchState === "two_finger_touching")) {
        touchState = "idle";
      }
    };

    window.addEventListener("mouseup", handleGlobalPointerDown, true);
    window.addEventListener("touchend", handleGlobalPointerDown, true);
    container.addEventListener("mousedown", handleCanvasMouseDown, true);
    container.addEventListener("touchstart", handleTouchStart, { capture: true, passive: false });
    container.addEventListener("touchmove", handleTouchMove, { capture: true, passive: false });
    container.addEventListener("touchend", handleTouchEnd, { capture: true, passive: false });
    textarea.addEventListener("keydown", onTextareaKeyDown);
    textarea.addEventListener("keyup", onTextareaKeyUp);
    textarea.addEventListener("compositionstart", onCompositionStart);
    textarea.addEventListener("compositionupdate", onCompositionUpdate);
    textarea.addEventListener("compositionend", onCompositionEnd);
    textarea.addEventListener("input", onInput);
    textarea.addEventListener("paste", onPaste);

    return () => {
      window.removeEventListener("mouseup", handleGlobalPointerDown, true);
      window.removeEventListener("touchend", handleGlobalPointerDown, true);
      container.removeEventListener("mousedown", handleCanvasMouseDown, true);
      container.removeEventListener("touchstart", handleTouchStart, { capture: true });
      container.removeEventListener("touchmove", handleTouchMove, { capture: true });
      container.removeEventListener("touchend", handleTouchEnd, { capture: true });
      textarea.removeEventListener("keydown", onTextareaKeyDown);
      textarea.removeEventListener("keyup", onTextareaKeyUp);
      textarea.removeEventListener("compositionstart", onCompositionStart);
      textarea.removeEventListener("compositionupdate", onCompositionUpdate);
      textarea.removeEventListener("compositionend", onCompositionEnd);
      textarea.removeEventListener("input", onInput);
      textarea.removeEventListener("paste", onPaste);

      if (inputFlushTimer) clearTimeout(inputFlushTimer);
      if (container.contains(textarea)) container.removeChild(textarea);
      hiddenInputRef.current = null;
    };
  }, [dispatchRemoteKey, enabled, rfbRef, sendRemoteKeyState, sendText, targetRef]);

  useEffect(() => {
    if (!enabled) return;
    const handleFocus = async () => {
      const remoteText = lastRemoteClipboardRef.current;
      if (remoteText && lastSyncedRemoteClipboardRef.current !== remoteText && navigator.clipboard?.writeText) {
        navigator.clipboard
          .writeText(remoteText)
          .then(() => {
            lastSyncedRemoteClipboardRef.current = remoteText;
          })
          .catch(() => {});
      }
      try {
        const localText = await navigator.clipboard?.readText?.();
        if (localText && localText !== lastSyncedRemoteClipboardRef.current) {
          const ws = wsRef.current;
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "clipboard", text: localText }));
            lastSyncedRemoteClipboardRef.current = localText;
          }
        }
      } catch {}
    };
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [enabled]);

  return null;
});
