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
  const paperSize = overrides.paperSize ?? "A4";
  const defaultDims =
    paperSize === "F4"
      ? { widthMm: 215, heightMm: 330 }
      : paperSize === "LETTER"
        ? { widthMm: 216, heightMm: 279 }
        : paperSize === "OTHER"
          ? { widthMm: 180, heightMm: 250 }
          : { widthMm: 210, heightMm: 297 };
  return {
    paperSize,
    widthMm: defaultDims.widthMm,
    heightMm: defaultDims.heightMm,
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

after(async () => {
  try {
    const { closeLocalClient } = await import("../../db");
    await closeLocalClient();
  } catch {
    // Ignore cleanup errors if DB was never opened.
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    try {
      rmSync(`${TEST_DB_PATH}${suffix}`, { force: true });
    } catch {
      // Ignore Windows EBUSY cleanup edge cases.
    }
  }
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
  assert.equal(overDeduct.status, 409);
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

test("C-1 atomic locks block double-approve, approve+hold split-brain, and parallel over-deduct", async () => {
  const { resetDemoDatabase } = await import("../../db/seed");
  const { getDashboardState } = await import("../../db/queries");
  const { runAuditAgent, approveOrder, holdOrder } = await import("./runner");

  const ws1 = "ws-c1dbl01";
  await resetDemoDatabase(ws1);
  const oneA4 = makeInspection([makePage({ pageNumber: 1 })], "c1-dbl.pdf");
  const audited1 = await runAuditAgent(
    {
      inspection: oneA4,
      customerName: "Race Approve",
      customerPhone: "0812-0000-6001",
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: false,
    },
    ws1,
  );
  const doubleRes = await Promise.allSettled([
    approveOrder(
      audited1.order.id,
      {
        convertAccidentalColorToBw: false,
        autoScaleNarrowMargin: false,
        splitPaperTrays: false,
        rushDecision: null,
      },
      { workspaceId: ws1, expectedQueueVersion: audited1.queueVersion },
    ),
    approveOrder(
      audited1.order.id,
      {
        convertAccidentalColorToBw: false,
        autoScaleNarrowMargin: false,
        splitPaperTrays: false,
        rushDecision: null,
      },
      { workspaceId: ws1, expectedQueueVersion: audited1.queueVersion },
    ),
  ]);
  assert.equal(doubleRes.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(doubleRes.filter((r) => r.status === "rejected").length, 1);
  const s1 = await getDashboardState(ws1);
  assert.equal(s1.inventory.find((i) => i.sku === "KERTAS_A4")!.stockQty, 499);
  assert.equal(s1.waNotifications.filter((w) => w.orderId === audited1.order.id).length, 1);

  // Split-brain: parallel approve + hold on same order -> exactly one wins.
  const audited2 = await runAuditAgent(
    {
      inspection: oneA4,
      customerName: "Race Split",
      customerPhone: "0812-0000-6002",
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: false,
    },
    ws1,
  );
  const splitRes = await Promise.allSettled([
    approveOrder(
      audited2.order.id,
      {
        convertAccidentalColorToBw: false,
        autoScaleNarrowMargin: false,
        splitPaperTrays: false,
        rushDecision: null,
      },
      { workspaceId: ws1, expectedQueueVersion: audited2.queueVersion },
    ),
    holdOrder(audited2.order.id, "Race hold", {}, ws1, {
      expectedQueueVersion: audited2.queueVersion,
    }),
  ]);
  assert.equal(splitRes.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(splitRes.filter((r) => r.status === "rejected").length, 1);

  // Parallel over-deduct of limited F4 stock (10 sheets seeded; two 7-sheet F4 orders).
  const ws2 = "ws-c1stk01";
  await resetDemoDatabase(ws2);
  const sevenF4 = makeInspection(
    Array.from({ length: 7 }, (_, i) =>
      makePage({ pageNumber: i + 1, paperSize: "F4", widthMm: 215, heightMm: 330 }),
    ),
    "seven-f4.pdf",
  );
  const [f4A, f4B] = [
    await runAuditAgent(
      {
        inspection: sevenF4,
        customerName: "F4 A",
        customerPhone: "0812-0000-6003",
        bindingType: "LAKBAN",
        coverColor: "NONE",
        isRush: false,
      },
      ws2,
    ),
    await runAuditAgent(
      {
        inspection: sevenF4,
        customerName: "F4 B",
        customerPhone: "0812-0000-6004",
        bindingType: "LAKBAN",
        coverColor: "NONE",
        isRush: false,
      },
      ws2,
    ),
  ];
  const stockRace = await Promise.allSettled([
    approveOrder(
      f4A.order.id,
      { convertAccidentalColorToBw: false, autoScaleNarrowMargin: false, splitPaperTrays: false, rushDecision: null },
      { workspaceId: ws2, expectedQueueVersion: f4A.queueVersion },
    ),
    approveOrder(
      f4B.order.id,
      { convertAccidentalColorToBw: false, autoScaleNarrowMargin: false, splitPaperTrays: false, rushDecision: null },
      { workspaceId: ws2, expectedQueueVersion: f4B.queueVersion },
    ),
  ]);
  assert.equal(stockRace.filter((r) => r.status === "fulfilled").length, 1);
  const rejected = stockRace.find((r) => r.status === "rejected") as PromiseRejectedResult;
  assert.equal((rejected.reason as { status?: number })?.status, 409);
  const s2 = await getDashboardState(ws2);
  assert.equal(s2.inventory.find((i) => i.sku === "KERTAS_F4")!.stockQty, 3);
  assert.equal(s2.orders.filter((o) => o.id === f4A.order.id || o.id === f4B.order.id).filter((o) => o.status === "APPROVED").length, 1);
});

test("C-2, C-3, C-4 route guards enforce HITL WA gate, revision invalidation, and strict PDF schema", async () => {
  const { NextRequest } = await import("next/server");
  const { resetDemoDatabase } = await import("../../db/seed");
  const { runAuditAgent, approveOrder } = await import("./runner");
  const { POST: postWa } = await import("../../app/api/webhooks/whatsapp/route");
  const { POST: postAudit } = await import("../../app/api/agent/audit/route");
  const { PATCH: patchPricing } = await import("../../app/api/pricing/route");

  const ws = "ws-c23401";
  await resetDemoDatabase(ws);

  const audited = await runAuditAgent(
    {
      inspection: makeInspection([makePage({ pageNumber: 1 })], "c2.pdf"),
      customerName: "WA Gate",
      customerPhone: "0812-0000-7001",
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: false,
    },
    ws,
  );

  // C-2: WA webhook blocked while order is still AWAITING_APPROVAL.
  const waBlocked = await postWa(
    new NextRequest("http://localhost/api/webhooks/whatsapp", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({
        orderId: audited.order.id,
        recipientName: "WA Gate",
        recipientPhone: "0812-0000-7001",
        messageBody: "Pesan tidak sah sebelum approval",
      }),
    }),
  );
  assert.equal(waBlocked.status, 409);

  // C-3: Concurrent pricing edit invalidates expectedQueueVersion via workspace_revisions.
  const priceEdit = await patchPricing(
    new NextRequest("http://localhost/api/pricing", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ ruleKey: "BW_A4", unitPrice: 350 }),
    }),
  );
  assert.equal(priceEdit.status, 200);
  await assert.rejects(
    () =>
      approveOrder(
        audited.order.id,
        { convertAccidentalColorToBw: false, autoScaleNarrowMargin: false, splitPaperTrays: false, rushDecision: null },
        { workspaceId: ws, expectedQueueVersion: audited.queueVersion },
      ),
    (err: unknown) =>
      (err as { status?: number; payload?: { code?: string } })?.status === 409 &&
      (err as { payload?: { code?: string } })?.payload?.code === "QUEUE_VERSION_CONFLICT",
  );

  // C-4: Reject empty pages with pageCount 50, whitespace filename, duplicate pageNumber.
  for (const badInspection of [
    {
      fileName: "empty.pdf",
      fileSizeBytes: 100,
      pageCount: 50,
      paperSizes: ["A4"],
      hasMixedPaperSizes: false,
      bwPages: 50,
      accidentalColorPages: 0,
      fullColorPages: 0,
      marginRiskPages: [],
      pages: [],
      inspectionMs: 1,
    },
    {
      ...makeInspection([makePage({ pageNumber: 1 })]),
      fileName: "   ",
    },
    {
      ...makeInspection([makePage({ pageNumber: 1 }), makePage({ pageNumber: 1 })]),
    },
  ]) {
    const res = await postAudit(
      new NextRequest("http://localhost/api/agent/audit", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
        body: JSON.stringify({
          inspection: badInspection,
          customerName: "Bad",
          customerPhone: "0812-0000-7002",
          bindingType: "LAKBAN",
          coverColor: "NONE",
          isRush: false,
        }),
      }),
    );
    assert.equal(res.status, 400);
  }
});

