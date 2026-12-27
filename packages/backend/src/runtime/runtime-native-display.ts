import { promisify } from "node:util";
import { execFile } from "node:child_process";

import { AppError } from "../errors.js";

export type NativeDisplayStrategy = "isolated_slots" | "virtual_monitors";

export interface NativeDisplayMode {
  args: string[];
  name: string;
}

interface DisplaySlotState {
  capacity: number;
  columns: number;
  framebufferHeight: number;
  framebufferWidth: number;
  slotHeight: number;
  slotWidth: number;
}

interface BuildXorgDummyConfigOptions {
  framebufferHeight: unknown;
  framebufferWidth: unknown;
  initialMode?: NativeDisplayMode | null;
}

interface ExecuteResult {
  stderr?: unknown;
  stdout: unknown;
}

type ExecuteCommand = (
  command: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv; timeout: number },
) => Promise<ExecuteResult>;

interface ConfigureVirtualMonitorLayoutOptions {
  display: number;
  execute?: ExecuteCommand;
  state: DisplaySlotState;
}

const execFileAsync = promisify(execFile) as ExecuteCommand;

export const NATIVE_DISPLAY_STRATEGIES: readonly NativeDisplayStrategy[] = Object.freeze([
  "isolated_slots",
  "virtual_monitors",
]);


export function normalizeNativeDisplayStrategy(value: unknown): NativeDisplayStrategy {
  return value === "virtual_monitors" ? "virtual_monitors" : "isolated_slots";
}


export function normalizeVirtualMonitorWidth(width: unknown): number {
  return Math.max(320, Math.ceil(Number(width || 1366) / 8) * 8);
}


export function buildXorgDummyConfig({ framebufferHeight, framebufferWidth, initialMode = null }: BuildXorgDummyConfigOptions): string {
  // The dummy driver is unstable with some compact maximum framebuffers (for
  // example 2736x1536). Keep a proven 2x2 Full-HD canvas as the lower bound;
  // RandR still exposes and clips the profile's requested logical layout.
  const width = Math.max(3840, Math.trunc(Number(framebufferWidth)));
  const height = Math.max(2160, Math.trunc(Number(framebufferHeight)));
  const videoRamKb = Math.max(256000, Math.ceil((width * height * 4 * 2) / 1024));

  const mode = initialMode || {
    name: "1920x1080_60.00",
    args: ["172.80", "1920", "2040", "2248", "2576", "1080", "1081", "1084", "1118", "-HSync", "+Vsync"],
  };

  return `Section "Device"
  Identifier "BotZVNDummyDevice"
  Driver "dummy"
  VideoRam ${videoRamKb}
EndSection

Section "Monitor"
  Identifier "BotZVNDummyMonitor"
  HorizSync 5.0-200.0
  VertRefresh 5.0-200.0
  Modeline "${mode.name}" ${mode.args.join(" ")}
EndSection

Section "Screen"
  Identifier "BotZVNDummyScreen"
  Device "BotZVNDummyDevice"
  Monitor "BotZVNDummyMonitor"
  DefaultDepth 24
  SubSection "Display"
    Depth 24
    Virtual ${width} ${height}
    Modes "${mode.name}"
  EndSubSection
EndSection

Section "ServerLayout"
  Identifier "BotZVNDummyLayout"
  Screen "BotZVNDummyScreen"
EndSection
`;
}


export function parseCvtModeline(stdout: unknown): NativeDisplayMode {
  const line = String(stdout || "")
    .split(/\r?\n/)
    .find((entry) => /Modeline\s+"/.test(entry));
  const match = line?.match(/Modeline\s+"([^"]+)"\s+(.+)$/);
  const name = match?.[1];
  const rawArgs = match?.[2];
  if (!name || !rawArgs) throw new AppError("cvt did not return a usable modeline", 500, "VIRTUAL_MONITOR_MODELINE_FAILED");
  return { name, args: rawArgs.trim().split(/\s+/) };
}


export function buildRandrLayoutArgs(state: DisplaySlotState, modeName: string): string[] {
  const args = ["--fb", `${state.framebufferWidth}x${state.framebufferHeight}`];
  for (let index = 0; index < state.capacity; index += 1) {
    const x = (index % state.columns) * state.slotWidth;
    const y = Math.floor(index / state.columns) * state.slotHeight;
    args.push("--output", `DUMMY${index}`, "--mode", modeName, "--pos", `${x}x${y}`, ...(index === 0 ? ["--primary"] : []));
  }
  return args;
}


export function assertVirtualMonitorCapacity(capacity: number): void {
  if (capacity > 16) {
    throw new AppError("Xorg dummy supports at most 16 virtual monitor outputs", 400, "VIRTUAL_MONITOR_LIMIT");
  }
}


export async function configureVirtualMonitorLayout({ display, state, execute = execFileAsync }: ConfigureVirtualMonitorLayoutOptions): Promise<{
  modeName: string;
  monitors: string;
}> {
  assertVirtualMonitorCapacity(state.capacity);
  const env = { ...process.env, DISPLAY: `:${display}` };
  let cvt: ExecuteResult;
  try {
    cvt = await execute("cvt", [String(state.slotWidth), String(state.slotHeight), "60"], { env, timeout: 5000 });
  } catch (err) {
    throw new AppError("Virtual Monitors require the xcvt package in the runtime image", 500, "VIRTUAL_MONITOR_CVT_MISSING", { cause: err });
  }
  const mode = parseCvtModeline(cvt.stdout);

  const query = await execute("xrandr", ["--query"], { env, timeout: 5000 }).catch((err) => {
    throw new AppError("Virtual Monitors require xrandr and RandR support", 500, "VIRTUAL_MONITOR_RANDR_MISSING", { cause: err });
  });

  if (!String(query.stdout).includes(mode.name)) {
    await execute("xrandr", ["--newmode", mode.name, ...mode.args], { env, timeout: 5000 });
  }
  for (let index = 0; index < state.capacity; index += 1) {
    await execute("xrandr", ["--addmode", `DUMMY${index}`, mode.name], { env, timeout: 5000 }).catch((err) => {
      if (!/BadName|already exists/i.test(String(err?.stderr || err?.message))) throw err;
    });
  }
  await execute("xrandr", buildRandrLayoutArgs(state, mode.name), { env, timeout: 10_000 });
  const monitors = await execute("xrandr", ["--listmonitors"], { env, timeout: 5000 });
  if (!String(monitors.stdout).includes(`Monitors: ${state.capacity}`)) {
    throw new AppError("RandR did not expose the requested virtual monitor count", 500, "VIRTUAL_MONITOR_LAYOUT_FAILED");
  }
  return { modeName: mode.name, monitors: String(monitors.stdout).trim() };
}
