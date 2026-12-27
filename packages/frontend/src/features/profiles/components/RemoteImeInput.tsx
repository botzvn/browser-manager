import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';

declare const __BACKEND_DIRECT_URL__: string | undefined;
const BACKEND_DIRECT =
  typeof __BACKEND_DIRECT_URL__ !== 'undefined' && __BACKEND_DIRECT_URL__
    ? __BACKEND_DIRECT_URL__
    : `${window.location.protocol}//${window.location.host}`;

export type RemoteInputRfb = {
  clipboardPasteFrom: (text: string) => void;
  sendKey: (keysym: number, code: string, down?: boolean) => void;
};

export type RemoteImeInputHandle = {
  releaseKeys: () => void;
  sendText: (text: string) => void;
};

type Props = {
  contextId?: string | null;
  enabled: boolean;
  profileId?: string | null;
  rfbRef?: React.RefObject<RemoteInputRfb | null>;
  targetRef: React.RefObject<HTMLDivElement | null>;
  onRemoteClipboard?: (text: string) => void;
};

type RemoteInputQueueItem = { backspaceCount: number; kind: 'text'; text: string } | { key: 'Enter'; kind: 'key' };

export const RemoteImeInput = forwardRef<RemoteImeInputHandle, Props>(function RemoteImeInput(
  { contextId, enabled, profileId, rfbRef, targetRef, onRemoteClipboard },
  ref,
) {
  const wsRef = useRef<WebSocket | null>(null);
  const hiddenInputRef = useRef<HTMLTextAreaElement | null>(null);
  const inputQueueRef = useRef<RemoteInputQueueItem[]>([]);
  const inputInFlightRef = useRef<number | null>(null);
  const lastSyncedRemoteClipboardRef = useRef<string | null>(null);
  const lastRemoteClipboardRef = useRef<string | null>(null);
  const pressedKeysRef = useRef(new Map<string, { keysym: number; rfb: RemoteInputRfb }>());

  const dispatchRemoteKey = useCallback(
    (
      type: 'keydown' | 'keyup',
      key: string,
      code: string,
      keyCode: number,
      modifiers: Partial<Pick<KeyboardEvent, 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>> = {},
    ) => {
      const container = targetRef.current;
      const keyboardTarget = container?.querySelector('canvas') ?? container;
      keyboardTarget?.dispatchEvent(
        new KeyboardEvent(type, {
          code,
          key,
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
      const pressed = pressedKeysRef.current.get(code);
      if (!down) {
        if (pressed) {
          pressedKeysRef.current.delete(code);
          pressed.rfb.sendKey(pressed.keysym, code, false);
        }
        return;
      }

      const rfb = rfbRef?.current;
      if (!rfb) return;

      if (pressed && pressed.rfb !== rfb) {
        pressed.rfb.sendKey(pressed.keysym, code, false);
      }
      pressedKeysRef.current.set(code, { keysym, rfb });
      rfb.sendKey(keysym, code, true);
    },
    [rfbRef],
  );

  const releaseKeys = useCallback(() => {
    const pressedKeys = [...pressedKeysRef.current];
    pressedKeysRef.current.clear();
    for (const [code, { keysym, rfb }] of pressedKeys) {
      rfb.sendKey(keysym, code, false);
    }
  }, []);

  useLayoutEffect(() => releaseKeys, [releaseKeys]);

  const sendRemoteKey = useCallback(
    (keysym: number, code: string) => {
      try {
        sendRemoteKeyState(keysym, code, true);
      } finally {
        sendRemoteKeyState(keysym, code, false);
      }
    },
    [sendRemoteKeyState],
  );

  const sendRemoteEnter = useCallback(() => {
    const rfb = rfbRef?.current;
    if (rfb) {
      sendRemoteKey(0xff0d, 'Enter');

      return;
    }

    dispatchRemoteKey('keydown', 'Enter', 'Enter', 13);
    dispatchRemoteKey('keyup', 'Enter', 'Enter', 13);
  }, [dispatchRemoteKey, rfbRef, sendRemoteKey]);

  const applyRemoteInput = useCallback(
    (input: { backspaceCount: number; text: string }) => {
      for (let i = 0; i < input.backspaceCount; i += 1) {
        sendRemoteKey(0xff08, 'Backspace');
      }

      if (input.text) {
        const rfb = rfbRef?.current;
        if (rfb) {
          const controlHeld = pressedKeysRef.current.has('ControlLeft');
          try {
            if (!controlHeld) sendRemoteKeyState(0xffe3, 'ControlLeft', true);
            sendRemoteKey(0x0076, 'KeyV');
          } finally {
            if (!controlHeld) sendRemoteKeyState(0xffe3, 'ControlLeft', false);
          }
        } else {
          dispatchRemoteKey('keydown', 'Control', 'ControlLeft', 17, { ctrlKey: true });
          dispatchRemoteKey('keydown', 'v', 'KeyV', 86, { ctrlKey: true });
          dispatchRemoteKey('keyup', 'v', 'KeyV', 86, { ctrlKey: true });
          dispatchRemoteKey('keyup', 'Control', 'ControlLeft', 17);
        }
      }
    },
    [dispatchRemoteKey, rfbRef, sendRemoteKey, sendRemoteKeyState],
  );

  const processInputQueue = useCallback(() => {
    if (inputInFlightRef.current !== null) return;

    const next = inputQueueRef.current[0];
    if (!next) return;

    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    if (next.kind === 'key') {
      sendRemoteEnter();
      ws.send(JSON.stringify({ type: 'input-key', key: next.key, requestId: Date.now() + Math.random() }));
      inputQueueRef.current.shift();
      queueMicrotask(processInputQueue);

      return;
    }

    const requestId = Date.now() + Math.random();
    inputInFlightRef.current = requestId;

    ws.send(
      JSON.stringify({
        requestId,
        backspaceCount: next.backspaceCount,
        text: next.text,
        type: 'input-clipboard',
      }),
    );
  }, [sendRemoteEnter]);

  useEffect(() => {
    const targetId = contextId || profileId;
    if (!enabled || !targetId) return;

    let socket: WebSocket | null = null;
    let isAlive = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (!isAlive) return;

      const wsHost = BACKEND_DIRECT.replace(/^http/, 'ws');

      const endpoint = contextId
        ? `/api/v1/runtime-contexts/${contextId}/clipboard`
        : `/api/v1/profiles/${profileId}/clipboard`;

      socket = new WebSocket(`${wsHost}${endpoint}`);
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
          if (msg.type === 'clipboard' && typeof msg.text === 'string') {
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
          if (msg.type === 'input-ack' && msg.requestId === inputInFlightRef.current) {
            const completedInput = inputQueueRef.current[0];
            if (!msg.ok) {
              console.error('[IME-Client] Remote input command failed');
              inputQueueRef.current.shift();
              while (inputQueueRef.current[0]?.kind === 'key') inputQueueRef.current.shift();
            } else {
              if (!msg.applied && completedInput?.kind === 'text') {
                applyRemoteInput(completedInput);
              }
              inputQueueRef.current.shift();
            }
            inputInFlightRef.current = null;
            setTimeout(processInputQueue, 20);
          }
        } catch {
          // Clipboard bridge messages may outlive their pending input request.
        }
      };
    };

    connect();

    return () => {
      isAlive = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (socket) socket.close();
      wsRef.current = null;
    };
  }, [applyRemoteInput, contextId, enabled, profileId, onRemoteClipboard, processInputQueue]);

  const sendText = useCallback(
    (text: string, backspaceCount = 0) => {
      if (!text && backspaceCount === 0) return;

      if (text) {
        lastSyncedRemoteClipboardRef.current = text;
      }
      inputQueueRef.current.push({ kind: 'text', text, backspaceCount });
      processInputQueue();
    },
    [processInputQueue],
  );

  const sendEnter = useCallback(() => {
    inputQueueRef.current.push({ kind: 'key', key: 'Enter' });
    processInputQueue();
  }, [processInputQueue]);

  useImperativeHandle(ref, () => ({ releaseKeys, sendText }), [releaseKeys, sendText]);

  useEffect(() => {
    if (!enabled || !targetRef.current) return;

    const container = targetRef.current;

    const textarea = document.createElement('textarea');
    textarea.setAttribute('autocapitalize', 'none');
    textarea.setAttribute('autocomplete', 'off');
    textarea.setAttribute('autocorrect', 'off');
    textarea.setAttribute('spellcheck', 'false');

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
    let committedText = '';
    let inputFlushTimer: ReturnType<typeof setTimeout> | null = null;

    const keysyms: Record<string, number> = {
      Alt: 0xffe9,
      AltRight: 0xffea,
      ArrowDown: 0xff54,
      ArrowLeft: 0xff51,
      ArrowRight: 0xff53,
      ArrowUp: 0xff52,
      Backspace: 0xff08,
      Control: 0xffe3,
      ControlRight: 0xffe4,
      Delete: 0xffff,
      End: 0xff57,
      Enter: 0xff0d,
      Escape: 0xff1b,
      Home: 0xff50,
      Insert: 0xff63,
      Meta: 0xffeb,
      PageDown: 0xff56,
      PageUp: 0xff55,
      Shift: 0xffe1,
      ShiftRight: 0xffe2,
      Tab: 0xff09,
    };

    const forwardRemoteKey = (event: KeyboardEvent, down: boolean) => {
      if (event.key === 'Meta' || event.key === 'OS') return;

      const keysym =
        keysyms[event.code] ?? keysyms[event.key] ?? (event.key.length === 1 ? event.key.codePointAt(0) : undefined);
      if (keysym !== undefined && rfbRef?.current) {
        sendRemoteKeyState(keysym, event.code, down);

        return;
      }

      dispatchRemoteKey(down ? 'keydown' : 'keyup', event.key, event.code, event.keyCode, {
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
      });
    };

    const handleGlobalPointerDown = (event: MouseEvent | TouchEvent) => {
      if (!container.contains(event.target as Node)) return;

      [0, 10, 50, 100, 200].forEach((delay) => {
        setTimeout(() => {
          if (hiddenInputRef.current && document.activeElement !== hiddenInputRef.current) {
            hiddenInputRef.current.focus({ preventScroll: true });
          }
        }, delay);
      });
    };

    const handleCanvasMouseDown = (event: MouseEvent) => {
      const canvas = container.querySelector('canvas');
      if (!canvas) return;

      const rect = canvas.getBoundingClientRect();
      const framebufferHeight = (rfbRef?.current as any)?._fbHeight || 720;
      const remoteY = (event.clientY - rect.top) / (rect.height / framebufferHeight);
      if (remoteY < 90) {
        const ws = wsRef.current;
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'blur-dom' }));
        }
      }
    };

    const onTextareaKeyDown = (event: KeyboardEvent) => {
      const isPasteShortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v';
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
          const controlHeld = pressedKeysRef.current.has('ControlLeft');
          const shiftHeld = pressedKeysRef.current.has('ShiftLeft');
          try {
            if (!controlHeld) sendRemoteKeyState(0xffe3, 'ControlLeft', true);
            if (event.shiftKey && !shiftHeld) sendRemoteKeyState(0xffe1, 'ShiftLeft', true);
            sendRemoteKey(keyKeysym, event.code);
          } finally {
            if (event.shiftKey && !shiftHeld) sendRemoteKeyState(0xffe1, 'ShiftLeft', false);
            if (!controlHeld) sendRemoteKeyState(0xffe3, 'ControlLeft', false);
          }
        }
        return;
      }

      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        if (inputFlushTimer) clearTimeout(inputFlushTimer);
        flushInput();
        committedText = '';
        textarea.value = '';
        sendEnter();

        return;
      }

      const isPrintable = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
      const isAsciiPrintable = isPrintable && event.key >= ' ' && event.key <= '~';
      const isBackspace = event.key === 'Backspace';

      if (isAsciiPrintable) {
        event.stopPropagation();

        return;
      }

      event.stopPropagation();

      const shouldPassToVnc = !isPrintable && (!isBackspace || textarea.value.length === 0);

      if (shouldPassToVnc) {
        event.preventDefault();
        committedText = '';
        textarea.value = '';
        forwardRemoteKey(event, true);
      }
    };

    const onTextareaKeyUp = (event: KeyboardEvent) => {
      event.stopPropagation();
      if (rfbRef?.current) {
        return;
      }

      event.preventDefault();
      forwardRemoteKey(event, false);
    };

    const releaseKey = (event: KeyboardEvent) => {
      const pressed = pressedKeysRef.current.get(event.code);
      if (pressed) sendRemoteKeyState(pressed.keysym, event.code, false);
    };

    const handleFocusOut = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node) || !container.contains(event.relatedTarget)) releaseKeys();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') releaseKeys();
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
      const pastedText = event.clipboardData?.getData('text/plain') ?? '';
      if (pastedText) sendText(pastedText);
    };

    // ── Synthetic event helpers ────────────────────────────────────────────────
    // Instead of calling rfb._sendMouse(framebufferX, framebufferY, mask) directly
    // (which applies an extra rfb._display.absX/Y transform and can produce wrong
    // coordinates when scaleViewport=true), we dispatch synthetic DOM events straight
    // to the canvas. noVNC's _handleMouse and _handleWheel listeners use the public
    // clientToElement() helper to convert clientX/Y → framebuffer coords correctly.

    const getCanvas = () => container.querySelector<HTMLCanvasElement>('canvas');

    const dispatchMouseEvent = (
      type: 'mousedown' | 'mouseup' | 'mousemove',
      clientX: number,
      clientY: number,
      button = 0,
      buttons = 0,
    ) => {
      const canvas = getCanvas();
      if (!canvas) return;

      canvas.dispatchEvent(
        new MouseEvent(type, { clientX, clientY, button, buttons, bubbles: true, cancelable: true }),
      );
    };

    const dispatchWheelEvent = (clientX: number, clientY: number, deltaX: number, deltaY: number) => {
      const canvas = getCanvas();
      if (!canvas) return;

      canvas.dispatchEvent(
        new WheelEvent('wheel', {
          clientX,
          clientY,
          deltaX,
          deltaY,
          bubbles: true,
          cancelable: true,
          deltaMode: WheelEvent.DOM_DELTA_PIXEL,
        }),
      );
    };

    // ── Touch state machine ────────────────────────────────────────────────────
    let touchState: 'idle' | 'touching' | 'scrolling' | 'dragging' | 'two_finger_touching' | 'two_finger_scrolling' =
      'idle';
    let touchStartX = 0;
    let touchStartY = 0;
    let lastClientX = 0;
    let lastClientY = 0;
    let longPressTimer: ReturnType<typeof setTimeout> | null = null;

    const handleTouchStart = (e: TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (longPressTimer) clearTimeout(longPressTimer);

      if (e.touches.length === 1) {
        touchState = 'touching';
        lastClientX = touchStartX = e.touches[0].clientX;
        lastClientY = touchStartY = e.touches[0].clientY;

        longPressTimer = setTimeout(() => {
          if (touchState === 'touching') {
            touchState = 'dragging';
            // Begin drag: move cursor to position then press left button
            dispatchMouseEvent('mousemove', lastClientX, lastClientY);
            dispatchMouseEvent('mousedown', lastClientX, lastClientY, 0, 1);
          }
        }, 300);
      } else if (e.touches.length === 2) {
        touchState = 'two_finger_touching';
        lastClientX = touchStartX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        lastClientY = touchStartY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      }
    };

    const handleScrollDelta = (deltaX: number, deltaY: number, clientX: number, clientY: number) => {
      if (Math.abs(deltaY) > 4) {
        dispatchWheelEvent(clientX, clientY, 0, deltaY * -3);
      }
      if (Math.abs(deltaX) > 4) {
        dispatchWheelEvent(clientX, clientY, deltaX * -3, 0);
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.touches.length >= 1) {
        lastClientX = e.touches[0].clientX;
        lastClientY = e.touches[0].clientY;
      }

      if (touchState === 'touching') {
        const deltaX = e.touches[0].clientX - touchStartX;
        const deltaY = e.touches[0].clientY - touchStartY;
        if (Math.abs(deltaX) > 10 || Math.abs(deltaY) > 10) {
          if (longPressTimer) clearTimeout(longPressTimer);
          touchState = 'scrolling';
          touchStartX = e.touches[0].clientX;
          touchStartY = e.touches[0].clientY;
        }
      } else if (touchState === 'two_finger_touching') {
        const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        if (Math.abs(cx - touchStartX) > 10 || Math.abs(cy - touchStartY) > 10) {
          touchState = 'two_finger_scrolling';
          touchStartX = cx;
          touchStartY = cy;
        }
      }

      if (touchState === 'scrolling' && e.touches.length === 1) {
        const currentY = e.touches[0].clientY;
        const currentX = e.touches[0].clientX;
        const deltaY = currentY - touchStartY;
        const deltaX = currentX - touchStartX;

        if (Math.abs(deltaY) > 8 || Math.abs(deltaX) > 8) {
          handleScrollDelta(deltaX, deltaY, currentX, currentY);
          if (Math.abs(deltaY) > 8) touchStartY = currentY;
          if (Math.abs(deltaX) > 8) touchStartX = currentX;
        }
      } else if (touchState === 'two_finger_scrolling' && e.touches.length === 2) {
        const currentX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const currentY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        const deltaY = currentY - touchStartY;
        const deltaX = currentX - touchStartX;

        if (Math.abs(deltaY) > 8 || Math.abs(deltaX) > 8) {
          handleScrollDelta(deltaX, deltaY, currentX, currentY);
          if (Math.abs(deltaY) > 8) touchStartY = currentY;
          if (Math.abs(deltaX) > 8) touchStartX = currentX;
        }
      } else if (touchState === 'dragging') {
        dispatchMouseEvent('mousemove', lastClientX, lastClientY, 0, 1);
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (longPressTimer) clearTimeout(longPressTimer);

      // For touchend, use changedTouches to get the final position
      const { clientX, clientY } =
        e.changedTouches.length > 0
          ? { clientX: e.changedTouches[0].clientX, clientY: e.changedTouches[0].clientY }
          : { clientX: lastClientX, clientY: lastClientY };

      if (touchState === 'touching') {
        // Tap → move cursor then left click
        dispatchMouseEvent('mousemove', clientX, clientY);
        dispatchMouseEvent('mousedown', clientX, clientY, 0, 1);
        dispatchMouseEvent('mouseup', clientX, clientY, 0, 0);
      } else if (touchState === 'two_finger_touching') {
        // Two-finger tap → right click
        dispatchMouseEvent('mousemove', clientX, clientY);
        dispatchMouseEvent('mousedown', clientX, clientY, 2, 2);
        dispatchMouseEvent('mouseup', clientX, clientY, 2, 0);
      } else if (touchState === 'dragging') {
        dispatchMouseEvent('mouseup', clientX, clientY, 0, 0);
      }

      if (e.touches.length === 0) {
        touchState = 'idle';
      } else if (
        e.touches.length === 1 &&
        (touchState === 'two_finger_scrolling' || touchState === 'two_finger_touching')
      ) {
        touchState = 'idle';
      }
    };

    window.addEventListener('mouseup', handleGlobalPointerDown, true);
    window.addEventListener('keyup', releaseKey, true);
    window.addEventListener('blur', releaseKeys);
    window.addEventListener('pagehide', releaseKeys);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    container.addEventListener('focusout', handleFocusOut);
    window.addEventListener('touchend', handleGlobalPointerDown, true);
    container.addEventListener('mousedown', handleCanvasMouseDown, true);
    container.addEventListener('touchstart', handleTouchStart, { capture: true, passive: false });
    container.addEventListener('touchmove', handleTouchMove, { capture: true, passive: false });
    container.addEventListener('touchend', handleTouchEnd, { capture: true, passive: false });
    textarea.addEventListener('keydown', onTextareaKeyDown);
    textarea.addEventListener('keyup', onTextareaKeyUp);
    textarea.addEventListener('compositionstart', onCompositionStart);
    textarea.addEventListener('compositionupdate', onCompositionUpdate);
    textarea.addEventListener('compositionend', onCompositionEnd);
    textarea.addEventListener('input', onInput);
    textarea.addEventListener('paste', onPaste);

    return () => {
      releaseKeys();
      window.removeEventListener('mouseup', handleGlobalPointerDown, true);
      window.removeEventListener('keyup', releaseKey, true);
      window.removeEventListener('blur', releaseKeys);
      window.removeEventListener('pagehide', releaseKeys);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      container.removeEventListener('focusout', handleFocusOut);
      window.removeEventListener('touchend', handleGlobalPointerDown, true);
      container.removeEventListener('mousedown', handleCanvasMouseDown, true);
      container.removeEventListener('touchstart', handleTouchStart, { capture: true });
      container.removeEventListener('touchmove', handleTouchMove, { capture: true });
      container.removeEventListener('touchend', handleTouchEnd, { capture: true });
      textarea.removeEventListener('keydown', onTextareaKeyDown);
      textarea.removeEventListener('keyup', onTextareaKeyUp);
      textarea.removeEventListener('compositionstart', onCompositionStart);
      textarea.removeEventListener('compositionupdate', onCompositionUpdate);
      textarea.removeEventListener('compositionend', onCompositionEnd);
      textarea.removeEventListener('input', onInput);
      textarea.removeEventListener('paste', onPaste);

      if (inputFlushTimer) clearTimeout(inputFlushTimer);
      if (container.contains(textarea)) container.removeChild(textarea);
      hiddenInputRef.current = null;
    };
  }, [
    dispatchRemoteKey,
    enabled,
    releaseKeys,
    rfbRef,
    sendEnter,
    sendRemoteKey,
    sendRemoteKeyState,
    sendText,
    targetRef,
  ]);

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
            ws.send(JSON.stringify({ type: 'clipboard', text: localText }));
            lastSyncedRemoteClipboardRef.current = localText;
          }
        }
      } catch {
        // Clipboard reads can be denied without a browser user gesture.
      }
    };

    window.addEventListener('focus', handleFocus);

    return () => window.removeEventListener('focus', handleFocus);
  }, [enabled]);

  return null;
});