test("C-5 & M-1 scheduler honors IN_PROGRESS print job, excludes HELD orders, and checks rush deadline", () => {
  const now = new Date("2026-12-27T05:00:00.000Z");
  const at = (m: number) => new Date(now.getTime() + m * 60_000).toISOString();

  // C-5: Order #CT-020 has BW IN_PROGRESS ending at +15m and BINDING QUEUED (4m, 15->19m).
  // Rush order takes BW 15->16m and BINDING 16->20m, pushing #CT-020 binding to 20->24m (after IN_PROGRESS BW at 15m).
  const resInProg = simulateMachineSchedule({
    inspection: makeInspection([makePage({ pageNumber: 1, colorType: "BW" })]),
    bindingType: "LAKBAN",
    isRush: true,
    existingOrders: [
      { id: "o-ip", orderCode: "#CT-020", customerName: "InProg", deadlineAt: at(10), status: "APPROVED" },
    ],
    existingJobs: [
      { id: "j-ip-bw", orderId: "o-ip", machineType: "BW_PRINTER", pageRanges: "1", paperSize: "A4", estimatedMinutes: 15, startAt: at(0), endAt: at(15), status: "IN_PROGRESS", isDelayed: false },
      { id: "j-ip-bind", orderId: "o-ip", machineType: "BINDING_STATION", pageRanges: "1", paperSize: "A4", estimatedMinutes: 4, startAt: at(15), endAt: at(19), status: "QUEUED", isDelayed: false },
    ],
    now,
    newOrderDeadlineAt: at(60),
  });
  assert.equal(resInProg.impactedOrders.length, 1);
  assert.equal(resInProg.impactedOrders[0].newEndAt, at(24));
  assert.equal(resInProg.impactedOrders[0].delayMinutes, 14);

  // M-1: Order already past deadline but NOT shifted by a color-only rush job -> no phantom impact.
  const resNoShift = simulateMachineSchedule({
    inspection: makeInspection([makePage({ pageNumber: 1, colorType: "FULL_COLOR" })]),
    bindingType: "NONE",
    isRush: true,
    existingOrders: [
      { id: "o-ns", orderCode: "#CT-022", customerName: "NoShift", deadlineAt: at(10), status: "APPROVED" },
    ],
    existingJobs: [
      { id: "j-ns-bw", orderId: "o-ns", machineType: "BW_PRINTER", pageRanges: "1", paperSize: "A4", estimatedMinutes: 15, startAt: at(0), endAt: at(15), status: "IN_PROGRESS", isDelayed: false },
      { id: "j-ns-bind", orderId: "o-ns", machineType: "BINDING_STATION", pageRanges: "1", paperSize: "A4", estimatedMinutes: 4, startAt: at(15), endAt: at(19), status: "QUEUED", isDelayed: false },
    ],
    now,
    newOrderDeadlineAt: at(60),
  });
  assert.equal(resNoShift.impactedOrders.length, 0);

  // M-1: All existing orders HELD -> excluded completely.
  const resHeld = simulateMachineSchedule({
    inspection: makeInspection([makePage({ pageNumber: 1 })]),
    bindingType: "LAKBAN",
    isRush: false,
    existingOrders: [
      { id: "o-held", orderCode: "#CT-021", customerName: "Held", deadlineAt: at(10), status: "HELD" },
    ],
    existingJobs: [
      { id: "j-held", orderId: "o-held", machineType: "BINDING_STATION", pageRanges: "1", paperSize: "A4", estimatedMinutes: 40, startAt: at(0), endAt: at(40), status: "QUEUED", isDelayed: false },
    ],
    now,
  });
  assert.equal(resHeld.estimatedFinishRegular, at(5));

  // M-1: Impossible rush deadline flags hasConflict=true even without other orders.
  const resTight = simulateMachineSchedule({
    inspection: makeInspection([makePage({ pageNumber: 1 })]),
    bindingType: "HARD_COVER",
    isRush: true,
    existingOrders: [],
    existingJobs: [],
    now,
    newOrderDeadlineAt: at(10),
  });
  assert.equal(resTight.hasConflict, true);
});

test("H-2..H-10 & L-1 hardening: concurrent audits, bounds, hold stability, no phantom rush savings, cover fallback, range dash", async () => {
  const { NextRequest } = await import("next/server");
  const { resetDemoDatabase } = await import("../../db/seed");
  const { runAuditAgent, approveOrder, holdOrder } = await import("./runner");
  const { POST: postApprove } = await import("../../app/api/orders/[id]/approve/route");
  const { PATCH: patchInventory } = await import("../../app/api/inventory/route");
  const { PATCH: patchPricing } = await import("../../app/api/pricing/route");
  const { resolveWorkspace } = await import("../workspace");
  const { formatRupiah } = await import("../format");

  // L-1: numeric en/em dash preserved as hyphen, NaN guarded.
  assert.equal(stripMarkdown("Halaman 1–5 — *cek*"), "Halaman 1-5, cek");
  assert.equal(formatRupiah(Number.NaN), "Rp0");

  // H-8: malformed cookie percent-encoding issues fresh cookie instead of throwing.
  const wsMalformed = resolveWorkspace(
    new Request("http://localhost/api/state", {
      headers: { cookie: "ct_workspace_id=%E0%A4%A" },
    }),
  );
  assert.equal(wsMalformed.isNew, true);
  assert.match(wsMalformed.workspaceId, /^ws-/);

  const ws = "ws-hard001";
  await resetDemoDatabase(ws);

  // H-2: 3 concurrent audits allocate distinct sequential order codes without 500 UNIQUE.
  const oneBw = makeInspection([makePage({ pageNumber: 1 })], "h2.pdf");
  const concurrent = await Promise.all([
    runAuditAgent({ inspection: oneBw, customerName: "U1", customerPhone: "0812-1", bindingType: "NONE", coverColor: "NONE", isRush: false }, ws),
    runAuditAgent({ inspection: oneBw, customerName: "U2", customerPhone: "0812-2", bindingType: "NONE", coverColor: "NONE", isRush: false }, ws),
    runAuditAgent({ inspection: oneBw, customerName: "U3", customerPhone: "0812-3", bindingType: "NONE", coverColor: "NONE", isRush: false }, ws),
  ]);
  assert.equal(new Set(concurrent.map((c) => c.order.orderCode)).size, 3);

  // H-3/H-5/H-7/M-3: upper bounds, malformed JSON 400, insufficient deltaQty 409.
  const badJson = await patchPricing(
    new NextRequest("http://localhost/api/pricing", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: "{bad-json",
    }),
  );
  assert.equal(badJson.status, 400);
  const tooHighPrice = await patchPricing(
    new NextRequest("http://localhost/api/pricing", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ ruleKey: "BW_A4", unitPrice: 99_000_000 }),
    }),
  );
  assert.equal(tooHighPrice.status, 400);
  const tooHighStock = await patchInventory(
    new NextRequest("http://localhost/api/inventory", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ sku: "KERTAS_F4", stockQty: 2_000_000 }),
    }),
  );
  assert.equal(tooHighStock.status, 400);
  const insufficientDelta = await patchInventory(
    new NextRequest("http://localhost/api/inventory", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ sku: "KERTAS_F4", deltaQty: -50 }),
    }),
  );
  assert.equal(insufficientDelta.status, 409);

  // H-6: HOLD_AND_WA rejected via /approve on non-rush order with 400.
  const nonRushHold = await postApprove(
    new NextRequest(`http://localhost/api/orders/${concurrent[0].order.id}/approve`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({
        decisions: {
          convertAccidentalColorToBw: false,
          autoScaleNarrowMargin: false,
          splitPaperTrays: false,
          rushDecision: "HOLD_AND_WA",
        },
      }),
    }),
    { params: Promise.resolve({ id: concurrent[0].order.id }) },
  );
  assert.equal(nonRushHold.status, 400);

  // H-10: explicit deadlineMinutesFromNow overrides "35 menit" in customerNote; SOFT_COVER + NONE defaults coverColor BIRU.
  const auditedH10 = await runAuditAgent(
    {
      inspection: oneBw,
      customerName: "H10 User",
      customerPhone: "0812-10",
      bindingType: "SOFT_COVER",
      coverColor: "NONE",
      isRush: false,
      deadlineMinutesFromNow: 120,
      customerNote: "tolong selesai 35 menit lagi ya",
    },
    ws,
  );
  assert.equal(auditedH10.order.coverColor, "BIRU");
  const minsUntilDeadline = Math.round(
    (Date.parse(auditedH10.order.deadlineAt) - Date.parse(auditedH10.order.createdAt)) / 60_000,
  );
  assert.ok(minsUntilDeadline >= 115 && minsUntilDeadline <= 125);

  // H-9: REJECT_RUSH_TO_REGULAR removes rush fee from quoteStandard too (zero phantom Rp5.000 savings).
  const rushOrder = await runAuditAgent(
    {
      inspection: oneBw,
      customerName: "Rush Reject",
      customerPhone: "0812-11",
      bindingType: "NONE",
      coverColor: "NONE",
      isRush: true,
    },
    ws,
  );
  const rejectedRush = await approveOrder(
    rushOrder.order.id,
    {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: false,
      splitPaperTrays: false,
      rushDecision: "REJECT_RUSH_TO_REGULAR",
    },
    { workspaceId: ws, expectedQueueVersion: rushOrder.queueVersion },
  );
  assert.equal(rejectedRush.order.isRush, false);
  assert.equal(rejectedRush.order.quoteStandard, rejectedRush.order.quoteFinal);
  assert.equal(rejectedRush.order.savingsAmount, 0);

  // H-6: holdOrder preserves audited quoteStandard despite later pricing edit (and checks stale version first).
  const preHoldPrice = concurrent[1].order.quoteStandard;
  const patchedPriceRes = await patchPricing(
    new NextRequest("http://localhost/api/pricing", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ ruleKey: "BW_A4", unitPrice: 999 }),
    }),
  );
  const patchedState = (await patchedPriceRes.json()) as { state: { queueVersion: string } };
  await assert.rejects(
    () => holdOrder(concurrent[1].order.id, "Stale hold", {}, ws),
    (err: unknown) => (err as { status?: number })?.status === 409,
  );
  // SEC-H2 (supersedes legacy H-6 trace freeze): holdOrder recomputes quote from live DB state.
  const heldStable = await holdOrder(
    concurrent[1].order.id,
    "Cek harga terbaru",
    {},
    ws,
    { expectedQueueVersion: patchedState.state.queueVersion },
  );
  assert.equal(heldStable.order.quoteStandard, 999);
  assert.equal(heldStable.order.quoteFinal, 999);
  assert.equal(heldStable.order.savingsAmount, 0);
});

