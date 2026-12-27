import type { RawProfileInput, SafeProfile } from '../mcp.interface.js';


export function presentProfile(profile?: RawProfileInput | null): SafeProfile | null {
  if (!profile) return null;

  const group = profile.groupId
    ? {
        color: profile.groupColor || null,
        id: profile.groupId,
        name: profile.groupName || null,
      }
    : null;

  return {
    group,
    id: profile.id,
    name: profile.name,
    os: profile.os,
    browser: { type: profile.browserType || 'chrome' },
    fingerprint: { navigator: { userAgent: profile.userAgent || null } },
    metadata: {
      createdAt: profile.createdAt,
      notes: profile.notes || null,
      status: profile.status || 'stopped',
      tags: profile.tags || null,
      updatedAt: profile.updatedAt,
    },
    proxy: {
      host: profile.proxyHost || null,
      port: profile.proxyPort || null,
      type: profile.proxyType || null,
    },
  };
}


export function presentProfileList(profiles?: RawProfileInput[] | null): (SafeProfile | null)[] {
  if (!Array.isArray(profiles)) return [];
  return profiles.map(presentProfile);
}
