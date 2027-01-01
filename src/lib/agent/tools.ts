import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  ensureSchema,
  executeAtomicBatch,
  getDb,
  type AtomicSqlStatement,
} from "@/db";
import { getCurrentRevision, getDashboardState } from "@/db/queries";
import {
  agentTraces,
  inventoryItems,
  machineJobs,
  orderPages,
  orders,
  pricingRules,
  waNotifications,
} from "@/db/schema";
import { BINDING_LABELS, DEFAULT_PRICING, MARGIN_THRESHOLD_MM } from "../constants";
import { formatRupiah, normalizeWaMePhone } from "../format";
import { classifyColorRatio, classifyPaperSize } from "../pdf/inspector";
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
  ParsedCustomerNote,
  PdfInspectionResult,
  PricingRuleRecord,
  PrintMode,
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

export type { ParsedCustomerNote };

export { compressPageRanges, formatRupiah, simulateMachineSchedule };

export class AgentHttpError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function isSqlConstraintError(err: unknown, needle: string): boolean {
  const parts: string[] = [];
  let curr: unknown = err;
  for (let i = 0; i < 4 && curr; i++) {
    if (curr instanceof Error) {
      parts.push(curr.message);
      curr = (curr as { cause?: unknown }).cause;
    } else {
      parts.push(String(curr));
      break;
    }
  }
  return parts.join(" | ").toUpperCase().includes(needle.toUpperCase());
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

function hasPrecedingNegation(text: string, matchIndex: number): boolean {
  const windowStart = Math.max(0, matchIndex - 32);
  const before = text.slice(windowStart, matchIndex);
  const lastBreak = Math.max(
    before.lastIndexOf(","),
    before.lastIndexOf("."),
    before.lastIndexOf(";"),
    before.lastIndexOf("!"),
    before.lastIndexOf("?"),
    before.lastIndexOf("\n"),
  );
  const clauseBefore = lastBreak >= 0 ? before.slice(lastBreak + 1) : before;
  return /\b(?:tidak\s+usah|ga\s+usah|gak\s+usah|enggak\s+usah|tidak|tak|jangan|bukan|tanpa|gak|ga|nggak|enggak)\s+(?:\w+\s+){0,2}(?:di-?)?$/i.test(
    clauseBefore,
  );
}

function hasPositiveMatch(text: string, regex: RegExp): boolean {
  const cloned = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`);
  for (const match of text.matchAll(cloned)) {
    const idx = match.index ?? 0;
    if (!hasPrecedingNegation(text, idx)) {
      return true;
    }
  }
  return false;
}

const INDONESIAN_COPY_WORDS: Record<string, number> = {
  dua: 2,
  tiga: 3,
  empat: 4,
  lima: 5,
  enam: 6,
  tujuh: 7,
  delapan: 8,
  sembilan: 9,
  sepuluh: 10,
};

// Tool 1: parse_customer_note
export function parseCustomerNote(
  note: string,
  fallback: {
    bindingType: BindingType;
    coverColor: CoverColor;
    isRush: boolean;
    deadlineMinutesFromNow: number;
    copies?: number;
    printMode?: PrintMode;
  },
  options?: { allowDeadlineFromNote?: boolean },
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
  } else if (hasPositiveMatch(text, /\bspiral(?!\s*plastik)(?:\s*kawat)?\b/i)) {
    bindingType = "SPIRAL";
    hints.push("Jilid: Spiral Kawat");
  } else if (hasPositiveMatch(text, /\b(?:steples|staples)\b/i)) {
    bindingType = "STEPLES";
    hints.push("Jilid: Steples Pinggir");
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
  const noteMentionsRush = (() => {
    const rushRegex = /\b(kilat|sidang|buru-?buru|urgent|mepet|segera)\b/gi;
    for (const match of text.matchAll(rushRegex)) {
      const idx = match.index ?? 0;
      if (hasPrecedingNegation(text, idx)) continue;
      if (match[0].toLowerCase() === "sidang") {
        const after = text.slice(idx + match[0].length, idx + match[0].length + 24);
        if (/^\s*(?:minggu\s+depan|bulan\s+depan|besok|lusa|nanti)\b/i.test(after)) {
          continue;
        }
      }
      return true;
    }
    return false;
  })();
  if (noteMentionsRush) {
    isRush = true;
    hints.push("Prioritas: Kilat");
  }

  let deadlineMinutesFromNow = fallback.deadlineMinutesFromNow;
  const allowDeadlineFromNote = options?.allowDeadlineFromNote ?? true;
  const deadlineMatch = text.match(/\b(\d{1,3})\s*(?:menit|mnt)\s*(?:lagi)?\b/i);
  if (allowDeadlineFromNote && deadlineMatch) {
    const parsed = Number.parseInt(deadlineMatch[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      deadlineMinutesFromNow = Math.min(10080, Math.max(5, parsed));
      hints.push(`Deadline: +${deadlineMinutesFromNow} menit`);
    }
  }

  const explicitEcoNegated =
    /\b(?:jangan|tidak|tak|bukan|tanpa|gak|ga|nggak|enggak)(?:\s+(?:usah|perlu|untuk|pernah))?\s+(?:di-?)?(?:ubah|konversi|jadiin|jadikan|buat|bikin)\b[^.;!?\n]{0,36}\b(?:bw|hitam[\s-]?putih)\b/i.test(
      text,
    ) ||
    /\blink\s*biru\b[^.;!?\n]{0,24}\b(?:jangan|tidak|tak|bukan|tanpa|tetap\s+(?:cetak\s+)?warna)\b/i.test(
      text,
    );
  const preferEcoBw =
    !explicitEcoNegated &&
    (hasPositiveMatch(text, /\b(hemat|link\s*biru|bw\s*saja)\b/i) ||
      hasPositiveMatch(text, /(konversi|ubah|jadiin|jadikan).{0,20}\b(bw|hitam[\s-]?putih)\b/i));
  if (preferEcoBw) {
    hints.push("Preferensi hemat: konversi link biru ke BW");
  }

  const mentionsMixedPaper = /\b(f4|folio|campur)\b/i.test(text);
  if (mentionsMixedPaper) {
    hints.push("Catatan kertas campuran / F4");
  }

  let suggestedCopies: number | undefined;
  const copyNumMatch = text.match(
    /(?:(?:\b|\s)([2-9]|\d{2,})\s*(?:rangkap|copy|kopi|eksemplar|set|x)\b|\b(?:rangkap|copy|kopi|eksemplar|set)\s*([2-9]|\d{2,})\b)/i,
  );
  if (copyNumMatch && !hasPrecedingNegation(text, copyNumMatch.index ?? 0)) {
    const val = Number.parseInt(copyNumMatch[1] ?? copyNumMatch[2] ?? "", 10);
    if (Number.isFinite(val) && val >= 2 && val <= 100) {
      suggestedCopies = val;
      hints.push(`Saran rangkap: ${val}`);
    }
  } else {
    const wordCopyMatch = text.match(
      /\b(dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh)\s+(?:rangkap|copy|kopi|eksemplar|set)\b/i,
    );
    if (wordCopyMatch && !hasPrecedingNegation(text, wordCopyMatch.index ?? 0)) {
      const val = INDONESIAN_COPY_WORDS[wordCopyMatch[1].toLowerCase()];
      if (val) {
        suggestedCopies = val;
        hints.push(`Saran rangkap: ${val}`);
      }
    }
  }

  const mentionsDuplex = hasPositiveMatch(text, /\b(?:bolak[\s-]?balik|duplex|dua\s*sisi)\b/i);
  const suggestedPrintMode: PrintMode | undefined = mentionsDuplex ? "DUPLEX" : undefined;
  if (suggestedPrintMode) {
    hints.push("Saran mode cetak: Bolak-Balik");
  }

  const unsupportedPatterns: RegExp[] = [
    /\b(?:ring\s*kawat|spiral\s+plastik|booklet|laminat(?:ing)?|a3|a5|b5|kuarto|quarto|buram|\d{2,3}\s*gsm|art\s*(?:paper|carton)|glossy)\b/gi,
    /\b(?:faktur\s+pajak|amplop(?:\s+soal)?|transfer\s+bendahara)\b/gi,
    /\blusa(?:\s+(?:pagi|siang|sore|malam))?\b/gi,
    /\bhal(?:aman|\.)?\s*\d+(?:\s*(?:-|s\.?d\.?|sampai)\s*\d+)?\s*(?:aja|saja)?\s*(?:yang\s*)?(?:warna|berwarna|bw|hitam[\s-]?putih|saja)\b/gi,
    /\bsisanya\s+(?:bw|warna|hitam[\s-]?putih)\b/gi,
    /\b(?:jam|pukul)\s*\d{1,2}(?:[:.]\d{2})?\s*(?:pagi|siang|sore|malam|wib)?\b/gi,
    /\b(?:nota|kuitansi|kwitansi|diskon|bon|utang)\b/gi,
  ];
  const unsupportedDirectives: string[] = [];
  const seenUnsupported = new Set<string>();
  const pushUnsupported = (raw: string) => {
    const cleaned = raw.replace(/\s+/g, " ").trim();
    const key = cleaned.toLowerCase();
    if (cleaned && !seenUnsupported.has(key)) {
      seenUnsupported.add(key);
      unsupportedDirectives.push(cleaned);
    }
  };
  for (const pattern of unsupportedPatterns) {
    for (const match of text.matchAll(pattern)) {
      const idx = match.index ?? 0;
      if (hasPrecedingNegation(text, idx)) continue;
      pushUnsupported(match[0]);
    }
  }
  const formCopies = fallback.copies ?? 1;
  if (suggestedCopies !== undefined && suggestedCopies !== formCopies) {
    pushUnsupported(`rangkap ${suggestedCopies} (form: ${formCopies})`);
  }
  if (suggestedPrintMode === "DUPLEX" && (fallback.printMode ?? "SINGLE_SIDED") !== "DUPLEX") {
    pushUnsupported("bolak-balik (form: 1 Muka)");
  }
  if (
    hasPositiveMatch(text, /\b(?:steples|staples)\b/i) &&
    fallback.bindingType !== "STEPLES"
  ) {
    pushUnsupported(`${BINDING_LABELS.STEPLES} (form: ${BINDING_LABELS[fallback.bindingType]})`);
  }
  if (
    hasPositiveMatch(text, /\bspiral(?!\s*plastik)(?:\s*kawat)?\b/i) &&
    fallback.bindingType !== "SPIRAL"
  ) {
    pushUnsupported(`${BINDING_LABELS.SPIRAL} (form: ${BINDING_LABELS[fallback.bindingType]})`);
  }
  if (unsupportedDirectives.length > 0) {
    hints.push(`Instruksi khusus di luar tarif standar: ${unsupportedDirectives.join(", ")}`);
  }

  return {
    bindingType,
    coverColor,
    isRush,
    deadlineMinutesFromNow,
    preferEcoBw,
    mentionsMixedPaper,
    extractedHints: hints,
    unsupportedDirectives,
    ...(suggestedCopies !== undefined ? { suggestedCopies } : {}),
    ...(suggestedPrintMode !== undefined ? { suggestedPrintMode } : {}),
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
    const effectivePaperSize = classifyPaperSize(page.widthMm, page.heightMm);
    sizeSet.add(effectivePaperSize);
    if (effectivePaperSize === "A4") a4Pages += 1;
    else if (effectivePaperSize === "F4") f4Pages += 1;
    else otherPages += 1;

    // H-6: Recompute authoritative colorType & marginRisk from raw numeric metrics.
    const effectiveColorType = classifyColorRatio(page.colorRatio);
    if (effectiveColorType === "BW") bwPages += 1;
    else if (effectiveColorType === "ACCIDENTAL_COLOR") {
      accidentalColorPageNumbers.push(page.pageNumber);
    } else {
      fullColorPageNumbers.push(page.pageNumber);
    }

    if (page.leftMarginMm < MARGIN_THRESHOLD_MM) {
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
  parsedNote?: Pick<ParsedCustomerNote, "unsupportedDirectives">,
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

  if (schedule?.hasConflict) {
    if (schedule.impactedOrders.length > 0) {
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
    } else {
      const rushFinishLabel = schedule.estimatedFinishRush
        ? formatWibTime(schedule.estimatedFinishRush)
        : formatWibTime(schedule.estimatedFinishRegular);
      risks.push({
        id: "risk-rush-conflict",
        severity: "CRITICAL",
        code: "RUSH_DEADLINE_CONFLICT",
        title: "Deadline order kilat tidak terkejar",
        detail: `Estimasi selesai tercepat (${rushFinishLabel}) tetap melewati target deadline order ini. Pertimbangkan menolak kilat atau menahan order untuk konfirmasi.`,
      });
    }
  } else if (!schedule?.rushPlan && (schedule?.regularSelfDelayMinutes ?? 0) > 0) {
    risks.push({
      id: "risk-regular-deadline-delay",
      severity: "WARNING",
      code: "REGULAR_DEADLINE_DELAY",
      title: `Estimasi selesai melewati target ambil (+${schedule!.regularSelfDelayMinutes} menit)`,
      detail: `Estimasi selesai reguler (${formatWibTime(schedule!.estimatedFinishRegular)}) melewati target deadline order. Konfirmasi ulang ke pelanggan atau pertimbangkan penyesuaian jadwal.`,
    });
  }

  const unsupportedDirectives = parsedNote?.unsupportedDirectives ?? [];
  if (unsupportedDirectives.length > 0) {
    risks.push({
      id: "risk-unsupported-note-directive",
      severity: "WARNING",
      code: "UNSUPPORTED_NOTE_DIRECTIVE",
      title: "Catatan pelanggan memuat instruksi di luar tarif standar",
      detail: `Terdeteksi permintaan khusus (${unsupportedDirectives.join(", ")}) yang belum masuk kalkulasi tarif otomatis. Konfirmasi manual ke pelanggan sebelum cetak.`,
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
  options?: { copies?: number; printMode?: PrintMode },
): QuoteBreakdown {
  const copies = Math.max(1, Math.min(100, Math.round(options?.copies ?? 1)));
  const pricingMap = new Map<string, number>();
  for (const rule of pricingRulesList) {
    pricingMap.set(rule.ruleKey, rule.unitPrice);
  }

  const bwA4Rate = getRate(pricingMap, "BW_A4");
  const bwF4Rate = getRate(pricingMap, "BW_F4");
  const colorA4Rate = getRate(pricingMap, "COLOR_A4");
  const colorF4Rate = getRate(pricingMap, "COLOR_F4");
  const rushFee = isRush ? getRate(pricingMap, "RUSH_FEE") : 0;

  let unitBindingFee = 0;
  let bindingLabel = "";
  if (bindingType === "STEPLES") {
    unitBindingFee = getRate(pricingMap, "BINDING_STEPLES");
    bindingLabel = BINDING_LABELS.STEPLES;
  } else if (bindingType === "LAKBAN") {
    unitBindingFee = getRate(pricingMap, "BINDING_LAKBAN");
    bindingLabel = BINDING_LABELS.LAKBAN;
  } else if (bindingType === "SPIRAL") {
    unitBindingFee = getRate(pricingMap, "BINDING_SPIRAL");
    bindingLabel = BINDING_LABELS.SPIRAL;
  } else if (bindingType === "SOFT_COVER") {
    unitBindingFee = getRate(pricingMap, "BINDING_SOFT_COVER");
    bindingLabel = BINDING_LABELS.SOFT_COVER;
  } else if (bindingType === "HARD_COVER") {
    unitBindingFee = getRate(pricingMap, "BINDING_HARD_COVER");
    bindingLabel = BINDING_LABELS.HARD_COVER;
  }
  const bindingFee = unitBindingFee * copies;

  let bwA4Qty = 0;
  let bwF4Qty = 0;
  let colorA4Qty = 0;
  let colorF4Qty = 0;
  let accA4Qty = 0;
  let accF4Qty = 0;
  const bwNonF4Sizes = { hasA4: false, hasLetter: false, hasOther: false };
  const colorNonF4Sizes = { hasA4: false, hasLetter: false, hasOther: false };

  const trackNonF4 = (
    target: { hasA4: boolean; hasLetter: boolean; hasOther: boolean },
    size: PaperSize,
  ) => {
    if (size === "LETTER") target.hasLetter = true;
    else if (size === "OTHER") target.hasOther = true;
    else target.hasA4 = true;
  };

  if (inspection.pages.length > 0) {
    for (const page of inspection.pages) {
      const isF4 = page.paperSize === "F4";
      if (page.colorType === "BW") {
        if (isF4) bwF4Qty += 1;
        else {
          bwA4Qty += 1;
          trackNonF4(bwNonF4Sizes, page.paperSize);
        }
      } else if (page.colorType === "ACCIDENTAL_COLOR") {
        if (isF4) accF4Qty += 1;
        else {
          accA4Qty += 1;
          trackNonF4(convertAccidentalColorToBw ? bwNonF4Sizes : colorNonF4Sizes, page.paperSize);
        }
      } else {
        if (isF4) colorF4Qty += 1;
        else {
          colorA4Qty += 1;
          trackNonF4(colorNonF4Sizes, page.paperSize);
        }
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
      for (const s of inspection.paperSizes) {
        if (s !== "F4") {
          trackNonF4(bwNonF4Sizes, s);
          trackNonF4(colorNonF4Sizes, s);
        }
      }
    }
  }

  const standardPagesTotal =
    (bwA4Qty * bwA4Rate +
      bwF4Qty * bwF4Rate +
      (colorA4Qty + accA4Qty) * colorA4Rate +
      (colorF4Qty + accF4Qty) * colorF4Rate) *
    copies;

  const ecoPagesTotal =
    ((bwA4Qty + accA4Qty) * bwA4Rate +
      (bwF4Qty + accF4Qty) * bwF4Rate +
      colorA4Qty * colorA4Rate +
      colorF4Qty * colorF4Rate) *
    copies;

  const standardTotal = standardPagesTotal + bindingFee + rushFee;
  const ecoTotal = ecoPagesTotal + bindingFee + rushFee;
  const savingsAmount = Math.max(0, standardTotal - ecoTotal);

  const activeBwA4 = (bwA4Qty + (convertAccidentalColorToBw ? accA4Qty : 0)) * copies;
  const activeBwF4 = (bwF4Qty + (convertAccidentalColorToBw ? accF4Qty : 0)) * copies;
  const activeColorA4 = (colorA4Qty + (convertAccidentalColorToBw ? 0 : accA4Qty)) * copies;
  const activeColorF4 = (colorF4Qty + (convertAccidentalColorToBw ? 0 : accF4Qty)) * copies;

  const fmtNonF4Label = (
    prefix: "Cetak BW" | "Cetak Warna",
    sizes: { hasA4: boolean; hasLetter: boolean; hasOther: boolean },
  ) => {
    const parts: string[] = [];
    if (sizes.hasA4) parts.push("A4");
    if (sizes.hasLetter) parts.push("Letter");
    if (sizes.hasOther) parts.push("Lain");
    if (parts.length === 0) return `${prefix} A4`;
    return `${prefix} ${parts.join("/")}${sizes.hasLetter ? " (tarif A4)" : ""}`;
  };

  const lines: QuoteLine[] = [];
  if (activeBwA4 > 0) {
    const bwLabel = fmtNonF4Label("Cetak BW", bwNonF4Sizes);
    lines.push({
      label: convertAccidentalColorToBw && accA4Qty > 0
        ? `${bwLabel} (termasuk ${accA4Qty * copies} hal. konversi)`
        : bwLabel,
      qty: activeBwA4,
      unitPrice: bwA4Rate,
      subtotal: activeBwA4 * bwA4Rate,
    });
  }
  if (activeBwF4 > 0) {
    lines.push({
      label: convertAccidentalColorToBw && accF4Qty > 0
        ? `Cetak BW F4 (termasuk ${accF4Qty * copies} hal. konversi)`
        : "Cetak BW F4",
      qty: activeBwF4,
      unitPrice: bwF4Rate,
      subtotal: activeBwF4 * bwF4Rate,
    });
  }
  if (activeColorA4 > 0) {
    lines.push({
      label: fmtNonF4Label("Cetak Warna", colorNonF4Sizes),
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
      qty: copies,
      unitPrice: unitBindingFee,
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
    accidentalColorCount: (accA4Qty + accF4Qty) * copies,
    lines,
  };
}

// Tool 5: check_consumable_stock
export function checkConsumableStock(
  inspection: PdfInspectionResult,
  bindingType: BindingType,
  coverColor: CoverColor,
  inventory: InventoryItemRecord[],
  options?: { copies?: number; printMode?: PrintMode },
): StockCheckItem[] {
  const copies = Math.max(1, Math.min(100, Math.round(options?.copies ?? 1)));
  const printMode = options?.printMode ?? "SINGLE_SIDED";
  const bySku = new Map<string, InventoryItemRecord>();
  for (const item of inventory) {
    bySku.set(item.sku, item);
  }

  const metrics = inspectPdfDocumentTool(inspection);
  const rawA4 = metrics.a4Pages + metrics.otherPages;
  const rawF4 = metrics.f4Pages;
  const a4Required =
    (printMode === "DUPLEX" ? Math.ceil(rawA4 / 2) : rawA4) * copies;
  const f4Required =
    (printMode === "DUPLEX" ? Math.ceil(rawF4 / 2) : rawF4) * copies;
  const checks: StockCheckItem[] = [];

  if (a4Required > 0) {
    const item = bySku.get("KERTAS_A4");
    const available = item?.stockQty ?? 0;
    const threshold = item?.lowStockThreshold ?? 100;
    const hasLetterPages =
      inspection.pages.some((p) => p.paperSize === "LETTER") ||
      inspection.paperSizes.includes("LETTER");
    const baseName = item?.name ?? "Kertas HVS A4 80gsm";
    checks.push({
      sku: "KERTAS_A4",
      name: hasLetterPages ? `${baseName} (termasuk hal. Letter)` : baseName,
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

  if (bindingType === "SOFT_COVER" || bindingType === "HARD_COVER") {
    if (coverColor !== "NONE") {
      const sku = `COVER_${coverColor}`;
      const item = bySku.get(sku);
      const available = item?.stockQty ?? 0;
      const threshold = item?.lowStockThreshold ?? 5;
      checks.push({
        sku,
        name: item?.name ?? `Cover Jilid ${coverColor}`,
        required: copies,
        available,
        unit: item?.unit ?? "pcs",
        sufficient: available >= copies,
        lowStockAfter: available - copies <= threshold,
      });
    } else {
      const covers = inventory
        .filter((i) => i.category === "COVER")
        .sort((a, b) => b.stockQty - a.stockQty);
      const best = covers[0];
      const sku = best?.sku ?? "COVER_BIRU";
      const available = best?.stockQty ?? 0;
      const threshold = best?.lowStockThreshold ?? 5;
      checks.push({
        sku,
        name: best?.name ?? "Cover Jilid (warna belum dipilih)",
        required: copies,
        available,
        unit: best?.unit ?? "pcs",
        sufficient: available >= copies,
        lowStockAfter: available - copies <= threshold,
      });
    }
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
    requireExplicitRushDecision?: boolean;
  },
): HitlDecisions {
  if (context.isRush && context.requireExplicitRushDecision && decisions.rushDecision == null) {
    throw new AgentHttpError(
      400,
      "Pilih keputusan prioritas order kilat sebelum menyetujui.",
    );
  }
  return {
    convertAccidentalColorToBw:
      context.accidentalColorPages > 0 && Boolean(decisions.convertAccidentalColorToBw),
    autoScaleNarrowMargin:
      context.marginRiskPagesCount > 0 &&
      context.bindingType !== "NONE" &&
      Boolean(decisions.autoScaleNarrowMargin),
    splitPaperTrays:
      context.hasMixedPaperSizes && Boolean(decisions.splitPaperTrays),
    rushDecision: context.isRush
      ? (decisions.rushDecision ?? "ACCEPT_AND_PREEMPT")
      : null,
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

// Tool 7: commit_order_and_dispatch (single atomic SQL batch post-HITL approval)
export async function commitOrderAndDispatch(
  orderId: string,
  decisions: HitlDecisions,
  workspaceId: string = DEFAULT_WORKSPACE_ID,
  options?: { expectedRevision?: number },
): Promise<{
  order: OrderWithDetails;
  waNotification: WaNotificationRecord;
  state: DashboardState;
}> {
  await ensureSchema();
  if (decisions.rushDecision === "HOLD_AND_WA") {
    throw new AgentHttpError(
      400,
      "Gunakan endpoint tahan order (/hold) untuk keputusan HOLD_AND_WA.",
    );
  }

  const startedAt = Date.now();
  const now = new Date();
  now.setSeconds(0, 0);

  const db = await getDb();
  const [orderRow] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.workspaceId, workspaceId)))
    .limit(1);

  if (!orderRow) {
    throw new AgentHttpError(404, "Order tidak ditemukan.");
  }
  if (orderRow.status !== "AWAITING_APPROVAL") {
    throw new AgentHttpError(
      409,
      `Order ${orderRow.orderCode} tidak dalam status menunggu persetujuan (status saat ini: ${orderRow.status}).`,
      "ORDER_STATE_CONFLICT",
    );
  }

  const [
    pageRows,
    invRows,
    priceRows,
    allOrderRows,
    allJobRows,
    traceRows,
    currentRev,
  ] = await Promise.all([
    db
      .select()
      .from(orderPages)
      .where(and(eq(orderPages.orderId, orderId), eq(orderPages.workspaceId, workspaceId))),
    db.select().from(inventoryItems).where(eq(inventoryItems.workspaceId, workspaceId)),
    db.select().from(pricingRules).where(eq(pricingRules.workspaceId, workspaceId)),
    db
      .select()
      .from(orders)
      .where(and(eq(orders.workspaceId, workspaceId), eq(orders.status, "APPROVED"))),
    db.select().from(machineJobs).where(eq(machineJobs.workspaceId, workspaceId)),
    db
      .select()
      .from(agentTraces)
      .where(and(eq(agentTraces.orderId, orderId), eq(agentTraces.workspaceId, workspaceId))),
    getCurrentRevision(workspaceId),
  ]);

  const sortedPages = [...pageRows].sort((a, b) => a.pageNumber - b.pageNumber);
  const inspection = buildInspectionFromOrderPages(orderRow.fileName, sortedPages);
  const bindingType = orderRow.bindingType as BindingType;
  const coverColor = orderRow.coverColor as CoverColor;
  const copies = Math.max(1, orderRow.copies ?? 1);
  const printMode = (orderRow.printMode as PrintMode) ?? "SINGLE_SIDED";
  const sanitized = sanitizeHitlDecisions(decisions, {
    accidentalColorPages: inspection.accidentalColorPages,
    marginRiskPagesCount: inspection.marginRiskPages.length,
    bindingType,
    hasMixedPaperSizes: inspection.hasMixedPaperSizes,
    isRush: orderRow.isRush,
    requireExplicitRushDecision: true,
  });
  const effectivePreempt =
    orderRow.isRush && sanitized.rushDecision === "ACCEPT_AND_PREEMPT";

  // H-9 / SEC-L1: Dropping rush waives rushFee from quoteStandard; inverted BW>COLOR disables eco toggle.
  const quote = calculatePrintQuote(
    inspection,
    priceRows,
    bindingType,
    effectivePreempt,
    sanitized.convertAccidentalColorToBw,
    { copies, printMode },
  );
  const hasEcoSavings =
    quote.ecoTotal < quote.standardTotal && inspection.accidentalColorPages > 0;
  if (!hasEcoSavings) {
    sanitized.convertAccidentalColorToBw = false;
  }
  const quoteStandard = quote.standardTotal;
  const quoteFinal =
    hasEcoSavings && sanitized.convertAccidentalColorToBw
      ? quote.ecoTotal
      : quote.standardTotal;
  const savingsApplied =
    quoteStandard === quoteFinal ? 0 : Math.max(0, quoteStandard - quoteFinal);

  const invRecords: InventoryItemRecord[] = invRows.map((i) => ({
    ...i,
    category: i.category as "PAPER" | "COVER",
  }));
  const stockChecks = checkConsumableStock(
    inspection,
    bindingType,
    coverColor,
    invRecords,
    { copies, printMode },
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
    copies,
    splitPaperTrays: sanitized.splitPaperTrays,
    existingJobs,
    existingOrders: otherApprovedOrders.map((o) => ({
      id: o.id,
      orderCode: o.orderCode,
      customerName: o.customerName,
      deadlineAt: o.deadlineAt,
      status: o.status,
      isRush: o.isRush,
      createdAt: o.createdAt,
    })),
    now,
    newOrderDeadlineAt: orderRow.deadlineAt,
  };
  const { simulation, replannedExistingJobs } =
    computeScheduleWithReplan(scheduleParams);

  const selectedPlan =
    effectivePreempt && simulation.rushPlan
      ? simulation.rushPlan
      : simulation.regularPlan;
  const estimatedFinish =
    effectivePreempt && simulation.estimatedFinishRush
      ? simulation.estimatedFinishRush
      : simulation.estimatedFinishRegular;

  const maxStep = traceRows.reduce((acc, t) => Math.max(acc, t.stepIndex), 0);
  const nowIso = new Date().toISOString();
  const nextRevision = (options?.expectedRevision ?? currentRev) + 1;
  const createdWaId = `wa-${randomUUID().slice(0, 8)}`;

  const savingsSentence =
    savingsApplied > 0
      ? ` Hemat ${formatRupiah(savingsApplied)} dari konversi halaman link biru ke BW.`
      : "";
  const autoScaleSentence = sanitized.autoScaleNarrowMargin
    ? " Halaman margin sempit akan diperkecil otomatis 94% agar aman dijilid."
    : "";
  const messageBody = `Halo ${orderRow.customerName}, pesanan ${orderRow.orderCode} (${orderRow.pageCount} hal. x ${copies} + ${BINDING_LABELS[bindingType]}) telah disetujui dan masuk antrean cetak. Total: ${formatRupiah(quoteFinal)}.${savingsSentence}${autoScaleSentence} Estimasi selesai: ${formatWibTime(estimatedFinish)}. Terima kasih!`;

  const statements: AtomicSqlStatement[] = [
    // Atomic decision lock prevents double-approve and approve+hold split-brain.
    {
      sql: `INSERT INTO order_decisions (order_id, workspace_id, decision, created_at) VALUES (?, ?, 'APPROVE', ?)`,
      params: [orderId, workspaceId, nowIso],
    },
    // Optimistic revision lock rolls back entire batch if any concurrent queue/stock/price write committed.
    {
      sql: `INSERT INTO workspace_revisions (workspace_id, revision, updated_at) VALUES (?, ?, ?)`,
      params: [workspaceId, nextRevision, nowIso],
    },
    {
      sql: `UPDATE orders SET is_rush = ?, status = 'APPROVED', quote_standard = ?, quote_final = ?, savings_amount = ?, hitl_decisions_json = ? WHERE id = ? AND workspace_id = ? AND status = 'AWAITING_APPROVAL'`,
      params: [
        effectivePreempt ? 1 : 0,
        quoteStandard,
        quoteFinal,
        savingsApplied,
        JSON.stringify(sanitized),
        orderId,
        workspaceId,
      ],
    },
  ];

  // Stock decrements are guarded by trg_inventory_non_negative (aborts entire batch on < 0).
  for (const check of stockChecks) {
    if (check.required <= 0) continue;
    statements.push({
      sql: `UPDATE inventory_items SET stock_qty = stock_qty - ? WHERE workspace_id = ? AND sku = ?`,
      params: [check.required, workspaceId, check.sku],
    });
  }

  if (effectivePreempt && replannedExistingJobs.length > 0) {
    for (const updated of replannedExistingJobs) {
      statements.push({
        sql: `UPDATE machine_jobs SET start_at = ?, end_at = ?, is_delayed = ? WHERE id = ? AND workspace_id = ?`,
        params: [
          updated.startAt,
          updated.endAt,
          updated.isDelayed ? 1 : 0,
          updated.id,
          workspaceId,
        ],
      });
    }
  }

  const orderDeadlineMs = Date.parse(orderRow.deadlineAt);
  for (const sub of selectedPlan) {
    const isSubDelayed =
      Number.isFinite(orderDeadlineMs) && Date.parse(sub.endAt) > orderDeadlineMs
        ? 1
        : 0;
    statements.push({
      sql: `INSERT INTO machine_jobs (id, workspace_id, order_id, machine_type, page_ranges, paper_size, estimated_minutes, start_at, end_at, status, is_delayed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED', ?)`,
      params: [
        `job-${randomUUID().slice(0, 8)}`,
        workspaceId,
        orderId,
        sub.machineType,
        sub.pageRanges,
        sub.paperSize,
        sub.estimatedMinutes,
        sub.startAt,
        sub.endAt,
        isSubDelayed,
      ],
    });
  }

  statements.push(
    {
      sql: `INSERT INTO agent_traces (id, workspace_id, order_id, step_index, phase, tool_name, summary, payload_json, duration_ms, created_at) VALUES (?, ?, ?, ?, 'HUMAN_DECISION', 'human_approval_gate', ?, ?, 0, ?)`,
      params: [
        `tr-${randomUUID().slice(0, 8)}`,
        workspaceId,
        orderId,
        maxStep + 1,
        formatHumanDecisionSummary(sanitized, {
          isRush: orderRow.isRush,
          accidentalColorCount: quote.accidentalColorCount,
        }),
        JSON.stringify(sanitized),
        nowIso,
      ],
    },
    {
      sql: `INSERT INTO agent_traces (id, workspace_id, order_id, step_index, phase, tool_name, summary, payload_json, duration_ms, created_at) VALUES (?, ?, ?, ?, 'ACTION_EXECUTED', 'commit_order_and_dispatch', ?, ?, ?, ?)`,
      params: [
        `tr-${randomUUID().slice(0, 8)}`,
        workspaceId,
        orderId,
        maxStep + 2,
        `Tiket diterbitkan ke ${selectedPlan.length} mesin. Total final ${formatRupiah(quoteFinal)}, estimasi selesai ${formatWibTime(estimatedFinish)}.`,
        JSON.stringify({
          quoteFinal,
          savingsApplied,
          machineJobsCreated: selectedPlan.length,
          impactedOrders: simulation.impactedOrders.length,
          stockDeducted: stockChecks.map((s) => ({ sku: s.sku, qty: s.required })),
        }),
        Date.now() - startedAt,
        nowIso,
      ],
    },
    {
      sql: `INSERT INTO wa_notifications (id, workspace_id, order_id, recipient_name, recipient_phone, message_body, webhook_status, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        createdWaId,
        workspaceId,
        orderId,
        orderRow.customerName,
        orderRow.customerPhone,
        messageBody,
        normalizeWaMePhone(orderRow.customerPhone) ? "SIMULATED_SENT" : "INVALID_PHONE",
        nowIso,
      ],
    },
  );

  // R2-03: Draft WA apology/schedule notifications for existing orders pushed late by rush preemption.
  if (effectivePreempt && simulation.impactedOrders.length > 0) {
    for (const impacted of simulation.impactedOrders) {
      const targetOrder = otherApprovedOrders.find((o) => o.id === impacted.orderId);
      if (!targetOrder) continue;
      const delayMsg = `Halo ${impacted.customerName}, mohon maaf pesanan ${impacted.orderCode} mengalami penyesuaian antrean karena ada pesanan prioritas. Estimasi selesai terbaru: ${formatWibTime(impacted.newEndAt)} (+${impacted.delayMinutes} menit melewati deadline ${formatWibTime(impacted.deadlineAt)}). Mohon konfirmasi jika ada kendala waktu. Terima kasih!`;
      statements.push({
        sql: `INSERT INTO wa_notifications (id, workspace_id, order_id, recipient_name, recipient_phone, message_body, webhook_status, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          `wa-${randomUUID().slice(0, 8)}`,
          workspaceId,
          impacted.orderId,
          impacted.customerName,
          targetOrder.customerPhone,
          delayMsg,
          normalizeWaMePhone(targetOrder.customerPhone) ? "SIMULATED_SENT" : "INVALID_PHONE",
          nowIso,
        ],
      });
    }
  }

  try {
    await executeAtomicBatch(statements);
  } catch (err) {
    if (isSqlConstraintError(err, "INSUFFICIENT_STOCK")) {
      throw new AgentHttpError(
        409,
        "Stok bahan baku tidak mencukupi untuk mencetak order ini. Restok bahan terlebih dahulu atau tahan order via WA.",
        "INSUFFICIENT_STOCK",
      );
    }
    if (isSqlConstraintError(err, "order_decisions")) {
      throw new AgentHttpError(
        409,
        "Order ini sudah diproses oleh keputusan operator sebelumnya.",
        "ORDER_STATE_CONFLICT",
      );
    }
    if (isSqlConstraintError(err, "workspace_revisions")) {
      throw new AgentHttpError(
        409,
        "Antrean mesin atau stok bahan berubah saat proses persetujuan.",
        "QUEUE_VERSION_CONFLICT",
      );
    }
    throw err;
  }

  const state = await getDashboardState(workspaceId);
  const order = state.orders.find((o) => o.id === orderId);
  const waNotification = state.waNotifications.find((w) => w.id === createdWaId);
  if (!order || !waNotification) {
    throw new AgentHttpError(500, "Gagal memuat hasil eksekusi order.");
  }

  return { order, waNotification, state };
}