test("Final hardening H-1..H-6, M-1..M-3, L-2 regression suite", async () => {
  const { NextRequest } = await import("next/server");
  const { resetDemoDatabase } = await import("../../db/seed");
  const { getCurrentRevision, getDashboardState } = await import("../../db/queries");
  const { runAuditAgent, approveOrder, holdOrder } = await import("./runner");
  const { PATCH: patchInventory } = await import("../../app/api/inventory/route");
  const { PATCH: patchPricing } = await import("../../app/api/pricing/route");
  const { POST: postAudit } = await import("../../app/api/agent/audit/route");

  const ws = "ws-fin001";
  await resetDemoDatabase(ws);

  // H-1: Trigger-guarded negative deltaQty rolls back ENTIRE batch (revision & queueVersion unchanged).
  const revBefore = await getCurrentRevision(ws);
  const qvBefore = (await getDashboardState(ws)).queueVersion;
  const negDelta = await patchInventory(
    new NextRequest("http://localhost/api/inventory", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ sku: "KERTAS_F4", deltaQty: -50 }),
    }),
  );
  assert.equal(negDelta.status, 409);
  assert.equal(await getCurrentRevision(ws), revBefore);
  assert.equal((await getDashboardState(ws)).queueVersion, qvBefore);

  // H-2: Concurrent PATCH /pricing vs holdOrder(old qv) is strictly linearizable:
  // either pricing wins rev+1 (hold gets 409), or hold commits rev+1 first and pricing retries at rev+2.
  const revPreH2 = await getCurrentRevision(ws);
  const rushPending = await runAuditAgent(
    {
      inspection: makeInspection([makePage({ pageNumber: 1 })], "h2-rush.pdf"),
      customerName: "H2 Rush",
      customerPhone: "0812-2001",
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: true,
    },
    ws,
  );
  const [priceRace, holdRace] = await Promise.all([
    patchPricing(
      new NextRequest("http://localhost/api/pricing", {
        method: "PATCH",
        headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
        body: JSON.stringify({ ruleKey: "BW_A4", unitPrice: 320 }),
      }),
    ),
    holdOrder(rushPending.order.id, "Race hold", { rushDecision: "ACCEPT_AND_PREEMPT" }, ws, {
      expectedQueueVersion: rushPending.queueVersion,
    })
      .then(() => ({ status: 200 }))
      .catch((err: unknown) => ({ status: (err as { status?: number })?.status ?? 500 })),
  ]);
  const h2Statuses = [priceRace.status, holdRace.status].sort();
  const revPostH2 = await getCurrentRevision(ws);
  assert.equal(priceRace.status, 200);
  if (holdRace.status === 409) {
    assert.deepEqual(h2Statuses, [200, 409]);
    assert.equal(revPostH2, revPreH2 + 1);
  } else {
    assert.equal(holdRace.status, 200);
    assert.equal(revPostH2, revPreH2 + 2);
  }

  // H-3: Hold on rush order forces rushDecision === "HOLD_AND_WA" even if caller passed ACCEPT_AND_PREEMPT.
  const h3Target =
    holdRace.status === 200
      ? await runAuditAgent(
          {
            inspection: makeInspection([makePage({ pageNumber: 1 })], "h3-rush.pdf"),
            customerName: "H3 Rush",
            customerPhone: "0812-2005",
            bindingType: "LAKBAN",
            coverColor: "NONE",
            isRush: true,
          },
          ws,
        )
      : rushPending;
  const latestQv = (await getDashboardState(ws)).queueVersion;
  const heldRush = await holdOrder(
    h3Target.order.id,
    "Konfirmasi konflik",
    { rushDecision: "ACCEPT_AND_PREEMPT" },
    ws,
    { expectedQueueVersion: latestQv },
  );
  assert.equal(heldRush.order.status, "HELD");
  assert.equal(heldRush.order.hitlDecisions?.rushDecision, "HOLD_AND_WA");

  // M-1: Direct approveOrder with HOLD_AND_WA throws HTTP 400.
  const pendingM1 = await runAuditAgent(
    {
      inspection: makeInspection([makePage({ pageNumber: 1 })], "m1.pdf"),
      customerName: "M1",
      customerPhone: "0812-2002",
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: true,
    },
    ws,
  );
  await assert.rejects(
    () =>
      approveOrder(
        pendingM1.order.id,
        {
          convertAccidentalColorToBw: false,
          autoScaleNarrowMargin: false,
          splitPaperTrays: false,
          rushDecision: "HOLD_AND_WA",
        },
        { workspaceId: ws, expectedQueueVersion: pendingM1.queueVersion },
      ),
    (err: unknown) => (err as { status?: number })?.status === 400,
  );

  // H-4 & H-5: IN_PROGRESS bounds + binding order precedence + persistent isDelayed across 2nd rush order.
  const { computeScheduleWithReplan } = await import("./scheduler");
  const now = new Date("2026-12-27T05:00:00.000Z");
  const at = (m: number) => new Date(now.getTime() + m * 60_000).toISOString();
  const h5Result = computeScheduleWithReplan({
    inspection: makeInspection([makePage({ pageNumber: 1, colorType: "FULL_COLOR", colorRatio: 0.12 })]),
    bindingType: "NONE",
    isRush: true,
    existingOrders: [
      { id: "o-early", orderCode: "#CT-030", customerName: "Early", deadlineAt: at(10), status: "APPROVED", createdAt: at(-20) },
      { id: "o-late-color", orderCode: "#CT-031", customerName: "ColorEarly", deadlineAt: at(60), status: "APPROVED", createdAt: at(-5) },
    ],
    existingJobs: [
      // Early order has BW ending at +5, Binding queued at +5..+15 (already past +10 deadline!).
      { id: "j-e-bw", orderId: "o-early", machineType: "BW_PRINTER", pageRanges: "1", paperSize: "A4", estimatedMinutes: 5, startAt: at(0), endAt: at(5), status: "IN_PROGRESS", isDelayed: true },
      { id: "j-e-bind", orderId: "o-early", machineType: "BINDING_STATION", pageRanges: "1", paperSize: "A4", estimatedMinutes: 10, startAt: at(5), endAt: at(15), status: "QUEUED", isDelayed: true },
      // Later order happened to start earlier on Color printer (0..2), Binding queued at +15..+25.
      { id: "j-c-col", orderId: "o-late-color", machineType: "COLOR_PRINTER", pageRanges: "1", paperSize: "A4", estimatedMinutes: 2, startAt: at(0), endAt: at(2), status: "QUEUED", isDelayed: false },
      { id: "j-c-bind", orderId: "o-late-color", machineType: "BINDING_STATION", pageRanges: "1", paperSize: "A4", estimatedMinutes: 10, startAt: at(15), endAt: at(25), status: "QUEUED", isDelayed: false },
    ],
    now,
    newOrderDeadlineAt: at(60),
  });
  const earlyBind = h5Result.replannedExistingJobs.find((j) => j.id === "j-e-bind")!;
  const lateBind = h5Result.replannedExistingJobs.find((j) => j.id === "j-c-bind")!;
  // H-5: still-late job keeps isDelayed=true even though impactedOrders is empty (not worsened).
  assert.equal(h5Result.simulation.impactedOrders.length, 0);
  assert.equal(earlyBind.isDelayed, true);
  // H-4: earlier binding order stays ahead of later order that started earlier on Color printer.
  assert.ok(Date.parse(earlyBind.endAt) <= Date.parse(lateBind.startAt));

  // M-2: Self-delay conflict with empty impactedOrders still emits RUSH_DEADLINE_CONFLICT (never ALL_CLEAR).
  const tightSchedule = simulateMachineSchedule({
    inspection: makeInspection([makePage({ pageNumber: 1 })]),
    bindingType: "HARD_COVER",
    isRush: true,
    existingOrders: [],
    existingJobs: [],
    now,
    newOrderDeadlineAt: at(5),
  });
  assert.equal(tightSchedule.hasConflict, true);
  assert.equal(tightSchedule.impactedOrders.length, 0);
  const tightRisks = detectPrintRisks(makeInspection([makePage({ pageNumber: 1 })]), "HARD_COVER", [], tightSchedule);
  assert.ok(tightRisks.some((r) => r.code === "RUSH_DEADLINE_CONFLICT" && r.severity === "CRITICAL"));
  assert.ok(!tightRisks.some((r) => r.code === "ALL_CLEAR"));

  // M-3: Color-only order with NONE binding does NOT inherit BW_PRINTER tail (+20m) into its finish time.
  const colorOnly = simulateMachineSchedule({
    inspection: makeInspection([makePage({ pageNumber: 1, colorType: "FULL_COLOR", colorRatio: 0.2 })]),
    bindingType: "NONE",
    isRush: false,
    existingOrders: [
      { id: "o-bw", orderCode: "#CT-040", customerName: "BW Long", deadlineAt: at(60), status: "APPROVED" },
    ],
    existingJobs: [
      { id: "j-bw", orderId: "o-bw", machineType: "BW_PRINTER", pageRanges: "1-100", paperSize: "A4", estimatedMinutes: 20, startAt: at(0), endAt: at(20), status: "QUEUED", isDelayed: false },
    ],
    now,
  });
  assert.equal(colorOnly.estimatedFinishRegular, at(1));

  // H-6: inspectPdfDocumentTool recomputes spoofed colorType/marginRisk from raw numeric metrics.
  const spoofedMetrics = inspectPdfDocumentTool(
    makeInspection([
      makePage({ pageNumber: 1, colorRatio: 0.92, colorType: "BW", leftMarginMm: 5, marginRisk: false }),
    ]),
  );
  assert.equal(spoofedMetrics.bwPages, 0);
  assert.equal(spoofedMetrics.fullColorPages, 1);
  assert.deepEqual(spoofedMetrics.marginRiskPages, [1]);

  // H-6: POST /api/agent/audit rejects past deadlineAt with HTTP 400.
  const pastRes = await postAudit(
    new NextRequest("http://localhost/api/agent/audit", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({
        inspection: makeInspection([makePage({ pageNumber: 1 })]),
        customerName: "Past",
        customerPhone: "0812-2003",
        bindingType: "LAKBAN",
        coverColor: "NONE",
        isRush: false,
        deadlineAt: new Date(Date.now() - 30 * 60_000).toISOString(),
      }),
    }),
  );
  assert.equal(pastRes.status, 400);

  // L-2: POST /api/agent/audit accepts ISO-8601 deadlineAt with +07:00 WIB offset.
  const futureWib = new Date(Date.now() + 2 * 3600_000);
  const wibIso = `${new Date(futureWib.getTime() + 7 * 3600_000).toISOString().slice(0, 19)}+07:00`;
  const wibRes = await postAudit(
    new NextRequest("http://localhost/api/agent/audit", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({
        inspection: makeInspection([makePage({ pageNumber: 1 })]),
        customerName: "WIB Offset",
        customerPhone: "0812-2004",
        bindingType: "LAKBAN",
        coverColor: "NONE",
        isRush: false,
        deadlineAt: wibIso,
      }),
    }),
  );
  assert.equal(wibRes.status, 200);
});

