import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { DEFAULT_PRICING, PIPELINE_STEPS } from "../constants";
import type {
  InventoryItemRecord,
  MachineJobRecord,
  PageInspection,
  PdfInspectionResult,
  PricingRuleRecord,
} from "../types";
import { stripMarkdown } from "./gemini";
import {
  calculatePrintQuote,
  checkConsumableStock,
  compressPageRanges,
  detectPrintRisks,
  formatHumanDecisionSummary,
  inspectPdfDocumentTool,
  parseCustomerNote,
  sanitizeHitlDecisions,
  simulateMachineSchedule,
  stripThumbnails,
} from "./tools";

function makePage(overrides: Partial<PageInspection> & { pageNumber: number }): PageInspection {
  return {
    paperSize: "A4",
    widthMm: 210,
    heightMm: 297,
    colorType: "BW",
    colorRatio: 0,
    leftMarginMm: 22,
    marginRisk: false,
    ...overrides,
  };
}

function makeInspection(pages: PageInspection[], fileName = "uji.pdf"): PdfInspectionResult {
  const paperSizes = Array.from(new Set(pages.map((p) => p.paperSize)));
  return {
    fileName,
    fileSizeBytes: 12345,
    pageCount: pages.length,
    paperSizes,
    hasMixedPaperSizes: paperSizes.length > 1,
    bwPages: pages.filter((p) => p.colorType === "BW").length,
    accidentalColorPages: pages.filter((p) => p.colorType === "ACCIDENTAL_COLOR").length,
    fullColorPages: pages.filter((p) => p.colorType === "FULL_COLOR").length,
    marginRiskPages: pages.filter((p) => p.marginRisk).map((p) => p.pageNumber),
    pages,
    inspectionMs: 42,
  };
}

const PRICING_RULES: PricingRuleRecord[] = [
  { id: "1", ruleKey: "BW_A4", label: "BW A4", unitPrice: DEFAULT_PRICING.BW_A4 },
  { id: "2", ruleKey: "BW_F4", label: "BW F4", unitPrice: DEFAULT_PRICING.BW_F4 },
  { id: "3", ruleKey: "COLOR_A4", label: "Warna A4", unitPrice: DEFAULT_PRICING.COLOR_A4 },
  { id: "4", ruleKey: "COLOR_F4", label: "Warna F4", unitPrice: DEFAULT_PRICING.COLOR_F4 },
  { id: "5", ruleKey: "BINDING_LAKBAN", label: "Lakban", unitPrice: DEFAULT_PRICING.BINDING_LAKBAN },
  { id: "6", ruleKey: "BINDING_SOFT_COVER", label: "Soft", unitPrice: DEFAULT_PRICING.BINDING_SOFT_COVER },
  { id: "7", ruleKey: "BINDING_HARD_COVER", label: "Hard", unitPrice: DEFAULT_PRICING.BINDING_HARD_COVER },
  { id: "8", ruleKey: "RUSH_FEE", label: "Kilat", unitPrice: DEFAULT_PRICING.RUSH_FEE },
];

const INVENTORY: InventoryItemRecord[] = [
  { id: "i1", sku: "KERTAS_A4", name: "Kertas A4", category: "PAPER", stockQty: 500, unit: "lbr", lowStockThreshold: 100 },
  { id: "i2", sku: "KERTAS_F4", name: "Kertas F4", category: "PAPER", stockQty: 10, unit: "lbr", lowStockThreshold: 50 },
  { id: "i3", sku: "COVER_BIRU", name: "Cover Biru", category: "COVER", stockQty: 15, unit: "pcs", lowStockThreshold: 5 },
  { id: "i4", sku: "COVER_MERAH", name: "Cover Merah", category: "COVER", stockQty: 0, unit: "pcs", lowStockThreshold: 5 },
];

test("compressPageRanges compacts sequential and single pages", () => {
  assert.equal(compressPageRanges([]), "");
  assert.equal(compressPageRanges([5]), "5");
  assert.equal(compressPageRanges([1, 2, 3, 5, 8, 9, 10, 10, 4]), "1-5, 8-10");
});

test("stripThumbnails removes base64 thumbnailDataUrl fields", () => {
  const ins = makeInspection([
    makePage({ pageNumber: 1, thumbnailDataUrl: "data:image/png;base64,AAAA" }),
  ]);
  const stripped = stripThumbnails(ins);
  assert.equal(stripped.pages[0].thumbnailDataUrl, undefined);
  assert.equal(ins.pages[0].thumbnailDataUrl, "data:image/png;base64,AAAA");
});

