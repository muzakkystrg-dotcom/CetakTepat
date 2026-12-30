import { getCloudflareContext } from "@opennextjs/cloudflare";
import { drizzle } from "drizzle-orm/d1";
import type { AppDb, AtomicBatchResult, AtomicSqlStatement } from "./local";
import * as schema from "./schema";
import { DROP_LEGACY_TABLES_STATEMENTS, SCHEMA_STATEMENTS } from "./schema-sql";

export type { AppDb, AtomicBatchResult, AtomicSqlStatement } from "./local";

interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
}

interface D1BatchItemResult {
  meta?: { changes?: number };
}

interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch(statements: D1PreparedStatementLike[]): Promise<D1BatchItemResult[]>;
}

interface CloudflareEnvLike {
  DB?: D1DatabaseLike;
  [key: string]: unknown;
}

let schemaReadyPromise: Promise<void> | null = null;

async function getCloudflareEnv(): Promise<CloudflareEnvLike> {
  const ctx = await getCloudflareContext({ async: true });
  return ctx.env as unknown as CloudflareEnvLike;
}

export async function getDb(): Promise<AppDb> {
  const env = await getCloudflareEnv();
  if (!env.DB) {
    throw new Error("Cloudflare D1 binding 'DB' tidak ditemukan pada wrangler.jsonc.");
  }
  return drizzle(env.DB as Parameters<typeof drizzle>[0], { schema }) as unknown as AppDb;
}

export async function ensureSchema(): Promise<void> {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      const env = await getCloudflareEnv();
      if (!env.DB) {
        throw new Error("Cloudflare D1 binding 'DB' tidak ditemukan pada wrangler.jsonc.");
      }
      const info = await env.DB.prepare("PRAGMA table_info(orders)").all<{ name?: string }>();
      const rows = info.results ?? [];
      const isLegacy = rows.length > 0 && !rows.some((r) => r.name === "workspace_id");
      if (isLegacy) {
        await env.DB.batch(
          DROP_LEGACY_TABLES_STATEMENTS.map((stmt) => env.DB!.prepare(stmt)),
        );
      }
      await env.DB.batch(SCHEMA_STATEMENTS.map((stmt) => env.DB!.prepare(stmt)));
      const updatedInfo = await env.DB.prepare("PRAGMA table_info(orders)").all<{
        name?: string;
      }>();
      const cols = new Set((updatedInfo.results ?? []).map((r) => String(r.name ?? "")));
      const alterStmts: string[] = [];
      if (!cols.has("audit_queue_version")) {
        alterStmts.push("ALTER TABLE orders ADD COLUMN audit_queue_version TEXT");
      }
      if (!cols.has("copies")) {
        alterStmts.push("ALTER TABLE orders ADD COLUMN copies INTEGER NOT NULL DEFAULT 1");
      }
      if (!cols.has("print_mode")) {
        alterStmts.push("ALTER TABLE orders ADD COLUMN print_mode TEXT NOT NULL DEFAULT 'SINGLE_SIDED'");
      }
      if (!cols.has("payment_status")) {
        alterStmts.push("ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'UNPAID'");
      }
      if (alterStmts.length > 0) {
        await env.DB.batch(alterStmts.map((stmt) => env.DB!.prepare(stmt)));
      }
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  await schemaReadyPromise;
}

export async function runAtomic<T>(fn: (tx: AppDb) => Promise<T>): Promise<T> {
  // D1 does not support interactive SQL transactions; use executeAtomicBatch for multi-write atomicity.
  return fn(await getDb());
}

export async function executeAtomicBatch(
  statements: AtomicSqlStatement[],
): Promise<AtomicBatchResult> {
  if (statements.length === 0) return [];
  const env = await getCloudflareEnv();
  if (!env.DB) {
    throw new Error("Cloudflare D1 binding 'DB' tidak ditemukan pada wrangler.jsonc.");
  }
  const results = await env.DB.batch(
    statements.map((s) => env.DB!.prepare(s.sql).bind(...(s.params ?? []))),
  );
  return results.map((res) => ({ rowsAffected: res.meta?.changes ?? 0 }));
}

export async function closeLocalClient(): Promise<void> {
  return;
}

export async function getRuntimeEnv(key: string): Promise<string | undefined> {
  if (typeof process !== "undefined" && process.env && process.env[key]) {
    return process.env[key];
  }
  const env = await getCloudflareEnv();
  const value = env[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
