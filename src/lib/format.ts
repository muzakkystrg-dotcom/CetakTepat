import {
  BINDING_DURATION_MINUTES,
  BINDING_LABELS,
  DEFAULT_PRICING,
} from "./constants";
import type {
  BindingType,
  CoverColor,
  MachineType,
  OrderStatus,
  PageInspection,
  PaymentStatus,
  PdfInspectionResult,
  PricingRuleRecord,
  PrintMode,
  QuoteBreakdown,
  QuoteLine,
} from "./types";

const idrFormatter = new Intl.NumberFormat("id-ID", {
  maximumFractionDigits: 0,
});

export function formatRupiah(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const sign = safe < 0 ? "-" : "";
  return `${sign}Rp${idrFormatter.format(Math.abs(safe))}`;
}

export function formatTimeWib(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(date)
    .replace(/\./g, ":");
}

export function formatDateTimeWib(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "-";
  const datePart = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
  return `${datePart}, ${formatTimeWib(iso)} WIB`;
}

export function normalizeWaMePhone(phone: string): string {
  let digits = phone.replace(/[^\d]/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("62")) digits = `62${digits.slice(2).replace(/^0+/, "")}`;
  else if (digits.startsWith("0")) digits = `62${digits.slice(1).replace(/^0+/, "")}`;
  else if (digits.startsWith("8")) digits = `62${digits}`;
  return digits.length >= 8 ? digits : "";
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function compressPageRanges(pages: number[]): string {
  const unique = Array.from(
    new Set(pages.filter((n) => Number.isInteger(n) && n > 0)),
  ).sort((a, b) => a - b);
  if (unique.length === 0) return "-";

  const ranges: string[] = [];
  let start = unique[0];
  let end = unique[0];

  for (let i = 1; i < unique.length; i++) {
    const current = unique[i];
    if (current === end + 1) {
      end = current;
    } else {
      ranges.push(start === end ? `${start}` : `${start}-${end}`);
      start = current;
      end = current;
    }
  }
  ranges.push(start === end ? `${start}` : `${start}-${end}`);
  return ranges.join(", ");
}

export function orderStatusLabel(status: OrderStatus): string {
  switch (status) {
    case "UPLOADED":
      return "Diunggah";
    case "AUDITING":
      return "Mengaudit";
    case "AWAITING_APPROVAL":
      return "Menunggu Persetujuan";
    case "APPROVED":
      return "Disetujui";
    case "HELD":
      return "Ditahan (WA)";
    case "REJECTED":
      return "Ditolak";
    default:
      return status;
  }
}

export function webhookStatusLabel(status: string): string {
  if (status === "SIMULATED_SENT" || status === "SENT_SIMULATED") {
    return "Terkirim (Simulasi)";
  }
  if (status === "INVALID_PHONE") {
    return "Nomor WA tidak valid";
  }
  return status;
}

export function machineLabel(machine: MachineType): string {
  switch (machine) {
    case "BW_PRINTER":
      return "Printer BW Cepat";
    case "COLOR_PRINTER":
      return "Printer Warna";
    case "BINDING_STATION":
      return "Meja Jilid & Finishing";
  }
}

export function machineShortLabel(machine: MachineType): string {
  switch (machine) {
    case "BW_PRINTER":
      return "Printer BW";
    case "COLOR_PRINTER":
      return "Printer Warna";
    case "BINDING_STATION":
      return "Meja Jilid";
  }
}

export function bindingLabel(binding: BindingType): string {
  return BINDING_LABELS[binding] ?? binding;
}

export function coverColorLabel(color: CoverColor): string {
  switch (color) {
    case "BIRU":
      return "Biru";
    case "MERAH":
      return "Merah";
    case "HIJAU":
      return "Hijau";
    case "KUNING":
      return "Kuning";
    case "NONE":
    default:
      return "Tanpa Cover";
  }
}

function getPriceMap(pricingRules: PricingRuleRecord[]): Record<string, number> {
  const map: Record<string, number> = { ...DEFAULT_PRICING };
  for (const rule of pricingRules) {
    map[rule.ruleKey] = rule.unitPrice;
  }
  return map;
}

function getPageUnitPrice(
  page: Pick<PageInspection, "paperSize">,
  isColor: boolean,
  prices: Record<string, number>,
): number {
  const isF4 = page.paperSize === "F4";
  if (isColor) {
    return isF4
      ? (prices.COLOR_F4 ?? DEFAULT_PRICING.COLOR_F4)
      : (prices.COLOR_A4 ?? DEFAULT_PRICING.COLOR_A4);
  }
  return isF4
    ? (prices.BW_F4 ?? DEFAULT_PRICING.BW_F4)
    : (prices.BW_A4 ?? DEFAULT_PRICING.BW_A4);
}

export function printModeLabel(mode?: PrintMode): string {
  return mode === "DUPLEX" ? "Bolak-Balik" : "1 Muka";
}

export function paymentStatusLabel(status?: PaymentStatus): string {
  switch (status) {
    case "PAID":
      return "Lunas";
    case "DP":
      return "DP";
    case "UNPAID":
    default:
      return "Belum Bayar";
  }
}

function nonF4BucketLabel(
  prefix: "Cetak BW" | "Cetak Warna",
  sizes: { hasA4: boolean; hasLetter: boolean; hasOther: boolean },
): string {
  const parts: string[] = [];
  if (sizes.hasA4) parts.push("A4");
  if (sizes.hasLetter) parts.push("Letter");
  if (sizes.hasOther) parts.push("Lain");
  if (parts.length === 0) return `${prefix} A4`;
  const suffix = sizes.hasLetter ? " (tarif A4)" : "";
  return `${prefix} ${parts.join("/")}${suffix}`;
}

export function computeLiveQuote(
  inspection: PdfInspectionResult,
  pricingRules: PricingRuleRecord[],
  bindingType: BindingType,
  isRush: boolean,
  convertAccidentalColorToBw: boolean,
  options?: { copies?: number; printMode?: PrintMode },
): QuoteBreakdown {
  const prices = getPriceMap(pricingRules);
  const copies = Math.max(1, Math.min(100, Math.round(options?.copies ?? 1)));

  let standardPagesTotal = 0;
  let ecoPagesTotal = 0;
  let bwA4 = 0;
  let bwF4 = 0;
  let colorA4 = 0;
  let colorF4 = 0;
  const bwNonF4Sizes = { hasA4: false, hasLetter: false, hasOther: false };
  const colorNonF4Sizes = { hasA4: false, hasLetter: false, hasOther: false };
  let accidentalColorCount = 0;
  let bwCount = 0;
  let colorCount = 0;

  for (const page of inspection.pages) {
    const isF4 = page.paperSize === "F4";
    const isAccidental = page.colorType === "ACCIDENTAL_COLOR";
    const isFullColor = page.colorType === "FULL_COLOR";

    if (isAccidental) accidentalColorCount++;

    standardPagesTotal += getPageUnitPrice(page, isAccidental || isFullColor, prices);
    const ecoIsColor = isFullColor;
    ecoPagesTotal += getPageUnitPrice(page, ecoIsColor, prices);

    const effectiveColor =
      isFullColor || (isAccidental && !convertAccidentalColorToBw);
    if (effectiveColor) {
      colorCount++;
      if (isF4) colorF4++;
      else {
        colorA4++;
        if (page.paperSize === "LETTER") colorNonF4Sizes.hasLetter = true;
        else if (page.paperSize === "OTHER") colorNonF4Sizes.hasOther = true;
        else colorNonF4Sizes.hasA4 = true;
      }
    } else {
      bwCount++;
      if (isF4) bwF4++;
      else {
        bwA4++;
        if (page.paperSize === "LETTER") bwNonF4Sizes.hasLetter = true;
        else if (page.paperSize === "OTHER") bwNonF4Sizes.hasOther = true;
        else bwNonF4Sizes.hasA4 = true;
      }
    }
  }

  let unitBindingFee = 0;
  if (bindingType === "STEPLES") unitBindingFee = prices.BINDING_STEPLES ?? DEFAULT_PRICING.BINDING_STEPLES;
  if (bindingType === "LAKBAN") unitBindingFee = prices.BINDING_LAKBAN ?? DEFAULT_PRICING.BINDING_LAKBAN;
  if (bindingType === "SPIRAL") unitBindingFee = prices.BINDING_SPIRAL ?? DEFAULT_PRICING.BINDING_SPIRAL;
  if (bindingType === "SOFT_COVER") unitBindingFee = prices.BINDING_SOFT_COVER ?? DEFAULT_PRICING.BINDING_SOFT_COVER;
  if (bindingType === "HARD_COVER") unitBindingFee = prices.BINDING_HARD_COVER ?? DEFAULT_PRICING.BINDING_HARD_COVER;

  const bindingFee = unitBindingFee * copies;
  const rushFee = isRush ? (prices.RUSH_FEE ?? DEFAULT_PRICING.RUSH_FEE) : 0;

  const lines: QuoteLine[] = [];
  if (bwA4 > 0) {
    const qty = bwA4 * copies;
    const unitPrice = prices.BW_A4 ?? DEFAULT_PRICING.BW_A4;
    lines.push({
      label: nonF4BucketLabel("Cetak BW", bwNonF4Sizes),
      qty,
      unitPrice,
      subtotal: qty * unitPrice,
    });
  }
  if (bwF4 > 0) {
    const qty = bwF4 * copies;
    const unitPrice = prices.BW_F4 ?? DEFAULT_PRICING.BW_F4;
    lines.push({ label: "Cetak BW F4/Folio", qty, unitPrice, subtotal: qty * unitPrice });
  }
  if (colorA4 > 0) {
    const qty = colorA4 * copies;
    const unitPrice = prices.COLOR_A4 ?? DEFAULT_PRICING.COLOR_A4;
    lines.push({
      label: nonF4BucketLabel("Cetak Warna", colorNonF4Sizes),
      qty,
      unitPrice,
      subtotal: qty * unitPrice,
    });
  }
  if (colorF4 > 0) {
    const qty = colorF4 * copies;
    const unitPrice = prices.COLOR_F4 ?? DEFAULT_PRICING.COLOR_F4;
    lines.push({ label: "Cetak Warna F4/Folio", qty, unitPrice, subtotal: qty * unitPrice });
  }
  if (bindingFee > 0) {
    lines.push({ label: bindingLabel(bindingType), qty: copies, unitPrice: unitBindingFee, subtotal: bindingFee });
  }
  if (rushFee > 0) {
    lines.push({ label: "Biaya Prioritas Kilat", qty: 1, unitPrice: rushFee, subtotal: rushFee });
  }

  const standardTotal = standardPagesTotal * copies + bindingFee + rushFee;
  const ecoTotal = ecoPagesTotal * copies + bindingFee + rushFee;
  const savingsAmount = Math.max(0, standardTotal - ecoTotal);

  return {
    standardTotal,
    ecoTotal,
    savingsAmount,
    bindingFee,
    rushFee,
    bwCount: bwCount * copies,
    colorCount: colorCount * copies,
    accidentalColorCount: accidentalColorCount * copies,
    lines,
  };
}

export function computeLiveMachineSplit(
  inspection: PdfInspectionResult,
  bindingType: BindingType,
  convertAccidentalColorToBw: boolean,
  copies = 1,
): { bwRanges: string; colorRanges: string; bwCount: number; colorCount: number; bindingMinutes: number } {
  const safeCopies = Math.max(1, Math.min(100, Math.round(copies)));
  const bwPages: number[] = [];
  const colorPages: number[] = [];

  for (const page of inspection.pages) {
    const isColor =
      page.colorType === "FULL_COLOR" ||
      (page.colorType === "ACCIDENTAL_COLOR" && !convertAccidentalColorToBw);
    if (isColor) colorPages.push(page.pageNumber);
    else bwPages.push(page.pageNumber);
  }

  return {
    bwRanges: compressPageRanges(bwPages),
    colorRanges: compressPageRanges(colorPages),
    bwCount: bwPages.length * safeCopies,
    colorCount: colorPages.length * safeCopies,
    bindingMinutes:
      bindingType === "STEPLES"
        ? Math.max(2, Math.ceil(safeCopies * 0.4))
        : (BINDING_DURATION_MINUTES[bindingType] ?? 0) * safeCopies,
  };
}

export function stripThumbnails(inspection: PdfInspectionResult): PdfInspectionResult {
  return {
    ...inspection,
    pages: inspection.pages.map(({ thumbnailDataUrl: _unused, ...rest }) => rest),
  };
}
