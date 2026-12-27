export type ViewerWindowRegistry = Record<string, Window | null | undefined>;


export function getReusableViewerWindow(profileId: string, localWindow: Window | null | undefined, sharedRegistry: ViewerWindowRegistry | null | undefined): Window | null {
  const candidates = [localWindow, sharedRegistry?.[profileId]];
  for (const candidate of candidates) {
    if (candidate && !candidate.closed) return candidate;
  }
  return null;
}
