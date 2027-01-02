import assert from "node:assert/strict";
import { test } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
Object.assign(globalThis, { React });
import { AuditWorkspace } from "../../components/AuditWorkspace";
import type { AuditFormState } from "../../components/AuditWorkspace";
import { QueueBoard } from "../../components/QueueBoard";
import { hasSeedDemoActiveJob, isActiveMachineJob, isSeedDemoOrder, summarizeActiveQueue } from "../queue";
import { simulateMachineSchedule } from "./scheduler";
import type {
  BindingType,
  HitlDecisions,
  MachineJobRecord,
  OrderWithDetails,
  PdfInspectionResult,
} from "../types";

function job(overrides: Partial<MachineJobRecord> & { id: string; machineType: MachineJobRecord["machineType"] }): MachineJobRecord {
  return {
    orderId: "o1",
    orderCode: "CT-001",
    customerName: "Budi",
    pageRanges: "1-10",
    paperSize: "A4",
    estimatedMinutes: 5,
    startAt: "2027-01-01T02:00:00.000Z",
    endAt: "2027-01-01T02:05:00.000Z",
    status: "QUEUED",
    isDelayed: false,
    ...overrides,
  };
}

function makeInspection(pageCount: number, color: boolean): PdfInspectionResult {
  return {
    fileName: "uji.pdf",
    fileSizeBytes: 1000,
    pageCount,
    paperSizes: ["A4"],
    hasMixedPaperSizes: false,
    bwPages: color ? 0 : pageCount,
    accidentalColorPages: 0,
    fullColorPages: color ? pageCount : 0,
    marginRiskPages: [],
    inspectionMs: 10,
    pages: Array.from({ length: pageCount }, (_, i) => ({
      pageNumber: i + 1,
      paperSize: "A4" as const,
      widthMm: 210,
      heightMm: 297,
      colorType: (color ? "FULL_COLOR" : "BW") as "FULL_COLOR" | "BW",
      colorRatio: color ? 0.4 : 0,
      leftMarginMm: 20,
      marginRisk: false,
    })),
  };
}

const START = new Date("2027-01-01T02:00:00.000Z");

function makeOrder(id: string, color: boolean, now: Date, existing: OrderWithDetails[] = []): OrderWithDetails {
  const pageCount = color ? 96 : 40;
  const inspection = makeInspection(pageCount, color);
  const bindingType: BindingType = color ? "SOFT_COVER" : "NONE";
  const plan = simulateMachineSchedule({
    inspection,
    bindingType,
    isRush: false,
    now,
    existingJobs: existing.flatMap((o) => o.machineJobs),
    existingOrders: existing,
  });
  const customerName = color ? "Dina" : "Budi";
  const machineJobs: MachineJobRecord[] = plan.regularPlan.map((j) => ({
    ...j,
    id: `${id}-${j.machineType}`,
    orderId: id,
    orderCode: id,
    customerName,
    status: "QUEUED",
  }));
  return {
    id,
    orderCode: id,
    customerName,
    customerPhone: "",
    fileName: `${id}.pdf`,
    pageCount,
    bindingType,
    coverColor: color ? "BIRU" : "NONE",
    copies: 1,
    isRush: false,
    status: "APPROVED",
    deadlineAt: new Date(now.getTime() + 3_600_000).toISOString(),
    customerNote: "",
    quoteStandard: 0,
    quoteFinal: 0,
    savingsAmount: 0,
    riskSummaryJson: "[]",
    hitlDecisionsJson: null,
    hitlDecisions: null,
    auditQueueVersion: null,
    risks: [],
    waNotifications: [],
    machineJobs,
    pages: inspection.pages.map((p) => ({ ...p, id: p.pageNumber, orderId: id })),
    traces: [],
    createdAt: now.toISOString(),
  };
}

