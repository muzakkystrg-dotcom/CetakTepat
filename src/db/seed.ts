import { eq } from "drizzle-orm";
import { DEFAULT_PRICING } from "../lib/constants";
import { DEFAULT_WORKSPACE_ID } from "../lib/workspace";
import { ensureSchema, getDb } from "./index";
import {
  agentTraces,
  inventoryItems,
  machineJobs,
  orderPages,
  orders,
  pricingRules,
  waNotifications,
} from "./schema";

function addMinutes(base: Date, minutes: number): string {
  return new Date(base.getTime() + minutes * 60_000).toISOString();
}

function buildSeededOrderTraces(params: {
  pfx: string;
  workspaceId: string;
  orderKey: string;
  orderId: string;
  createdAt: Date;
  noteSummary: string;
  notePayload: Record<string, unknown>;
  pageCount: number;
  bwPages: number;
  colorPages: number;
  inspectSummary: string;
  quoteTotal: number;
  bindingLabel: string;
  stockSummary: string;
  scheduleSummary: string;
  riskSummary: string;
  dispatchSummary: string;
}) {
  const {
    pfx,
    workspaceId,
    orderKey,
    orderId,
    createdAt,
    noteSummary,
    notePayload,
    pageCount,
    bwPages,
    colorPages,
    inspectSummary,
    quoteTotal,
    bindingLabel,
    stockSummary,
    scheduleSummary,
    riskSummary,
    dispatchSummary,
  } = params;

  const t = (offsetSec: number) =>
    new Date(createdAt.getTime() + offsetSec * 1000).toISOString();

  return [
    {
      id: `${pfx}tr-${orderKey}-1`,
      workspaceId,
      orderId,
      stepIndex: 1,
      phase: "OBSERVATION",
      toolName: "parse_customer_note",
      summary: noteSummary,
      payloadJson: JSON.stringify(notePayload),
      durationMs: 14,
      createdAt: t(2),
    },
    {
      id: `${pfx}tr-${orderKey}-2`,
      workspaceId,
      orderId,
      stepIndex: 2,
      phase: "OBSERVATION",
      toolName: "inspect_pdf_document",
      summary: inspectSummary,
      payloadJson: JSON.stringify({
        pageCount,
        paperSizes: ["A4"],
        bwPages,
        accidentalColorPages: 0,
        fullColorPages: colorPages,
        marginRiskPages: [],
      }),
      durationMs: 162,
      createdAt: t(6),
    },
    {
      id: `${pfx}tr-${orderKey}-3`,
      workspaceId,
      orderId,
      stepIndex: 3,
      phase: "OBSERVATION",
      toolName: "calculate_print_quote",
      summary: `Total standar Rp${quoteTotal.toLocaleString("id-ID")} (${bindingLabel}, tanpa biaya kilat).`,
      payloadJson: JSON.stringify({
        standardTotal: quoteTotal,
        ecoTotal: quoteTotal,
        savingsAmount: 0,
      }),
      durationMs: 9,
      createdAt: t(8),
    },
    {
      id: `${pfx}tr-${orderKey}-4`,
      workspaceId,
      orderId,
      stepIndex: 4,
      phase: "OBSERVATION",
      toolName: "check_consumable_stock",
      summary: stockSummary,
      payloadJson: JSON.stringify({ sufficient: true, pageCount }),
      durationMs: 11,
      createdAt: t(10),
    },
    {
      id: `${pfx}tr-${orderKey}-5`,
      workspaceId,
      orderId,
      stepIndex: 5,
      phase: "OBSERVATION",
      toolName: "simulate_machine_schedule",
      summary: scheduleSummary,
      payloadJson: JSON.stringify({ hasConflict: false }),
      durationMs: 18,
      createdAt: t(12),
    },
    {
      id: `${pfx}tr-${orderKey}-6`,
      workspaceId,
      orderId,
      stepIndex: 6,
      phase: "OBSERVATION",
      toolName: "detect_print_risks",
      summary: riskSummary,
      payloadJson: JSON.stringify({ critical: 0, warning: 0 }),
      durationMs: 7,
      createdAt: t(14),
    },
    {
      id: `${pfx}tr-${orderKey}-7`,
      workspaceId,
      orderId,
      stepIndex: 7,
      phase: "HITL_PAUSE",
      toolName: "hitl_approval_gate",
      summary: "Berhenti sebelum cetak untuk menunggu persetujuan operator.",
      payloadJson: JSON.stringify({ status: "AWAITING_APPROVAL" }),
      durationMs: 0,
      createdAt: t(15),
    },
    {
      id: `${pfx}tr-${orderKey}-8`,
      workspaceId,
      orderId,
      stepIndex: 8,
      phase: "HUMAN_DECISION",
      toolName: "human_approval_gate",
      summary: "Operator menyetujui pesanan untuk langsung masuk antrean produksi.",
      payloadJson: JSON.stringify({ decision: "APPROVE" }),
      durationMs: 0,
      createdAt: t(48),
    },
    {
      id: `${pfx}tr-${orderKey}-9`,
      workspaceId,
      orderId,
      stepIndex: 9,
      phase: "ACTION_EXECUTED",
      toolName: "commit_order_and_dispatch",
      summary: dispatchSummary,
      payloadJson: JSON.stringify({ total: quoteTotal, status: "APPROVED" }),
      durationMs: 84,
      createdAt: t(52),
    },
  ];
}

