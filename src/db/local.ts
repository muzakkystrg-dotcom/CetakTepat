import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema";
import { DROP_LEGACY_TABLES_STATEMENTS, SCHEMA_STATEMENTS } from "./schema-sql";

export type AppDb = LibSQLDatabase<typeof schema>;

let cachedClient: Client | null = null;
let cachedDb: AppDb | null = null;
let schemaReadyPromise: Promise<void> | null = null;

function getClient(): Client {
  if (!cachedClient) {
    const databaseUrl = process.env.DATABASE_URL || "file:./data/cetaktepat.db";
    if (databaseUrl.startsWith("file:")) {
      const filePath = databaseUrl.replace(/^file:/, "");
      if (filePath && filePath !== ":memory:") {
        mkdirSync(dirname(resolve(filePath)), { recursive: true });
      }
    }
    cachedClient = createClient({
      url: databaseUrl,
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
  }
  return cachedClient;
}

export async function getDb(): Promise<AppDb> {
  if (!cachedDb) {
    cachedDb = drizzle(getClient(), { schema });
  }
  return cachedDb;
}

export async function ensureSchema(): Promise<void> {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      const client = getClient();
      await client.execute("PRAGMA foreign_keys = ON;");
      const tableInfo = await client.execute("PRAGMA table_info(orders)");
      const isLegacy =
        tableInfo.rows.length > 0 &&
        !tableInfo.rows.some((row) => String(row.name) === "workspace_id");
      if (isLegacy) {
        await client.executeMultiple(DROP_LEGACY_TABLES_STATEMENTS.join(";\n") + ";");
      }
      await client.executeMultiple(SCHEMA_STATEMENTS.join(";\n") + ";");
      const updatedInfo = await client.execute("PRAGMA table_info(orders)");
      if (!updatedInfo.rows.some((row) => String(row.name) === "audit_queue_version")) {
        await client.execute("ALTER TABLE orders ADD COLUMN audit_queue_version TEXT;");
      }
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  await schemaReadyPromise;
}

export async function runAtomic<T>(fn: (tx: AppDb) => Promise<T>): Promise<T> {
  const database = await getDb();
  return database.transaction(async (tx) => fn(tx as unknown as AppDb));
}

export async function getRuntimeEnv(key: string): Promise<string | undefined> {
  return process.env[key];
}