test("parseCustomerNote extracts Indonesian binding, color, rush, deadline, and eco hints", () => {
  const fallback = {
    bindingType: "NONE" as const,
    coverColor: "NONE" as const,
    isRush: false,
    deadlineMinutesFromNow: 90,
  };

  const s1 = parseCustomerNote(
    "Tolong print skripsi jilid soft cover biru. Kalau ada link biru saja, konversi ke BW biar hemat ya.",
    fallback,
  );
  assert.equal(s1.bindingType, "SOFT_COVER");
  assert.equal(s1.coverColor, "BIRU");
  assert.equal(s1.isRush, false);
  assert.equal(s1.preferEcoBw, true);

  const s2 = parseCustomerNote(
    "Bang tolong kilat, sidang 35 menit lagi! Jilid hard cover merah.",
    fallback,
  );
  assert.equal(s2.bindingType, "HARD_COVER");
  assert.equal(s2.coverColor, "MERAH");
  assert.equal(s2.isRush, true);
  assert.equal(s2.deadlineMinutesFromNow, 35);

  const s3 = parseCustomerNote("Jilid lakban hitam biasa", fallback);
  assert.equal(s3.bindingType, "LAKBAN");
  assert.equal(s3.coverColor, "NONE");
  assert.equal(s3.isRush, false);
});

test("inspectPdfDocumentTool derives authoritative counts from page records", () => {
  const pages = [
    makePage({ pageNumber: 1, leftMarginMm: 9.2, marginRisk: true }),
    makePage({ pageNumber: 2, colorType: "ACCIDENTAL_COLOR", colorRatio: 0.01 }),
    makePage({ pageNumber: 3, paperSize: "F4", widthMm: 215, heightMm: 330, colorType: "FULL_COLOR", colorRatio: 0.2 }),
  ];
  const tampered = { ...makeInspection(pages), bwPages: 99, pageCount: 99 };
  const metrics = inspectPdfDocumentTool(tampered);

  assert.equal(metrics.pageCount, 3);
  assert.equal(metrics.bwPages, 1);
  assert.equal(metrics.accidentalColorPages, 1);
  assert.equal(metrics.fullColorPages, 1);
  assert.equal(metrics.a4Pages, 2);
  assert.equal(metrics.f4Pages, 1);
  assert.equal(metrics.hasMixedPaperSizes, true);
  assert.deepEqual(metrics.marginRiskPages, [1]);
  assert.equal(metrics.minMarginMm, 9.2);
});

test("calculatePrintQuote handles A4/F4 rates, eco savings, binding, and rush fee", () => {
  const pages = [
    ...Array.from({ length: 10 }, (_, i) => makePage({ pageNumber: i + 1, colorType: "BW" })),
    ...Array.from({ length: 4 }, (_, i) => makePage({ pageNumber: i + 11, colorType: "ACCIDENTAL_COLOR" })),
    makePage({ pageNumber: 15, colorType: "FULL_COLOR" }),
    makePage({ pageNumber: 16, paperSize: "F4", colorType: "BW" }),
    makePage({ pageNumber: 17, paperSize: "F4", colorType: "ACCIDENTAL_COLOR" }),
    makePage({ pageNumber: 18, paperSize: "F4", colorType: "FULL_COLOR" }),
  ];
  const inspection = makeInspection(pages);

  const quote = calculatePrintQuote(inspection, PRICING_RULES, "SOFT_COVER", true, true);
  // Standard: 10*300 + (1+4)*1500 + 1*350 + (1+1)*1750 + 12000 + 5000 = 31350
  assert.equal(quote.standardTotal, 31350);
  // Eco: 14*300 + 1*1500 + 2*350 + 1*1750 + 12000 + 5000 = 25150
  assert.equal(quote.ecoTotal, 25150);
  assert.equal(quote.savingsAmount, 6200);
  assert.equal(quote.bindingFee, 12000);
  assert.equal(quote.rushFee, 5000);
  assert.equal(quote.accidentalColorCount, 5);
  assert.equal(quote.bwCount, 16);
  assert.equal(quote.colorCount, 2);
});

test("checkConsumableStock flags sufficient, low-stock warning, and insufficient items", () => {
  const mixed = makeInspection([
    ...Array.from({ length: 14 }, (_, i) => makePage({ pageNumber: i + 1, paperSize: "A4" })),
    ...Array.from({ length: 4 }, (_, i) => makePage({ pageNumber: i + 15, paperSize: "F4" })),
  ]);

  const okAndLow = checkConsumableStock(mixed, "SOFT_COVER", "BIRU", INVENTORY);
  const a4 = okAndLow.find((x) => x.sku === "KERTAS_A4")!;
  const f4 = okAndLow.find((x) => x.sku === "KERTAS_F4")!;
  const covBiru = okAndLow.find((x) => x.sku === "COVER_BIRU")!;
  assert.equal(a4.sufficient, true);
  assert.equal(a4.lowStockAfter, false);
  assert.equal(f4.sufficient, true);
  assert.equal(f4.lowStockAfter, true);
  assert.equal(covBiru.required, 1);
  assert.equal(covBiru.sufficient, true);

  const out = checkConsumableStock(mixed, "HARD_COVER", "MERAH", INVENTORY);
  const covMerah = out.find((x) => x.sku === "COVER_MERAH")!;
  assert.equal(covMerah.sufficient, false);

  const noCover = checkConsumableStock(mixed, "LAKBAN", "BIRU", INVENTORY);
  assert.equal(noCover.some((x) => x.sku.startsWith("COVER_")), false);
});

