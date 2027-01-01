import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import type { SidecarManifest, SidecarNavItem } from './sidecar.types.js';

const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;


function readNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Invalid sidecar manifest: "${field}" must be a non-empty string.`);
  }

  return value.trim();
}


function resolvePathInside(rootDir: string, relativePath: string, field: string): string {
  if (!relativePath || path.isAbsolute(relativePath)) {
    throw new Error(`Invalid sidecar manifest: "${field}" must be a relative path.`);
  }

  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, relativePath);
  const relative = path.relative(resolvedRoot, resolvedTarget);

  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Invalid sidecar manifest: "${field}" escapes bundle directory.`);
  }

  return resolvedTarget;
}


function normalizeApiPrefix(raw: unknown): string {
  const prefix = readNonEmptyString(raw, 'apiPrefixes[]');
  if (!prefix.startsWith('/')) {
    throw new Error(`Invalid sidecar manifest: apiPrefix "${prefix}" must start with "/".`);
  }

  const normalized = prefix.replace(/\/+$/u, '');
  if (!normalized || normalized === '/') {
    throw new Error('Invalid sidecar manifest: apiPrefix cannot be root "/".');
  }

  if (normalized.startsWith('/api/v1/modules')) {
    throw new Error('Invalid sidecar manifest: apiPrefix cannot shadow "/api/v1/modules".');
  }

  return normalized;
}


function normalizeNavItems(raw: unknown): SidecarNavItem[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new Error('Invalid sidecar manifest: "navItems" must be an array.');
  }

  return raw.map((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`Invalid sidecar manifest: navItems[${idx}] must be an object.`);
    }
    const row = item as Record<string, unknown>;
    const navPath = readNonEmptyString(row.path, `navItems[${idx}].path`);
    if (!navPath.startsWith('/')) {
      throw new Error(`Invalid sidecar manifest: navItems[${idx}].path must start with "/".`);
    }

    const entry: SidecarNavItem = {
      id: readNonEmptyString(row.id, `navItems[${idx}].id`),
      label: readNonEmptyString(row.label, `navItems[${idx}].label`),
      path: navPath,
    };

    if (typeof row.icon === 'string' && row.icon.trim()) entry.icon = row.icon.trim();
    if (typeof row.section === 'string' && row.section.trim()) entry.section = row.section.trim();
    if (typeof row.order === 'number' && Number.isFinite(row.order)) entry.order = row.order;

    return entry;
  });
}


export function parseSidecarManifest(raw: unknown): SidecarManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid sidecar manifest: expected a JSON object.');
  }
  const obj = raw as Record<string, unknown>;

  const id = readNonEmptyString(obj.id, 'id');
  if (!SAFE_SLUG_RE.test(id)) {
    throw new Error(`Invalid sidecar manifest: "id" (${id}) contains unsupported characters.`);
  }

  const variant = readNonEmptyString(obj.variant, 'variant');
  if (!SAFE_SLUG_RE.test(variant)) {
    throw new Error(`Invalid sidecar manifest: "variant" (${variant}) contains unsupported characters.`);
  }

  const version = readNonEmptyString(obj.version, 'version');
  const coreApiVersion = readNonEmptyString(obj.coreApiVersion, 'coreApiVersion');
  const bin = readNonEmptyString(obj.bin, 'bin');
  resolvePathInside('/bundle-root', bin, 'bin');

  if (!Array.isArray(obj.apiPrefixes) || obj.apiPrefixes.length === 0) {
    throw new Error('Invalid sidecar manifest: "apiPrefixes" must be a non-empty array.');
  }
  const apiPrefixes = [...new Set(obj.apiPrefixes.map(normalizeApiPrefix))];
  const healthPathRaw = typeof obj.healthPath === 'string' && obj.healthPath.trim() ? obj.healthPath.trim() : '/health';
  const healthPath = healthPathRaw.startsWith('/') ? healthPathRaw : `/${healthPathRaw}`;

  const enabledFeatures = Array.isArray(obj.enabledFeatures)
    ? [...new Set(obj.enabledFeatures.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim()))]
    : [];

  const capabilities = Array.isArray(obj.capabilities)
    ? [
        ...new Set(
          obj.capabilities
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .map((v) => v.trim().toLowerCase()),
        ),
      ]
    : undefined;

  const manifest: SidecarManifest = {
    apiPrefixes,
    bin,
    coreApiVersion,
    enabledFeatures,
    healthPath,
    id,
    variant,
    version,
    navItems: normalizeNavItems(obj.navItems),
    ...(capabilities ? { capabilities } : {}),
  };

  if (typeof obj.bunVersion === 'string' && obj.bunVersion.trim()) {
    manifest.bunVersion = obj.bunVersion.trim();
  }

  if (obj.runtime !== undefined) {
    if (obj.runtime !== 'standalone' && obj.runtime !== 'bun-aot-program') {
      throw new Error('Invalid sidecar manifest: "runtime" must be "standalone" or "bun-aot-program".');
    }
    manifest.runtime = obj.runtime;
  }

  if (typeof obj.sha256 === 'string' && obj.sha256.trim()) {
    const sha256 = obj.sha256.trim().toLowerCase();
    if (!SHA256_HEX_RE.test(sha256)) {
      throw new Error('Invalid sidecar manifest: "sha256" must be a 64-character hex string.');
    }
    manifest.sha256 = sha256;
  }

  if (typeof obj.signature === 'string' && obj.signature.trim()) {
    manifest.signature = obj.signature.trim();
  }

  if (typeof obj.uiDir === 'string' && obj.uiDir.trim()) {
    const uiDir = obj.uiDir.trim();
    resolvePathInside('/bundle-root', uiDir, 'uiDir');
    manifest.uiDir = uiDir;
  }

  if (typeof obj.uiEntry === 'string' && obj.uiEntry.trim()) {
    manifest.uiEntry = obj.uiEntry.trim();
  }

  return manifest;
}


export function resolveBundleBinaryPath(bundleDir: string, manifest: SidecarManifest): string {
  return resolvePathInside(bundleDir, manifest.bin, 'bin');
}


export function resolveBundleUiDir(bundleDir: string, manifest: SidecarManifest): string | null {
  if (!manifest.uiDir) return null;
  return resolvePathInside(bundleDir, manifest.uiDir, 'uiDir');
}


export function resolveSafeUiAssetPath(uiDir: string, relativeAssetPath: string): string | null {
  const clean = relativeAssetPath.replace(/^\/+/u, '');
  if (!clean) return null;

  const resolvedRoot = path.resolve(uiDir);
  const resolvedTarget = path.resolve(resolvedRoot, clean);
  const relative = path.relative(resolvedRoot, resolvedTarget);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return null;
  }

  return resolvedTarget;
}


export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}
