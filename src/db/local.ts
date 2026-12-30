import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema";
import { DROP_LEGACY_TABLES_STATEMENTS, SCHEMA_STATEMENTS } from "./schema-sql";

export type AppDb = LibSQLDatabase<typeof schema>;

export interface AtomicSqlStatement {
  sql: string;
  params?: Array<string | number | null>;
}

export type AtomicBatchResult = Array<{ rowsAffected: number }>;

let cachedClient: Client | null = null;
let cachedDb: AppDb | null = null;
let schemaReadyPromise: Promise<void> | null = null;
let writeLockChain: Promise<void> = Promise.resolve();

function withLocalWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = writeLockChain;
  let release!: () => void;
  writeLockChain = new Promise<void>((resolveLock) => {
    release = resolveLock;
  });
  return prev.then(fn).finally(() => release());
}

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
      await client.execute("PRAGMA journal_mode = WAL;");
      await client.execute("PRAGMA busy_timeout = 5000;");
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
      const cols = new Set(updatedInfo.rows.map((row) => String(row.name)));
      if (!cols.has("audit_queue_version")) {
        await client.execute("ALTER TABLE orders ADD COLUMN audit_queue_version TEXT;");
      }
      if (!cols.has("copies")) {
        await client.execute("ALTER TABLE orders ADD COLUMN copies INTEGER NOT NULL DEFAULT 1;");
      }
      if (!cols.has("print_mode")) {
        await client.execute("ALTER TABLE orders ADD COLUMN print_mode TEXT NOT NULL DEFAULT 'SINGLE_SIDED';");
      }
      if (!cols.has("payment_status")) {
        await client.execute("ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'UNPAID';");
      }
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  await schemaReadyPromise;
}

export async function runAtomic<T>(fn: (tx: AppDb) => Promise<T>): Promise<T> {
  return withLocalWriteLock(async () => {
    const database = await getDb();
    return database.transaction(async (tx) => fn(tx as unknown as AppDb));
  });
}

export async function executeAtomicBatch(
  statements: AtomicSqlStatement[],
): Promise<AtomicBatchResult> {
  if (statements.length === 0) return [];
  return withLocalWriteLock(async () => {
    const client = getClient();
    const tx = await client.transaction("write");
    try {
      const results: AtomicBatchResult = [];
      for (const stmt of statements) {
        const res = await tx.execute({
          sql: stmt.sql,
          args: stmt.params ?? [],
        });
        results.push({ rowsAffected: res.rowsAffected ?? 0 });
      }
      await tx.commit();
      return results;
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      throw err;
    } finally {
      tx.close();
    }
  });
}

export async function closeLocalClient(): Promise<void> {
  if (cachedClient) {
    cachedClient.close();
    cachedClient = null;
  }
  cachedDb = null;
  schemaReadyPromise = null;
  writeLockChain = Promise.resolve();
}

export async function getRuntimeEnv(key: string): Promise<string | undefined> {
  return process.env[key];
}