test("detectPrintRisks covers all coded severities and ALL_CLEAR", () => {
  const clean = makeInspection([makePage({ pageNumber: 1 })]);
  const cleanRisks = detectPrintRisks(clean, "SOFT_COVER", [
    { sku: "KERTAS_A4", name: "Kertas A4", required: 1, available: 500, unit: "lbr", sufficient: true, lowStockAfter: false },
  ]);
  assert.deepEqual(cleanRisks.map((r) => r.code), ["ALL_CLEAR"]);

  const marginPages = [makePage({ pageNumber: 5, leftMarginMm: 9.2, marginRisk: true })];
  const marginNone = detectPrintRisks(makeInspection(marginPages), "NONE", []);
  assert.equal(marginNone.some((r) => r.code === "NARROW_LEFT_MARGIN"), false);

  const mixedRiskDoc = makeInspection([
    makePage({ pageNumber: 1, paperSize: "A4", leftMarginMm: 9.2, marginRisk: true }),
    makePage({ pageNumber: 2, paperSize: "F4", colorType: "ACCIDENTAL_COLOR", colorRatio: 0.01 }),
    makePage({ pageNumber: 3, paperSize: "A4", colorType: "FULL_COLOR", colorRatio: 0.15 }),
  ]);
  const risks = detectPrintRisks(
    mixedRiskDoc,
    "SOFT_COVER",
    [
      { sku: "KERTAS_F4", name: "Kertas F4", required: 1, available: 10, unit: "lbr", sufficient: true, lowStockAfter: true },
      { sku: "COVER_MERAH", name: "Cover Merah", required: 1, available: 0, unit: "pcs", sufficient: false, lowStockAfter: true },
    ],
    {
      regularPlan: [],
      impactedOrders: [
        {
          orderId: "ord-ct-014",
          orderCode: "#CT-014",
          customerName: "Budi Santoso",
          deadlineAt: "2026-12-27T10:38:00.000Z",
          oldEndAt: "2026-12-27T10:29:00.000Z",
          newEndAt: "2026-12-27T10:55:00.000Z",
          delayMinutes: 17,
        },
      ],
      hasConflict: true,
      estimatedFinishRegular: "2026-12-27T10:54:00.000Z",
    },
  );

  const codes = risks.map((r) => r.code);
  assert.ok(codes.includes("MIXED_PAPER_SIZE"));
  assert.ok(codes.includes("NARROW_LEFT_MARGIN"));
  assert.ok(codes.includes("ACCIDENTAL_COLOR_SAVINGS"));
  assert.ok(codes.includes("FULL_COLOR_PAGES"));
  assert.ok(codes.includes("STOCK_LOW"));
  assert.ok(codes.includes("STOCK_INSUFFICIENT"));
  assert.ok(codes.includes("RUSH_DEADLINE_CONFLICT"));
  assert.ok(!codes.includes("ALL_CLEAR"));

  const threeSizes = makeInspection([
    ...Array.from({ length: 16 }, (_, i) => makePage({ pageNumber: i + 1, paperSize: "A4" })),
    ...Array.from({ length: 4 }, (_, i) => makePage({ pageNumber: i + 17, paperSize: "F4" })),
    ...Array.from({ length: 2 }, (_, i) => makePage({ pageNumber: i + 21, paperSize: "LETTER" })),
  ]);
  const threeSizeRisks = detectPrintRisks(threeSizes, "NONE", []);
  const mixedRisk = threeSizeRisks.find((r) => r.code === "MIXED_PAPER_SIZE");
  assert.ok(mixedRisk);
  assert.equal(mixedRisk.severity, "CRITICAL");
  assert.equal(mixedRisk.title, "Ukuran kertas campur (A4 + F4 + LETTER)");
  assert.equal(
    mixedRisk.detail,
    "Ditemukan 16 hal. A4 (1-16), 4 hal. F4/Folio (17-20), 2 hal. Letter (21-22). Pisahkan tray printer agar lampiran tidak terpotong.",
  );
});

