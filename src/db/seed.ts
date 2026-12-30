import { DEFAULT_PRICING } from "../lib/constants";
import { DEFAULT_WORKSPACE_ID } from "../lib/workspace";
import { ensureSchema, executeAtomicBatch, type AtomicSqlStatement } from "./index";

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

function buildSeedStatements(
  workspaceId: string,
  mode: "reset" | "ignore",
): AtomicSqlStatement[] {
  const pfx = workspaceId === DEFAULT_WORKSPACE_ID ? "" : `${workspaceId}__`;
  const insertVerb = mode === "ignore" ? "INSERT OR IGNORE" : "INSERT";
  const statements: AtomicSqlStatement[] = [];

  if (mode === "reset") {
    statements.push(
      { sql: "DELETE FROM wa_notifications WHERE workspace_id = ?", params: [workspaceId] },
      { sql: "DELETE FROM agent_traces WHERE workspace_id = ?", params: [workspaceId] },
      { sql: "DELETE FROM machine_jobs WHERE workspace_id = ?", params: [workspaceId] },
      { sql: "DELETE FROM order_pages WHERE workspace_id = ?", params: [workspaceId] },
      { sql: "DELETE FROM order_decisions WHERE workspace_id = ?", params: [workspaceId] },
      { sql: "DELETE FROM orders WHERE workspace_id = ?", params: [workspaceId] },
      { sql: "DELETE FROM inventory_items WHERE workspace_id = ?", params: [workspaceId] },
      { sql: "DELETE FROM pricing_rules WHERE workspace_id = ?", params: [workspaceId] },
      { sql: "DELETE FROM workspace_revisions WHERE workspace_id = ?", params: [workspaceId] },
    );
  }

  const now = new Date();
  now.setSeconds(0, 0);
  const nowIso = now.toISOString();

  statements.push({
    sql: `${insertVerb} INTO workspace_revisions (workspace_id, revision, updated_at) VALUES (?, ?, ?)`,
    params: [workspaceId, 1, nowIso],
  });

  const pricingRows = [
    ["pr-bw-a4", "BW_A4", "Cetak Hitam-Putih A4", DEFAULT_PRICING.BW_A4],
    ["pr-bw-f4", "BW_F4", "Cetak Hitam-Putih F4/Folio", DEFAULT_PRICING.BW_F4],
    ["pr-color-a4", "COLOR_A4", "Cetak Warna A4", DEFAULT_PRICING.COLOR_A4],
    ["pr-color-f4", "COLOR_F4", "Cetak Warna F4/Folio", DEFAULT_PRICING.COLOR_F4],
    ["pr-bind-steples", "BINDING_STEPLES", "Steples Pinggir", DEFAULT_PRICING.BINDING_STEPLES],
    ["pr-bind-lakban", "BINDING_LAKBAN", "Jilid Lakban", DEFAULT_PRICING.BINDING_LAKBAN],
    ["pr-bind-spiral", "BINDING_SPIRAL", "Spiral Kawat", DEFAULT_PRICING.BINDING_SPIRAL],
    ["pr-bind-soft", "BINDING_SOFT_COVER", "Jilid Soft Cover", DEFAULT_PRICING.BINDING_SOFT_COVER],
    ["pr-bind-hard", "BINDING_HARD_COVER", "Jilid Hard Cover", DEFAULT_PRICING.BINDING_HARD_COVER],
    ["pr-rush", "RUSH_FEE", "Biaya Prioritas Kilat", DEFAULT_PRICING.RUSH_FEE],
  ] as const;

  for (const [id, ruleKey, label, unitPrice] of pricingRows) {
    statements.push({
      sql: `${insertVerb} INTO pricing_rules (id, workspace_id, rule_key, label, unit_price) VALUES (?, ?, ?, ?, ?)`,
      params: [`${pfx}${id}`, workspaceId, ruleKey, label, unitPrice],
    });
  }

  const invRows = [
    ["inv-a4", "KERTAS_A4", "Kertas HVS A4 80gsm", "PAPER", 500, "lbr", 100],
    ["inv-f4", "KERTAS_F4", "Kertas HVS F4/Folio 80gsm", "PAPER", 10, "lbr", 50],
    ["inv-cov-biru", "COVER_BIRU", "Cover Jilid Biru", "COVER", 15, "pcs", 5],
    ["inv-cov-merah", "COVER_MERAH", "Cover Jilid Merah", "COVER", 10, "pcs", 5],
    ["inv-cov-hijau", "COVER_HIJAU", "Cover Jilid Hijau", "COVER", 8, "pcs", 5],
    ["inv-cov-kuning", "COVER_KUNING", "Cover Jilid Kuning", "COVER", 6, "pcs", 5],
  ] as const;

  for (const [id, sku, name, category, stockQty, unit, threshold] of invRows) {
    statements.push({
      sql: `${insertVerb} INTO inventory_items (id, workspace_id, sku, name, category, stock_qty, unit, low_stock_threshold) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [`${pfx}${id}`, workspaceId, sku, name, category, stockQty, unit, threshold],
    });
  }

  const ord012Id = `${pfx}ord-ct-012`;
  const ord013Id = `${pfx}ord-ct-013`;
  const ord014Id = `${pfx}ord-ct-014`;

  const created012 = new Date(now.getTime() - 22 * 60_000);
  const created013 = new Date(now.getTime() - 16 * 60_000);
  const created014 = new Date(now.getTime() - 9 * 60_000);

  const nonRushDecisionsJson = JSON.stringify({
    convertAccidentalColorToBw: false,
    autoScaleNarrowMargin: false,
    splitPaperTrays: false,
    rushDecision: null,
  });

  const orderRows = [
    {
      id: ord012Id,
      code: "#CT-012",
      name: "Sari Wijaya",
      phone: "0812-0000-0102",
      file: "makalah-ekonomi-sari.pdf",
      pages: 28,
      binding: "LAKBAN",
      cover: "NONE",
      deadline: addMinutes(now, 60),
      note: "Print BW biasa, jilid lakban hitam.",
      quote: 12400,
      risks: JSON.stringify([
        {
          id: "ok-ct-012",
          severity: "OK",
          code: "CLEAN_PREFLIGHT",
          title: "Dokumen siap cetak",
          detail: "Semua 28 halaman A4 BW dengan margin kiri aman (>= 20 mm).",
        },
      ]),
      createdAt: created012.toISOString(),
    },
    {
      id: ord013Id,
      code: "#CT-013",
      name: "Fajar Nugroho",
      phone: "0812-0000-0103",
      file: "proposal-kkn-fajar.pdf",
      pages: 16,
      binding: "SOFT_COVER",
      cover: "MERAH",
      deadline: addMinutes(now, 50),
      note: "Soft cover merah, halaman grafik warna penuh tetap warna.",
      quote: 21600,
      risks: JSON.stringify([
        {
          id: "ok-ct-013",
          severity: "OK",
          code: "CLEAN_PREFLIGHT",
          title: "Dokumen siap cetak",
          detail: "12 hal. BW + 4 hal. warna penuh A4, margin aman.",
        },
      ]),
      createdAt: created013.toISOString(),
    },
    {
      id: ord014Id,
      code: "#CT-014",
      name: "Budi Santoso",
      phone: "0812-0000-0104",
      file: "draft-skripsi-budi.pdf",
      pages: 48,
      binding: "SOFT_COVER",
      cover: "BIRU",
      deadline: addMinutes(now, 38),
      note: "Diambil sebelum bimbingan jam berikutnya.",
      quote: 36000,
      risks: JSON.stringify([
        {
          id: "ok-ct-014",
          severity: "OK",
          code: "CLEAN_PREFLIGHT",
          title: "Dokumen siap cetak",
          detail: "40 hal. BW + 8 hal. warna penuh A4, margin aman.",
        },
      ]),
      createdAt: created014.toISOString(),
    },
  ];

  for (const o of orderRows) {
    statements.push({
      sql: `${insertVerb} INTO orders (
        id, workspace_id, order_code, customer_name, customer_phone, file_name,
        page_count, binding_type, cover_color, is_rush, deadline_at, customer_note,
        status, quote_standard, quote_final, savings_amount, risk_summary_json,
        hitl_decisions_json, audit_queue_version, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        o.id,
        workspaceId,
        o.code,
        o.name,
        o.phone,
        o.file,
        o.pages,
        o.binding,
        o.cover,
        0,
        o.deadline,
        o.note,
        "APPROVED",
        o.quote,
        o.quote,
        0,
        o.risks,
        nonRushDecisionsJson,
        null,
        o.createdAt,
      ],
    });
    statements.push({
      sql: `${insertVerb} INTO order_decisions (order_id, workspace_id, decision, created_at) VALUES (?, ?, ?, ?)`,
      params: [o.id, workspaceId, "APPROVED", o.createdAt],
    });
  }

  // Only insert order_pages in reset mode or when seeding fresh workspace (ignore skips cleanly via explicit check or id-free insert).
  const seededPages = [
    ...Array.from({ length: 28 }, (_, idx) => ({
      orderId: ord012Id,
      pageNumber: idx + 1,
      colorType: "BW",
      colorRatio: 0,
      leftMarginMm: 22,
    })),
    ...Array.from({ length: 16 }, (_, idx) => {
      const page = idx + 1;
      const isColor = page >= 5 && page <= 8;
      return {
        orderId: ord013Id,
        pageNumber: page,
        colorType: isColor ? "FULL_COLOR" : "BW",
        colorRatio: isColor ? 0.14 : 0,
        leftMarginMm: 21.5,
      };
    }),
    ...Array.from({ length: 48 }, (_, idx) => {
      const page = idx + 1;
      const isColor = page >= 17 && page <= 24;
      return {
        orderId: ord014Id,
        pageNumber: page,
        colorType: isColor ? "FULL_COLOR" : "BW",
        colorRatio: isColor ? 0.12 : 0,
        leftMarginMm: 22,
      };
    }),
  ];

  if (mode === "reset") {
    for (const p of seededPages) {
      statements.push({
        sql: `INSERT INTO order_pages (
          workspace_id, order_id, page_number, paper_size, width_mm, height_mm,
          color_type, color_ratio, left_margin_mm, margin_risk
        ) VALUES (?, ?, ?, 'A4', 210, 297, ?, ?, ?, 0)`,
        params: [workspaceId, p.orderId, p.pageNumber, p.colorType, p.colorRatio, p.leftMarginMm],
      });
    }
  } else {
    for (const p of seededPages) {
      statements.push({
        sql: `INSERT INTO order_pages (
          workspace_id, order_id, page_number, paper_size, width_mm, height_mm,
          color_type, color_ratio, left_margin_mm, margin_risk
        ) SELECT ?, ?, ?, 'A4', 210, 297, ?, ?, ?, 0
          WHERE NOT EXISTS (
            SELECT 1 FROM order_pages WHERE workspace_id = ? AND order_id = ? AND page_number = ?
          )`,
        params: [
          workspaceId,
          p.orderId,
          p.pageNumber,
          p.colorType,
          p.colorRatio,
          p.leftMarginMm,
          workspaceId,
          p.orderId,
          p.pageNumber,
        ],
      });
    }
  }

  const jobRows = [
    ["job-012-bw", ord012Id, "BW_PRINTER", "1-28", "A4", 1, addMinutes(now, 0), addMinutes(now, 1)],
    ["job-012-bind", ord012Id, "BINDING_STATION", "1-28", "A4", 4, addMinutes(now, 1), addMinutes(now, 5)],
    ["job-013-bw", ord013Id, "BW_PRINTER", "1-4, 9-16", "A4", 1, addMinutes(now, 1), addMinutes(now, 2)],
    ["job-013-color", ord013Id, "COLOR_PRINTER", "5-8", "A4", 1, addMinutes(now, 0), addMinutes(now, 1)],
    ["job-013-bind", ord013Id, "BINDING_STATION", "1-16", "A4", 12, addMinutes(now, 5), addMinutes(now, 17)],
    ["job-014-bw", ord014Id, "BW_PRINTER", "1-16, 25-48", "A4", 1, addMinutes(now, 2), addMinutes(now, 3)],
    ["job-014-color", ord014Id, "COLOR_PRINTER", "17-24", "A4", 1, addMinutes(now, 1), addMinutes(now, 2)],
    ["job-014-bind", ord014Id, "BINDING_STATION", "1-48", "A4", 12, addMinutes(now, 17), addMinutes(now, 29)],
  ] as const;

  for (const [id, orderId, machineType, pageRanges, paperSize, estMin, startAt, endAt] of jobRows) {
    statements.push({
      sql: `${insertVerb} INTO machine_jobs (
        id, workspace_id, order_id, machine_type, page_ranges, paper_size,
        estimated_minutes, start_at, end_at, status, is_delayed
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED', 0)`,
      params: [`${pfx}${id}`, workspaceId, orderId, machineType, pageRanges, paperSize, estMin, startAt, endAt],
    });
  }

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

  for (const t of seededTraces) {
    statements.push({
      sql: `${insertVerb} INTO agent_traces (
        id, workspace_id, order_id, step_index, phase, tool_name,
        summary, payload_json, duration_ms, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        t.id,
        t.workspaceId,
        t.orderId,
        t.stepIndex,
        t.phase,
        t.toolName,
        t.summary,
        t.payloadJson,
        t.durationMs,
        t.createdAt,
      ],
    });
  }

  statements.push({
    sql: `${insertVerb} INTO wa_notifications (
      id, workspace_id, order_id, recipient_name, recipient_phone,
      message_body, webhook_status, sent_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [
      `${pfx}wa-seed-012`,
      workspaceId,
      ord012Id,
      "Sari Wijaya",
      "0812-0000-0102",
      "Halo Sari Wijaya, pesanan #CT-012 (28 hal. A4 BW + Jilid Lakban) telah disetujui dan masuk antrean cetak. Total: Rp12.400. Terima kasih!",
      "SIMULATED_SENT",
      addMinutes(now, -20),
    ],
  });

  return statements;
}

export async function resetDemoDatabase(
  workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<void> {
  await ensureSchema();
  await executeAtomicBatch(buildSeedStatements(workspaceId, "reset"));
}

export async function seedWorkspaceIfEmpty(
  workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<void> {
  await ensureSchema();
  await executeAtomicBatch(buildSeedStatements(workspaceId, "ignore"));
}