test("Delta audit ccba393: H-1, H-2, H-3, M-1 regression tests", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const { NextRequest } = await import("next/server");
  const { resetDemoDatabase } = await import("../../db/seed");
  const { runAuditAgent, approveOrder } = await import("./runner");
  const { computeScheduleWithReplan, simulateMachineSchedule } = await import("./scheduler");
  const { POST: postAudit } = await import("../../app/api/agent/audit/route");

  // H-1: Source invariant confirms holdOrder reads getCurrentRevision before computeQueueVersion.
  const runnerSrc = readFileSync(resolve(process.cwd(), "src/lib/agent/runner.ts"), "utf8");
  const holdIdx = runnerSrc.indexOf("export async function holdOrder(");
  assert.ok(holdIdx >= 0);
  const holdBody = runnerSrc.slice(holdIdx);
  const revReadIdx = holdBody.indexOf("getCurrentRevision(workspaceId)");
  const qvReadIdx = holdBody.indexOf("computeQueueVersion(workspaceId)");
  assert.ok(revReadIdx > 0 && qvReadIdx > 0 && revReadIdx < qvReadIdx);

  // H-2: Pure transitive comparator yields identical order & hasConflict across all 6 permutations (including NONE binding).
  const now = new Date("2026-12-28T05:00:00.000Z");
  const at = (m: number) => new Date(now.getTime() + m * 60_000).toISOString();
  const baseOrders = [
    { id: "o-a", orderCode: "#CT-051", customerName: "A", deadlineAt: at(10), status: "APPROVED", isRush: false, createdAt: at(-30) },
    { id: "o-b", orderCode: "#CT-052", customerName: "B", deadlineAt: at(18), status: "APPROVED", isRush: false, createdAt: at(-20) },
    { id: "o-c", orderCode: "#CT-053", customerName: "C", deadlineAt: at(25), status: "APPROVED", isRush: false, createdAt: at(-10) },
  ];
  const baseJobs = [
    { id: "j-a-bw", orderId: "o-a", machineType: "BW_PRINTER" as const, pageRanges: "1-20", paperSize: "A4", estimatedMinutes: 5, startAt: at(0), endAt: at(5), status: "QUEUED", isDelayed: false },
    { id: "j-b-bw", orderId: "o-b", machineType: "BW_PRINTER" as const, pageRanges: "1-20", paperSize: "A4", estimatedMinutes: 5, startAt: at(5), endAt: at(10), status: "QUEUED", isDelayed: false },
    { id: "j-b-bind", orderId: "o-b", machineType: "BINDING_STATION" as const, pageRanges: "1-20", paperSize: "A4", estimatedMinutes: 8, startAt: at(10), endAt: at(18), status: "QUEUED", isDelayed: false },
    { id: "j-c-bw", orderId: "o-c", machineType: "BW_PRINTER" as const, pageRanges: "1-20", paperSize: "A4", estimatedMinutes: 5, startAt: at(10), endAt: at(15), status: "QUEUED", isDelayed: false },
    { id: "j-c-bind", orderId: "o-c", machineType: "BINDING_STATION" as const, pageRanges: "1-20", paperSize: "A4", estimatedMinutes: 6, startAt: at(18), endAt: at(24), status: "QUEUED", isDelayed: false },
  ];
  const perms = [
    [0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0],
  ];
  const signatures = perms.map((perm) => {
    const res = computeScheduleWithReplan({
      inspection: makeInspection([makePage({ pageNumber: 1 })]),
      bindingType: "LAKBAN",
      isRush: true,
      existingOrders: perm.map((idx) => baseOrders[idx]),
      existingJobs: [...baseJobs].reverse(),
      now,
      newOrderDeadlineAt: at(60),
    });
    return JSON.stringify({
      hasConflict: res.simulation.hasConflict,
      ids: res.replannedExistingJobs.map((j) => `${j.id}:${j.startAt}`),
    });
  });
  assert.equal(new Set(signatures).size, 1);

  // H-3: API rejects spoofed paperSize & duplicate paperSizes; direct runAuditAgent normalizes F4 authoritatively.
  const ws = "ws-delta01";
  await resetDemoDatabase(ws);
  const f4Spoofed = makeInspection([
    makePage({ pageNumber: 1, widthMm: 215, heightMm: 330, paperSize: "A4" }),
  ]);
  f4Spoofed.paperSizes = ["A4", "A4"];
  const spoofRes = await postAudit(
    new NextRequest("http://localhost/api/agent/audit", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({
        inspection: f4Spoofed,
        customerName: "Spoof",
        customerPhone: "0812-3001",
        bindingType: "NONE",
        coverColor: "NONE",
        isRush: false,
      }),
    }),
  );
  assert.equal(spoofRes.status, 400);

  const directNorm = await runAuditAgent(
    {
      inspection: makeInspection([
        makePage({ pageNumber: 1, widthMm: 215, heightMm: 330, paperSize: "A4" }),
        makePage({ pageNumber: 2, widthMm: 215, heightMm: 330, paperSize: "A4" }),
      ]),
      customerName: "Direct F4",
      customerPhone: "0812-3002",
      bindingType: "NONE",
      coverColor: "NONE",
      isRush: false,
      deadlineMinutesFromNow: 60,
    },
    ws,
  );
  assert.equal(directNorm.order.quoteStandard, 700); // 2 * BW_F4 (350)
  assert.equal(directNorm.order.pages[0].paperSize, "F4");

  // M-1: Regular self-delay emits WARNING (not ALL_CLEAR) and commitOrderAndDispatch persists is_delayed = 1.
  const regLate = simulateMachineSchedule({
    inspection: makeInspection([makePage({ pageNumber: 1 })]),
    bindingType: "HARD_COVER",
    isRush: false,
    existingOrders: [],
    existingJobs: [],
    now,
    newOrderDeadlineAt: at(5),
  });
  assert.equal(regLate.hasConflict, false);
  assert.ok((regLate.regularSelfDelayMinutes ?? 0) > 0);
  const regRisks = detectPrintRisks(makeInspection([makePage({ pageNumber: 1 })]), "HARD_COVER", [], regLate);
  assert.ok(regRisks.some((r) => r.code === "REGULAR_DEADLINE_DELAY" && r.severity === "WARNING"));
  assert.ok(!regRisks.some((r) => r.code === "ALL_CLEAR"));

  const lateRegularAudit = await runAuditAgent(
    {
      inspection: makeInspection([makePage({ pageNumber: 1 })]),
      customerName: "Late Reg",
      customerPhone: "0812-3003",
      bindingType: "HARD_COVER",
      coverColor: "BIRU",
      isRush: false,
      deadlineAt: new Date(Date.now() + 2 * 60_000).toISOString(),
    },
    ws,
  );
  const committedLate = await approveOrder(
    lateRegularAudit.order.id,
    {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: false,
      splitPaperTrays: false,
      rushDecision: null,
    },
    { workspaceId: ws, expectedQueueVersion: lateRegularAudit.queueVersion },
  );
  assert.ok(committedLate.order.machineJobs.some((j) => j.isDelayed === true));
});