test("simulateMachineSchedule enforces dependencies and detects #CT-014 rush delay", () => {
  const now = new Date("2026-12-27T05:00:00.000Z");
  const at = (m: number) => new Date(now.getTime() + m * 60_000).toISOString();

  const existingOrders = [
    { id: "ord-ct-012", orderCode: "#CT-012", customerName: "Sari Wijaya", deadlineAt: at(60), status: "APPROVED" },
    { id: "ord-ct-013", orderCode: "#CT-013", customerName: "Fajar Nugroho", deadlineAt: at(50), status: "APPROVED" },
    { id: "ord-ct-014", orderCode: "#CT-014", customerName: "Budi Santoso", deadlineAt: at(38), status: "APPROVED" },
  ];

  const existingJobs: MachineJobRecord[] = [
    { id: "j1", orderId: "ord-ct-012", machineType: "BW_PRINTER", pageRanges: "1-28", paperSize: "A4", estimatedMinutes: 1, startAt: at(0), endAt: at(1), status: "QUEUED", isDelayed: false },
    { id: "j2", orderId: "ord-ct-012", machineType: "BINDING_STATION", pageRanges: "1-28", paperSize: "A4", estimatedMinutes: 4, startAt: at(1), endAt: at(5), status: "QUEUED", isDelayed: false },
    { id: "j3", orderId: "ord-ct-013", machineType: "BW_PRINTER", pageRanges: "1-4, 9-16", paperSize: "A4", estimatedMinutes: 1, startAt: at(1), endAt: at(2), status: "QUEUED", isDelayed: false },
    { id: "j4", orderId: "ord-ct-013", machineType: "COLOR_PRINTER", pageRanges: "5-8", paperSize: "A4", estimatedMinutes: 1, startAt: at(0), endAt: at(1), status: "QUEUED", isDelayed: false },
    { id: "j5", orderId: "ord-ct-013", machineType: "BINDING_STATION", pageRanges: "1-16", paperSize: "A4", estimatedMinutes: 12, startAt: at(5), endAt: at(17), status: "QUEUED", isDelayed: false },
    { id: "j6", orderId: "ord-ct-014", machineType: "BW_PRINTER", pageRanges: "1-16, 25-48", paperSize: "A4", estimatedMinutes: 1, startAt: at(2), endAt: at(3), status: "QUEUED", isDelayed: false },
    { id: "j7", orderId: "ord-ct-014", machineType: "COLOR_PRINTER", pageRanges: "17-24", paperSize: "A4", estimatedMinutes: 1, startAt: at(1), endAt: at(2), status: "QUEUED", isDelayed: false },
    { id: "j8", orderId: "ord-ct-014", machineType: "BINDING_STATION", pageRanges: "1-48", paperSize: "A4", estimatedMinutes: 12, startAt: at(17), endAt: at(29), status: "QUEUED", isDelayed: false },
  ];

  const scenario3 = makeInspection([
    ...Array.from({ length: 46 }, (_, i) => makePage({ pageNumber: i + 1, colorType: "BW" })),
    ...Array.from({ length: 4 }, (_, i) => makePage({ pageNumber: i + 47, colorType: "FULL_COLOR", colorRatio: 0.15 })),
  ]);

  const sim = simulateMachineSchedule({
    inspection: scenario3,
    bindingType: "HARD_COVER",
    isRush: true,
    existingJobs,
    existingOrders,
    now,
    newOrderDeadlineAt: at(35),
  });

  assert.equal(sim.hasConflict, true);
  assert.ok(sim.rushPlan);
  const rushBw = sim.rushPlan.find((j) => j.machineType === "BW_PRINTER")!;
  const rushColor = sim.rushPlan.find((j) => j.machineType === "COLOR_PRINTER")!;
  const rushBind = sim.rushPlan.find((j) => j.machineType === "BINDING_STATION")!;
  assert.equal(rushBw.estimatedMinutes, 2);
  assert.equal(rushColor.estimatedMinutes, 1);
  assert.equal(rushBind.estimatedMinutes, 25);
  assert.equal(rushBind.startAt, at(2));
  assert.equal(rushBind.endAt, at(27));

  const budi = sim.impactedOrders.find((o) => o.orderCode === "#CT-014");
  assert.ok(budi);
  assert.equal(budi.delayMinutes, 17);
  assert.equal(budi.newEndAt, at(55));
});

const TEST_DB_PATH = join(tmpdir(), `cetaktepat-agent-test-${Date.now()}.db`);
process.env.DATABASE_URL = `file:${TEST_DB_PATH}`;
delete process.env.GEMINI_API_KEY;

after(() => {
  rmSync(TEST_DB_PATH, { force: true });
  rmSync(`${TEST_DB_PATH}-shm`, { force: true });
  rmSync(`${TEST_DB_PATH}-wal`, { force: true });
});