export async function resetDemoDatabase(
  workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<void> {
  await ensureSchema();
  const db = await getDb();
  const pfx = workspaceId === DEFAULT_WORKSPACE_ID ? "" : `${workspaceId}__`;

  // Delete only this workspace's rows in FK-safe child-first order.
  await db.delete(waNotifications).where(eq(waNotifications.workspaceId, workspaceId));
  await db.delete(agentTraces).where(eq(agentTraces.workspaceId, workspaceId));
  await db.delete(machineJobs).where(eq(machineJobs.workspaceId, workspaceId));
  await db.delete(orderPages).where(eq(orderPages.workspaceId, workspaceId));
  await db.delete(orders).where(eq(orders.workspaceId, workspaceId));
  await db.delete(inventoryItems).where(eq(inventoryItems.workspaceId, workspaceId));
  await db.delete(pricingRules).where(eq(pricingRules.workspaceId, workspaceId));

  await db.insert(pricingRules).values([
    {
      id: `${pfx}pr-bw-a4`,
      workspaceId,
      ruleKey: "BW_A4",
      label: "Cetak Hitam-Putih A4",
      unitPrice: DEFAULT_PRICING.BW_A4,
    },
    {
      id: `${pfx}pr-bw-f4`,
      workspaceId,
      ruleKey: "BW_F4",
      label: "Cetak Hitam-Putih F4/Folio",
      unitPrice: DEFAULT_PRICING.BW_F4,
    },
    {
      id: `${pfx}pr-color-a4`,
      workspaceId,
      ruleKey: "COLOR_A4",
      label: "Cetak Warna A4",
      unitPrice: DEFAULT_PRICING.COLOR_A4,
    },
    {
      id: `${pfx}pr-color-f4`,
      workspaceId,
      ruleKey: "COLOR_F4",
      label: "Cetak Warna F4/Folio",
      unitPrice: DEFAULT_PRICING.COLOR_F4,
    },
    {
      id: `${pfx}pr-bind-lakban`,
      workspaceId,
      ruleKey: "BINDING_LAKBAN",
      label: "Jilid Lakban",
      unitPrice: DEFAULT_PRICING.BINDING_LAKBAN,
    },
    {
      id: `${pfx}pr-bind-soft`,
      workspaceId,
      ruleKey: "BINDING_SOFT_COVER",
      label: "Jilid Soft Cover",
      unitPrice: DEFAULT_PRICING.BINDING_SOFT_COVER,
    },
    {
      id: `${pfx}pr-bind-hard`,
      workspaceId,
      ruleKey: "BINDING_HARD_COVER",
      label: "Jilid Hard Cover",
      unitPrice: DEFAULT_PRICING.BINDING_HARD_COVER,
    },
    {
      id: `${pfx}pr-rush`,
      workspaceId,
      ruleKey: "RUSH_FEE",
      label: "Biaya Prioritas Kilat",
      unitPrice: DEFAULT_PRICING.RUSH_FEE,
    },
  ]);

  await db.insert(inventoryItems).values([
    {
      id: `${pfx}inv-a4`,
      workspaceId,
      sku: "KERTAS_A4",
      name: "Kertas HVS A4 80gsm",
      category: "PAPER",
      stockQty: 500,
      unit: "lbr",
      lowStockThreshold: 100,
    },
    {
      id: `${pfx}inv-f4`,
      workspaceId,
      sku: "KERTAS_F4",
      name: "Kertas HVS F4/Folio 80gsm",
      category: "PAPER",
      stockQty: 10,
      unit: "lbr",
      lowStockThreshold: 50,
    },
    {
      id: `${pfx}inv-cov-biru`,
      workspaceId,
      sku: "COVER_BIRU",
      name: "Cover Jilid Biru",
      category: "COVER",
      stockQty: 15,
      unit: "pcs",
      lowStockThreshold: 5,
    },
    {
      id: `${pfx}inv-cov-merah`,
      workspaceId,
      sku: "COVER_MERAH",
      name: "Cover Jilid Merah",
      category: "COVER",
      stockQty: 10,
      unit: "pcs",
      lowStockThreshold: 5,
    },
    {
      id: `${pfx}inv-cov-hijau`,
      workspaceId,
      sku: "COVER_HIJAU",
      name: "Cover Jilid Hijau",
      category: "COVER",
      stockQty: 8,
      unit: "pcs",
      lowStockThreshold: 5,
    },
    {
      id: `${pfx}inv-cov-kuning`,
      workspaceId,
      sku: "COVER_KUNING",
      name: "Cover Jilid Kuning",
      category: "COVER",
      stockQty: 6,
      unit: "pcs",
      lowStockThreshold: 5,
    },
  ]);

  const now = new Date();
  now.setSeconds(0, 0);

  const ord012Id = `${pfx}ord-ct-012`;
  const ord013Id = `${pfx}ord-ct-013`;
  const ord014Id = `${pfx}ord-ct-014`;

  const created012 = new Date(now.getTime() - 22 * 60_000);
  const created013 = new Date(now.getTime() - 16 * 60_000);
  const created014 = new Date(now.getTime() - 9 * 60_000);

  // Seed 3 active orders queued across the 3 machines so Scenario 3 preempts #CT-014 past its deadline.
  await db.insert(orders).values([
    {
      id: ord012Id,
      workspaceId,
      orderCode: "#CT-012",
      customerName: "Sari Wijaya",
      customerPhone: "0812-0000-0102",
      fileName: "makalah-ekonomi-sari.pdf",
      pageCount: 28,
      bindingType: "LAKBAN",
      coverColor: "NONE",
      isRush: false,
      deadlineAt: addMinutes(now, 60),
      customerNote: "Print BW biasa, jilid lakban hitam.",
      status: "APPROVED",
      quoteStandard: 12400,
      quoteFinal: 12400,
      savingsAmount: 0,
      riskSummaryJson: JSON.stringify([
        {
          id: "ok-ct-012",
          severity: "OK",
          code: "CLEAN_PREFLIGHT",
          title: "Dokumen siap cetak",
          detail: "Semua 28 halaman A4 BW dengan margin kiri aman (>= 20 mm).",
        },
      ]),
      hitlDecisionsJson: JSON.stringify({
        convertAccidentalColorToBw: false,
        autoScaleNarrowMargin: false,
        splitPaperTrays: false,
        rushDecision: "ACCEPT_AND_PREEMPT",
      }),
      auditQueueVersion: null,
      createdAt: created012.toISOString(),
    },
    {
      id: ord013Id,
      workspaceId,
      orderCode: "#CT-013",
      customerName: "Fajar Nugroho",
      customerPhone: "0812-0000-0103",
      fileName: "proposal-kkn-fajar.pdf",
      pageCount: 16,
      bindingType: "SOFT_COVER",
      coverColor: "MERAH",
      isRush: false,
      deadlineAt: addMinutes(now, 50),
      customerNote: "Soft cover merah, halaman grafik warna penuh tetap warna.",
      status: "APPROVED",
      quoteStandard: 21600,
      quoteFinal: 21600,
      savingsAmount: 0,
      riskSummaryJson: JSON.stringify([
        {
          id: "ok-ct-013",
          severity: "OK",
          code: "CLEAN_PREFLIGHT",
          title: "Dokumen siap cetak",
          detail: "12 hal. BW + 4 hal. warna penuh A4, margin aman.",
        },
      ]),
      hitlDecisionsJson: JSON.stringify({
        convertAccidentalColorToBw: false,
        autoScaleNarrowMargin: false,
        splitPaperTrays: false,
        rushDecision: "ACCEPT_AND_PREEMPT",
      }),
      auditQueueVersion: null,
      createdAt: created013.toISOString(),
    },
    {
      id: ord014Id,
      workspaceId,
      orderCode: "#CT-014",
      customerName: "Budi Santoso",
      customerPhone: "0812-0000-0104",
      fileName: "draft-skripsi-budi.pdf",
      pageCount: 48,
      bindingType: "SOFT_COVER",
      coverColor: "BIRU",
      isRush: false,
      deadlineAt: addMinutes(now, 38),
      customerNote: "Diambil sebelum bimbingan jam berikutnya.",
      status: "APPROVED",
      quoteStandard: 36000,
      quoteFinal: 36000,
      savingsAmount: 0,
      riskSummaryJson: JSON.stringify([
        {
          id: "ok-ct-014",
          severity: "OK",
          code: "CLEAN_PREFLIGHT",
          title: "Dokumen siap cetak",
          detail: "40 hal. BW + 8 hal. warna penuh A4, margin aman.",
        },
      ]),
      hitlDecisionsJson: JSON.stringify({
        convertAccidentalColorToBw: false,
        autoScaleNarrowMargin: false,
        splitPaperTrays: false,
        rushDecision: "ACCEPT_AND_PREEMPT",
      }),
      auditQueueVersion: null,
      createdAt: created014.toISOString(),
    },
  ]);

  const seededPages = [
    ...Array.from({ length: 28 }, (_, idx) => ({
      workspaceId,
      orderId: ord012Id,
      pageNumber: idx + 1,
      paperSize: "A4",
      widthMm: 210,
      heightMm: 297,
      colorType: "BW",
      colorRatio: 0,
      leftMarginMm: 22,
      marginRisk: false,
    })),
    ...Array.from({ length: 16 }, (_, idx) => {
      const page = idx + 1;
      const isColor = page >= 5 && page <= 8;
      return {
        workspaceId,
        orderId: ord013Id,
        pageNumber: page,
        paperSize: "A4",
        widthMm: 210,
        heightMm: 297,
        colorType: isColor ? "FULL_COLOR" : "BW",
        colorRatio: isColor ? 0.14 : 0,
        leftMarginMm: 21.5,
        marginRisk: false,
      };
    }),
    ...Array.from({ length: 48 }, (_, idx) => {
      const page = idx + 1;
      const isColor = page >= 17 && page <= 24;
      return {
        workspaceId,
        orderId: ord014Id,
        pageNumber: page,
        paperSize: "A4",
        widthMm: 210,
        heightMm: 297,
        colorType: isColor ? "FULL_COLOR" : "BW",
        colorRatio: isColor ? 0.12 : 0,
        leftMarginMm: 22,
        marginRisk: false,
      };
    }),
  ];

  // Chunk inserts to stay under Cloudflare D1's 100 bind-parameter limit per statement (8 rows x 10 cols = 80).
  for (let i = 0; i < seededPages.length; i += 8) {
    await db.insert(orderPages).values(seededPages.slice(i, i + 8));
  }

  // Dependency-aware initial schedule across 3 machines.
  await db.insert(machineJobs).values([
    {
      id: `${pfx}job-012-bw`,
      workspaceId,
      orderId: ord012Id,
      machineType: "BW_PRINTER",
      pageRanges: "1-28",
      paperSize: "A4",
      estimatedMinutes: 1,
      startAt: addMinutes(now, 0),
      endAt: addMinutes(now, 1),
      status: "QUEUED",
      isDelayed: false,
    },
    {
      id: `${pfx}job-012-bind`,
      workspaceId,
      orderId: ord012Id,
      machineType: "BINDING_STATION",
      pageRanges: "1-28",
      paperSize: "A4",
      estimatedMinutes: 4,
      startAt: addMinutes(now, 1),
      endAt: addMinutes(now, 5),
      status: "QUEUED",
      isDelayed: false,
    },
    {
      id: `${pfx}job-013-bw`,
      workspaceId,
      orderId: ord013Id,
      machineType: "BW_PRINTER",
      pageRanges: "1-4, 9-16",
      paperSize: "A4",
      estimatedMinutes: 1,
      startAt: addMinutes(now, 1),
      endAt: addMinutes(now, 2),
      status: "QUEUED",
      isDelayed: false,
    },
    {
      id: `${pfx}job-013-color`,
      workspaceId,
      orderId: ord013Id,
      machineType: "COLOR_PRINTER",
      pageRanges: "5-8",
      paperSize: "A4",
      estimatedMinutes: 1,
      startAt: addMinutes(now, 0),
      endAt: addMinutes(now, 1),
      status: "QUEUED",
      isDelayed: false,
    },
    {
      id: `${pfx}job-013-bind`,
      workspaceId,
      orderId: ord013Id,
      machineType: "BINDING_STATION",
      pageRanges: "1-16",
      paperSize: "A4",
      estimatedMinutes: 12,
      startAt: addMinutes(now, 5),
      endAt: addMinutes(now, 17),
      status: "QUEUED",
      isDelayed: false,
    },
    {
      id: `${pfx}job-014-bw`,
      workspaceId,
      orderId: ord014Id,
      machineType: "BW_PRINTER",
      pageRanges: "1-16, 25-48",
      paperSize: "A4",
      estimatedMinutes: 1,
      startAt: addMinutes(now, 2),
      endAt: addMinutes(now, 3),
      status: "QUEUED",
      isDelayed: false,
    },
    {
      id: `${pfx}job-014-color`,
      workspaceId,
      orderId: ord014Id,
      machineType: "COLOR_PRINTER",
      pageRanges: "17-24",
      paperSize: "A4",
      estimatedMinutes: 1,
      startAt: addMinutes(now, 1),
      endAt: addMinutes(now, 2),
      status: "QUEUED",
      isDelayed: false,
    },
    {
      id: `${pfx}job-014-bind`,
      workspaceId,
      orderId: ord014Id,
      machineType: "BINDING_STATION",
      pageRanges: "1-48",
      paperSize: "A4",
      estimatedMinutes: 12,
      startAt: addMinutes(now, 17),
      endAt: addMinutes(now, 29),
      status: "QUEUED",
      isDelayed: false,
    },
  ]);

  const seededTraces = [
    ...buildSeededOrderTraces({
      pfx,
      workspaceId,
      orderKey: "012",
      orderId: ord012Id,
      createdAt: created012,
      noteSummary: "Catatan meminta cetak BW dan jilid lakban hitam (reguler).",
      notePayload: { bindingType: "LAKBAN", coverColor: "NONE", isRush: false },
      pageCount: 28,
      bwPages: 28,
      colorPages: 0,
      inspectSummary: "28 hal. A4 BW, margin kiri aman (>= 22 mm).",
      quoteTotal: 12400,
      bindingLabel: "Jilid Lakban",
      stockSummary: "Stok Kertas A4 mencukupi untuk 28 lembar.",
      scheduleSummary: "Printer BW 1 mnt + Meja Jilid 4 mnt, aman sebelum tenggat +60 mnt.",
      riskSummary: "Tidak ada risiko kritis atau peringatan.",
      dispatchSummary: "Disetujui operator. Tiket diterbitkan ke Printer BW dan Meja Jilid.",
    }),
    ...buildSeededOrderTraces({
      pfx,
      workspaceId,
      orderKey: "013",
      orderId: ord013Id,
      createdAt: created013,
      noteSummary: "Catatan meminta Soft Cover Merah, grafik warna penuh tetap berwarna.",
      notePayload: { bindingType: "SOFT_COVER", coverColor: "MERAH", isRush: false },
      pageCount: 16,
      bwPages: 12,
      colorPages: 4,
      inspectSummary: "16 hal. A4 (12 BW, 4 warna penuh), margin kiri aman (>= 21.5 mm).",
      quoteTotal: 21600,
      bindingLabel: "Soft Cover Merah",
      stockSummary: "Stok Kertas A4 dan Cover Jilid Merah mencukupi.",
      scheduleSummary: "BW 1 mnt, Warna 1 mnt, Meja Jilid 12 mnt, aman sebelum tenggat +50 mnt.",
      riskSummary: "Tidak ada risiko kritis atau peringatan.",
      dispatchSummary:
        "Disetujui operator. Tiket diterbitkan ke Printer BW, Printer Warna, dan Meja Jilid.",
    }),
    ...buildSeededOrderTraces({
      pfx,
      workspaceId,
      orderKey: "014",
      orderId: ord014Id,
      createdAt: created014,
      noteSummary: "Catatan meminta selesai sebelum bimbingan jam berikutnya (Soft Cover Biru).",
      notePayload: { bindingType: "SOFT_COVER", coverColor: "BIRU", isRush: false },
      pageCount: 48,
      bwPages: 40,
      colorPages: 8,
      inspectSummary: "48 hal. A4 (40 BW, 8 warna penuh), margin kiri aman (>= 22 mm).",
      quoteTotal: 36000,
      bindingLabel: "Soft Cover Biru",
      stockSummary: "Stok Kertas A4 dan Cover Jilid Biru mencukupi.",
      scheduleSummary: "BW 1 mnt, Warna 1 mnt, Meja Jilid 12 mnt, selesai sebelum tenggat +38 mnt.",
      riskSummary: "Tidak ada risiko kritis atau peringatan.",
      dispatchSummary:
        "Disetujui operator. Tiket diterbitkan ke Printer BW, Printer Warna, dan Meja Jilid.",
    }),
  ];

  // Chunk trace inserts (10 rows x 10 cols = 100 params max on D1).
  for (let i = 0; i < seededTraces.length; i += 8) {
    await db.insert(agentTraces).values(seededTraces.slice(i, i + 8));
  }

  await db.insert(waNotifications).values([
    {
      id: `${pfx}wa-seed-012`,
      workspaceId,
      orderId: ord012Id,
      recipientName: "Sari Wijaya",
      recipientPhone: "0812-0000-0102",
      messageBody:
        "Halo Sari Wijaya, pesanan #CT-012 (28 hal. A4 BW + Jilid Lakban) telah disetujui dan masuk antrean cetak. Total: Rp12.400. Terima kasih!",
      webhookStatus: "SIMULATED_SENT",
      sentAt: addMinutes(now, -20),
    },
  ]);
}
