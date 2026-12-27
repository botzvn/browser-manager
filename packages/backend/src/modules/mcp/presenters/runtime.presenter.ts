import type { RawRuntimeInput, SafeRuntime } from '../mcp.interface.js';


export function presentRuntime(runtime?: RawRuntimeInput | null): SafeRuntime | null {
  if (!runtime) return null;

  return {
    display: runtime.display || null,
    profileId: runtime.profileId || runtime.profile_id || '',
    status: runtime.status || 'stopped',
    viewerActive: Boolean(runtime.viewer?.active || runtime.viewer_active),
    viewerCount: runtime.viewer?.viewerCount || 0,
  };
}


export function presentRuntimeList(runtimes?: RawRuntimeInput[] | null): (SafeRuntime | null)[] {
  if (!Array.isArray(runtimes)) return [];
  return runtimes.map(presentRuntime);
}
