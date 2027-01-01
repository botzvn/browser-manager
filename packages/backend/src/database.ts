import knex from 'knex';
import fs from 'node:fs';
import path from 'node:path';

import { config } from './config.js';
import { camelizeDatabaseResponse } from './db/database-case.js';
import { ensureDir, pathExists, readJson, writeJsonAtomic } from './utils/fs.js';

import type { Knex } from 'knex';
import type { DatabasePublicSetup, DatabaseSetup, DatabaseSetupInput } from './database.interface.js';

const SETUP_VERSION = 1;

export class DatabaseManager {
  db: Knex | null;
  setup: DatabaseSetup | null;

  constructor() {
    this.db = null;
    this.setup = null;
  }

  async init(): Promise<this> {
    await ensureDir(config.dataDir);
    this.setup = await this.resolveSetup();
    if (!this.setup) {
      this.setup = {
        client: 'sqlite',
        filename: config.sqliteFile,
        source: 'file',
        version: SETUP_VERSION,
      };

      await ensureDir(path.dirname(config.databaseSetupFile));
      await writeJsonAtomic(config.databaseSetupFile, this.setup);
    }
    await this.connect(this.setup);

    return this;
  }

  async connect(setup: DatabaseSetup): Promise<Knex> {
    if (setup.client === 'sqlite') {
      await ensureDir(path.dirname(setup.filename));
    }

    if (this.db) await this.db.destroy();
    this.setup = setup;
    this.db = knex(this.knexConfig(setup));
    await this.db.raw('SELECT 1');
    await this.migrate();
    await this.db('profiles').where({ status: 'running' }).update({ status: 'stopped' });

    return this.db;
  }

  async resolveSetup(): Promise<DatabaseSetup | null> {
    if (config.databaseUrl) {
      return {
        client: 'postgres',
        connection: config.databaseUrl,
        source: 'env',
        version: SETUP_VERSION,
      };
    }

    if (config.databaseClient === 'postgres') {
      throw new Error('BOTZVN_DATABASE_CLIENT=postgres requires BOTZVN_DATABASE_URL');
    }

    if (await pathExists(config.databaseSetupFile)) {
      const setup = await readJson<DatabaseSetupInput | null>(config.databaseSetupFile, null);
      return this.normalizeSetup(setup as DatabaseSetupInput, 'file');
    }

    return null;
  }

  normalizeSetup(input: DatabaseSetupInput, source: 'env' | 'file' = 'file'): DatabaseSetup {
    if (!input || typeof input !== 'object') throw new Error('Invalid database setup file');

    if (input.client === 'postgres') {
      if (!input.connection) throw new Error('PostgreSQL setup requires connection');

      return {
        source,
        client: 'postgres',
        connection: input.connection,
        version: input.version || SETUP_VERSION,
      };
    }

    if (input.client === 'sqlite') {
      let filename = input.filename || config.sqliteFile;
      if (
        filename.startsWith('/data/') &&
        config.dataDir &&
        fs.existsSync(path.join(config.dataDir, path.basename(filename)))
      ) {
        filename = path.join(config.dataDir, path.basename(filename));
      } else if (
        !fs.existsSync(filename) &&
        config.dataDir &&
        fs.existsSync(path.join(config.dataDir, path.basename(filename)))
      ) {
        filename = path.join(config.dataDir, path.basename(filename));
      }

      return {
        filename,
        source,
        client: 'sqlite',
        version: input.version || SETUP_VERSION,
      };
    }

    throw new Error(`Unsupported database client: ${input.client}`);
  }

  knexConfig(setup: DatabaseSetup): Knex.Config {
    const caseHooks = {
      postProcessResponse: camelizeDatabaseResponse,
    };

    if (setup.client === 'postgres') {
      return {
        ...caseHooks,
        client: 'pg',
        connection: setup.connection,
        pool: { min: 0, max: 10 },
      };
    }

    return {
      ...caseHooks,
      client: 'better-sqlite3',
      useNullAsDefault: true,
      connection: { filename: setup.filename },
      pool: { min: 1, max: 1 },
    };
  }

  async configure(
    input: DatabaseSetupInput,
  ): Promise<{ ok: true; restartRequired: false; setup: DatabasePublicSetup }> {
    if (!input.client || input.client === 'auto') {
      input = { client: 'sqlite', filename: config.sqliteFile };
    }
    if (input.client !== 'sqlite') {
      throw new Error('Database selection is disabled; only SQLite is currently enabled.');
    }

    const setup = this.normalizeSetup({ version: SETUP_VERSION, ...input }, 'file');
    await this.testConnection(setup);
    await ensureDir(path.dirname(config.databaseSetupFile));
    await writeJsonAtomic(config.databaseSetupFile, setup);
    await this.connect(setup);

    return {
      ok: true,
      restartRequired: false,
      setup: this.publicSetup(setup),
    };
  }

  publicSetup(setup: DatabaseSetup | null = this.setup): DatabasePublicSetup {
    if (!setup) {
      return {
        configured: false,
        required: true,
        options: ['sqlite'],
        recommended: {
          client: 'auto',
          description: 'Use SQLite in the manager data volume. No external service required.',
          label: 'SQLite (default)',
          sqliteFile: config.sqliteFile,
        },
      };
    }

    if (setup.client === 'postgres') {
      return {
        client: 'postgres',
        configured: true,
        connection: maskConnection(setup.connection),
        source: setup.source,
      };
    }

    return {
      client: 'sqlite',
      configured: true,
      filename: setup.filename,
      source: setup.source,
    };
  }

  async testConnection(setup: DatabaseSetup): Promise<void> {
    if (setup.client === 'sqlite') {
      await ensureDir(path.dirname(setup.filename));
    }
    const testDb = knex(this.knexConfig(setup));
    try {
      await testDb.raw('SELECT 1');
    } finally {
      await testDb.destroy();
    }
  }

  async migrate(): Promise<void> {
    if (!this.db) throw new Error('Database is not connected');

    await this.db.migrate.latest({
      directory: new URL('./db/migrations', import.meta.url).pathname,
      disableMigrationsListValidation: true,
      tableName: 'knex_migrations',
    });
  }

  async destroy(): Promise<void> {
    if (this.db) await this.db.destroy();
  }
}


function maskConnection(value = ''): string {
  return value.replace(/:\/\/([^:@]+):([^@]+)@/, '://$1:***@');
}

export const databaseManager = new DatabaseManager();