test("HITL runner gates inventory, machine_jobs, and WA mutations until approve", async () => {
  const { resetDemoDatabase } = await import("../../db/seed");
  const { getDashboardState } = await import("../../db/queries");
  const { runAuditAgent, approveOrder, holdOrder } = await import("./runner");

  await resetDemoDatabase();
  const before = await getDashboardState();
  const initialA4 = before.inventory.find((i) => i.sku === "KERTAS_A4")!.stockQty;
  const initialJobs = before.machineJobs.length;
  const initialWa = before.waNotifications.length;

  const inspection = makeInspection(
    [
      ...Array.from({ length: 10 }, (_, i) => makePage({ pageNumber: i + 1, colorType: "BW" })),
      makePage({ pageNumber: 11, colorType: "ACCIDENTAL_COLOR", colorRatio: 0.01, thumbnailDataUrl: "data:image/png;base64,XYZ" }),
    ],
    "hitl-uji.pdf",
  );

  const audited = await runAuditAgent({
    inspection,
    customerName: "Tes Mahasiswa",
    customerPhone: "0812-0000-0999",
    bindingType: "SOFT_COVER",
    coverColor: "BIRU",
    isRush: false,
    deadlineMinutesFromNow: 90,
    customerNote: "soft cover biru, link biru hemat bw",
  });

  assert.equal(audited.order.status, "AWAITING_APPROVAL");
  assert.equal(audited.engineUsed, "deterministic");
  assert.equal(audited.order.traces.at(-1)?.phase, "HITL_PAUSE");
  // Ensure thumbnail was stripped before persisting trace payload.
  assert.ok(audited.order.traces.every((t) => !t.payloadJson.includes("base64,XYZ")));
  assert.equal(audited.state.inventory.find((i) => i.sku === "KERTAS_A4")!.stockQty, initialA4);
  assert.equal(audited.state.machineJobs.length, initialJobs);
  assert.equal(audited.state.waNotifications.length, initialWa);

  const approved = await approveOrder(audited.order.id, {
    convertAccidentalColorToBw: true,
    autoScaleNarrowMargin: false,
    splitPaperTrays: false,
    rushDecision: "ACCEPT_AND_PREEMPT",
  });

  assert.equal(approved.order.status, "APPROVED");
  assert.equal(approved.ticketUrl, `/api/orders/${audited.order.id}/ticket`);
  assert.equal(approved.state.inventory.find((i) => i.sku === "KERTAS_A4")!.stockQty, initialA4 - 11);
  assert.ok(approved.state.machineJobs.length > initialJobs);
  assert.equal(approved.state.waNotifications.length, initialWa + 1);

  await assert.rejects(() =>
    holdOrder(audited.order.id, "Coba tahan setelah approve"),
  );

  const audited2 = await runAuditAgent({
    inspection,
    customerName: "Tes Hold",
    customerPhone: "0812-0000-0998",
    bindingType: "LAKBAN",
    coverColor: "NONE",
    isRush: false,
  });
  const jobsBeforeHold = audited2.state.machineJobs.length;
  const stockBeforeHold = audited2.state.inventory.find((i) => i.sku === "KERTAS_A4")!.stockQty;
  const held = await holdOrder(audited2.order.id, "Konfirmasi warna");
  assert.equal(held.order.status, "HELD");
  assert.equal(held.order.hitlDecisions?.convertAccidentalColorToBw, false);
  assert.equal(held.order.quoteFinal, audited2.quote.standardTotal);
  assert.equal(held.order.savingsAmount, 0);
  assert.equal(held.state.machineJobs.length, jobsBeforeHold);
  assert.equal(held.state.inventory.find((i) => i.sku === "KERTAS_A4")!.stockQty, stockBeforeHold);

  const audited3 = await runAuditAgent({
    inspection,
    customerName: "Tes Hold Eco",
    customerPhone: "0812-0000-0997",
    bindingType: "LAKBAN",
    coverColor: "NONE",
    isRush: false,
  });
  const heldEco = await holdOrder(audited3.order.id, "Konfirmasi hemat", {
    convertAccidentalColorToBw: true,
    autoScaleNarrowMargin: true,
    splitPaperTrays: false,
    rushDecision: "HOLD_AND_WA",
  });
  assert.equal(heldEco.order.status, "HELD");
  assert.equal(heldEco.order.hitlDecisions?.convertAccidentalColorToBw, true);
  // F5 sanitizer drops autoScaleNarrowMargin because inspection has 0 narrow-margin pages.
  assert.equal(heldEco.order.hitlDecisions?.autoScaleNarrowMargin, false);
  assert.equal(heldEco.order.quoteFinal, audited3.quote.ecoTotal);
  assert.equal(heldEco.order.savingsAmount, audited3.quote.savingsAmount);
  assert.ok(heldEco.order.savingsAmount > 0);

  // Illegal transitions: double-approve and approve-after-hold both reject with 409.
  await assert.rejects(
    () =>
      approveOrder(audited.order.id, {
        convertAccidentalColorToBw: false,
        autoScaleNarrowMargin: false,
        splitPaperTrays: false,
        rushDecision: "ACCEPT_AND_PREEMPT",
      }),
    (err: unknown) => (err as { status?: number })?.status === 409,
  );
  await assert.rejects(
    () =>
      approveOrder(held.order.id, {
        convertAccidentalColorToBw: false,
        autoScaleNarrowMargin: false,
        splitPaperTrays: false,
        rushDecision: "ACCEPT_AND_PREEMPT",
      }),
    (err: unknown) => (err as { status?: number })?.status === 409,
  );
});

