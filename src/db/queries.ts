import { asc, desc, eq, max } from "drizzle-orm";
import { DEFAULT_PRICING } from "../lib/constants";
import { DEFAULT_WORKSPACE_ID } from "../lib/workspace";
import { ensureSchema, executeAtomicBatch, getDb, getRuntimeEnv } from "./index";
import {
  agentTraces,
  inventoryItems,
  machineJobs,
  orderPages,
  orders,
  pricingRules,
  waNotifications,
  workspaceRevisions,
} from "./schema";
import { seedWorkspaceIfEmpty } from "./seed";
import type {
  AgentTraceRecord,
  BindingType,
  ColorType,
  CoverColor,
  DashboardState,
  HitlDecisions,
  InventoryItemRecord,
  MachineJobRecord,
  MachineType,
  OrderPageRecord,
  OrderStatus,
  OrderWithDetails,
  PaperSize,
  PaymentStatus,
  PricingRuleRecord,
  PrintMode,
  RiskItem,
  TracePhase,
  WaNotificationRecord,
} from "../lib/types";

function parseJsonSafe<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function hashQueueState(
  jobs: Array<{
    id: string;
    orderId: string;
    machineType: string;
    startAt: string;
    endAt: string;
    status: string;
    isDelayed: boolean;
  }>,
  inventory: Array<{ sku: string; stockQty: number }>,
  pricing: Array<{ ruleKey: string; unitPrice: number }>,
  revision: number = 1,
): string {
  const canonical = JSON.stringify({
    r: revision,
    j: [...jobs]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((j) => [j.id, j.orderId, j.machineType, j.startAt, j.endAt, j.status, j.isDelayed ? 1 : 0]),
    i: [...inventory]
      .sort((a, b) => a.sku.localeCompare(b.sku))
      .map((i) => [i.sku, i.stockQty]),
    p: [...pricing]
      .sort((a, b) => a.ruleKey.localeCompare(b.ruleKey))
      .map((p) => [p.ruleKey, p.unitPrice]),
  });

  // Dual 32-bit FNV-1a hashes keep queueVersion deterministic across Node and Workers with zero crypto overhead.
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let idx = 0; idx < canonical.length; idx++) {
    const code = canonical.charCodeAt(idx);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + idx;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const part2 = (h2 >>> 0).toString(16).padStart(4, "0").slice(0, 4);
  return `qv-r${revision}-${part1}${part2}`;
}

