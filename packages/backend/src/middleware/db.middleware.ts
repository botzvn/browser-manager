import { databaseManager } from "../database.js";

interface DatabaseResponse {
  json(payload: unknown): unknown;
  status(statusCode: number): DatabaseResponse;
}


export function requireDatabase(_request: unknown, response: DatabaseResponse, next: () => unknown): unknown {
  if (!databaseManager.db) {
    return response.status(503).json({
      error: "Database is not configured",
      database: databaseManager.publicSetup(),
    });
  }
  return next();
}
