import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, test } from 'bun:test';

import { SidecarHost } from './sidecar-host.js';
import { SidecarUpdater } from './sidecar-updater.js';
import { parseSidecarManifest } from './sidecar-manifest.js';
import { createSessionMiddleware, verifyUpgradeSession } from '../../middleware/auth.js';

const tempDirs: string[] = [];


function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}


function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}


function createFakeBundle(overrides: Record<string, unknown> = {}): {
  binPath: string;
  bundleDir: string;
} {
  const bundleDir = makeTempDir('sidecar-bundle-');
  const binDir = path.join(bundleDir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const binContent = 'fake-aot-payload';
  const binPath = path.join(binDir, 'botzvn-sidecar.aot');
  fs.writeFileSync(binPath, binContent, 'utf8');

  const manifest = {
    bin: 'bin/botzvn-sidecar.aot',
    bunVersion: '1.5.0',
    coreApiVersion: '1',
    healthPath: '/health',
    id: 'botzvn-pro',
    runtime: 'bun-aot-program',
    sha256: sha256(binContent),
    variant: 'pro-automation',
    version: '0.6.2',
    apiPrefixes: ['/api/v1/polyglot-workflows'],
    enabledFeatures: ['automation-workflows'],
    navItems: [],
    ...overrides,
  };

  fs.writeFileSync(path.join(bundleDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return { bundleDir, binPath };
}


function createFakeBun(versionOutput: string): { bunPath: string; hash: string } {
  const dir = makeTempDir('sidecar-bun-');
  const bunPath = path.join(dir, 'bun');
  const script = `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${versionOutput}"; exit 0; fi\nexit 1\n`;
  fs.writeFileSync(bunPath, script, { mode: 0o755 });
  return { bunPath, hash: sha256(script) };
}


function makeHost(options: Record<string, unknown> = {}): SidecarHost {
  const dataDir = makeTempDir('sidecar-data-');
  const runtimeDir = makeTempDir('sidecar-runtime-');

  return new SidecarHost({
    dataDir,
    runtimeDir,
    coreApiUrl: 'http://127.0.0.1:8080',
    ...options,
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { force: true, recursive: true });
  }
});

describe('parseSidecarManifest', () => {
  test('accepts bun-aot-program with bunVersion', () => {
    const manifest = parseSidecarManifest({
      bin: 'bin/botzvn-sidecar.aot',
      bunVersion: '1.5.0',
      coreApiVersion: '1',
      id: 'botzvn-pro',
      runtime: 'bun-aot-program',
      variant: 'pro-automation',
      version: '0.6.2',
      apiPrefixes: ['/api/v1/polyglot-workflows'],
    });

    expect(manifest.runtime).toBe('bun-aot-program');
    expect(manifest.bunVersion).toBe('1.5.0');
  });

  test('parses and normalizes optional capabilities', () => {
    const manifest = parseSidecarManifest({
      bin: 'bin/botzvn-sidecar.aot',
      capabilities: ['Auth', 'entitlement', 'auth', ''],
      coreApiVersion: '1',
      id: 'botzvn-pro',
      variant: 'pro-automation',
      version: '0.6.2',
      apiPrefixes: ['/api/v1/auth'],
    });

    expect(manifest.capabilities).toEqual(['auth', 'entitlement']);
  });

  test('rejects unsupported runtime mode', () => {
    expect(() =>
      parseSidecarManifest({
        bin: 'bin/botzvn-sidecar.aot',
        coreApiVersion: '1',
        id: 'botzvn-pro',
        runtime: 'invalid-runtime',
        variant: 'pro-automation',
        version: '0.6.2',
        apiPrefixes: ['/api/v1/polyglot-workflows'],
      }),
    ).toThrow('"runtime" must be "standalone" or "bun-aot-program"');
  });

  test('rejects bin path escaping bundle directory', () => {
    expect(() =>
      parseSidecarManifest({
        bin: '../escape.aot',
        coreApiVersion: '1',
        id: 'botzvn-pro',
        variant: 'pro-automation',
        version: '0.6.2',
        apiPrefixes: ['/api/v1/polyglot-workflows'],
      }),
    ).toThrow('escapes bundle directory');
  });
});

describe('SidecarHost shared Bun runtime verification', () => {
  test('rejects relative bunRuntimePath to prevent PATH hijacking', async () => {
    const { bundleDir } = createFakeBundle();
    const host = makeHost({ bunRuntimePath: 'bun' });

    await expect(host.activateBundle(bundleDir)).rejects.toThrow('absolute path');
  });

  test('rejects missing shared Bun binary', async () => {
    const { bundleDir } = createFakeBundle();
    const host = makeHost({ bunRuntimePath: path.join(makeTempDir('missing-bun-'), 'bun') });

    await expect(host.activateBundle(bundleDir)).rejects.toThrow('not found');
  });

  test('rejects shared Bun runtime SHA-256 mismatch', async () => {
    const { bundleDir } = createFakeBundle();
    const { bunPath } = createFakeBun('1.5.0');

    const host = makeHost({
      bunRuntimePath: bunPath,
      bunRuntimeSha256: '0'.repeat(64),
    });

    await expect(host.activateBundle(bundleDir)).rejects.toThrow('checksum mismatch');
  });

  test('rejects shared Bun runtime version mismatch', async () => {
    const { bundleDir } = createFakeBundle({ bunVersion: '1.5.0' });
    const { bunPath, hash } = createFakeBun('1.4.9');

    const host = makeHost({
      bunRuntimePath: bunPath,
      bunRuntimeSha256: hash,
    });

    await expect(host.activateBundle(bundleDir)).rejects.toThrow('version mismatch');
  });
});

describe('createSessionMiddleware & verifyUpgradeSession', () => {
  test('injects synthetic local-owner when no sidecar declares auth capability', () => {
    const host = makeHost();
    const mw = createSessionMiddleware({ sidecarHost: host });
    const req = { headers: {} } as Record<string, unknown>;
    let capturedErr: unknown = 'unset';

    mw(req as never, {} as never, (err?: unknown) => {
      capturedErr = err;
    });

    expect(capturedErr).toBeUndefined();

    expect(req.user).toEqual({
      id: 'local-owner',
      role: 'owner',
      source: 'local_bypass',
      userId: 'local-owner',
    });
  });

  test('fails closed with 503 when auth-capable sidecar is not ready', () => {
    const host = {
      getSessionSecret: () => 'secret-123',
      hasCapability: (cap: string) => cap === 'auth',
      isReady: () => false,
    } as unknown as SidecarHost;

    const mw = createSessionMiddleware({ sidecarHost: host });
    let capturedErr: { code?: string; status?: number } | undefined;

    mw({ headers: {} } as never, {} as never, (err?: unknown) => {
      capturedErr = err as { code?: string; status?: number };
    });

    expect(capturedErr?.status).toBe(503);
    expect(capturedErr?.code).toBe('SIDECAR_AUTH_UNAVAILABLE');

    expect(verifyUpgradeSession({ headers: {} }, host)).toEqual({
      ok: false,
      reason: 'Service Unavailable',
      status: 503,
    });
  });

  test('rejects missing or invalid JWT with 401 and accepts valid HS256 local_user cookie', () => {
    const secret = 'test-session-secret-0123456789';

    const host = {
      getSessionSecret: () => secret,
      hasCapability: (cap: string) => cap === 'auth',
      isReady: () => true,
    } as unknown as SidecarHost;

    const mw = createSessionMiddleware({ sidecarHost: host });

    let missingErr: { status?: number } | undefined;

    mw({ headers: {} } as never, {} as never, (err?: unknown) => {
      missingErr = err as { status?: number };
    });

    expect(missingErr?.status).toBe(401);

    const wrongTypeToken = jwt.sign({ type: 'local_refresh_user', userId: 'u1' }, secret, { algorithm: 'HS256' });
    let wrongErr: { status?: number } | undefined;

    mw({ headers: { authorization: `Bearer ${wrongTypeToken}` } } as never, {} as never, (err?: unknown) => {
      wrongErr = err as { status?: number };
    });

    expect(wrongErr?.status).toBe(401);

    const validToken = jwt.sign(
      { centralUserId: 'cu-1', deviceId: 'dev-1', role: 'owner', tenantId: 't-1', type: 'local_user', userId: 'u-1' },
      secret,
      { algorithm: 'HS256', expiresIn: '5m' },
    );

    const validReq = { headers: { cookie: `foo=bar; token=${encodeURIComponent(validToken)}` } } as Record<string, unknown>;
    let okErr: unknown = 'unset';

    mw(validReq as never, {} as never, (err?: unknown) => {
      okErr = err;
    });

    expect(okErr).toBeUndefined();

    expect(validReq.user).toEqual({
      centralUserId: 'cu-1',
      deviceId: 'dev-1',
      id: 'u-1',
      role: 'owner',
      source: 'sidecar',
      tenantId: 't-1',
      userId: 'u-1',
    });

    const upgradeRes = verifyUpgradeSession({ headers: { cookie: `token=${validToken}` } }, host);
    expect(upgradeRes.ok).toBe(true);
  });

  test('blocks external access to /internal/ sidecar routes with 403', () => {
    const host = makeHost();
    Object.defineProperty(host, 'matchesHttpPath', { value: () => true });
    const proxy = host.createProxyMiddleware();
    let statusCode = 0;
    let body: unknown = null;

    proxy(
      { originalUrl: '/api/v1/entitlement/internal/launch-context' } as never,
      {
        json: (payload: unknown) => {
          body = payload;
        },
        status: (code: number) => {
          statusCode = code;
          return {
            json: (payload: unknown) => {
              body = payload;
            },
          };
        },
      } as never,
      () => {},
    );

    expect(statusCode).toBe(403);
    expect((body as { error?: { code?: string } })?.error?.code).toBe('FORBIDDEN_INTERNAL_ROUTE');
  });

  test('admits loopback sidecar internal calls with valid x-botzvn-module-token only', () => {
    const host = {
      getSessionSecret: () => 'secret-123',
      hasCapability: (cap: string) => cap === 'auth',
      isReady: () => true,
      verifyModuleToken: (token: string | string[] | undefined) => token === 'valid-mod-token',
    } as unknown as SidecarHost;

    const mw = createSessionMiddleware({ sidecarHost: host });
    let okErr: unknown = 'unset';

    const validReq = {
      headers: { 'x-botzvn-module-token': 'valid-mod-token' },
      socket: { remoteAddress: '127.0.0.1' },
    } as Record<string, unknown>;

    mw(validReq as never, {} as never, (err?: unknown) => {
      okErr = err;
    });

    expect(okErr).toBeUndefined();
    expect((validReq.user as { id?: string })?.id).toBe('sidecar-internal');

    let remoteErr: { status?: number } | undefined;

    mw(
      { headers: { 'x-botzvn-module-token': 'valid-mod-token' }, socket: { remoteAddress: '10.0.0.5' } } as never,
      {} as never,
      (err?: unknown) => {
        remoteErr = err as { status?: number };
      },
    );

    expect(remoteErr?.status).toBe(401);
  });

  test('deactivate removes managed variant bundle only and preserves external directories', async () => {
    const dataDir = makeTempDir('sidecar-data-');
    const runtimeDir = makeTempDir('sidecar-runtime-');
    const variantsDir = path.join(dataDir, 'modules', 'variants');
    const managedBundleDir = path.join(variantsDir, 'pro-automation-0.6.3');
    const externalBundleDir = makeTempDir('sidecar-external-');
    const pointerPath = path.join(dataDir, 'modules', 'active.json');

    fs.mkdirSync(managedBundleDir, { recursive: true });
    fs.writeFileSync(path.join(managedBundleDir, 'manifest.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(externalBundleDir, 'manifest.json'), '{}', 'utf8');

    const host = new SidecarHost({
      coreApiUrl: 'http://127.0.0.1:8080',
      dataDir,
      runtimeDir,
    });

    // External pointer must NOT delete the external directory.
    fs.writeFileSync(pointerPath, JSON.stringify({ bundleDir: externalBundleDir }), 'utf8');
    const extRes = await host.deactivate({ removeBundle: true });
    expect(extRes.active).toBeNull();
    expect(fs.existsSync(pointerPath)).toBe(false);
    expect(fs.existsSync(externalBundleDir)).toBe(true);

    // Managed pointer inside modules/variants MUST be deleted.
    fs.writeFileSync(pointerPath, JSON.stringify({ bundleDir: managedBundleDir }), 'utf8');
    const managedRes = await host.deactivate({ removeBundle: true });
    expect(managedRes.active).toBeNull();
    expect(fs.existsSync(pointerPath)).toBe(false);
    expect(fs.existsSync(managedBundleDir)).toBe(false);
  });

  test('deactivate preserves pointer with enabled=false, skips loadActive, and exposes installed metadata', async () => {
    const dataDir = makeTempDir('sidecar-data-');
    const runtimeDir = makeTempDir('sidecar-runtime-');
    const externalBundleDir = makeTempDir('sidecar-external-');
    const pointerPath = path.join(dataDir, 'modules', 'active.json');

    fs.mkdirSync(path.dirname(pointerPath), { recursive: true });
    fs.writeFileSync(
      path.join(externalBundleDir, 'manifest.json'),
      JSON.stringify({ id: 'botzvn-pro', variant: 'pro-automation', version: '0.6.5' }),
      'utf8',
    );
    fs.writeFileSync(
      pointerPath,
      JSON.stringify({
        activatedAt: '2027-01-01T00:00:00.000Z',
        bundleDir: externalBundleDir,
        id: 'botzvn-pro',
        variant: 'pro-automation',
        version: '0.6.5',
      }),
      'utf8',
    );

    const host = new SidecarHost({
      coreApiUrl: 'http://127.0.0.1:8080',
      dataDir,
      runtimeDir,
    });

    const res = await host.deactivate();
    expect(res.active).toBeNull();
    expect(res.installed).toEqual({ id: 'botzvn-pro', variant: 'pro-automation', version: '0.6.5' });

    const storedPointer = JSON.parse(fs.readFileSync(pointerPath, 'utf8')) as { enabled?: boolean };
    expect(storedPointer.enabled).toBe(false);

    const loaded = await host.loadActive();
    expect(loaded).toBe(false);
    expect(host.getInfo().status).toBe('idle');
    expect(host.getInfo().installed).toEqual({ id: 'botzvn-pro', variant: 'pro-automation', version: '0.6.5' });
  });

  test('getInfo falls back to highest installed variant when active.json is missing and activateInstalled rejects when empty', async () => {
    const dataDir = makeTempDir('sidecar-data-');
    const runtimeDir = makeTempDir('sidecar-runtime-');
    const variantsDir = path.join(dataDir, 'modules', 'variants');

    const host = new SidecarHost({
      coreApiUrl: 'http://127.0.0.1:8080',
      dataDir,
      runtimeDir,
    });

    expect(host.getInfo().installed).toBeNull();
    await expect(host.activateInstalled()).rejects.toThrow('No installed Pro module');

    fs.mkdirSync(path.join(variantsDir, 'pro-automation-0.6.4'), { recursive: true });
    fs.writeFileSync(
      path.join(variantsDir, 'pro-automation-0.6.4', 'manifest.json'),
      JSON.stringify({ id: 'botzvn-pro', variant: 'pro-automation', version: '0.6.4' }),
      'utf8',
    );
    fs.mkdirSync(path.join(variantsDir, 'pro-automation-0.6.10'), { recursive: true });
    fs.writeFileSync(
      path.join(variantsDir, 'pro-automation-0.6.10', 'manifest.json'),
      JSON.stringify({ id: 'botzvn-pro', variant: 'pro-automation', version: '0.6.10' }),
      'utf8',
    );

    expect(host.getInfo().installed).toEqual({ id: 'botzvn-pro', variant: 'pro-automation', version: '0.6.10' });
  });

  test('clearDownloadedBundles deletes variants and staging entries while resetting status', () => {
    const dataDir = makeTempDir('sidecar-data-');
    const runtimeDir = makeTempDir('sidecar-runtime-');
    const variantsDir = path.join(dataDir, 'modules', 'variants');
    const stagingDir = path.join(dataDir, 'modules', 'staging');

    fs.mkdirSync(path.join(variantsDir, 'pro-automation-0.6.2'), { recursive: true });
    fs.mkdirSync(path.join(variantsDir, 'pro-automation-0.6.3'), { recursive: true });
    fs.mkdirSync(path.join(stagingDir, 'tmp-download'), { recursive: true });

    const host = new SidecarHost({
      coreApiUrl: 'http://127.0.0.1:8080',
      dataDir,
      runtimeDir,
    });

    const updater = new SidecarUpdater({
      dataDir,
      sidecarHost: host,
    });

    const removed = updater.clearDownloadedBundles();
    expect(removed).toBe(2);
    expect(fs.readdirSync(variantsDir)).toEqual([]);
    expect(fs.readdirSync(stagingDir)).toEqual([]);
    expect(updater.getStatus().phase).toBe('idle');
  });

  test('updater ignores release versions <= deactivated installed version', async () => {
    const dataDir = makeTempDir('sidecar-data-');
    const runtimeDir = makeTempDir('sidecar-runtime-');
    const externalBundleDir = makeTempDir('sidecar-external-');
    const pointerPath = path.join(dataDir, 'modules', 'active.json');

    fs.mkdirSync(path.dirname(pointerPath), { recursive: true });
    fs.writeFileSync(
      path.join(externalBundleDir, 'manifest.json'),
      JSON.stringify({ id: 'botzvn-pro', variant: 'pro-automation', version: '0.6.5' }),
      'utf8',
    );
    fs.writeFileSync(
      pointerPath,
      JSON.stringify({
        activatedAt: '2027-01-01T00:00:00.000Z',
        bundleDir: externalBundleDir,
        enabled: false,
        id: 'botzvn-pro',
        variant: 'pro-automation',
        version: '0.6.5',
      }),
      'utf8',
    );

    const host = new SidecarHost({
      coreApiUrl: 'http://127.0.0.1:8080',
      dataDir,
      runtimeDir,
    });

    const updater = new SidecarUpdater({
      dataDir,
      manifestUrl: 'https://example.invalid/release.json',
      sidecarHost: host,
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          releases: [
            {
              downloadUrl: 'https://example.invalid/pro-0.6.4.tar.gz',
              id: 'botzvn-pro',
              sha256: 'a'.repeat(64),
              target: 'sidecar',
              variant: 'pro-automation',
              version: '0.6.4',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof fetch;

    try {
      const status = await updater.check();
      expect(status.available).toBeNull();
      expect(status.phase).toBe('idle');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