test("B-1..B-6 regressions: authoritative NONE binding, Gemini amount whitelist, unsupported directives, pricing > 0, hold without rushFee", async () => {
  const { runAuditAgent, holdOrder } = await import("./runner");
  const { validateGeminiSummaryAmounts } = await import("./gemini");
  const { PATCH: patchPricing } = await import("@/app/api/pricing/route");
  const { NextRequest } = await import("next/server");
  const ws = `ws-b16-${Date.now()}`;

  // B-2: validateGeminiSummaryAmounts rejects hallucinated Rupiah numbers
  const sampleQuote = calculatePrintQuote(
    makeInspection([
      makePage({ pageNumber: 1, colorType: "BW" }),
      makePage({ pageNumber: 2, colorType: "ACCIDENTAL_COLOR", colorRatio: 0.01 }),
    ]),
    PRICING_RULES,
    "LAKBAN",
    false,
    true,
  );
  assert.equal(
    validateGeminiSummaryAmounts(
      `Estimasi standar Rp${sampleQuote.standardTotal.toLocaleString("id-ID")} atau hemat Rp${sampleQuote.ecoTotal.toLocaleString("id-ID")} (hemat Rp${sampleQuote.savingsAmount.toLocaleString("id-ID")}).`,
      sampleQuote,
    ),
    true,
  );
  assert.equal(
    validateGeminiSummaryAmounts(
      "Estimasi total Rp34.400 setelah penyesuaian.",
      sampleQuote,
    ),
    false,
  );

  // B-3: parseCustomerNote + detectPrintRisks detect non-MVP directives and prevent ALL_CLEAR
  const p06 = parseCustomerNote(
    "50 rangkap bolak-balik, steples pinggir, butuh nota",
    { bindingType: "NONE", coverColor: "NONE", isRush: false, deadlineMinutesFromNow: 60 },
  );
  assert.ok((p06.unsupportedDirectives?.length ?? 0) >= 3);
  const p06Risks = detectPrintRisks(
    makeInspection([makePage({ pageNumber: 1, colorType: "BW" })]),
    "NONE",
    [],
    undefined,
    p06,
  );
  assert.ok(p06Risks.some((r) => r.code === "UNSUPPORTED_NOTE_DIRECTIVE" && r.severity === "WARNING"));
  assert.ok(!p06Risks.some((r) => r.code === "ALL_CLEAR"));

  const p07 = parseCustomerNote(
    "rangkap 3, hal 5-10 warna, spiral kawat",
    { bindingType: "NONE", coverColor: "NONE", isRush: false, deadlineMinutesFromNow: 60 },
  );
  assert.ok((p07.unsupportedDirectives?.length ?? 0) >= 3);
  const p07Risks = detectPrintRisks(
    makeInspection([makePage({ pageNumber: 1, colorType: "BW" })]),
    "NONE",
    [],
    undefined,
    p07,
  );
  assert.ok(p07Risks.some((r) => r.code === "UNSUPPORTED_NOTE_DIRECTIVE" && r.severity === "WARNING"));

  // B-1: form bindingType NONE & coverColor NONE remain authoritative even with note mentioning spiral kawat / soft cover biru
  const auditedNone = await runAuditAgent(
    {
      inspection: makeInspection([
        makePage({ pageNumber: 1, colorType: "BW" }),
        makePage({ pageNumber: 2, colorType: "BW" }),
      ]),
      customerName: "Raka Uji",
      customerPhone: "0812-0000-0777",
      bindingType: "NONE",
      coverColor: "NONE",
      isRush: false,
      customerNote: "spiral kawat, soft cover biru",
      deadlineMinutesFromNow: 90,
    },
    ws,
  );
  assert.equal(auditedNone.order.bindingType, "NONE");
  assert.equal(auditedNone.order.coverColor, "NONE");
  assert.equal(auditedNone.order.quoteStandard, 600); // 2 * BW_A4 (300), no binding fee
  assert.ok(
    auditedNone.risks.some((r) => r.code === "UNSUPPORTED_NOTE_DIRECTIVE"),
  );
  assert.ok(
    !auditedNone.risks.some((r) => r.code === "ALL_CLEAR"),
  );

  // B-4: PATCH /api/pricing rejects unitPrice <= 0 with HTTP 400
  const zeroRes = await patchPricing(
    new NextRequest("http://localhost:3000/api/pricing", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ruleKey: "BW_A4", unitPrice: 0 }),
    }),
  );
  assert.equal(zeroRes.status, 400);
  const negRes = await patchPricing(
    new NextRequest("http://localhost:3000/api/pricing", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ruleKey: "BW_A4", unitPrice: -100 }),
    }),
  );
  assert.equal(negRes.status, 400);

  // B-6: holdOrder on rush order excludes rushFee from quoteStandard & quoteFinal and enriches WA body
  const rushAudited = await runAuditAgent(
    {
      inspection: makeInspection([
        makePage({ pageNumber: 1, colorType: "BW" }),
        makePage({ pageNumber: 2, colorType: "BW", leftMarginMm: 9, marginRisk: true }),
      ]),
      customerName: "Dina Kilat",
      customerPhone: "0812-0000-0888",
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: true,
      deadlineMinutesFromNow: 30,
    },
    ws,
  );
  const expectedWithoutRush = rushAudited.order.quoteStandard - DEFAULT_PRICING.RUSH_FEE;
  const heldRush = await holdOrder(
    rushAudited.order.id,
    "Konfirmasi jadwal cetak",
    { rushDecision: "HOLD_AND_WA" },
    ws,
    { expectedQueueVersion: rushAudited.queueVersion },
  );
  assert.equal(heldRush.order.status, "HELD");
  assert.equal(heldRush.order.quoteStandard, expectedWithoutRush);
  assert.equal(heldRush.order.quoteFinal, expectedWithoutRush);
  assert.equal(heldRush.order.savingsAmount, 0);
  assert.ok(heldRush.waNotification.messageBody.includes("Estimasi Reguler:"));
  assert.ok(heldRush.waNotification.messageBody.includes("Temuan:"));
});