const noop = () => {};
const asyncNoop = async () => {};
const FORM: AuditFormState = {
  customerName: "",
  customerPhone: "",
  bindingType: "NONE",
  coverColor: "NONE",
  copies: 1,
  printMode: "SINGLE_SIDED",
  isRush: false,
  deadlineMinutesFromNow: 60,
  customerNote: "",
};
const DECISIONS: HitlDecisions = {
  convertAccidentalColorToBw: true,
  autoScaleNarrowMargin: true,
  splitPaperTrays: true,
  rushDecision: null,
};

function text(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function renderAudit(orders: OrderWithDetails[], serverTime?: string): string {
  const html = renderToStaticMarkup(
    createElement(AuditWorkspace, {
      activeOrder: null,
      activeInspection: null,
      activeMeta: null,
      inventory: [],
      machineJobs: orders.flatMap((o) => o.machineJobs),
      pricingRules: [],
      engineMode: "deterministic",
      serverTime,
      form: FORM,
      onFormChange: noop,
      decisions: DECISIONS,
      onDecisionsChange: noop,
      isInspecting: false,
      inspectProgress: null,
      isAuditing: false,
      isCommitting: false,
      activeScenarioId: null,
      loadingScenarioId: null,
      queueConflictMessage: null,
      isTraceDrawerOpen: false,
      onTraceDrawerOpenChange: noop,
      onRunScenario: noop,
      onUploadPdf: noop,
      onRunAudit: noop,
      onNewOrder: noop,
      onReviseOrder: noop,
      onApprove: noop,
      onHold: noop,
      onCancelOrder: noop,
      onUpdatePaymentStatus: asyncNoop,
      onPrintReceipt: noop,
      onOpenPagePreview: noop,
      onOpenWa: noop,
      onJumpToQueue: noop,
      onJumpToInventory: noop,
    }),
  );
  return text(html);
}

function renderBoard(orders: OrderWithDetails[], serverTime: string): string {
  const html = renderToStaticMarkup(
    createElement(QueueBoard, {
      orders,
      machineJobs: orders.flatMap((o) => o.machineJobs),
      serverTime,
      onSelectOrder: noop,
      onUpdateJobStatus: asyncNoop,
      onOpenAudit: noop,
    }),
  );
  return text(html);
}

test("isActiveMachineJob only accepts QUEUED and IN_PROGRESS", () => {
  assert.equal(isActiveMachineJob({ status: "QUEUED" }), true);
  assert.equal(isActiveMachineJob({ status: "IN_PROGRESS" }), true);
  assert.equal(isActiveMachineJob({ status: "COMPLETED" }), false);
  assert.equal(isActiveMachineJob({ status: "CANCELLED" }), false);
});

test("summarizeActiveQueue ignores completed/inactive jobs for counts and ETA", () => {
  const completed = job({
    id: "j1",
    machineType: "BW_PRINTER",
    status: "COMPLETED",
    startAt: "2027-01-01T02:00:00.000Z",
    endAt: "2027-01-01T02:10:00.000Z",
    estimatedMinutes: 10,
  });
  const cancelled = job({
    id: "j2",
    machineType: "BINDING_STATION",
    status: "CANCELLED",
    estimatedMinutes: 12,
  });
  const summary = summarizeActiveQueue([completed, cancelled], "2027-01-01T02:10:00.000Z");
  assert.deepEqual(summary, {
    total: 0,
    bwCount: 0,
    colorCount: 0,
    bindingCount: 0,
    etaMinutes: 0,
  });
});

test("summarizeActiveQueue uses latest active end minus server time, respecting parallel machines", () => {
  const jobs = [
    job({
      id: "bind",
      machineType: "BINDING_STATION",
      status: "IN_PROGRESS",
      startAt: "2027-01-01T02:12:00.000Z",
      endAt: "2027-01-01T02:24:00.000Z",
      estimatedMinutes: 12,
    }),
    job({
      id: "bw",
      machineType: "BW_PRINTER",
      status: "QUEUED",
      startAt: "2027-01-01T02:12:00.000Z",
      endAt: "2027-01-01T02:13:00.000Z",
      estimatedMinutes: 1,
    }),
  ];
  const summary = summarizeActiveQueue(jobs, "2027-01-01T02:12:00.000Z");
  assert.equal(summary.total, 2);
  assert.equal(summary.bwCount, 1);
  assert.equal(summary.colorCount, 0);
  assert.equal(summary.bindingCount, 1);
  assert.equal(summary.etaMinutes, 12);
});

test("summarizeActiveQueue supports partial elapsed time midway through a job", () => {
  const jobs = [
    job({
      id: "print",
      machineType: "COLOR_PRINTER",
      status: "IN_PROGRESS",
      startAt: "2027-01-01T02:00:00.000Z",
      endAt: "2027-01-01T02:12:00.000Z",
      estimatedMinutes: 12,
    }),
    job({
      id: "bind",
      machineType: "BINDING_STATION",
      status: "QUEUED",
      startAt: "2027-01-01T02:12:00.000Z",
      endAt: "2027-01-01T02:24:00.000Z",
      estimatedMinutes: 12,
    }),
  ];
  assert.equal(summarizeActiveQueue(jobs, "2027-01-01T02:06:00.000Z").etaMinutes, 18);
  assert.equal(summarizeActiveQueue(jobs, "2027-01-01T02:23:30.000Z").etaMinutes, 1);
});

test("summarizeActiveQueue falls back to earliest active start when server time is missing", () => {
  const order = makeOrder("CT-101", true, START);
  const summary = summarizeActiveQueue(order.machineJobs, undefined);
  assert.equal(summary.total, 2);
  assert.equal(summary.colorCount, 1);
  assert.equal(summary.bindingCount, 1);
  assert.equal(summary.etaMinutes, 24);
});

test("summarizeActiveQueue serializes color print then binding over the real schedule span", () => {
  const order = makeOrder("CT-101", true, START);
  const summary = summarizeActiveQueue(order.machineJobs, START.toISOString());
  assert.equal(summary.etaMinutes, 24);
});

test("summarizeActiveQueue returns 12 minutes for binding plus a parallel 1-minute BW job", () => {
  const a = makeOrder("CT-101", true, START);
  const [printer, bind] = a.machineJobs;
  printer.status = "COMPLETED";
  bind.status = "IN_PROGRESS";
  const now = new Date(bind.startAt);
  const b = makeOrder("CT-102", false, now, [a]);
  const summary = summarizeActiveQueue([...a.machineJobs, ...b.machineJobs], now.toISOString());
  assert.equal(summary.total, 2);
  assert.equal(summary.bwCount, 1);
  assert.equal(summary.bindingCount, 1);
  assert.equal(summary.etaMinutes, 12);
});

test("summarizeActiveQueue handles stale, invalid, and NaN-ish jobs without NaN or false empty", () => {
  const staleJobs = [
    job({
      id: "stale",
      machineType: "BW_PRINTER",
      status: "IN_PROGRESS",
      startAt: "2027-01-01T01:00:00.000Z",
      endAt: "2027-01-01T01:05:00.000Z",
      estimatedMinutes: 4,
    }),
  ];
  const stale = summarizeActiveQueue(staleJobs, "2027-01-01T03:00:00.000Z");
  assert.equal(stale.total, 1);
  assert.equal(stale.etaMinutes, 4);

  const invalidJobs = [
    job({
      id: "bad",
      machineType: "COLOR_PRINTER",
      status: "QUEUED",
      startAt: "not-a-date",
      endAt: "also-bad",
      estimatedMinutes: Number.NaN,
    }),
  ];
  const invalid = summarizeActiveQueue(invalidJobs, "also-bad");
  assert.equal(invalid.total, 1);
  assert.ok(Number.isFinite(invalid.etaMinutes));
  assert.ok(invalid.etaMinutes >= 1);
});

test("isSeedDemoOrder and hasSeedDemoActiveJob match only seeded orders", () => {
  assert.equal(isSeedDemoOrder({ id: "ord-ct-012", orderCode: "#CT-012" }), true);
  assert.equal(isSeedDemoOrder({ id: "demo:ord-ct-013", orderCode: "#CT-013" }), true);
  assert.equal(isSeedDemoOrder({ id: "tenant-ord-ct-014", orderCode: "#CT-999" }), true);
  assert.equal(isSeedDemoOrder({ id: "custom-1", orderCode: "#CT-014" }), true);
  assert.equal(isSeedDemoOrder({ id: "ord-ct-015", orderCode: "#CT-015" }), false);
  assert.equal(isSeedDemoOrder({ id: "ord-ct-001", orderCode: "#CT-001" }), false);

  const seedActive = job({ id: "j-seed", orderId: "ord-ct-012", orderCode: "#CT-012", machineType: "BW_PRINTER", status: "QUEUED" });
  const seedDone = job({ id: "j-seed-done", orderId: "ord-ct-013", orderCode: "#CT-013", machineType: "COLOR_PRINTER", status: "COMPLETED" });
  const realActive = job({ id: "j-real", orderId: "ord-ct-015", orderCode: "#CT-015", machineType: "BW_PRINTER", status: "IN_PROGRESS" });

  assert.equal(hasSeedDemoActiveJob([seedActive]), true);
  assert.equal(hasSeedDemoActiveJob([seedDone]), false);
  assert.equal(hasSeedDemoActiveJob([realActive]), false);
  assert.equal(hasSeedDemoActiveJob([seedDone, realActive]), false);
});

test("completed BW job renders zero active counts and keeps compact Step 1 queue signal", () => {
  const order = makeOrder("CT-101", false, START);
  const onlyJob = order.machineJobs[0];
  onlyJob.status = "COMPLETED";
  const now = new Date(onlyJob.endAt);
  const board = renderBoard([order], now.toISOString());
  const audit = renderAudit([order], now.toISOString());
  assert.ok(board.includes("BW: 0"), board.slice(0, 500));
  assert.ok(board.includes("Printer BW Cepat 40 hal/mnt 0 job"), board.slice(0, 500));
  assert.ok(board.includes("Selesai"));
  assert.ok(audit.includes("Antrean mesin: Kosong"), audit.slice(0, 600));
  assert.ok(audit.includes("Lihat antrean"), audit.slice(0, 600));
  assert.ok(!audit.includes("BW 0 Warna 0 Jilid 0"), "permanent BW/Warna/Jilid counters removed from Step 1");
});

test("audit banner renders real scheduled ETA without permanent BW/Warna/Jilid counters", () => {
  const order = makeOrder("CT-101", true, START);
  const audit = renderAudit([order], START.toISOString());
  assert.ok(audit.includes("Antrean mesin: ~24 menit"), audit.slice(0, 600));
  assert.ok(audit.includes("Lihat antrean"), audit.slice(0, 600));
  assert.ok(!audit.includes("Warna 1 Jilid 1"), "permanent station counters removed from Step 1");
});

test("Step 1 empty state shows Data demo badge on queue signal only when a seeded demo job is active", () => {
  const seedOrder = makeOrder("ord-ct-012", false, START);
  seedOrder.orderCode = "#CT-012";
  seedOrder.machineJobs = seedOrder.machineJobs.map((j) => ({ ...j, orderId: "ord-ct-012", orderCode: "#CT-012" }));
  const withSeed = renderAudit([seedOrder], START.toISOString());
  assert.ok(withSeed.includes("Mulai audit PDF pelanggan"));
  assert.ok(withSeed.includes("Yang dilakukan agen"));
  assert.ok(!withSeed.includes("Pengaturan cetak"), "4A empty state hides Pengaturan cetak until file selected");
  assert.equal((withSeed.match(/Data demo/g) ?? []).length, 2, "Data demo on sample chips + active seeded queue");

  const realOrder = makeOrder("ord-ct-020", false, START);
  realOrder.orderCode = "#CT-020";
  realOrder.machineJobs = realOrder.machineJobs.map((j) => ({ ...j, orderId: "ord-ct-020", orderCode: "#CT-020" }));
  const withoutSeed = renderAudit([realOrder], START.toISOString());
  assert.equal((withoutSeed.match(/Data demo/g) ?? []).length, 1, "Data demo only on sample chips when queue has no seeded order");
});
