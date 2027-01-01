declare module "ws" {
  type WebSocketData = ArrayBuffer | Buffer | string;

  interface WebSocketMessageEvent {
    data: unknown;
    isBinary: boolean;
  }

  interface WebSocket {
    binaryType: "arraybuffer" | "blob" | "nodebuffer";
    readonly bufferedAmount: number;
    onclose: (() => void) | null;
    onerror: ((error: Error) => void) | null;
    onmessage: ((event: WebSocketMessageEvent) => void) | null;
    onopen: (() => void) | null;
    readyState: number;
    close(code?: number, reason?: string): void;
    on(event: "close", listener: (code?: number, reason?: Buffer) => void): this;
    on(event: "error", listener: (error: Error) => void): this;
    on(event: "message", listener: (data: WebSocketData, isBinary: boolean) => void): this;
    on(event: "open", listener: () => void): this;
    once(event: "close", listener: () => void): this;
    once(event: "error", listener: (error: Error) => void): this;
    once(event: "open", listener: () => void): this;
    pause(): void;
    resume(): void;
    send(
      data: unknown,
      options?: { binary?: boolean } | ((error?: Error) => void),
      callback?: (error?: Error) => void,
    ): void;
    terminate(): void;
  }

  interface WebSocketServer {
    emit(event: "connection", socket: WebSocket, request: unknown, ...args: unknown[]): boolean;
    handleUpgrade(request: unknown, socket: unknown, head: Buffer, callback: (socket: WebSocket) => void): void;
    on(event: "connection", listener: (socket: WebSocket, request: unknown, ...args: unknown[]) => void): this;
  }

  const WebSocket: {
    new (address: string, options?: { headers?: Record<string, string> }): WebSocket;
    new (address: string, protocols?: string | string[], options?: { headers?: Record<string, string> }): WebSocket;
    readonly CONNECTING: number;
    readonly OPEN: number;
  };

  const WebSocketServer: new (options: {
    handleProtocols?: (protocols: Set<string>, request: unknown) => false | string;
    noServer: boolean;
  }) => WebSocketServer;

  export { WebSocketServer };
  export default WebSocket;
}