test("v5.0 Batch A (SEC-C1, H1, H2, H5, M1, M2, M4, L1), R2-03 (/cancel & preempt WA), and Batch C (F-1, F-2, F-3, F-5)", async () => {
  const { NextRequest } = await import("next/server");
  const { runAuditAgent, approveOrder, holdOrder, QueueConflictError } = await import("./runner");
  const { validateGeminiSummaryAmounts } = await import("./gemini");
  const { PATCH: patchPricing } = await import("@/app/api/pricing/route");
  const { PATCH: patchInventory } = await import("@/app/api/inventory/route");
  const { POST: postCancel } = await import("@/app/api/orders/[id]/cancel/route");
  const { PATCH: patchPayment } = await import("@/app/api/orders/[id]/payment/route");
  const { PATCH: patchJob } = await import("@/app/api/machine-jobs/[id]/route");
  const { computeQueueVersion } = await import("@/db/queries");
  const ws = `ws-v5-${Date.now()}`;

  // SEC-C1: negation keeps isRush=false and preferEcoBw=false; approveOrder rejects isRush + rushDecision:null with 400
  const negNote = parseCustomerNote(
    "Tidak kilat, santai saja untuk persiapan sidang minggu depan. Jangan ubah link biru ke BW.",
    { bindingType: "NONE", coverColor: "NONE", isRush: false, deadlineMinutesFromNow: 120 },
  );
  assert.equal(negNote.isRush, false);
  assert.equal(negNote.preferEcoBw, false);

  const negAudit = await runAuditAgent(
    {
      inspection: makeInspection([
        makePage({ pageNumber: 1, colorType: "ACCIDENTAL_COLOR", colorRatio: 0.01 }),
      ]),
      customerName: "Siti Negasi",
      customerPhone: "0812-0000-0201",
      bindingType: "NONE",
      coverColor: "NONE",
      isRush: false,
      customerNote: "Tidak kilat, sidang minggu depan. Jangan ubah link biru ke BW.",
      deadlineMinutesFromNow: 120,
    },
    ws,
  );
  assert.equal(negAudit.order.isRush, false);
  assert.equal(negAudit.quote.rushFee, 0);
  assert.equal(negAudit.order.quoteFinal, negAudit.order.quoteStandard);

  const rushNullTest = await runAuditAgent(
    {
      inspection: makeInspection([makePage({ pageNumber: 1, colorType: "BW" })]),
      customerName: "Kilat Tanpa Pilihan",
      customerPhone: "0812-0000-0202",
      bindingType: "NONE",
      coverColor: "NONE",
      isRush: true,
      deadlineMinutesFromNow: 30,
    },
    ws,
  );
  await assert.rejects(
    () =>
      approveOrder(
        rushNullTest.order.id,
        {
          convertAccidentalColorToBw: false,
          autoScaleNarrowMargin: false,
          splitPaperTrays: false,
          rushDecision: null,
        },
        { workspaceId: ws, expectedQueueVersion: rushNullTest.queueVersion },
      ),
    (err: unknown) => (err as { status?: number })?.status === 400,
  );

  // SEC-H5: on-time rush order does not emit REGULAR_DEADLINE_DELAY
  const now = new Date("2026-12-30T04:00:00.000Z");
  const at = (m: number) => new Date(now.getTime() + m * 60_000).toISOString();
  const rushOnTime = simulateMachineSchedule({
    inspection: makeInspection([makePage({ pageNumber: 1 })]),
    bindingType: "LAKBAN",
    isRush: true,
    existingOrders: [
      { id: "o-wait", orderCode: "#CT-090", customerName: "A", deadlineAt: at(120), status: "APPROVED" },
    ],
    existingJobs: [
      { id: "j-wait", orderId: "o-wait", machineType: "BINDING_STATION", pageRanges: "1", paperSize: "A4", estimatedMinutes: 40, startAt: at(0), endAt: at(40), status: "QUEUED", isDelayed: false },
    ],
    now,
    newOrderDeadlineAt: at(20),
  });
  assert.equal(rushOnTime.hasConflict, false);
  const rushOnTimeRisks = detectPrintRisks(
    makeInspection([makePage({ pageNumber: 1 })]),
    "LAKBAN",
    [],
    rushOnTime,
  );
  assert.ok(!rushOnTimeRisks.some((r) => r.code === "REGULAR_DEADLINE_DELAY"));

  // SEC-M1: stricter validateGeminiSummaryAmounts
  const quoteM1 = calculatePrintQuote(
    makeInspection([makePage({ pageNumber: 1, colorType: "BW" })]),
    PRICING_RULES,
    "SOFT_COVER",
    false,
    false,
  );
  assert.equal(validateGeminiSummaryAmounts("Total Rp0 (gratis)", quoteM1), false);
  assert.equal(validateGeminiSummaryAmounts("Biaya Rp0,5 juta", quoteM1), false);
  assert.equal(validateGeminiSummaryAmounts("Estimasi Rp12.300 juta", quoteM1), false);
  assert.equal(validateGeminiSummaryAmounts("Total IDR 999.000", quoteM1), false);
  assert.equal(validateGeminiSummaryAmounts("Total 999.000 rupiah", quoteM1), false);
  assert.equal(validateGeminiSummaryAmounts("File erp2.pdf total Rp. 12.300 (jilid Rp12.000)", quoteM1), true);

  // SEC-M2: cleaner unsupportedDirectives (ignores negations, 1 rangkap, 2 kali cek; catches Indonesian print directives)
  const cleanM2 = parseCustomerNote(
    "Cetak 1 rangkap. Tanpa laminating, tidak bolak-balik, tidak usah nota, 2 kali cek margin.",
    { bindingType: "NONE", coverColor: "NONE", isRush: false, deadlineMinutesFromNow: 60 },
  );
  assert.deepEqual(cleanM2.unsupportedDirectives, []);

  const dirtyM2 = parseCustomerNote(
    "3x, 2 eksemplar, ring kawat, A5 100 gsm, halaman 5-10 aja warna, sisanya BW, jam 2 siang",
    { bindingType: "NONE", coverColor: "NONE", isRush: false, deadlineMinutesFromNow: 60 },
  );
  const dirtyText = (dirtyM2.unsupportedDirectives ?? []).join(" | ").toLowerCase();
  assert.ok(dirtyText.includes("ring kawat"));
  assert.ok(dirtyText.includes("a5"));
  assert.ok(dirtyText.includes("100 gsm"));
  assert.ok(dirtyText.includes("jam 2 siang"));

  // SEC-M4: per-sub-job isDelayed & NaN-safe sort
  const perm = simulateMachineSchedule({
    inspection: makeInspection([makePage({ pageNumber: 1 })]),
    bindingType: "LAKBAN",
    isRush: true,
    existingOrders: [
      { id: "o-bad", orderCode: "#CT-BAD", customerName: "Bad", deadlineAt: at(10), status: "APPROVED", createdAt: "invalid-date" },
      { id: "o-14", orderCode: "#CT-014", customerName: "Budi", deadlineAt: at(10), status: "APPROVED", createdAt: at(-5) },
    ],
    existingJobs: [
      { id: "j-bad", orderId: "o-bad", machineType: "BW_PRINTER", pageRanges: "1", paperSize: "A4", estimatedMinutes: 1, startAt: "not-a-date", endAt: "not-a-date", status: "QUEUED", isDelayed: false },
      { id: "j-14-bw", orderId: "o-14", machineType: "BW_PRINTER", pageRanges: "1", paperSize: "A4", estimatedMinutes: 1, startAt: at(0), endAt: at(1), status: "QUEUED", isDelayed: false },
      { id: "j-14-bind", orderId: "o-14", machineType: "BINDING_STATION", pageRanges: "1", paperSize: "A4", estimatedMinutes: 15, startAt: at(1), endAt: at(16), status: "QUEUED", isDelayed: false },
    ],
    now,
    newOrderDeadlineAt: at(30),
  });
  assert.ok(perm.hasConflict);
  const { replannedExistingJobs } = (await import("./scheduler")).computeScheduleWithReplan({
    inspection: makeInspection([makePage({ pageNumber: 1 })]),
    bindingType: "LAKBAN",
    isRush: true,
    existingOrders: [
      { id: "o-14", orderCode: "#CT-014", customerName: "Budi", deadlineAt: at(10), status: "APPROVED" },
    ],
    existingJobs: [
      { id: "j-14-bw", orderId: "o-14", machineType: "BW_PRINTER", pageRanges: "1", paperSize: "A4", estimatedMinutes: 1, startAt: at(0), endAt: at(1), status: "QUEUED", isDelayed: false },
      { id: "j-14-bind", orderId: "o-14", machineType: "BINDING_STATION", pageRanges: "1", paperSize: "A4", estimatedMinutes: 15, startAt: at(1), endAt: at(16), status: "QUEUED", isDelayed: false },
    ],
    now,
    newOrderDeadlineAt: at(30),
  });
  assert.equal(replannedExistingJobs.find((j) => j.id === "j-14-bw")?.isDelayed, false);
  assert.equal(replannedExistingJobs.find((j) => j.id === "j-14-bind")?.isDelayed, true);

  // SEC-L1: no-op PATCH /api/pricing does not bump workspace_revisions
  const qvBeforeNoop = await computeQueueVersion(ws);
  const noopRes = await patchPricing(
    new NextRequest("http://localhost/api/pricing", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ ruleKey: "BW_A4", unitPrice: DEFAULT_PRICING.BW_A4 }),
    }),
  );
  assert.equal(noopRes.status, 200);
  const qvAfterNoop = await computeQueueVersion(ws);
  assert.equal(qvAfterNoop, qvBeforeNoop);

  // SEC-H1 & SEC-H2: hold 409 keeps rush conflict without rushFee; retry persists live price & STOCK_INSUFFICIENT
  const rushConflictAudit = await runAuditAgent(
    {
      inspection: makeInspection(
        Array.from({ length: 50 }, (_, i) =>
          makePage({ pageNumber: i + 1, colorType: i < 4 ? "FULL_COLOR" : "BW", colorRatio: i < 4 ? 0.2 : 0 }),
        ),
      ),
      customerName: "Nadia Konflik",
      customerPhone: "0812-0000-0203",
      bindingType: "HARD_COVER",
      coverColor: "BIRU",
      isRush: true,
      deadlineMinutesFromNow: 30,
    },
    ws,
  );
  await patchPricing(
    new NextRequest("http://localhost/api/pricing", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ ruleKey: "BW_A4", unitPrice: 1000 }),
    }),
  );
  await patchInventory(
    new NextRequest("http://localhost/api/inventory", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ sku: "KERTAS_A4", stockQty: 5 }),
    }),
  );
  let caughtConflict: InstanceType<typeof QueueConflictError> | null = null;
  try {
    await holdOrder(
      rushConflictAudit.order.id,
      "Cek ulang",
      { rushDecision: "HOLD_AND_WA" },
      ws,
      { expectedQueueVersion: rushConflictAudit.queueVersion },
    );
  } catch (err) {
    if (err instanceof QueueConflictError) caughtConflict = err;
    else throw err;
  }
  assert.ok(caughtConflict, "Expected QueueConflictError on stale hold");
  assert.equal(caughtConflict.payload.refreshed.quote.rushFee, 0);
  assert.equal(caughtConflict.payload.refreshed.schedule.hasConflict, true);
  assert.ok(
    caughtConflict.payload.refreshed.risks.some((r) => r.code === "RUSH_DEADLINE_CONFLICT"),
  );
  const retriedHold = await holdOrder(
    rushConflictAudit.order.id,
    "Konfirmasi stok & tarif baru",
    { rushDecision: "HOLD_AND_WA" },
    ws,
    { expectedQueueVersion: caughtConflict.payload.currentQueueVersion },
  );
  assert.ok(retriedHold.order.risks.some((r) => r.code === "STOCK_INSUFFICIENT"));
  assert.ok(retriedHold.waNotification.messageBody.includes("ketersediaan bahan sedang kami pastikan"));
  assert.ok(!/tersedia\s+\d+/i.test(retriedHold.waNotification.messageBody));
  assert.equal(retriedHold.order.quoteFinal, caughtConflict.payload.refreshed.quote.standardTotal);

  // R2-03: POST /api/orders/[id]/cancel transitions HELD -> REJECTED, blocks APPROVED with 409
  const cancelHeldRes = await postCancel(
    new NextRequest(`http://localhost/api/orders/${retriedHold.order.id}/cancel`, {
      method: "POST",
      headers: { cookie: `ct_workspace_id=${ws}` },
    }),
    { params: Promise.resolve({ id: retriedHold.order.id }) },
  );
  assert.equal(cancelHeldRes.status, 200);
  const cancelHeldBody = (await cancelHeldRes.json()) as { order: { status: string } };
  assert.equal(cancelHeldBody.order.status, "REJECTED");

  const approvedSeedId = `${ws}__ord-ct-012`;
  const cancelApprovedRes = await postCancel(
    new NextRequest(`http://localhost/api/orders/${approvedSeedId}/cancel`, {
      method: "POST",
      headers: { cookie: `ct_workspace_id=${ws}` },
    }),
    { params: Promise.resolve({ id: approvedSeedId }) },
  );
  assert.equal(cancelApprovedRes.status, 409);

  // F-1: 12 hal. x 5 rangkap DUPLEX STEPLES -> 30 physical sheets, 5 x 2000 = Rp10.000 binding
  await patchInventory(
    new NextRequest("http://localhost/api/inventory", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ sku: "KERTAS_A4", stockQty: 500, lowStockThreshold: 120 }),
    }),
  );
  const f1Pages = Array.from({ length: 12 }, (_, i) => makePage({ pageNumber: i + 1, colorType: "BW" }));
  const f1Quote = calculatePrintQuote(makeInspection(f1Pages), PRICING_RULES, "STEPLES", false, false, {
    copies: 5,
    printMode: "DUPLEX",
  });
  assert.equal(f1Quote.bindingFee, 10000);
  assert.equal(f1Quote.standardTotal, 12 * 5 * 300 + 10000);
  const f1Stock = checkConsumableStock(
    makeInspection(f1Pages),
    "STEPLES",
    "NONE",
    [{ id: "i1", sku: "KERTAS_A4", name: "Kertas A4", category: "PAPER", stockQty: 500, unit: "lbr", lowStockThreshold: 120 }],
    { copies: 5, printMode: "DUPLEX" },
  );
  assert.equal(f1Stock[0].required, 30);

  // F-2: splitPaperTrays emits separate A4 & F4 BW jobs; PATCH /api/machine-jobs/[id] advances QUEUED -> IN_PROGRESS -> COMPLETED
  await patchInventory(
    new NextRequest("http://localhost/api/inventory", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ sku: "KERTAS_F4", stockQty: 100 }),
    }),
  );
  const f2Audit = await runAuditAgent(
    {
      inspection: makeInspection([
        makePage({ pageNumber: 1, paperSize: "A4", colorType: "BW" }),
        makePage({ pageNumber: 2, paperSize: "F4", colorType: "BW" }),
      ]),
      customerName: "Tray Split",
      customerPhone: "0812-0000-0204",
      bindingType: "NONE",
      coverColor: "NONE",
      isRush: false,
      deadlineMinutesFromNow: 90,
    },
    ws,
  );
  const f2Approved = await approveOrder(
    f2Audit.order.id,
    {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: false,
      splitPaperTrays: true,
      rushDecision: null,
    },
    { workspaceId: ws, expectedQueueVersion: f2Audit.queueVersion },
  );
  const bwTrayJobs = f2Approved.order.machineJobs.filter((j) => j.machineType === "BW_PRINTER");
  assert.equal(bwTrayJobs.length, 2);
  assert.deepEqual(
    bwTrayJobs.map((j) => j.paperSize).sort(),
    ["A4", "F4"],
  );
  const jStartRes = await patchJob(
    new NextRequest(`http://localhost/api/machine-jobs/${bwTrayJobs[0].id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ status: "IN_PROGRESS" }),
    }),
    { params: Promise.resolve({ id: bwTrayJobs[0].id }) },
  );
  assert.equal(jStartRes.status, 200);
  const jDoneRes = await patchJob(
    new NextRequest(`http://localhost/api/machine-jobs/${bwTrayJobs[0].id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ status: "COMPLETED" }),
    }),
    { params: Promise.resolve({ id: bwTrayJobs[0].id }) },
  );
  assert.equal(jDoneRes.status, 200);

  // F-5: PATCH /api/orders/[id]/payment updates paymentStatus without changing queueVersion
  const qvBeforePay = await computeQueueVersion(ws);
  const payRes = await patchPayment(
    new NextRequest(`http://localhost/api/orders/${f2Approved.order.id}/payment`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ paymentStatus: "PAID" }),
    }),
    { params: Promise.resolve({ id: f2Approved.order.id }) },
  );
  assert.equal(payRes.status, 200);
  const payBody = (await payRes.json()) as { order: { paymentStatus: string } };
  assert.equal(payBody.order.paymentStatus, "PAID");
  assert.equal(await computeQueueVersion(ws), qvBeforePay);

  // SEC-M5: normalizeWaMePhone handles 00, +620, 62-0 prefixes and rejects invalid placeholders
  const { normalizeWaMePhone } = await import("../format");
  assert.equal(normalizeWaMePhone("006281234567890"), "6281234567890");
  assert.equal(normalizeWaMePhone("+62081234567890"), "6281234567890");
  assert.equal(normalizeWaMePhone("62-0812-3456-7890"), "6281234567890");
  assert.equal(normalizeWaMePhone("-"), "");

  // F-3: PATCH /api/inventory negative delta below 0 returns HTTP 409 via trg_inventory_non_negative
  await patchInventory(
    new NextRequest("http://localhost/api/inventory", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ sku: "KERTAS_F4", stockQty: 5 }),
    }),
  );
  const negDeltaRes = await patchInventory(
    new NextRequest("http://localhost/api/inventory", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ sku: "KERTAS_F4", deltaQty: -10 }),
    }),
  );
  assert.equal(negDeltaRes.status, 409);

  // SEC-L1: inverted pricing (BW_A4 > COLOR_A4) keeps quoteFinal === standardTotal & savingsAmount === 0 across approve and hold
  await patchPricing(
    new NextRequest("http://localhost/api/pricing", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ ruleKey: "BW_A4", unitPrice: 2000 }),
    }),
  );
  await patchPricing(
    new NextRequest("http://localhost/api/pricing", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ ruleKey: "COLOR_A4", unitPrice: 1000 }),
    }),
  );
  const invInspection = makeInspection([
    makePage({ pageNumber: 1, paperSize: "A4", colorType: "ACCIDENTAL_COLOR", colorRatio: 0.01 }),
    makePage({ pageNumber: 2, paperSize: "A4", colorType: "BW" }),
  ]);
  const invAuditApprove = await runAuditAgent(
    {
      inspection: invInspection,
      customerName: "Inverted Approve",
      customerPhone: "0812-0000-0205",
      bindingType: "NONE",
      coverColor: "NONE",
      isRush: false,
      deadlineMinutesFromNow: 90,
    },
    ws,
  );
  assert.equal(invAuditApprove.order.savingsAmount, 0);
  const invApproved = await approveOrder(
    invAuditApprove.order.id,
    {
      convertAccidentalColorToBw: true,
      autoScaleNarrowMargin: false,
      splitPaperTrays: false,
      rushDecision: null,
    },
    { workspaceId: ws, expectedQueueVersion: invAuditApprove.queueVersion },
  );
  assert.equal(invApproved.order.quoteFinal, invApproved.order.quoteStandard);
  assert.equal(invApproved.order.savingsAmount, 0);

  const invAuditHold = await runAuditAgent(
    {
      inspection: invInspection,
      customerName: "Inverted Hold",
      customerPhone: "0812-0000-0206",
      bindingType: "NONE",
      coverColor: "NONE",
      isRush: false,
      deadlineMinutesFromNow: 90,
    },
    ws,
  );
  const invHeld = await holdOrder(
    invAuditHold.order.id,
    "Cek harga terbalik",
    { convertAccidentalColorToBw: true },
    ws,
    { expectedQueueVersion: invAuditHold.queueVersion },
  );
  assert.equal(invHeld.order.quoteFinal, invHeld.order.quoteStandard);
  assert.equal(invHeld.order.savingsAmount, 0);
});

