import type { Knex } from "knex";

export type DatabaseClient = "postgres" | "sqlite";
export type DatabaseSetupSource = "env" | "file";

export interface PostgresDatabaseSetup {
  client: "postgres";
  connection: string;
  source: DatabaseSetupSource;
  version: number;
}

export interface SqliteDatabaseSetup {
  client: "sqlite";
  filename: string;
  source: DatabaseSetupSource;
  version: number;
}

export type DatabaseSetup = PostgresDatabaseSetup | SqliteDatabaseSetup;

export interface DatabaseSetupInput {
  [key: string]: unknown;
  client?: "auto" | DatabaseClient;
  connection?: string;
  filename?: string;
  version?: number;
}

export interface DatabasePublicSetup {
  client?: "auto" | DatabaseClient;
  configured: boolean;
  connection?: string;
  description?: string;
  filename?: string;
  options?: Array<"auto" | DatabaseClient>;
  recommended?: {
    client: "auto";
    description: string;
    label: string;
    sqliteFile: string;
  };
  required?: boolean;
  source?: DatabaseSetupSource;
}

export interface DatabaseManagerLike {
  db: Knex | null;
  destroy(): Promise<void>;
  init(): Promise<DatabaseManagerLike>;
  migrate(): Promise<void>;
  publicSetup(): DatabasePublicSetup;
}