export async function getCurrentRevision(
  workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<number> {
  await ensureSchema();
  const db = await getDb();
  const rows = await db
    .select({ maxRev: max(workspaceRevisions.revision) })
    .from(workspaceRevisions)
    .where(eq(workspaceRevisions.workspaceId, workspaceId));
  const value = rows[0]?.maxRev;
  return typeof value === "number" && value >= 1 ? value : 1;
}

export async function ensureWorkspaceSeeded(
  workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<void> {
  await ensureSchema();
  const db = await getDb();
  const existing = await db
    .select({ id: pricingRules.id, ruleKey: pricingRules.ruleKey })
    .from(pricingRules)
    .where(eq(pricingRules.workspaceId, workspaceId));
  if (existing.length === 0) {
    await seedWorkspaceIfEmpty(workspaceId);
    return;
  }
  const existingKeys = new Set(existing.map((r) => r.ruleKey));
  const pfx = workspaceId === DEFAULT_WORKSPACE_ID ? "" : `${workspaceId}__`;
  const missing: Array<{ id: string; key: string; label: string; price: number }> = [];
  if (!existingKeys.has("BINDING_STEPLES")) {
    missing.push({
      id: `${pfx}pr-bind-steples`,
      key: "BINDING_STEPLES",
      label: "Steples Pinggir",
      price: DEFAULT_PRICING.BINDING_STEPLES,
    });
  }
  if (!existingKeys.has("BINDING_SPIRAL")) {
    missing.push({
      id: `${pfx}pr-bind-spiral`,
      key: "BINDING_SPIRAL",
      label: "Spiral Kawat",
      price: DEFAULT_PRICING.BINDING_SPIRAL,
    });
  }
  if (missing.length > 0) {
    await executeAtomicBatch(
      missing.map((m) => ({
        sql: `INSERT OR IGNORE INTO pricing_rules (id, workspace_id, rule_key, label, unit_price) VALUES (?, ?, ?, ?, ?)`,
        params: [m.id, workspaceId, m.key, m.label, m.price],
      })),
    );
  }
}

export async function computeQueueVersion(
  workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<string> {
  await ensureWorkspaceSeeded(workspaceId);
  const db = await getDb();
  const [jobRows, invRows, priceRows, revision] = await Promise.all([
    db
      .select()
      .from(machineJobs)
      .where(eq(machineJobs.workspaceId, workspaceId))
      .orderBy(asc(machineJobs.startAt)),
    db
      .select()
      .from(inventoryItems)
      .where(eq(inventoryItems.workspaceId, workspaceId))
      .orderBy(asc(inventoryItems.sku)),
    db
      .select()
      .from(pricingRules)
      .where(eq(pricingRules.workspaceId, workspaceId))
      .orderBy(asc(pricingRules.ruleKey)),
    getCurrentRevision(workspaceId),
  ]);
  return hashQueueState(jobRows, invRows, priceRows, revision);
}

async function fetchCoreRows(workspaceId: string) {
  const db = await getDb();
  return Promise.all([
    db
      .select()
      .from(orders)
      .where(eq(orders.workspaceId, workspaceId))
      .orderBy(desc(orders.createdAt)),
    db
      .select()
      .from(orderPages)
      .where(eq(orderPages.workspaceId, workspaceId))
      .orderBy(asc(orderPages.pageNumber)),
    db
      .select()
      .from(machineJobs)
      .where(eq(machineJobs.workspaceId, workspaceId))
      .orderBy(asc(machineJobs.startAt)),
    db
      .select()
      .from(inventoryItems)
      .where(eq(inventoryItems.workspaceId, workspaceId))
      .orderBy(asc(inventoryItems.sku)),
    db
      .select()
      .from(pricingRules)
      .where(eq(pricingRules.workspaceId, workspaceId))
      .orderBy(asc(pricingRules.ruleKey)),
    db
      .select()
      .from(agentTraces)
      .where(eq(agentTraces.workspaceId, workspaceId))
      .orderBy(asc(agentTraces.stepIndex)),
    db
      .select()
      .from(waNotifications)
      .where(eq(waNotifications.workspaceId, workspaceId))
      .orderBy(desc(waNotifications.sentAt)),
    getCurrentRevision(workspaceId),
  ]);
}

export async function getDashboardState(
  workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<DashboardState> {
  await ensureWorkspaceSeeded(workspaceId);

  const [
    orderRows,
    pageRows,
    jobRows,
    invRows,
    priceRows,
    traceRows,
    waRows,
    revision,
  ] = await fetchCoreRows(workspaceId);

  const orderMetaById = new Map<string, { orderCode: string; customerName: string }>();
  for (const row of orderRows) {
    orderMetaById.set(row.id, {
      orderCode: row.orderCode,
      customerName: row.customerName,
    });
  }

  const pagesByOrder = new Map<string, OrderPageRecord[]>();
  for (const p of pageRows) {
    const list = pagesByOrder.get(p.orderId) ?? [];
    list.push({
      ...p,
      paperSize: p.paperSize as PaperSize,
      colorType: p.colorType as ColorType,
    });
    pagesByOrder.set(p.orderId, list);
  }

  const mappedJobs: MachineJobRecord[] = jobRows.map((j) => {
    const meta = orderMetaById.get(j.orderId);
    return {
      ...j,
      orderCode: meta?.orderCode,
      customerName: meta?.customerName,
      machineType: j.machineType as MachineType,
    };
  });

  const jobsByOrder = new Map<string, MachineJobRecord[]>();
  for (const j of mappedJobs) {
    const list = jobsByOrder.get(j.orderId) ?? [];
    list.push(j);
    jobsByOrder.set(j.orderId, list);
  }

  const tracesByOrder = new Map<string, AgentTraceRecord[]>();
  for (const t of traceRows) {
    const list = tracesByOrder.get(t.orderId) ?? [];
    list.push({
      ...t,
      phase: t.phase as TracePhase,
    });
    tracesByOrder.set(t.orderId, list);
  }

  const mappedWa: WaNotificationRecord[] = waRows.map((w) => ({
    ...w,
    orderCode: orderMetaById.get(w.orderId)?.orderCode,
  }));

  const waByOrder = new Map<string, WaNotificationRecord[]>();
  for (const w of mappedWa) {
    const list = waByOrder.get(w.orderId) ?? [];
    list.push(w);
    waByOrder.set(w.orderId, list);
  }

  const mappedOrders: OrderWithDetails[] = orderRows.map((o) => ({
    ...o,
    bindingType: o.bindingType as BindingType,
    coverColor: o.coverColor as CoverColor,
    copies: o.copies ?? 1,
    printMode: (o.printMode as PrintMode) ?? "SINGLE_SIDED",
    paymentStatus: (o.paymentStatus as PaymentStatus) ?? "UNPAID",
    status: o.status as OrderStatus,
    pages: pagesByOrder.get(o.id) ?? [],
    machineJobs: jobsByOrder.get(o.id) ?? [],
    traces: tracesByOrder.get(o.id) ?? [],
    waNotifications: waByOrder.get(o.id) ?? [],
    risks: parseJsonSafe<RiskItem[]>(o.riskSummaryJson, []),
    hitlDecisions: parseJsonSafe<HitlDecisions | null>(o.hitlDecisionsJson, null),
    auditQueueVersion: o.auditQueueVersion ?? null,
  }));

  const mappedInventory: InventoryItemRecord[] = invRows.map((i) => ({
    ...i,
    category: i.category as "PAPER" | "COVER",
  }));

  const mappedPricing: PricingRuleRecord[] = priceRows;
  const geminiKey = await getRuntimeEnv("GEMINI_API_KEY");
  const queueVersion = hashQueueState(jobRows, invRows, priceRows, revision);

  return {
    orders: mappedOrders,
    machineJobs: mappedJobs,
    inventory: mappedInventory,
    pricingRules: mappedPricing,
    waNotifications: mappedWa,
    engineMode: geminiKey ? "gemini" : "deterministic",
    queueVersion,
    serverTime: new Date().toISOString(),
  };
}