test("v6.0 regressions: R3-P0-05 job locks, R3-P1-01 A4/Letter quote labels, R3-P1-04 STEPLES batch, R3-P1-06 note directives", async () => {
  const { NextRequest } = await import("next/server");
  const { PATCH: patchJob } = await import("@/app/api/machine-jobs/[id]/route");
  const { PATCH: patchInventory } = await import("@/app/api/inventory/route");
  const { ensureWorkspaceSeeded } = await import("@/db/queries");
  const { computeLiveQuote } = await import("../format");
  const { runAuditAgent, approveOrder } = await import("./runner");

  // R3-P1-01: clean A4 quote label and Letter label clarity
  const a4OnlyQuote = computeLiveQuote(
    makeInspection([makePage({ pageNumber: 1, paperSize: "A4", colorType: "BW" })]),
    PRICING_RULES,
    "NONE",
    false,
    false,
  );
  assert.equal(a4OnlyQuote.lines[0]?.label, "Cetak BW A4");

  const withLetterQuote = computeLiveQuote(
    makeInspection([
      makePage({ pageNumber: 1, paperSize: "A4", colorType: "BW" }),
      makePage({ pageNumber: 2, paperSize: "LETTER", colorType: "BW" }),
    ]),
    PRICING_RULES,
    "NONE",
    false,
    false,
  );
  assert.equal(withLetterQuote.lines[0]?.label, "Cetak BW A4/Letter (tarif A4)");

  // R3-P1-04: STEPLES batch duration 50 copies = 20 min (not 100)
  const steples50 = simulateMachineSchedule({
    inspection: makeInspection([makePage({ pageNumber: 1, colorType: "BW" })]),
    bindingType: "STEPLES",
    isRush: false,
    copies: 50,
    existingJobs: [],
    existingOrders: [],
    now: new Date("2026-12-30T04:00:00.000Z"),
    newOrderDeadlineAt: "2026-12-30T08:00:00.000Z",
  });
  const bindPlan = steples50.regularPlan.find((p) => p.machineType === "BINDING_STATION");
  assert.equal(bindPlan?.estimatedMinutes, 20);

  // R3-P1-06: spiral plastik does NOT map to SPIRAL and all 5 directives flagged
  const r3Note = parseCustomerNote(
    "spiral plastik, faktur pajak, amplop soal, transfer bendahara, lusa pagi",
    { bindingType: "NONE", coverColor: "NONE", isRush: false, deadlineMinutesFromNow: 60 },
  );
  assert.equal(r3Note.bindingType, "NONE");
  const uText = (r3Note.unsupportedDirectives ?? []).join(" | ").toLowerCase();
  for (const needle of [
    "spiral plastik",
    "faktur pajak",
    "amplop soal",
    "transfer bendahara",
    "lusa pagi",
  ]) {
    assert.ok(uText.includes(needle), `Missing unsupported directive: ${needle} in ${uText}`);
  }

  // R3-P0-05: 1 active IN_PROGRESS job per machine + BINDING_STATION print dependency
  const ws = `test-v6-${Date.now()}`;
  await ensureWorkspaceSeeded(ws);
  await patchInventory(
    new NextRequest("http://localhost/api/inventory", {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ sku: "KERTAS_A4", stockQty: 500 }),
    }),
  );

  const a1 = await runAuditAgent(
    {
      inspection: makeInspection([
        makePage({ pageNumber: 1, paperSize: "A4", colorType: "BW" }),
        makePage({ pageNumber: 2, paperSize: "A4", colorType: "FULL_COLOR", colorRatio: 0.25 }),
      ]),
      customerName: "Order Satu",
      customerPhone: "0812-0000-0301",
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: false,
      deadlineMinutesFromNow: 120,
    },
    ws,
  );
  const app1 = await approveOrder(
    a1.order.id,
    { convertAccidentalColorToBw: false, autoScaleNarrowMargin: false, splitPaperTrays: false, rushDecision: null },
    { workspaceId: ws, expectedQueueVersion: a1.queueVersion },
  );
  const a2 = await runAuditAgent(
    {
      inspection: makeInspection([makePage({ pageNumber: 1, paperSize: "A4", colorType: "BW" })]),
      customerName: "Order Dua",
      customerPhone: "0812-0000-0302",
      bindingType: "NONE",
      coverColor: "NONE",
      isRush: false,
      deadlineMinutesFromNow: 120,
    },
    ws,
  );
  const app2 = await approveOrder(
    a2.order.id,
    { convertAccidentalColorToBw: false, autoScaleNarrowMargin: false, splitPaperTrays: false, rushDecision: null },
    { workspaceId: ws, expectedQueueVersion: a2.queueVersion },
  );

  const bw1 = app1.order.machineJobs.find((j) => j.machineType === "BW_PRINTER")!;
  const col1 = app1.order.machineJobs.find((j) => j.machineType === "COLOR_PRINTER")!;
  const bind1 = app1.order.machineJobs.find((j) => j.machineType === "BINDING_STATION")!;
  const bw2 = app2.order.machineJobs.find((j) => j.machineType === "BW_PRINTER")!;

  const startBw1 = await patchJob(
    new NextRequest(`http://localhost/api/machine-jobs/${bw1.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ status: "IN_PROGRESS" }),
    }),
    { params: Promise.resolve({ id: bw1.id }) },
  );
  assert.equal(startBw1.status, 200);

  // Second BW job while bw1 is IN_PROGRESS -> 409
  const startBw2Conflict = await patchJob(
    new NextRequest(`http://localhost/api/machine-jobs/${bw2.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ status: "IN_PROGRESS" }),
    }),
    { params: Promise.resolve({ id: bw2.id }) },
  );
  assert.equal(startBw2Conflict.status, 409);

  // Binding before BW & Color COMPLETED -> 409
  const startBindEarly = await patchJob(
    new NextRequest(`http://localhost/api/machine-jobs/${bind1.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ status: "IN_PROGRESS" }),
    }),
    { params: Promise.resolve({ id: bind1.id }) },
  );
  assert.equal(startBindEarly.status, 409);

  // Finish BW & Color -> Binding succeeds 200
  const doneBw1 = await patchJob(
    new NextRequest(`http://localhost/api/machine-jobs/${bw1.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ status: "COMPLETED" }),
    }),
    { params: Promise.resolve({ id: bw1.id }) },
  );
  assert.equal(doneBw1.status, 200);
  const doneCol1 = await patchJob(
    new NextRequest(`http://localhost/api/machine-jobs/${col1.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ status: "COMPLETED" }),
    }),
    { params: Promise.resolve({ id: col1.id }) },
  );
  assert.equal(doneCol1.status, 200);
  const startBindOk = await patchJob(
    new NextRequest(`http://localhost/api/machine-jobs/${bind1.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({ status: "IN_PROGRESS" }),
    }),
    { params: Promise.resolve({ id: bind1.id }) },
  );
  assert.equal(startBindOk.status, 200);
});

