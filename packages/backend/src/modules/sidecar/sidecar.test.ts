import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, test } from 'bun:test';

import { SidecarHost } from './sidecar-host.js';
import { parseSidecarManifest } from './sidecar-manifest.js';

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
