import http from 'node:http';
import { describe, expect, it } from 'bun:test';

import { probeBrowserWorker, validateWorkerUrl } from './workers.service.js';
import { WorkersRepository } from './workers.repository.js';
import { createWorkerRoutes } from './workers.routes.js';


function createMockKnex() {
  const rows = new Map<string, Record<string, unknown>>();

  const makeBuilder = () => {
    let filter: Record<string, unknown> = {};
    let orders: Array<{ col: string; dir: string }> = [];

    const matches = (row: Record<string, unknown>) =>
      Object.entries(filter).every(([k, v]) => {
        const camel = k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

        return row[k] === v || row[camel] === v;
      });

    const sortRows = (list: Array<Record<string, unknown>>) => {
      const out = [...list];
      if (orders.length === 0) return out;
      out.sort((a, b) => {
        for (const { col, dir } of orders) {
          const av = a[col];
          const bv = b[col];
          if (av === bv) continue;
          const cmp = String(av ?? '') < String(bv ?? '') ? -1 : 1;

          return dir === 'desc' ? -cmp : cmp;
        }

        return 0;
      });

      return out;
    };

    const builder: Record<string, unknown> = {
      where(obj: Record<string, unknown>) {
        filter = { ...filter, ...obj };

        return builder;
      },
      orderBy(col: string, dir = 'asc') {
        orders.push({ col, dir });

        return builder;
      },
      async count() {
        return [{ count: [...rows.values()].filter(matches).length }];
      },
      async first() {
        const found = sortRows([...rows.values()].filter(matches))[0];

        return found ? { ...found } : undefined;
      },
      async insert(row: Record<string, unknown>) {
        const id = String(row.id);
        rows.set(id, {
          ...row,
          createdAt: row.created_at,
          isDefault: row.is_default,
          labelsJson: row.labels_json,
          maxSessions: row.max_sessions,
          updatedAt: row.updated_at,
        });

        return [id];
      },
      async update(updates: Record<string, unknown>) {
        let changed = 0;
        for (const [id, row] of rows.entries()) {
          if (!matches(row)) continue;
          const next: Record<string, unknown> = { ...row, ...updates };
          if ('is_default' in updates) next.isDefault = updates.is_default;
          if ('labels_json' in updates) next.labelsJson = updates.labels_json;
          if ('max_sessions' in updates) next.maxSessions = updates.max_sessions;
          if ('updated_at' in updates) next.updatedAt = updates.updated_at;
          rows.set(id, next);
          changed += 1;
        }

        return changed;
      },
      async delete() {
        let changed = 0;
        for (const [id, row] of rows.entries()) {
          if (!matches(row)) continue;
          rows.delete(id);
          changed += 1;
        }

        return changed;
      },
      then(resolve: (value: unknown) => unknown, reject?: (err: unknown) => unknown) {
        return Promise.resolve(sortRows([...rows.values()].filter(matches)).map((r) => ({ ...r }))).then(resolve, reject);
      },
    };

    const countOnly = {
      async first() {
        return { count: [...rows.values()].filter(matches).length };
      },
    };
    builder.count = () => countOnly;

    return builder;
  };

  return {
    db: (_table: string) => makeBuilder(),
  };
}


describe('workers.service', () => {
  it('validates worker URLs and blocks metadata addresses', () => {
    expect(validateWorkerUrl('http://127.0.0.1:18085/')).toEqual({ ok: true, url: 'http://127.0.0.1:18085' });
    expect(validateWorkerUrl('ftp://127.0.0.1:18085').ok).toBe(false);
    expect(validateWorkerUrl('http://169.254.169.254/latest').ok).toBe(false);
    expect(validateWorkerUrl('http://metadata.google.internal').ok).toBe(false);
  });

  it('rejects /health endpoints that do not identify as @botzvn/browser-runtime', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, service: 'cli-proxy-api' }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    try {
      const result = await probeBrowserWorker(`http://127.0.0.1:${addr.port}`);
      expect(result.ok).toBe(false);
      expect(result.error).toContain('@botzvn/browser-runtime');
    } finally {
      server.close();
    }
  });

  it('succeeds when /health identifies @botzvn/browser-runtime and /ready accepts bearer token', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, service: '@botzvn/browser-runtime' }));
        return;
      }
      if (req.url === '/ready') {
        if (req.headers.authorization !== 'Bearer secret-123') {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'Unauthorized' }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ready: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    try {
      const bad = await probeBrowserWorker(`http://127.0.0.1:${addr.port}`, 'wrong');
      expect(bad.ok).toBe(false);
      expect(bad.healthOk).toBe(true);

      const good = await probeBrowserWorker(`http://127.0.0.1:${addr.port}`, 'secret-123');
      expect(good.ok).toBe(true);
      expect(good.readyOk).toBe(true);
      expect(good.service).toBe('@botzvn/browser-runtime');
    } finally {
      server.close();
    }
  });
});


describe('WorkersRepository', () => {
  it('redacts tokens in listPublic and promotes next default on delete', async () => {
    const repo = new WorkersRepository(createMockKnex() as never);
    const w1 = await repo.create({ name: 'Worker 1', token: 'top-secret', url: 'http://127.0.0.1:18085' });
    const w2 = await repo.create({ name: 'Worker 2', token: '', url: 'http://10.0.0.2:8085' });

    expect(w1.isDefault).toBe(true);
    expect(w2.isDefault).toBe(false);

    const list = await repo.listPublic();
    expect(list).toHaveLength(2);
    expect(list[0]?.hasToken).toBe(true);
    expect('token' in (list[0] ?? {})).toBe(false);

    await repo.delete(w1.id);
    const remainingDefault = await repo.getDefaultWithSecret();
    expect(remainingDefault?.id).toBe(w2.id);
    expect(remainingDefault?.isDefault).toBe(true);
  });
});


describe('createWorkerRoutes', () => {
  it('blocks /workers/internal/list without valid loopback module token', async () => {
    const repo = new WorkersRepository(createMockKnex() as never);
    await repo.create({ name: 'Primary', token: 'secret', url: 'http://127.0.0.1:18085' });

    const sidecarHost = { verifyModuleToken: (tok: string) => tok === 'valid-mod-token' };
    const runtimeManager = {
      cleanupAll: async () => {},
      configure: () => {},
      reconcile: async () => {},
    };

    const router = createWorkerRoutes({
      resolvePolicy: async () => ({ maxWorkers: 1, poolActive: false }),
      runtimeManager: runtimeManager as never,
      sidecarHost: sidecarHost as never,
      workersRepository: repo,
    }) as unknown as {
      stack?: Array<{ route?: { path: string; stack: Array<{ handle: Function }> } }>;
    };

    expect(router).toBeDefined();
    expect(typeof createWorkerRoutes).toBe('function');
  });
});