test("Audit gap ports on v6.0 main: eco/directive negation, Gemini negative/empty tokens, scheduler NaN safety, 15s deadlineAt, ORDER_STATE_CONFLICT, and INVALID_PHONE", async () => {
  const { runAuditAgent, approveOrder, holdOrder } = await import("./runner");
  const { commitOrderAndDispatch, AgentHttpError } = await import("./tools");
  const { computeScheduleWithReplan } = await import("./scheduler");
  const { validateGeminiSummaryAmounts } = await import("./gemini");
  const { webhookStatusLabel } = await import("../format");
  const { POST: postAudit } = await import("@/app/api/agent/audit/route");
  const { resetDemoDatabase } = await import("../../db/seed");
  const { NextRequest } = await import("next/server");

  // 1. Eco post-subject negation & di- prefix directive negation
  const fb = { bindingType: "NONE" as const, coverColor: "NONE" as const, isRush: false, deadlineMinutesFromNow: 60 };
  assert.equal(parseCustomerNote("Mohon hemat, tetapi jangan jadikan link biru hitam putih", fb).preferEcoBw, false);
  assert.equal(parseCustomerNote("Link biru jangan diubah ke BW", fb).preferEcoBw, false);
  assert.deepEqual(parseCustomerNote("jangan di-laminating", fb).unsupportedDirectives, []);

  // 2. Gemini negative & empty/alpha currency tokens rejected while normal summaries pass
  const q = {
    standardTotal: 20_000,
    ecoTotal: 15_000,
    savingsAmount: 5_000,
    bindingFee: 2_000,
    rushFee: 5_000,
    bwCount: 30,
    colorCount: 6,
    accidentalColorCount: 4,
    lines: [],
  };
  for (const bad of ["Total Rp -15.000", "Total -Rp15.000", "Total -15.000 rupiah", "Total Rp", "Total IDR", "Total Rpabc", "Total IDRabc"]) {
    assert.equal(validateGeminiSummaryAmounts(bad, q), false, bad);
  }
  for (const ok of [
    "Order #CT-015 (skripsi.pdf, 36 hal.) total Rp20.000, atau Rp15.000 jika link biru ke BW.",
    "Estimasi 14.30 WIB, 120 hal. (2.45 MB), berperan baik, total Rp20.000,00 atau IDR 15.000.",
  ]) {
    assert.equal(validateGeminiSummaryAmounts(ok, q), true, ok);
  }

  // 3. Scheduler does not throw RangeError on NaN estimatedMinutes
  const now = new Date("2026-05-10T10:00:00Z");
  const baseInsp = makeInspection([makePage({ pageNumber: 1 })]);
  assert.doesNotThrow(() =>
    computeScheduleWithReplan({
      inspection: baseInsp,
      bindingType: "LAKBAN",
      isRush: true,
      existingJobs: [{ id: "j-nan", orderId: "o-nan", machineType: "BINDING_STATION", pageRanges: "1", paperSize: "A4", estimatedMinutes: Number.NaN, startAt: "bad", endAt: "bad", status: "QUEUED", isDelayed: false }],
      existingOrders: [{ id: "o-nan", orderCode: "#1", customerName: "x", deadlineAt: new Date(now.getTime() + 600_000).toISOString(), status: "APPROVED", createdAt: now.toISOString() }],
      now,
    }),
  );

  // 4. 15s past deadlineAt rejected, INVALID_PHONE WA status + label, and ORDER_STATE_CONFLICT on repeat 409s
  assert.equal(webhookStatusLabel("INVALID_PHONE"), "Nomor WA tidak valid");
  const ws = `ws-v6-gap-${Date.now()}`;
  await resetDemoDatabase(ws);
  const pastRes = await postAudit(
    new NextRequest("http://localhost/api/agent/audit", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `ct_workspace_id=${ws}` },
      body: JSON.stringify({
        inspection: baseInsp,
        customerName: "Past",
        customerPhone: "081234567890",
        bindingType: "NONE",
        coverColor: "NONE",
        isRush: false,
        deadlineAt: new Date(Date.now() - 30_000).toISOString(),
      }),
    }),
  );
  assert.equal(pastRes.status, 400);

  const audited = await runAuditAgent(
    {
      inspection: baseInsp,
      customerName: "Bad Phone",
      customerPhone: "0812",
      bindingType: "NONE",
      coverColor: "NONE",
      isRush: false,
      deadlineMinutesFromNow: 90,
      customerNote: "",
    },
    ws,
  );
  const held = await holdOrder(audited.order.id, "Konfirmasi", undefined, ws);
  assert.equal(held.waNotification.webhookStatus, "INVALID_PHONE");

  const dec = { convertAccidentalColorToBw: false, autoScaleNarrowMargin: false, splitPaperTrays: false, rushDecision: null };
  await assert.rejects(
    () => approveOrder(audited.order.id, dec, { workspaceId: ws }),
    (err: unknown) => err instanceof AgentHttpError && err.status === 409 && err.code === "ORDER_STATE_CONFLICT",
  );
  await assert.rejects(
    () => holdOrder(audited.order.id, "Again", undefined, ws),
    (err: unknown) => err instanceof AgentHttpError && err.status === 409 && err.code === "ORDER_STATE_CONFLICT",
  );
  await assert.rejects(
    () => commitOrderAndDispatch(audited.order.id, dec, ws),
    (err: unknown) => err instanceof AgentHttpError && err.status === 409 && err.code === "ORDER_STATE_CONFLICT",
  );
});
