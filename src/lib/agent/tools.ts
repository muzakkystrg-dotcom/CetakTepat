import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { ensureSchema, runAtomic } from "@/db";
import { getDashboardState } from "@/db/queries";
import {
  agentTraces,
  inventoryItems,
  machineJobs,
  orderPages,
  orders,
  pricingRules,
  waNotifications,
} from "@/db/schema";
import { BINDING_LABELS, DEFAULT_PRICING } from "../constants";
import { DEFAULT_WORKSPACE_ID } from "../workspace";
import type {
  BindingType,
  ColorType,
  CoverColor,
  DashboardState,
  HitlDecisions,
  InventoryItemRecord,
  MachineJobRecord,
  MachineType,
  OrderWithDetails,
  PageInspection,
  PaperSize,
  PdfInspectionResult,
  PricingRuleRecord,
  QuoteBreakdown,
  QuoteLine,
  RiskItem,
  ScheduleSimulation,
  StockCheckItem,
  WaNotificationRecord,
} from "../types";
import {
  compressPageRanges,
  computeScheduleWithReplan,
  simulateMachineSchedule,
  type SimulateScheduleParams,
} from "./scheduler";

export { compressPageRanges, simulateMachineSchedule };

export class AgentHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface ParsedCustomerNote {
  bindingType: BindingType;
  coverColor: CoverColor;
  isRush: boolean;
  deadlineMinutesFromNow: number;
  preferEcoBw: boolean;
  mentionsMixedPaper: boolean;
  extractedHints: string[];
}

export interface InspectedMetrics {
  pageCount: number;
  paperSizes: PaperSize[];
  hasMixedPaperSizes: boolean;
  bwPages: number;
  accidentalColorPages: number;
  fullColorPages: number;
  accidentalColorPageNumbers: number[];
  fullColorPageNumbers: number[];
  marginRiskPages: number[];
  minMarginMm: number;
  a4Pages: number;
  f4Pages: number;
  otherPages: number;
}

export function stripThumbnails(inspection: PdfInspectionResult): PdfInspectionResult {
  return {
    ...inspection,
    pages: inspection.pages.map(({ thumbnailDataUrl: _ignored, ...rest }) => rest),
  };
}

export function formatRupiah(amount: number): string {
  return `Rp${Math.round(amount).toLocaleString("id-ID")}`;
}

export function formatWibTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  const hhmm = new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  })
    .format(date)
    .replace(".", ":");
  return `${hhmm} WIB`;
}

