import net from "node:net";

import type { ChildProcess } from "node:child_process";


export function isPortOpen(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
    socket.setTimeout(500, () => {
      socket.destroy();
      resolve(false);
    });
  });
}


export async function waitForPort(port: number, timeoutMs = 10000, host = "127.0.0.1", processRef: ChildProcess | null = null): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (processRef && (processRef.exitCode !== null || processRef.signalCode !== null || processRef.killed)) {
      throw new Error(`Process exited with code ${processRef.exitCode} (signal ${processRef.signalCode}) before port ${port} was open`);
    }
    if (await isPortOpen(port, host)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${host}:${port}`);
}