test("F1 workspace isolation keeps orders, stock, and resets separate", async () => {
  const { resetDemoDatabase } = await import("../../db/seed");
  const { getDashboardState } = await import("../../db/queries");
  const { runAuditAgent, approveOrder } = await import("./runner");

  const wsA = "ws-alpha001";
  const wsB = "ws-beta0002";
  await resetDemoDatabase(wsA);
  await resetDemoDatabase(wsB);

  const inspection = makeInspection(
    [makePage({ pageNumber: 1, colorType: "BW" })],
    "ws-test.pdf",
  );
  const auditedA = await runAuditAgent(
    {
      inspection,
      customerName: "Alpha User",
      customerPhone: "0812-0000-1001",
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: false,
    },
    wsA,
  );
  await approveOrder(
    auditedA.order.id,
    {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: false,
      splitPaperTrays: false,
      rushDecision: "ACCEPT_AND_PREEMPT",
    },
    { workspaceId: wsA },
  );

  // Cross-workspace approve must return 404.
  await assert.rejects(
    () =>
      approveOrder(
        auditedA.order.id,
        {
          convertAccidentalColorToBw: false,
          autoScaleNarrowMargin: false,
          splitPaperTrays: false,
          rushDecision: "ACCEPT_AND_PREEMPT",
        },
        { workspaceId: wsB },
      ),
    (err: unknown) => (err as { status?: number })?.status === 404,
  );

  const stateA = await getDashboardState(wsA);
  const stateB = await getDashboardState(wsB);
  assert.equal(stateA.orders.length, 4);
  assert.equal(stateB.orders.length, 3);
  assert.equal(stateA.inventory.find((i) => i.sku === "KERTAS_A4")!.stockQty, 499);
  assert.equal(stateB.inventory.find((i) => i.sku === "KERTAS_A4")!.stockQty, 500);

  await resetDemoDatabase(wsA);
  const stateAAfterReset = await getDashboardState(wsA);
  assert.equal(stateAAfterReset.orders.length, 3);
  assert.equal((await getDashboardState(wsB)).orders.length, 3);
});

test("F2 concurrency guard returns 409 QUEUE_VERSION_CONFLICT on stale queueVersion", async () => {
  const { resetDemoDatabase } = await import("../../db/seed");
  const { runAuditAgent, approveOrder, QueueConflictError } = await import("./runner");

  const ws = "ws-conc0001";
  await resetDemoDatabase(ws);
  const inspection = makeInspection(
    [makePage({ pageNumber: 1, colorType: "BW" })],
    "conc.pdf",
  );

  const orderA = await runAuditAgent(
    {
      inspection,
      customerName: "Order A",
      customerPhone: "0812-0000-2001",
      bindingType: "SOFT_COVER",
      coverColor: "BIRU",
      isRush: false,
    },
    ws,
  );
  const orderB = await runAuditAgent(
    {
      inspection,
      customerName: "Order B",
      customerPhone: "0812-0000-2002",
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: false,
    },
    ws,
  );
  const qv1 = orderA.queueVersion;

  const approvedB = await approveOrder(
    orderB.order.id,
    {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: false,
      splitPaperTrays: false,
      rushDecision: "ACCEPT_AND_PREEMPT",
    },
    { workspaceId: ws, expectedQueueVersion: orderB.queueVersion },
  );
  const qv2 = approvedB.state.queueVersion;
  assert.notEqual(qv1, qv2);

  let caught: InstanceType<typeof QueueConflictError> | null = null;
  try {
    await approveOrder(
      orderA.order.id,
      {
        convertAccidentalColorToBw: false,
        autoScaleNarrowMargin: false,
        splitPaperTrays: false,
        rushDecision: "ACCEPT_AND_PREEMPT",
      },
      { workspaceId: ws, expectedQueueVersion: qv1 },
    );
  } catch (err) {
    if (err instanceof QueueConflictError) caught = err;
    else throw err;
  }

  assert.ok(caught);
  assert.equal(caught.status, 409);
  assert.equal(caught.payload.code, "QUEUE_VERSION_CONFLICT");
  assert.equal(caught.payload.expectedQueueVersion, qv1);
  assert.equal(caught.payload.currentQueueVersion, qv2);
  assert.ok(caught.payload.refreshed.schedule);
  assert.equal(
    caught.payload.refreshed.state.orders.find((o) => o.id === orderA.order.id)?.status,
    "AWAITING_APPROVAL",
  );

  // Retry with refreshed queueVersion succeeds.
  const approvedA = await approveOrder(
    orderA.order.id,
    {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: false,
      splitPaperTrays: false,
      rushDecision: "ACCEPT_AND_PREEMPT",
    },
    { workspaceId: ws, expectedQueueVersion: qv2 },
  );
  assert.equal(approvedA.order.status, "APPROVED");
});