// Tool 1: parse_customer_note
export function parseCustomerNote(
  note: string,
  fallback: {
    bindingType: BindingType;
    coverColor: CoverColor;
    isRush: boolean;
    deadlineMinutesFromNow: number;
  },
): ParsedCustomerNote {
  const text = (note ?? "").trim();
  const hints: string[] = [];

  let bindingType: BindingType = fallback.bindingType;
  if (/hard\s*cover|hardcover/i.test(text)) {
    bindingType = "HARD_COVER";
    hints.push("Jilid: Hard Cover");
  } else if (/soft\s*cover|softcover/i.test(text)) {
    bindingType = "SOFT_COVER";
    hints.push("Jilid: Soft Cover");
  } else if (/\blakban\b/i.test(text)) {
    bindingType = "LAKBAN";
    hints.push("Jilid: Lakban");
  } else if (/tanpa\s*jilid|lepas\s*saja/i.test(text)) {
    bindingType = "NONE";
    hints.push("Tanpa jilid");
  }

  let coverColor: CoverColor = fallback.coverColor;
  if (/\bbiru\b|\bblue\b/i.test(text)) {
    coverColor = "BIRU";
    hints.push("Cover: Biru");
  } else if (/\bmerah\b|\bred\b/i.test(text)) {
    coverColor = "MERAH";
    hints.push("Cover: Merah");
  } else if (/\bhijau\b|\bgreen\b/i.test(text)) {
    coverColor = "HIJAU";
    hints.push("Cover: Hijau");
  } else if (/\bkuning\b|\byellow\b/i.test(text)) {
    coverColor = "KUNING";
    hints.push("Cover: Kuning");
  }

  let isRush = fallback.isRush;
  if (/\b(kilat|sidang|buru-?buru|urgent|mepet|segera)\b/i.test(text)) {
    isRush = true;
    hints.push("Prioritas: Kilat");
  }

  let deadlineMinutesFromNow = fallback.deadlineMinutesFromNow;
  const deadlineMatch = text.match(/\b(\d{1,3})\s*(?:menit|mnt)\s*(?:lagi)?\b/i);
  if (deadlineMatch) {
    const parsed = Number.parseInt(deadlineMatch[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      deadlineMinutesFromNow = Math.min(1440, Math.max(5, parsed));
      hints.push(`Deadline: +${deadlineMinutesFromNow} menit`);
    }
  }

  const preferEcoBw =
    /\b(hemat|link\s*biru|bw\s*saja)\b/i.test(text) ||
    /(konversi|ubah|jadiin|jadikan).{0,20}\b(bw|hitam[\s-]?putih)\b/i.test(text);
  if (preferEcoBw) {
    hints.push("Preferensi hemat: konversi link biru ke BW");
  }

  const mentionsMixedPaper = /\b(f4|folio|campur)\b/i.test(text);
  if (mentionsMixedPaper) {
    hints.push("Catatan kertas campuran / F4");
  }

  return {
    bindingType,
    coverColor,
    isRush,
    deadlineMinutesFromNow,
    preferEcoBw,
    mentionsMixedPaper,
    extractedHints: hints,
  };
}

// Tool 2: inspect_pdf_document (deterministic validation & aggregation)
export function inspectPdfDocumentTool(
  inspection: PdfInspectionResult,
): InspectedMetrics {
  const pages = inspection.pages ?? [];

  if (pages.length === 0) {
    const paperSizes: PaperSize[] =
      inspection.paperSizes.length > 0 ? inspection.paperSizes : ["A4"];
    return {
      pageCount: inspection.pageCount,
      paperSizes,
      hasMixedPaperSizes: inspection.hasMixedPaperSizes || paperSizes.length > 1,
      bwPages: inspection.bwPages,
      accidentalColorPages: inspection.accidentalColorPages,
      fullColorPages: inspection.fullColorPages,
      accidentalColorPageNumbers: [],
      fullColorPageNumbers: [],
      marginRiskPages: inspection.marginRiskPages,
      minMarginMm: 0,
      a4Pages: paperSizes.includes("A4") && !paperSizes.includes("F4") ? inspection.pageCount : 0,
      f4Pages: paperSizes.includes("F4") && !paperSizes.includes("A4") ? inspection.pageCount : 0,
      otherPages: 0,
    };
  }

  const sizeSet = new Set<PaperSize>();
  const accidentalColorPageNumbers: number[] = [];
  const fullColorPageNumbers: number[] = [];
  const marginRiskPages: number[] = [];
  let bwPages = 0;
  let a4Pages = 0;
  let f4Pages = 0;
  let otherPages = 0;
  let minMarginMm = Number.POSITIVE_INFINITY;

  for (const page of pages) {
    sizeSet.add(page.paperSize);
    if (page.paperSize === "A4") a4Pages += 1;
    else if (page.paperSize === "F4") f4Pages += 1;
    else otherPages += 1;

    if (page.colorType === "BW") bwPages += 1;
    else if (page.colorType === "ACCIDENTAL_COLOR") {
      accidentalColorPageNumbers.push(page.pageNumber);
    } else {
      fullColorPageNumbers.push(page.pageNumber);
    }

    if (page.marginRisk) {
      marginRiskPages.push(page.pageNumber);
    }
    if (Number.isFinite(page.leftMarginMm) && page.leftMarginMm < minMarginMm) {
      minMarginMm = page.leftMarginMm;
    }
  }

  const paperSizes = Array.from(sizeSet);
  return {
    pageCount: pages.length,
    paperSizes,
    hasMixedPaperSizes: paperSizes.length > 1,
    bwPages,
    accidentalColorPages: accidentalColorPageNumbers.length,
    fullColorPages: fullColorPageNumbers.length,
    accidentalColorPageNumbers,
    fullColorPageNumbers,
    marginRiskPages,
    minMarginMm: Number.isFinite(minMarginMm) ? Number(minMarginMm.toFixed(1)) : 0,
    a4Pages,
    f4Pages,
    otherPages,
  };
}

// Tool 3: detect_print_risks
export function detectPrintRisks(
  inspection: PdfInspectionResult,
  bindingType: BindingType,
  stockChecks: StockCheckItem[],
  schedule?: ScheduleSimulation,
): RiskItem[] {
  const metrics = inspectPdfDocumentTool(inspection);
  const risks: RiskItem[] = [];

  if (metrics.hasMixedPaperSizes) {
    const sizeOrder: PaperSize[] = ["A4", "F4", "LETTER", "OTHER"];
    const sizeLabels: Record<PaperSize, string> = {
      A4: "A4",
      F4: "F4/Folio",
      LETTER: "Letter",
      OTHER: "Lainnya",
    };
    const presentSizes = sizeOrder.filter((s) => metrics.paperSizes.includes(s));
    const parts = presentSizes.map((size) => {
      const pageNums = inspection.pages
        .filter((p) => p.paperSize === size)
        .map((p) => p.pageNumber);
      const range = compressPageRanges(pageNums);
      return `${pageNums.length} hal. ${sizeLabels[size]}${range ? ` (${range})` : ""}`;
    });
    const isA4AndF4 =
      metrics.paperSizes.includes("A4") && metrics.paperSizes.includes("F4");
    risks.push({
      id: "risk-mixed-paper",
      severity: isA4AndF4 ? "CRITICAL" : "WARNING",
      code: "MIXED_PAPER_SIZE",
      title: `Ukuran kertas campur (${presentSizes.join(" + ")})`,
      detail:
        inspection.pages.length > 0
          ? `Ditemukan ${parts.join(", ")}. Pisahkan tray printer agar lampiran tidak terpotong.`
          : `Dokumen memuat beberapa ukuran kertas: ${presentSizes.join(", ")}.`,
      pages: inspection.pages
        .filter((p) => p.paperSize !== "A4")
        .map((p) => p.pageNumber),
    });
  }

  if (bindingType !== "NONE" && metrics.marginRiskPages.length > 0) {
    const ranges = compressPageRanges(metrics.marginRiskPages);
    risks.push({
      id: "risk-narrow-margin",
      severity: "CRITICAL",
      code: "NARROW_LEFT_MARGIN",
      title: `Margin kiri sempit (${metrics.marginRiskPages.length} hal. < 15 mm)`,
      detail: `Halaman ${ranges} memiliki margin kiri minimum ${metrics.minMarginMm} mm dengan layanan ${BINDING_LABELS[bindingType]}. Risiko teks tertelan jilid jika tidak di-scale.`,
      pages: metrics.marginRiskPages,
    });
  }

  if (metrics.accidentalColorPages > 0) {
    const ranges = compressPageRanges(metrics.accidentalColorPageNumbers);
    risks.push({
      id: "risk-accidental-color",
      severity: "WARNING",
      code: "ACCIDENTAL_COLOR_SAVINGS",
      title: `${metrics.accidentalColorPages} hal. warna tipis / link biru terdeteksi`,
      detail: ranges
        ? `Halaman ${ranges} hanya berisi aksen warna tipis (mis. hyperlink biru). Bisa dikonversi ke Hitam-Putih untuk menghemat biaya.`
        : `Terdapat ${metrics.accidentalColorPages} halaman warna tipis yang bisa dikonversi ke Hitam-Putih.`,
      pages: metrics.accidentalColorPageNumbers,
    });
  }

  if (metrics.fullColorPages > 0) {
    const ranges = compressPageRanges(metrics.fullColorPageNumbers);
    risks.push({
      id: "risk-full-color",
      severity: "INFO",
      code: "FULL_COLOR_PAGES",
      title: `${metrics.fullColorPages} hal. warna penuh`,
      detail: ranges
        ? `Halaman ${ranges} diarahkan ke Printer Warna agar grafik/gambar tetap akurat.`
        : `${metrics.fullColorPages} halaman diarahkan ke Printer Warna.`,
      pages: metrics.fullColorPageNumbers,
    });
  }

  for (const item of stockChecks) {
    if (!item.sufficient) {
      risks.push({
        id: `risk-stock-out-${item.sku.toLowerCase()}`,
        severity: "CRITICAL",
        code: "STOCK_INSUFFICIENT",
        title: `Stok ${item.name} tidak cukup`,
        detail: `Butuh ${item.required} ${item.unit}, tersedia ${item.available} ${item.unit}. Restok atau tahan order sebelum mencetak.`,
      });
    } else if (item.lowStockAfter) {
      risks.push({
        id: `risk-stock-low-${item.sku.toLowerCase()}`,
        severity: "WARNING",
        code: "STOCK_LOW",
        title: `Stok ${item.name} menipis setelah order ini`,
        detail: `Tersedia ${item.available} ${item.unit}, akan tersisa ${item.available - item.required} ${item.unit} setelah dipakai ${item.required} ${item.unit}.`,
      });
    }
  }

  if (schedule?.hasConflict && schedule.impactedOrders.length > 0) {
    const summary = schedule.impactedOrders
      .map(
        (imp) =>
          `${imp.orderCode} (${imp.customerName}) molor ${imp.delayMinutes} menit dari target ${formatWibTime(imp.deadlineAt)}`,
      )
      .join("; ");
    risks.push({
      id: "risk-rush-conflict",
      severity: "CRITICAL",
      code: "RUSH_DEADLINE_CONFLICT",
      title: `Konflik antrean order kilat (${schedule.impactedOrders.length} order terdampak)`,
      detail: `Menyela antrean menyebabkan ${summary}.`,
    });
  }

  const hasCriticalOrWarning = risks.some(
    (r) => r.severity === "CRITICAL" || r.severity === "WARNING",
  );
  if (!hasCriticalOrWarning) {
    risks.push({
      id: "risk-all-clear",
      severity: "OK",
      code: "ALL_CLEAR",
      title: "Semua pemeriksaan aman",
      detail: "Ukuran kertas, margin jilid, stok bahan, dan antrean mesin dalam kondisi aman.",
    });
  }

  return risks;
}

function getRate(pricingMap: Map<string, number>, key: keyof typeof DEFAULT_PRICING): number {
  return pricingMap.get(key) ?? DEFAULT_PRICING[key];
}

// Tool 4: calculate_print_quote
export function calculatePrintQuote(
  inspection: PdfInspectionResult,
  pricingRulesList: PricingRuleRecord[],
  bindingType: BindingType,
  isRush: boolean,
  convertAccidentalColorToBw: boolean,
): QuoteBreakdown {
  const pricingMap = new Map<string, number>();
  for (const rule of pricingRulesList) {
    pricingMap.set(rule.ruleKey, rule.unitPrice);
  }

  const bwA4Rate = getRate(pricingMap, "BW_A4");
  const bwF4Rate = getRate(pricingMap, "BW_F4");
  const colorA4Rate = getRate(pricingMap, "COLOR_A4");
  const colorF4Rate = getRate(pricingMap, "COLOR_F4");
  const rushFee = isRush ? getRate(pricingMap, "RUSH_FEE") : 0;

  let bindingFee = 0;
  let bindingLabel = "";
  if (bindingType === "LAKBAN") {
    bindingFee = getRate(pricingMap, "BINDING_LAKBAN");
    bindingLabel = BINDING_LABELS.LAKBAN;
  } else if (bindingType === "SOFT_COVER") {
    bindingFee = getRate(pricingMap, "BINDING_SOFT_COVER");
    bindingLabel = BINDING_LABELS.SOFT_COVER;
  } else if (bindingType === "HARD_COVER") {
    bindingFee = getRate(pricingMap, "BINDING_HARD_COVER");
    bindingLabel = BINDING_LABELS.HARD_COVER;
  }

  let bwA4Qty = 0;
  let bwF4Qty = 0;
  let colorA4Qty = 0;
  let colorF4Qty = 0;
  let accA4Qty = 0;
  let accF4Qty = 0;

  if (inspection.pages.length > 0) {
    for (const page of inspection.pages) {
      const isF4 = page.paperSize === "F4";
      if (page.colorType === "BW") {
        if (isF4) bwF4Qty += 1;
        else bwA4Qty += 1;
      } else if (page.colorType === "ACCIDENTAL_COLOR") {
        if (isF4) accF4Qty += 1;
        else accA4Qty += 1;
      } else {
        if (isF4) colorF4Qty += 1;
        else colorA4Qty += 1;
      }
    }
  } else {
    const onlyF4 =
      inspection.paperSizes.length === 1 && inspection.paperSizes[0] === "F4";
    if (onlyF4) {
      bwF4Qty = inspection.bwPages;
      accF4Qty = inspection.accidentalColorPages;
      colorF4Qty = inspection.fullColorPages;
    } else {
      bwA4Qty = inspection.bwPages;
      accA4Qty = inspection.accidentalColorPages;
      colorA4Qty = inspection.fullColorPages;
    }
  }

  const standardPagesTotal =
    bwA4Qty * bwA4Rate +
    bwF4Qty * bwF4Rate +
    (colorA4Qty + accA4Qty) * colorA4Rate +
    (colorF4Qty + accF4Qty) * colorF4Rate;

  const ecoPagesTotal =
    (bwA4Qty + accA4Qty) * bwA4Rate +
    (bwF4Qty + accF4Qty) * bwF4Rate +
    colorA4Qty * colorA4Rate +
    colorF4Qty * colorF4Rate;

  const standardTotal = standardPagesTotal + bindingFee + rushFee;
  const ecoTotal = ecoPagesTotal + bindingFee + rushFee;
  const savingsAmount = Math.max(0, standardTotal - ecoTotal);

  const activeBwA4 = bwA4Qty + (convertAccidentalColorToBw ? accA4Qty : 0);
  const activeBwF4 = bwF4Qty + (convertAccidentalColorToBw ? accF4Qty : 0);
  const activeColorA4 = colorA4Qty + (convertAccidentalColorToBw ? 0 : accA4Qty);
  const activeColorF4 = colorF4Qty + (convertAccidentalColorToBw ? 0 : accF4Qty);

  const lines: QuoteLine[] = [];
  if (activeBwA4 > 0) {
    lines.push({
      label: convertAccidentalColorToBw && accA4Qty > 0
        ? `Cetak BW A4 (termasuk ${accA4Qty} hal. konversi)`
        : "Cetak BW A4",
      qty: activeBwA4,
      unitPrice: bwA4Rate,
      subtotal: activeBwA4 * bwA4Rate,
    });
  }
  if (activeBwF4 > 0) {
    lines.push({
      label: convertAccidentalColorToBw && accF4Qty > 0
        ? `Cetak BW F4 (termasuk ${accF4Qty} hal. konversi)`
        : "Cetak BW F4",
      qty: activeBwF4,
      unitPrice: bwF4Rate,
      subtotal: activeBwF4 * bwF4Rate,
    });
  }
  if (activeColorA4 > 0) {
    lines.push({
      label: "Cetak Warna A4",
      qty: activeColorA4,
      unitPrice: colorA4Rate,
      subtotal: activeColorA4 * colorA4Rate,
    });
  }
  if (activeColorF4 > 0) {
    lines.push({
      label: "Cetak Warna F4",
      qty: activeColorF4,
      unitPrice: colorF4Rate,
      subtotal: activeColorF4 * colorF4Rate,
    });
  }
  if (bindingFee > 0) {
    lines.push({
      label: bindingLabel,
      qty: 1,
      unitPrice: bindingFee,
      subtotal: bindingFee,
    });
  }
  if (rushFee > 0) {
    lines.push({
      label: "Biaya Prioritas Kilat",
      qty: 1,
      unitPrice: rushFee,
      subtotal: rushFee,
    });
  }

  return {
    standardTotal,
    ecoTotal,
    savingsAmount,
    bindingFee,
    rushFee,
    bwCount: activeBwA4 + activeBwF4,
    colorCount: activeColorA4 + activeColorF4,
    accidentalColorCount: accA4Qty + accF4Qty,
    lines,
  };
}

// Tool 5: check_consumable_stock
export function checkConsumableStock(
  inspection: PdfInspectionResult,
  bindingType: BindingType,
  coverColor: CoverColor,
  inventory: InventoryItemRecord[],
): StockCheckItem[] {
  const bySku = new Map<string, InventoryItemRecord>();
  for (const item of inventory) {
    bySku.set(item.sku, item);
  }

  const metrics = inspectPdfDocumentTool(inspection);
  const a4Required = metrics.a4Pages + metrics.otherPages;
  const f4Required = metrics.f4Pages;
  const checks: StockCheckItem[] = [];

  if (a4Required > 0) {
    const item = bySku.get("KERTAS_A4");
    const available = item?.stockQty ?? 0;
    const threshold = item?.lowStockThreshold ?? 100;
    checks.push({
      sku: "KERTAS_A4",
      name: item?.name ?? "Kertas HVS A4 80gsm",
      required: a4Required,
      available,
      unit: item?.unit ?? "lbr",
      sufficient: available >= a4Required,
      lowStockAfter: available - a4Required <= threshold,
    });
  }

  if (f4Required > 0) {
    const item = bySku.get("KERTAS_F4");
    const available = item?.stockQty ?? 0;
    const threshold = item?.lowStockThreshold ?? 50;
    checks.push({
      sku: "KERTAS_F4",
      name: item?.name ?? "Kertas HVS F4/Folio 80gsm",
      required: f4Required,
      available,
      unit: item?.unit ?? "lbr",
      sufficient: available >= f4Required,
      lowStockAfter: available - f4Required <= threshold,
    });
  }

  if (
    (bindingType === "SOFT_COVER" || bindingType === "HARD_COVER") &&
    coverColor !== "NONE"
  ) {
    const sku = `COVER_${coverColor}`;
    const item = bySku.get(sku);
    const available = item?.stockQty ?? 0;
    const threshold = item?.lowStockThreshold ?? 5;
    checks.push({
      sku,
      name: item?.name ?? `Cover Jilid ${coverColor}`,
      required: 1,
      available,
      unit: item?.unit ?? "pcs",
      sufficient: available >= 1,
      lowStockAfter: available - 1 <= threshold,
    });
  }

  return checks;
}

export function buildInspectionFromOrderPages(
  fileName: string,
  pageRows: Array<{
    pageNumber: number;
    paperSize: string;
    widthMm: number;
    heightMm: number;
    colorType: string;
    colorRatio: number;
    leftMarginMm: number;
    marginRisk: boolean;
  }>,
): PdfInspectionResult {
  const pages: PageInspection[] = pageRows.map((p) => ({
    pageNumber: p.pageNumber,
    paperSize: p.paperSize as PaperSize,
    widthMm: p.widthMm,
    heightMm: p.heightMm,
    colorType: p.colorType as ColorType,
    colorRatio: p.colorRatio,
    leftMarginMm: p.leftMarginMm,
    marginRisk: p.marginRisk,
  }));

  const paperSizes = Array.from(new Set(pages.map((p) => p.paperSize)));
  return {
    fileName,
    fileSizeBytes: 0,
    pageCount: pages.length,
    paperSizes,
    hasMixedPaperSizes: paperSizes.length > 1,
    bwPages: pages.filter((p) => p.colorType === "BW").length,
    accidentalColorPages: pages.filter((p) => p.colorType === "ACCIDENTAL_COLOR").length,
    fullColorPages: pages.filter((p) => p.colorType === "FULL_COLOR").length,
    marginRiskPages: pages.filter((p) => p.marginRisk).map((p) => p.pageNumber),
    pages,
    inspectionMs: 0,
  };
}

export function sanitizeHitlDecisions(
  decisions: Partial<HitlDecisions>,
  context: {
    accidentalColorPages: number;
    marginRiskPagesCount: number;
    bindingType: BindingType;
    hasMixedPaperSizes: boolean;
    isRush: boolean;
  },
): HitlDecisions {
  return {
    convertAccidentalColorToBw:
      context.accidentalColorPages > 0 && Boolean(decisions.convertAccidentalColorToBw),
    autoScaleNarrowMargin:
      context.marginRiskPagesCount > 0 &&
      context.bindingType !== "NONE" &&
      Boolean(decisions.autoScaleNarrowMargin),
    splitPaperTrays:
      context.hasMixedPaperSizes && Boolean(decisions.splitPaperTrays),
    rushDecision: decisions.rushDecision ?? "ACCEPT_AND_PREEMPT",
    overrideReason: decisions.overrideReason?.trim() || undefined,
  };
}

export function formatHumanDecisionSummary(
  sanitized: HitlDecisions,
  context: {
    isRush: boolean;
    accidentalColorCount?: number;
    isHeld?: boolean;
    reason?: string;
  },
): string {
  if (context.isHeld) {
    const holdReason =
      context.reason?.trim() ||
      sanitized.overrideReason?.trim() ||
      "Menunggu konfirmasi pelanggan terkait penyesuaian cetak / antrean.";
    return `Order ditahan untuk konfirmasi pelanggan: ${holdReason}`;
  }

  const effectivePreempt =
    context.isRush && sanitized.rushDecision === "ACCEPT_AND_PREEMPT";
  const decisionNotes: string[] = [];
  if (sanitized.convertAccidentalColorToBw && (context.accidentalColorCount ?? 0) > 0) {
    decisionNotes.push(`konversi ${context.accidentalColorCount} hal. link biru ke BW`);
  }
  if (sanitized.autoScaleNarrowMargin) {
    decisionNotes.push("auto-scale 94% margin sempit");
  }
  if (sanitized.splitPaperTrays) {
    decisionNotes.push("pisah tray A4/F4");
  }
  if (context.isRush) {
    decisionNotes.push(
      effectivePreempt ? "kilat disetujui & geser antrean" : "kilat dialihkan ke reguler",
    );
  }
  if (sanitized.overrideReason?.trim()) {
    decisionNotes.push(`alasan: ${sanitized.overrideReason.trim()}`);
  }

  return decisionNotes.length > 0
    ? `Operator menyetujui order (${decisionNotes.join(", ")}).`
    : "Operator menyetujui order untuk langsung masuk antrean cetak.";
}

// Tool 7: commit_order_and_dispatch (atomic DB mutation post-HITL approval)
export async function commitOrderAndDispatch(
  orderId: string,
  decisions: HitlDecisions,
  workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{
  order: OrderWithDetails;
  waNotification: WaNotificationRecord;
  state: DashboardState;
}> {
  await ensureSchema();
  const startedAt = Date.now();
  const now = new Date();
  now.setSeconds(0, 0);

  let createdWaId = "";

  await runAtomic(async (tx) => {
    const [orderRow] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.workspaceId, workspaceId)))
      .limit(1);

    if (!orderRow) {
      throw new AgentHttpError(404, `Order tidak ditemukan.`);
    }
    if (orderRow.status !== "AWAITING_APPROVAL") {
      throw new AgentHttpError(
        409,
        `Order ${orderRow.orderCode} tidak dalam status menunggu persetujuan (status saat ini: ${orderRow.status}).`,
      );
    }

    const [
      pageRows,
      invRows,
      priceRows,
      allOrderRows,
      allJobRows,
      traceRows,
    ] = await Promise.all([
      tx
        .select()
        .from(orderPages)
        .where(and(eq(orderPages.orderId, orderId), eq(orderPages.workspaceId, workspaceId))),
      tx.select().from(inventoryItems).where(eq(inventoryItems.workspaceId, workspaceId)),
      tx.select().from(pricingRules).where(eq(pricingRules.workspaceId, workspaceId)),
      tx
        .select()
        .from(orders)
        .where(and(eq(orders.workspaceId, workspaceId), eq(orders.status, "APPROVED"))),
      tx.select().from(machineJobs).where(eq(machineJobs.workspaceId, workspaceId)),
      tx
        .select()
        .from(agentTraces)
        .where(and(eq(agentTraces.orderId, orderId), eq(agentTraces.workspaceId, workspaceId))),
    ]);

    const sortedPages = [...pageRows].sort((a, b) => a.pageNumber - b.pageNumber);
    const inspection = buildInspectionFromOrderPages(orderRow.fileName, sortedPages);
    const bindingType = orderRow.bindingType as BindingType;
    const coverColor = orderRow.coverColor as CoverColor;
    const sanitized = sanitizeHitlDecisions(decisions, {
      accidentalColorPages: inspection.accidentalColorPages,
      marginRiskPagesCount: inspection.marginRiskPages.length,
      bindingType,
      hasMixedPaperSizes: inspection.hasMixedPaperSizes,
      isRush: orderRow.isRush,
    });
    const effectivePreempt = orderRow.isRush && sanitized.rushDecision === "ACCEPT_AND_PREEMPT";

    const quote = calculatePrintQuote(
      inspection,
      priceRows,
      bindingType,
      effectivePreempt,
      sanitized.convertAccidentalColorToBw,
    );
    const quoteFinal = sanitized.convertAccidentalColorToBw
      ? quote.ecoTotal
      : quote.standardTotal;
    const savingsApplied = sanitized.convertAccidentalColorToBw
      ? quote.savingsAmount
      : 0;

    const invRecords: InventoryItemRecord[] = invRows.map((i) => ({
      ...i,
      category: i.category as "PAPER" | "COVER",
    }));
    const stockChecks = checkConsumableStock(
      inspection,
      bindingType,
      coverColor,
      invRecords,
    );

    const otherApprovedOrders = allOrderRows.filter((o) => o.id !== orderId);
    const otherApprovedIds = new Set(otherApprovedOrders.map((o) => o.id));
    const existingJobs: MachineJobRecord[] = allJobRows
      .filter((j) => otherApprovedIds.has(j.orderId))
      .map((j) => ({
        ...j,
        machineType: j.machineType as MachineType,
      }));

    const scheduleParams: SimulateScheduleParams = {
      inspection,
      bindingType,
      isRush: effectivePreempt,
      convertAccidentalColorToBw: sanitized.convertAccidentalColorToBw,
      existingJobs,
      existingOrders: otherApprovedOrders.map((o) => ({
        id: o.id,
        orderCode: o.orderCode,
        customerName: o.customerName,
        deadlineAt: o.deadlineAt,
        status: o.status,
      })),
      now,
      newOrderDeadlineAt: orderRow.deadlineAt,
    };
    const { simulation, replannedExistingJobs } =
      computeScheduleWithReplan(scheduleParams);

    const selectedPlan = effectivePreempt && simulation.rushPlan
      ? simulation.rushPlan
      : simulation.regularPlan;
    const estimatedFinish = effectivePreempt && simulation.estimatedFinishRush
      ? simulation.estimatedFinishRush
      : simulation.estimatedFinishRegular;

    if (effectivePreempt && replannedExistingJobs.length > 0) {
      for (const updated of replannedExistingJobs) {
        await tx
          .update(machineJobs)
          .set({
            startAt: updated.startAt,
            endAt: updated.endAt,
            isDelayed: updated.isDelayed,
          })
          .where(and(eq(machineJobs.id, updated.id), eq(machineJobs.workspaceId, workspaceId)));
      }
    }

    if (selectedPlan.length > 0) {
      await tx.insert(machineJobs).values(
        selectedPlan.map((sub) => ({
          id: `job-${randomUUID().slice(0, 8)}`,
          workspaceId,
          orderId,
          machineType: sub.machineType,
          pageRanges: sub.pageRanges,
          paperSize: sub.paperSize,
          estimatedMinutes: sub.estimatedMinutes,
          startAt: sub.startAt,
          endAt: sub.endAt,
          status: "QUEUED",
          isDelayed: false,
        })),
      );
    }

    const invBySku = new Map(invRows.map((item) => [item.sku, item]));
    for (const check of stockChecks) {
      const item = invBySku.get(check.sku);
      if (!item) continue;
      // Floor at 0 so an operator override never writes negative stock counts.
      const nextQty = Math.max(0, item.stockQty - check.required);
      await tx
        .update(inventoryItems)
        .set({ stockQty: nextQty })
        .where(and(eq(inventoryItems.id, item.id), eq(inventoryItems.workspaceId, workspaceId)));
    }

    await tx
      .update(orders)
      .set({
        status: "APPROVED",
        quoteFinal,
        savingsAmount: savingsApplied,
        hitlDecisionsJson: JSON.stringify(sanitized),
      })
      .where(and(eq(orders.id, orderId), eq(orders.workspaceId, workspaceId)));

    const maxStep = traceRows.reduce((acc, t) => Math.max(acc, t.stepIndex), 0);
    const nowIso = new Date().toISOString();

    await tx.insert(agentTraces).values([
      {
        id: `tr-${randomUUID().slice(0, 8)}`,
        workspaceId,
        orderId,
        stepIndex: maxStep + 1,
        phase: "HUMAN_DECISION",
        toolName: "human_approval_gate",
        summary: formatHumanDecisionSummary(sanitized, {
          isRush: orderRow.isRush,
          accidentalColorCount: quote.accidentalColorCount,
        }),
        payloadJson: JSON.stringify(sanitized),
        durationMs: 0,
        createdAt: nowIso,
      },
      {
        id: `tr-${randomUUID().slice(0, 8)}`,
        workspaceId,
        orderId,
        stepIndex: maxStep + 2,
        phase: "ACTION_EXECUTED",
        toolName: "commit_order_and_dispatch",
        summary: `Tiket diterbitkan ke ${selectedPlan.length} mesin. Total final ${formatRupiah(quoteFinal)}, estimasi selesai ${formatWibTime(estimatedFinish)}.`,
        payloadJson: JSON.stringify({
          quoteFinal,
          savingsApplied,
          machineJobsCreated: selectedPlan.length,
          impactedOrders: simulation.impactedOrders.length,
          stockDeducted: stockChecks.map((s) => ({ sku: s.sku, qty: s.required })),
        }),
        durationMs: Date.now() - startedAt,
        createdAt: nowIso,
      },
    ]);

    const savingsSentence =
      savingsApplied > 0
        ? ` Hemat ${formatRupiah(savingsApplied)} dari konversi halaman link biru ke BW.`
        : "";
    const messageBody = `Halo ${orderRow.customerName}, pesanan ${orderRow.orderCode} (${orderRow.pageCount} hal. + ${BINDING_LABELS[bindingType]}) telah disetujui dan masuk antrean cetak. Total: ${formatRupiah(quoteFinal)}.${savingsSentence} Estimasi selesai: ${formatWibTime(estimatedFinish)}. Terima kasih!`;

    createdWaId = `wa-${randomUUID().slice(0, 8)}`;
    await tx.insert(waNotifications).values({
      id: createdWaId,
      workspaceId,
      orderId,
      recipientName: orderRow.customerName,
      recipientPhone: orderRow.customerPhone,
      messageBody,
      webhookStatus: "SIMULATED_SENT",
      sentAt: nowIso,
    });
  });

  const state = await getDashboardState(workspaceId);
  const order = state.orders.find((o) => o.id === orderId);
  const waNotification = state.waNotifications.find((w) => w.id === createdWaId);
  if (!order || !waNotification) {
    throw new AgentHttpError(500, "Gagal memuat hasil eksekusi order.");
  }

  return { order, waNotification, state };
}
