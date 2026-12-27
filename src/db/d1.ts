import { getCloudflareContext } from "@opennextjs/cloudflare";
import { drizzle } from "drizzle-orm/d1";
import type { AppDb } from "./local";
import * as schema from "./schema";
import { DROP_LEGACY_TABLES_STATEMENTS, SCHEMA_STATEMENTS } from "./schema-sql";

export type { AppDb } from "./local";

interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
}

interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch(statements: D1PreparedStatementLike[]): Promise<unknown[]>;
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
      if (!(updatedInfo.results ?? []).some((r) => r.name === "audit_queue_version")) {
        await env.DB.batch([
          env.DB.prepare("ALTER TABLE orders ADD COLUMN audit_queue_version TEXT"),
        ]);
      }
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  await schemaReadyPromise;
}

export async function runAtomic<T>(fn: (tx: AppDb) => Promise<T>): Promise<T> {
  // D1 does not support interactive SQL transactions; run statements directly on the isolate binding.
  return fn(await getDb());
}

export async function getRuntimeEnv(key: string): Promise<string | undefined> {
  if (typeof process !== "undefined" && process.env && process.env[key]) {
    return process.env[key];
  }
  const env = await getCloudflareEnv();
  const value = env[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