test("F3 runtime audit traces match canonical PIPELINE_STEPS order 1-to-1", async () => {
  const { resetDemoDatabase } = await import("../../db/seed");
  const { runAuditAgent } = await import("./runner");

  const ws = "ws-pipe0001";
  await resetDemoDatabase(ws);
  const audited = await runAuditAgent(
    {
      inspection: makeInspection([makePage({ pageNumber: 1 })], "pipe.pdf"),
      customerName: "Pipe Check",
      customerPhone: "0812-0000-3001",
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: false,
    },
    ws,
  );

  const traceTools = audited.order.traces.slice(0, 6).map((t) => t.toolName);
  assert.deepEqual(
    traceTools,
    PIPELINE_STEPS.slice(0, 6).map((s) => s.toolName),
  );
  assert.equal(audited.order.traces[6]?.toolName, "hitl_approval_gate");
  assert.equal(audited.order.traces[6]?.phase, "HITL_PAUSE");
});

test("F5 sanitizes inapplicable HITL decisions and strips markdown", async () => {
  assert.equal(
    stripMarkdown("Tolong *scale* **hal. 5-10** — `9.2 mm`!"),
    "Tolong scale hal. 5-10, 9.2 mm!",
  );

  const sanitized = sanitizeHitlDecisions(
    {
      convertAccidentalColorToBw: true,
      autoScaleNarrowMargin: true,
      splitPaperTrays: true,
      rushDecision: "ACCEPT_AND_PREEMPT",
    },
    {
      accidentalColorPages: 0,
      marginRiskPagesCount: 0,
      bindingType: "LAKBAN",
      hasMixedPaperSizes: true,
      isRush: false,
    },
  );
  assert.equal(sanitized.convertAccidentalColorToBw, false);
  assert.equal(sanitized.autoScaleNarrowMargin, false);
  assert.equal(sanitized.splitPaperTrays, true);
  assert.equal(
    formatHumanDecisionSummary(sanitized, { isRush: false, accidentalColorCount: 0 }),
    "Operator menyetujui order (pisah tray A4/F4).",
  );

  const { resetDemoDatabase } = await import("../../db/seed");
  const { runAuditAgent, approveOrder } = await import("./runner");
  const ws = "ws-san00001";
  await resetDemoDatabase(ws);
  const scenario2Like = makeInspection([
    makePage({ pageNumber: 1, paperSize: "A4" }),
    makePage({ pageNumber: 2, paperSize: "F4", widthMm: 215, heightMm: 330 }),
  ]);
  const audited = await runAuditAgent(
    {
      inspection: scenario2Like,
      customerName: "Skenario 2 Test",
      customerPhone: "0812-0000-4001",
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: false,
    },
    ws,
  );
  const approved = await approveOrder(
    audited.order.id,
    {
      convertAccidentalColorToBw: true,
      autoScaleNarrowMargin: true,
      splitPaperTrays: true,
      rushDecision: "ACCEPT_AND_PREEMPT",
    },
    { workspaceId: ws },
  );
  assert.equal(approved.order.hitlDecisions?.autoScaleNarrowMargin, false);
  const humanTrace = approved.order.traces.find((t) => t.toolName === "human_approval_gate");
  assert.ok(humanTrace);
  assert.ok(!humanTrace.summary.toLowerCase().includes("auto-scale"));
  assert.ok(humanTrace.summary.includes("pisah tray A4/F4"));
});

test("PATCH /api/pricing and /api/inventory reject negative/invalid values with 400", async () => {
  const { NextRequest } = await import("next/server");
  const { resetDemoDatabase } = await import("../../db/seed");
  const { PATCH: patchPricing } = await import("../../app/api/pricing/route");
  const { PATCH: patchInventory } = await import("../../app/api/inventory/route");

  const ws = "ws-val00001";
  await resetDemoDatabase(ws);

  const negPrice = await patchPricing(
    new NextRequest("http://localhost/api/pricing", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ ruleKey: "BW_A4", unitPrice: -50 }),
    }),
  );
  assert.equal(negPrice.status, 400);

  const badPrice = await patchPricing(
    new NextRequest("http://localhost/api/pricing", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ ruleKey: "BW_A4", unitPrice: 12.5 }),
    }),
  );
  assert.equal(badPrice.status, 400);

  const negStock = await patchInventory(
    new NextRequest("http://localhost/api/inventory", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ sku: "KERTAS_F4", stockQty: -1 }),
    }),
  );
  assert.equal(negStock.status, 400);

  const overDeduct = await patchInventory(
    new NextRequest("http://localhost/api/inventory", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ sku: "KERTAS_F4", deltaQty: -99 }),
    }),
  );
  assert.equal(overDeduct.status, 400);
});

