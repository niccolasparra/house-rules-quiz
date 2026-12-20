import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { env } from "@/lib/env";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema>;

export const MIGRATIONS_FOLDER = resolve(process.cwd(), "drizzle");

/** Open a database. ":memory:" for tests. */
export function createDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(resolve(path)), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  return drizzle(sqlite, { schema });
}

/** In-memory database with every migration applied. */
export function createTestDb(): Db {
  const db = createDb(":memory:");
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return db;
}

// One connection per server process (survives Next dev hot reloads).
const globalForDb = globalThis as unknown as { __briefedDb?: Db };

export function getDb(): Db {
  globalForDb.__briefedDb ??= createDb(env().DATABASE_PATH);
  return globalForDb.__briefedDb;
}