test("F2 per-order auditQueueVersion handles 1-tab, reload fallback, and null payload", async () => {
  const { NextRequest } = await import("next/server");
  const { resetDemoDatabase } = await import("../../db/seed");
  const { getDashboardState } = await import("../../db/queries");
  const { runAuditAgent, approveOrder, QueueConflictError } = await import("./runner");
  const { POST: postApprove } = await import("../../app/api/orders/[id]/approve/route");

  const ws = "ws-aqv00001";
  await resetDemoDatabase(ws);
  const inspection = makeInspection(
    [makePage({ pageNumber: 1, colorType: "BW" })],
    "aqv.pdf",
  );

  // 1-tab flow: audit A (qv1), audit & approve B (qv2), confirm A keeps persisted qv1.
  const orderA = await runAuditAgent(
    {
      inspection,
      customerName: "Order A",
      customerPhone: "0812-0000-5001",
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: false,
    },
    ws,
  );
  const qv1 = orderA.queueVersion;
  assert.equal(orderA.order.auditQueueVersion, qv1);

  const orderB = await runAuditAgent(
    {
      inspection,
      customerName: "Order B",
      customerPhone: "0812-0000-5002",
      bindingType: "SOFT_COVER",
      coverColor: "BIRU",
      isRush: false,
    },
    ws,
  );
  const approvedB = await approveOrder(
    orderB.order.id,
    {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: false,
      splitPaperTrays: false,
      rushDecision: "ACCEPT_AND_PREEMPT",
    },
    { workspaceId: ws, expectedQueueVersion: orderB.order.auditQueueVersion ?? undefined },
  );
  const qv2 = approvedB.state.queueVersion;
  assert.notEqual(qv1, qv2);

  const reloaded = await getDashboardState(ws);
  const reloadedA = reloaded.orders.find((o) => o.id === orderA.order.id)!;
  assert.equal(reloadedA.auditQueueVersion, qv1);

  // Approving A with undefined expectedQueueVersion falls back to persisted auditQueueVersion and returns 409.
  let conflict: InstanceType<typeof QueueConflictError> | null = null;
  try {
    await approveOrder(
      orderA.order.id,
      {
        convertAccidentalColorToBw: false,
        autoScaleNarrowMargin: false,
        splitPaperTrays: false,
        rushDecision: "ACCEPT_AND_PREEMPT",
      },
      { workspaceId: ws, expectedQueueVersion: undefined },
    );
  } catch (err) {
    if (err instanceof QueueConflictError) conflict = err;
    else throw err;
  }
  assert.ok(conflict);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.payload.expectedQueueVersion, qv1);
  assert.equal(conflict.payload.currentQueueVersion, qv2);
  assert.ok(
    Date.parse(conflict.payload.refreshed.schedule.estimatedFinishRegular) >
      Date.parse(orderA.schedule.estimatedFinishRegular),
  );

  // Sending expectedQueueVersion: null on stale order returns 409 (never 400).
  const nullStaleRes = await postApprove(
    new NextRequest(`http://localhost/api/orders/${orderA.order.id}/approve`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({
        decisions: {
          convertAccidentalColorToBw: false,
          autoScaleNarrowMargin: false,
          splitPaperTrays: false,
          rushDecision: "ACCEPT_AND_PREEMPT",
        },
        expectedQueueVersion: null,
      }),
    }),
    { params: Promise.resolve({ id: orderA.order.id }) },
  );
  assert.equal(nullStaleRes.status, 409);

  // Fresh order approved with expectedQueueVersion: null succeeds with 200 (never 400).
  const orderC = await runAuditAgent(
    {
      inspection,
      customerName: "Order C",
      customerPhone: "0812-0000-5003",
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: false,
    },
    ws,
  );
  const nullFreshRes = await postApprove(
    new NextRequest(`http://localhost/api/orders/${orderC.order.id}/approve`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({
        decisions: {
          convertAccidentalColorToBw: false,
          autoScaleNarrowMargin: false,
          splitPaperTrays: false,
          rushDecision: "ACCEPT_AND_PREEMPT",
        },
        expectedQueueVersion: null,
      }),
    }),
    { params: Promise.resolve({ id: orderC.order.id }) },
  );
  assert.equal(nullFreshRes.status, 200);
});
