import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import { BINDING_LABELS } from "../constants";
import type { MachineJobRecord, OrderWithDetails } from "../types";
import { compressPageRanges } from "./inspector";

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const PAGE_MARGIN = 36;
const CONTENT_WIDTH = A4_WIDTH - PAGE_MARGIN * 2;

const COLORS = {
  inkNavy: rgb(0.118, 0.227, 0.373), // #1E3A5F
  inkDark: rgb(0.059, 0.09, 0.165), // #0F172A
  muted: rgb(0.278, 0.333, 0.412), // #475569
  subtle: rgb(0.392, 0.455, 0.545), // #64748B
  border: rgb(0.796, 0.835, 0.882), // #CBD5E1
  surface: rgb(0.973, 0.98, 0.988), // #F8FAFC
  white: rgb(1, 1, 1),
  amber: rgb(0.706, 0.325, 0.035), // #B45309
  amberSoft: rgb(0.996, 0.953, 0.78), // #FEF3C7
  red: rgb(0.863, 0.149, 0.149), // #DC2626
  redSoft: rgb(0.996, 0.886, 0.886), // #FEE2E2
  green: rgb(0.082, 0.502, 0.239), // #15803D
  greenSoft: rgb(0.863, 0.988, 0.906), // #DCFCE7
};

function formatPaperSizeLabel(size: string): string {
  return size
    .split(/\s*\+\s*/)
    .map((part) => {
      const token = part.trim();
      if (token === "LETTER") return "Letter";
      if (token === "OTHER") return "Lainnya";
      return token;
    })
    .join(" + ");
}

function safeText(input: string): string {
  // Standard Helvetica in pdf-lib uses WinAnsi encoding; normalize punctuation and strip unsupported glyphs.
  return input
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/\u00D7/g, "x")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatRupiah(amount: number): string {
  return `Rp${Math.round(amount).toLocaleString("id-ID")}`;
}

function formatWibDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return safeText(iso);
  }
  const formatted = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${formatted.replace(/\./g, ":")} WIB`;
}

function formatWibTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return safeText(iso);
  }
  const formatted = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${formatted.replace(/\./g, ":")} WIB`;
}

function truncateWithEllipsis(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) {
    return text;
  }
  let out = text;
  while (out.length > 1 && font.widthOfTextAtSize(`${out}...`, size) > maxWidth) {
    out = out.slice(0, -1).trimEnd();
  }
  return `${out}...`;
}

export function wrapText(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
  maxLines = 3,
): string[] {
  const cleaned = safeText(text);
  if (!cleaned || maxLines <= 0) return [];

  if (maxLines === 1) {
    return [truncateWithEllipsis(cleaned, font, size, maxWidth)];
  }

  const words = cleaned.split(" ");
  const lines: string[] = [];
  let current = "";

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (lines.length === maxLines - 1) {
      const remainder = [current, ...words.slice(i)].filter(Boolean).join(" ");
      lines.push(truncateWithEllipsis(remainder, font, size, maxWidth));
      return lines;
    }

    if (current) {
      lines.push(current);
      current = "";
    }

    if (font.widthOfTextAtSize(word, size) <= maxWidth) {
      current = word;
      continue;
    }

    // Break oversized single tokens across remaining lines before applying ellipsis on the last line.
    let remaining = word;
    while (remaining.length > 0) {
      if (lines.length === maxLines - 1) {
        const rest = [remaining, ...words.slice(i + 1)].filter(Boolean).join(" ");
        lines.push(truncateWithEllipsis(rest, font, size, maxWidth));
        return lines;
      }
      if (font.widthOfTextAtSize(remaining, size) <= maxWidth) {
        current = remaining;
        break;
      }
      let take = 1;
      for (let len = 2; len <= remaining.length; len++) {
        if (font.widthOfTextAtSize(remaining.slice(0, len), size) <= maxWidth) {
          take = len;
        } else {
          break;
        }
      }
      lines.push(remaining.slice(0, take));
      remaining = remaining.slice(take);
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function drawBadge(
  page: PDFPage,
  text: string,
  x: number,
  y: number,
  font: PDFFont,
  bgColor: ReturnType<typeof rgb>,
  textColor: ReturnType<typeof rgb>,
  size = 7.5,
): number {
  const label = safeText(text);
  const paddingX = 6;
  const height = 14;
  const width = font.widthOfTextAtSize(label, size) + paddingX * 2;
  page.drawRectangle({ x, y, width, height, color: bgColor });
  page.drawText(label, { x: x + paddingX, y: y + 4, size, font, color: textColor });
  return width;
}

function drawSectionTitle(
  page: PDFPage,
  title: string,
  y: number,
  bold: PDFFont,
): number {
  page.drawText(safeText(title).toUpperCase(), {
    x: PAGE_MARGIN,
    y,
    size: 8.5,
    font: bold,
    color: COLORS.inkNavy,
  });
  page.drawLine({
    start: { x: PAGE_MARGIN, y: y - 4 },
    end: { x: A4_WIDTH - PAGE_MARGIN, y: y - 4 },
    thickness: 0.75,
    color: COLORS.border,
  });
  return y - 14;
}

function rushDecisionLabel(decision: string | null | undefined): string {
  switch (decision) {
    case "ACCEPT_AND_PREEMPT":
      return "Terima & Geser Antrean";
    case "REJECT_RUSH_TO_REGULAR":
      return "Tolak Kilat (Masuk Reguler)";
    case "HOLD_AND_WA":
      return "Tahan & Konfirmasi WA";
    default:
      return "Antrean Reguler";
  }
}

function statusMeta(status: string): {
  label: string;
  bg: ReturnType<typeof rgb>;
  fg: ReturnType<typeof rgb>;
} {
  switch (status) {
    case "APPROVED":
      return { label: "DISETUJUI", bg: COLORS.greenSoft, fg: COLORS.green };
    case "HELD":
      return { label: "DITAHAN", bg: COLORS.amberSoft, fg: COLORS.amber };
    case "REJECTED":
      return { label: "DITOLAK", bg: COLORS.redSoft, fg: COLORS.red };
    default:
      return { label: "MENUNGGU HITL", bg: COLORS.amberSoft, fg: COLORS.amber };
  }
}

interface MachineCardRow {
  pageRangeLines: string[];
  paperLabel: string;
  durationLabel: string;
  scheduleLabel: string;
  isDelayed: boolean;
  rowH: number;
}

interface MachineCardLayout {
  headerH: number;
  metaH: number;
  lineHeight: number;
  cardH: number;
  rows: MachineCardRow[];
  wrappedLines: string[];
}

function measureMachineCard(params: {
  jobs: MachineJobRecord[];
  lines: string[];
  emptyText: string;
  font: PDFFont;
  mono: PDFFont;
  monoBold: PDFFont;
}): MachineCardLayout {
  const { jobs, lines, emptyText, font, mono, monoBold } = params;
  const hasJobs = jobs.length > 0;
  const contentLines = hasJobs ? lines : [emptyText];
  const wrappedLines = contentLines.flatMap((rawLine) =>
    wrapText(rawLine, hasJobs ? font : mono, 8.3, CONTENT_WIDTH - 28, 8),
  );
  const lineHeight = 11.5;
  const headerH = 26;

  let metaH = 0;
  const rows: MachineCardRow[] = [];
  if (jobs.length === 1) {
    const job = jobs[0];
    const pageRangeLines = wrapText(safeText(job.pageRanges), monoBold, 8.5, 185, 3);
    const rowH = Math.max(34, 16 + pageRangeLines.length * 10.5 + 8);
    rows.push({
      pageRangeLines,
      paperLabel: safeText(formatPaperSizeLabel(job.paperSize)),
      durationLabel: `${job.estimatedMinutes} mnt`,
      scheduleLabel: `${formatWibTime(job.startAt)} - ${formatWibTime(job.endAt)}`,
      isDelayed: job.isDelayed,
      rowH,
    });
    metaH = rowH;
  } else if (jobs.length > 1) {
    metaH = 18;
    for (const job of jobs) {
      const pageRangeLines = wrapText(safeText(job.pageRanges), monoBold, 8.2, 165, 2);
      const rowH = Math.max(20, pageRangeLines.length * 10.5 + 8);
      rows.push({
        pageRangeLines,
        paperLabel: safeText(formatPaperSizeLabel(job.paperSize)),
        durationLabel: `${job.estimatedMinutes} mnt`,
        scheduleLabel: `${formatWibTime(job.startAt)} - ${formatWibTime(job.endAt)}`,
        isDelayed: job.isDelayed,
        rowH,
      });
      metaH += rowH;
    }
    metaH += 4;
  }

  const bodyH = Math.max(22, wrappedLines.length * lineHeight + 12);
  return {
    headerH,
    metaH,
    lineHeight,
    cardH: headerH + metaH + bodyH,
    rows,
    wrappedLines,
  };
}

function drawMachineCard(
  page: PDFPage,
  params: {
    yTop: number;
    title: string;
    subtitle: string;
    accentColor: ReturnType<typeof rgb>;
    jobs: MachineJobRecord[];
    layout: MachineCardLayout;
    font: PDFFont;
    bold: PDFFont;
    mono: PDFFont;
    monoBold: PDFFont;
  },
): number {
  const {
    yTop,
    title,
    subtitle,
    accentColor,
    jobs,
    layout,
    font,
    bold,
    mono,
    monoBold,
  } = params;

  const { headerH, metaH, lineHeight, cardH, rows, wrappedLines } = layout;
  const hasJobs = jobs.length > 0;
  const anyDelayed = jobs.some((j) => j.isDelayed);
  const totalMinutes = jobs.reduce((acc, j) => acc + j.estimatedMinutes, 0);
  const bottomY = yTop - cardH;

  page.drawRectangle({
    x: PAGE_MARGIN,
    y: bottomY,
    width: CONTENT_WIDTH,
    height: cardH,
    color: COLORS.white,
    borderColor: anyDelayed ? COLORS.red : COLORS.border,
    borderWidth: anyDelayed ? 1.2 : 0.8,
  });

  // Left accent bar
  page.drawRectangle({
    x: PAGE_MARGIN,
    y: bottomY,
    width: 4,
    height: cardH,
    color: anyDelayed ? COLORS.red : accentColor,
  });

  // Header strip
  page.drawRectangle({
    x: PAGE_MARGIN + 4,
    y: yTop - headerH,
    width: CONTENT_WIDTH - 4,
    height: headerH,
    color: COLORS.surface,
  });
  page.drawLine({
    start: { x: PAGE_MARGIN + 4, y: yTop - headerH },
    end: { x: A4_WIDTH - PAGE_MARGIN, y: yTop - headerH },
    thickness: 0.5,
    color: COLORS.border,
  });

  page.drawText(safeText(title), {
    x: PAGE_MARGIN + 13,
    y: yTop - 16,
    size: 10,
    font: bold,
    color: COLORS.inkDark,
  });
  page.drawText(safeText(subtitle), {
    x: PAGE_MARGIN + 13 + bold.widthOfTextAtSize(safeText(title), 10) + 10,
    y: yTop - 15.5,
    size: 7.5,
    font,
    color: COLORS.subtle,
  });

  if (hasJobs) {
    const rightBadge = anyDelayed ? "TERLAMBAT" : `${totalMinutes} mnt`;
    const badgeW =
      monoBold.widthOfTextAtSize(safeText(rightBadge), 7.5) + 12;
    drawBadge(
      page,
      rightBadge,
      A4_WIDTH - PAGE_MARGIN - badgeW - 8,
      yTop - 20,
      monoBold,
      anyDelayed ? COLORS.redSoft : COLORS.greenSoft,
      anyDelayed ? COLORS.red : COLORS.green,
    );

    if (rows.length === 1) {
      const row = rows[0];
      const metaY = yTop - headerH - 13;
      page.drawText("RENTANG HAL.", {
        x: PAGE_MARGIN + 13,
        y: metaY,
        size: 6.5,
        font: bold,
        color: COLORS.subtle,
      });
      row.pageRangeLines.forEach((seg, idx) => {
        page.drawText(seg, {
          x: PAGE_MARGIN + 13,
          y: metaY - 12 - idx * 10.5,
          size: 8.5,
          font: monoBold,
          color: COLORS.inkDark,
        });
      });

      const otherCols = [
        { label: "UKURAN KERTAS", value: row.paperLabel, x: PAGE_MARGIN + 205, w: 100 },
        {
          label: "JADWAL (WIB)",
          value: row.scheduleLabel,
          x: PAGE_MARGIN + 315,
          w: 190,
        },
      ];
      for (const col of otherCols) {
        page.drawText(col.label, {
          x: col.x,
          y: metaY,
          size: 6.5,
          font: bold,
          color: COLORS.subtle,
        });
        const valLines = wrapText(col.value, monoBold, 8.5, col.w, 1);
        page.drawText(valLines[0] ?? "-", {
          x: col.x,
          y: metaY - 12,
          size: 8.5,
          font: monoBold,
          color: COLORS.inkDark,
        });
      }
    } else {
      // R3-P0-02: Render every split-tray sub-job row with page ranges, paper size, duration, and WIB window.
      const colHeaderY = yTop - headerH - 12;
      const headers = [
        { label: "RENTANG HAL.", x: PAGE_MARGIN + 13 },
        { label: "UKURAN KERTAS", x: PAGE_MARGIN + 185 },
        { label: "DURASI", x: PAGE_MARGIN + 275 },
        { label: "JADWAL (WIB)", x: PAGE_MARGIN + 340 },
      ];
      for (const h of headers) {
        page.drawText(h.label, {
          x: h.x,
          y: colHeaderY,
          size: 6.5,
          font: bold,
          color: COLORS.subtle,
        });
      }
      let rowTop = yTop - headerH - 18;
      rows.forEach((row, rIdx) => {
        if (rIdx > 0) {
          page.drawLine({
            start: { x: PAGE_MARGIN + 13, y: rowTop },
            end: { x: A4_WIDTH - PAGE_MARGIN - 10, y: rowTop },
            thickness: 0.35,
            color: COLORS.border,
          });
        }
        const textBase = rowTop - 12;
        row.pageRangeLines.forEach((seg, idx) => {
          page.drawText(seg, {
            x: PAGE_MARGIN + 13,
            y: textBase - idx * 10.5,
            size: 8.2,
            font: monoBold,
            color: row.isDelayed ? COLORS.red : COLORS.inkDark,
          });
        });
        page.drawText(wrapText(row.paperLabel, monoBold, 8.2, 84, 1)[0] ?? "-", {
          x: PAGE_MARGIN + 185,
          y: textBase,
          size: 8.2,
          font: monoBold,
          color: COLORS.inkDark,
        });
        page.drawText(row.durationLabel, {
          x: PAGE_MARGIN + 275,
          y: textBase,
          size: 8.2,
          font: monoBold,
          color: COLORS.inkDark,
        });
        page.drawText(wrapText(row.scheduleLabel, monoBold, 8.2, 165, 1)[0] ?? "-", {
          x: PAGE_MARGIN + 340,
          y: textBase,
          size: 8.2,
          font: monoBold,
          color: row.isDelayed ? COLORS.red : COLORS.inkDark,
        });
        rowTop -= row.rowH;
      });
    }

    page.drawLine({
      start: { x: PAGE_MARGIN + 13, y: yTop - headerH - metaH + 3 },
      end: { x: A4_WIDTH - PAGE_MARGIN - 10, y: yTop - headerH - metaH + 3 },
      thickness: 0.4,
      color: COLORS.border,
    });
  }

  let textY = yTop - headerH - metaH - 12;
  for (const segment of wrappedLines) {
    page.drawText(segment, {
      x: PAGE_MARGIN + 13,
      y: textY,
      size: 8.3,
      font: hasJobs ? font : mono,
      color: hasJobs ? COLORS.muted : COLORS.subtle,
    });
    textY -= lineHeight;
  }

  return bottomY - 10;
}

export async function generateWorkTicketPdf(
  order: OrderWithDetails,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Tiket Kerja ${safeText(order.orderCode)}`);
  doc.setAuthor("CetakTepat Preflight");

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const monoBold = await doc.embedFont(StandardFonts.CourierBold);

  let page = doc.addPage([A4_WIDTH, A4_HEIGHT]);

  const addContinuationPage = () => {
    page = doc.addPage([A4_WIDTH, A4_HEIGHT]);
    const barH = 36;
    const barBottom = A4_HEIGHT - barH;
    page.drawRectangle({
      x: 0,
      y: barBottom,
      width: A4_WIDTH,
      height: barH,
      color: COLORS.inkNavy,
    });
    page.drawText(
      safeText(`CetakTepat - Tiket Kerja ${order.orderCode} (Lanjutan)`),
      {
        x: PAGE_MARGIN,
        y: barBottom + 13,
        size: 11,
        font: bold,
        color: COLORS.white,
      },
    );
    return barBottom - 20;
  };

  // 1. Header bar in ink navy (#1E3A5F)
  const headerH = 66;
  const headerBottom = A4_HEIGHT - PAGE_MARGIN - headerH + 10;
  page.drawRectangle({
    x: 0,
    y: headerBottom,
    width: A4_WIDTH,
    height: A4_HEIGHT - headerBottom,
    color: COLORS.inkNavy,
  });

  page.drawText("CetakTepat - Tiket Kerja Produksi", {
    x: PAGE_MARGIN,
    y: headerBottom + 44,
    size: 16,
    font: bold,
    color: COLORS.white,
  });
  page.drawText(
    `Diterbitkan: ${formatWibDateTime(new Date().toISOString())}  |  Pre-flight Terverifikasi HITL`,
    {
      x: PAGE_MARGIN,
      y: headerBottom + 26,
      size: 8,
      font,
      color: rgb(0.84, 0.89, 0.96),
    },
  );

  // Order code & badges on right side of header
  const codeText = safeText(order.orderCode);
  const codeW = monoBold.widthOfTextAtSize(codeText, 16);
  page.drawText(codeText, {
    x: A4_WIDTH - PAGE_MARGIN - codeW,
    y: headerBottom + 43,
    size: 16,
    font: monoBold,
    color: COLORS.white,
  });

  const st = statusMeta(order.status);
  const showRushBadge =
    order.isRush && order.hitlDecisions?.rushDecision !== "REJECT_RUSH_TO_REGULAR";
  const priorityLabel = showRushBadge ? "KILAT" : "REGULER";
  const stWidth = bold.widthOfTextAtSize(st.label, 7.5) + 12;
  const prWidth = bold.widthOfTextAtSize(priorityLabel, 7.5) + 12;
  const badgeRowX = A4_WIDTH - PAGE_MARGIN - stWidth - prWidth - 6;
  drawBadge(
    page,
    priorityLabel,
    badgeRowX,
    headerBottom + 20,
    bold,
    showRushBadge ? COLORS.redSoft : rgb(0.89, 0.91, 0.94),
    showRushBadge ? COLORS.red : COLORS.inkNavy,
  );
  drawBadge(page, st.label, badgeRowX + prWidth + 6, headerBottom + 20, bold, st.bg, st.fg);

  let y = headerBottom - 20;

  // 2. Customer & Order Summary block
  y = drawSectionTitle(page, "Ringkasan Pelanggan & Pesanan", y, bold);

  const paperSizes = Array.from(new Set(order.pages.map((p) => p.paperSize)));
  const formattedPaperSizes = paperSizes.map(formatPaperSizeLabel);
  const paperLabel = formattedPaperSizes.length > 0 ? formattedPaperSizes.join(" + ") : "A4";
  const hasMixedPapers = paperSizes.length > 1;
  const copies = Math.max(1, order.copies ?? 1);
  const printMode = order.printMode ?? "SINGLE_SIDED";
  const modeLabel = printMode === "DUPLEX" ? "Bolak-Balik" : "1 Muka";
  const physicalSheets =
    (printMode === "DUPLEX" ? Math.ceil(order.pageCount / 2) : order.pageCount) * copies;
  const narrowPages = order.pages
    .filter((p) => p.marginRisk)
    .map((p) => p.pageNumber);
  const accidentalPages = order.pages
    .filter((p) => p.colorType === "ACCIDENTAL_COLOR")
    .map((p) => p.pageNumber);
  const fullColorPages = order.pages
    .filter((p) => p.colorType === "FULL_COLOR")
    .map((p) => p.pageNumber);

  const summaryRowsLeft: Array<[string, string]> = [
    ["Pelanggan", order.customerName],
    ["No. WhatsApp", order.customerPhone],
    ["Berkas PDF", order.fileName],
    ["Jumlah & Kertas", `${order.pageCount} hal. x ${copies} (${paperLabel})`],
    ["Mode & Lembar", `${modeLabel} | ${physicalSheets} lbr fisik`],
    ["Target Ambil", formatWibDateTime(order.deadlineAt)],
  ];

  const coverLabel =
    order.bindingType === "SOFT_COVER" || order.bindingType === "HARD_COVER"
      ? order.coverColor === "NONE"
        ? "Tanpa warna khusus"
        : `Cover ${order.coverColor}`
      : "-";

  const summaryRowsRight: Array<[string, string]> = [
    ["Layanan Jilid", BINDING_LABELS[order.bindingType]],
    ["Warna Cover", coverLabel],
    ["Harga Standar", formatRupiah(order.quoteStandard)],
    ["Harga Final", formatRupiah(order.quoteFinal)],
    [
      "Penghematan",
      order.savingsAmount > 0 ? formatRupiah(order.savingsAmount) : "Rp0",
    ],
    ["Status Bayar", order.paymentStatus === "PAID" ? "Lunas" : order.paymentStatus === "DP" ? "DP" : "Belum Bayar"],
  ];

  const summaryHeight = 104;
  page.drawRectangle({
    x: PAGE_MARGIN,
    y: y - summaryHeight,
    width: CONTENT_WIDTH,
    height: summaryHeight,
    color: COLORS.surface,
    borderColor: COLORS.border,
    borderWidth: 0.8,
  });

  const leftColX = PAGE_MARGIN + 10;
  const rightColX = PAGE_MARGIN + CONTENT_WIDTH / 2 + 8;
  page.drawLine({
    start: { x: PAGE_MARGIN + CONTENT_WIDTH / 2, y: y - 8 },
    end: { x: PAGE_MARGIN + CONTENT_WIDTH / 2, y: y - summaryHeight + 8 },
    thickness: 0.5,
    color: COLORS.border,
  });

  for (let i = 0; i < summaryRowsLeft.length; i++) {
    const rowY = y - 15 - i * 15.5;
    const [lk, lv] = summaryRowsLeft[i];
    const [rk, rv] = summaryRowsRight[i];

    page.drawText(safeText(lk), {
      x: leftColX,
      y: rowY,
      size: 7.5,
      font,
      color: COLORS.subtle,
    });
    const leftFont = lk === "No. WhatsApp" ? mono : bold;
    const leftVal = wrapText(lv, leftFont, 8.2, 152, 1)[0] ?? "-";
    page.drawText(leftVal, {
      x: leftColX + 94,
      y: rowY,
      size: 8.2,
      font: leftFont,
      color: COLORS.inkDark,
    });

    page.drawText(safeText(rk), {
      x: rightColX,
      y: rowY,
      size: 7.5,
      font,
      color: COLORS.subtle,
    });
    const isSavings = rk === "Penghematan" && order.savingsAmount > 0;
    const isFinal = rk === "Harga Final";
    page.drawText(safeText(rv), {
      x: rightColX + 90,
      y: rowY,
      size: isFinal ? 9 : 8.2,
      font: rk.includes("Harga") || rk === "Penghematan" ? monoBold : bold,
      color: isSavings ? COLORS.green : isFinal ? COLORS.inkNavy : COLORS.inkDark,
    });
  }

  y -= summaryHeight + 10;

  // HITL decision summary strip
  const hitl = order.hitlDecisions;
  const hitlLines: string[] = [
    `Keputusan HITL: Link biru->BW: ${hitl?.convertAccidentalColorToBw ? "YA" : "TIDAK"}  |  Auto-scale 94%: ${hitl?.autoScaleNarrowMargin ? "YA" : "TIDAK"}  |  Pisah tray A4/F4: ${hitl?.splitPaperTrays ? "YA" : "TIDAK"}  |  Kilat: ${rushDecisionLabel(hitl?.rushDecision)}`,
  ];
  if (hitl?.overrideReason?.trim()) {
    hitlLines.push(`Alasan override operator: ${hitl.overrideReason.trim()}`);
  }
  if (order.customerNote.trim()) {
    hitlLines.push(`Catatan pelanggan: "${order.customerNote.trim()}"`);
  }

  const hitlWrapped = hitlLines.flatMap((line) =>
    wrapText(line, font, 7.8, CONTENT_WIDTH - 20, 2),
  );
  const hitlH = hitlWrapped.length * 11.5 + 12;
  page.drawRectangle({
    x: PAGE_MARGIN,
    y: y - hitlH,
    width: CONTENT_WIDTH,
    height: hitlH,
    color: COLORS.amberSoft,
    borderColor: COLORS.amber,
    borderWidth: 0.7,
  });
  let hitlY = y - 14;
  for (const line of hitlWrapped) {
    page.drawText(line, {
      x: PAGE_MARGIN + 10,
      y: hitlY,
      size: 7.8,
      font: line.startsWith("Keputusan HITL:") ? bold : font,
      color: COLORS.inkDark,
    });
    hitlY -= 11.5;
  }

  y -= hitlH + 18;

  const ensureSpace = (requiredHeight: number) => {
    if (y - requiredHeight < 48) {
      y = addContinuationPage();
    }
  };

  // 3. Machine Instruction Cards
  y = drawSectionTitle(page, "Instruksi Kerja 3 Mesin Produksi", y, bold);

  const bwJobs = order.machineJobs.filter((j) => j.machineType === "BW_PRINTER");
  const colorJobs = order.machineJobs.filter((j) => j.machineType === "COLOR_PRINTER");
  const bindJobs = order.machineJobs.filter((j) => j.machineType === "BINDING_STATION");

  const activeBwPages = order.pages.filter(
    (p) =>
      p.colorType === "BW" ||
      (Boolean(hitl?.convertAccidentalColorToBw) && p.colorType === "ACCIDENTAL_COLOR"),
  );
  const bwNormalPages = activeBwPages
    .filter((p) => !p.marginRisk)
    .map((p) => p.pageNumber);
  const bwNarrowPages = activeBwPages
    .filter((p) => p.marginRisk)
    .map((p) => p.pageNumber);
  const bwPaperSizes = Array.from(new Set(activeBwPages.map((p) => p.paperSize)));
  const bwHasMixedPapers =
    bwPaperSizes.length > 1 ||
    (hasMixedPapers && bwPaperSizes.some((s) => s !== "A4"));

  const bwNotes: string[] = [];
  if (accidentalPages.length > 0 && hitl?.convertAccidentalColorToBw) {
    bwNotes.push(
      `Konversi aktif: hal. link biru (${compressPageRanges(accidentalPages)}) dialihkan ke Printer BW untuk penghematan.`,
    );
  }
  if (order.bindingType !== "NONE") {
    if (bwNarrowPages.length > 0) {
      if (hitl?.autoScaleNarrowMargin) {
        if (bwNormalPages.length > 0) {
          bwNotes.push(
            `Batch 1 (Skala 100%): hal. ${compressPageRanges(bwNormalPages)}.`,
          );
          bwNotes.push(
            `Batch 2 (WAJIB Auto-scale 94% geser kanan): hal. ${compressPageRanges(bwNarrowPages)}.`,
          );
        } else {
          bwNotes.push(
            `WAJIB Auto-scale 94% geser kanan: hal. ${compressPageRanges(bwNarrowPages)}.`,
          );
        }
      } else {
        bwNotes.push(
          `Perhatian margin kiri < 15 mm pada hal. ${compressPageRanges(bwNarrowPages)} (auto-scale NONAKTIF sesuai keputusan operator).`,
        );
      }
    } else {
      bwNotes.push("Margin kiri seluruh halaman aman (>= 15 mm). Gunakan skala cetak 100%.");
    }
  } else {
    bwNotes.push("Tanpa jilid. Gunakan skala cetak 100%.");
  }
  if (bwHasMixedPapers) {
    const bwPaperLabel = bwPaperSizes.map(formatPaperSizeLabel).join(" + ");
    bwNotes.push(
      hitl?.splitPaperTrays
        ? `Pisahkan tray kertas sesuai ukuran (${bwPaperLabel}) agar lampiran tidak terpotong.`
        : `Halaman BW memiliki ukuran kertas campuran (${bwPaperLabel}); verifikasi tray sebelum menekan cetak.`,
    );
  }

  const bwLayout = measureMachineCard({
    jobs: bwJobs,
    lines: bwNotes,
    emptyText: "Tidak ada sub-job cetak hitam-putih pada pesanan ini.",
    font,
    mono,
    monoBold,
  });
  ensureSpace(bwLayout.cardH);
  y = drawMachineCard(page, {
    yTop: y,
    title: "1. Printer BW Cepat",
    subtitle: "(kecepatan acuan 40 hal./menit)",
    accentColor: COLORS.inkNavy,
    jobs: bwJobs,
    layout: bwLayout,
    font,
    bold,
    mono,
    monoBold,
  });

  const activeColorPages = order.pages.filter(
    (p) =>
      p.colorType === "FULL_COLOR" ||
      (!hitl?.convertAccidentalColorToBw && p.colorType === "ACCIDENTAL_COLOR"),
  );
  const colorNormalPages = activeColorPages
    .filter((p) => !p.marginRisk)
    .map((p) => p.pageNumber);
  const colorNarrowPages = activeColorPages
    .filter((p) => p.marginRisk)
    .map((p) => p.pageNumber);
  const colorPaperSizes = Array.from(
    new Set(activeColorPages.map((p) => p.paperSize)),
  );

  const colorNotes: string[] = [];
  if (fullColorPages.length > 0) {
    colorNotes.push(
      `Halaman warna penuh (grafik/foto): ${compressPageRanges(fullColorPages)}.`,
    );
  }
  if (accidentalPages.length > 0) {
    colorNotes.push(
      hitl?.convertAccidentalColorToBw
        ? `Halaman link biru (${compressPageRanges(accidentalPages)}) SUDAH dikonversi ke Printer BW (tidak dicetak di sini).`
        : `Halaman link biru (${compressPageRanges(accidentalPages)}) TETAP dicetak di Printer Warna.`,
    );
  }
  if (order.bindingType !== "NONE" && colorNarrowPages.length > 0) {
    if (hitl?.autoScaleNarrowMargin) {
      if (colorNormalPages.length > 0) {
        colorNotes.push(
          `Batch 1 warna (Skala 100%): hal. ${compressPageRanges(colorNormalPages)}.`,
        );
        colorNotes.push(
          `Batch 2 warna (WAJIB Auto-scale 94% geser kanan): hal. ${compressPageRanges(colorNarrowPages)}.`,
        );
      } else {
        colorNotes.push(
          `WAJIB Auto-scale 94% geser kanan (warna): hal. ${compressPageRanges(colorNarrowPages)}.`,
        );
      }
    } else {
      colorNotes.push(
        `Perhatian margin kiri < 15 mm pada hal. warna ${compressPageRanges(colorNarrowPages)} (auto-scale NONAKTIF sesuai keputusan operator).`,
      );
    }
  }
  if (
    colorPaperSizes.length > 1 ||
    (hasMixedPapers && colorPaperSizes.some((s) => s !== "A4"))
  ) {
    const colorPaperLabel = colorPaperSizes.map(formatPaperSizeLabel).join(" + ");
    colorNotes.push(
      hitl?.splitPaperTrays
        ? `Pisahkan tray kertas sesuai ukuran (${colorPaperLabel}) agar halaman warna tidak terpotong.`
        : `Halaman warna memakai ukuran ${colorPaperLabel}; verifikasi tray sebelum mencetak.`,
    );
  }
  if (colorNotes.length === 0) {
    colorNotes.push("Gunakan profil warna standar & kertas sesuai ukuran tertera.");
  }

  const colorLayout = measureMachineCard({
    jobs: colorJobs,
    lines: colorNotes,
    emptyText:
      accidentalPages.length > 0 && hitl?.convertAccidentalColorToBw
        ? `Tidak ada sub-job. Seluruh hal. link biru (${compressPageRanges(accidentalPages)}) dialihkan ke Printer BW.`
        : "Tidak ada sub-job cetak warna pada pesanan ini.",
    font,
    mono,
    monoBold,
  });
  ensureSpace(colorLayout.cardH);
  y = drawMachineCard(page, {
    yTop: y,
    title: "2. Printer Warna",
    subtitle: "(kecepatan acuan 8 hal./menit)",
    accentColor: COLORS.amber,
    jobs: colorJobs,
    layout: colorLayout,
    font,
    bold,
    mono,
    monoBold,
  });

  const bindNotes: string[] = [
    `Finishing: ${BINDING_LABELS[order.bindingType]} | Warna cover: ${coverLabel}.`,
    "Dependensi: Mulai setelah sub-job Printer BW & Printer Warna selesai seluruhnya.",
  ];
  if (hasMixedPapers) {
    bindNotes.push(
      `Gabung tray campuran (${paperLabel}) sesuai urutan halaman asli sebelum dijilid.`,
    );
  }
  if (narrowPages.length > 0 && hitl?.autoScaleNarrowMargin) {
    bindNotes.push("Pastikan lembar auto-scale 94% tidak terpotong di sisi lem/lakban.");
  }

  const bindLayout = measureMachineCard({
    jobs: bindJobs,
    lines: bindNotes,
    emptyText: "Tanpa jilid. Gabungkan hasil cetak sesuai urutan halaman untuk diserahkan.",
    font,
    mono,
    monoBold,
  });
  ensureSpace(bindLayout.cardH);
  y = drawMachineCard(page, {
    yTop: y,
    title: "3. Meja Jilid & Finishing",
    subtitle: "(tahap akhir setelah seluruh cetak selesai)",
    accentColor: COLORS.green,
    jobs: bindJobs,
    layout: bindLayout,
    font,
    bold,
    mono,
    monoBold,
  });

  // 4. Operator sign-off checklist pinned near bottom (break onto continuation page if cramped)
  if (y < 136) {
    y = addContinuationPage();
  }
  const footerTop = Math.min(y - 8, 128);
  page.drawRectangle({
    x: PAGE_MARGIN,
    y: 52,
    width: CONTENT_WIDTH,
    height: footerTop - 52,
    color: COLORS.surface,
    borderColor: COLORS.border,
    borderWidth: 0.7,
  });

  page.drawText("CHECKLIST VERIFIKASI OPERATOR", {
    x: PAGE_MARGIN + 10,
    y: footerTop - 16,
    size: 7.5,
    font: bold,
    color: COLORS.inkNavy,
  });

  const checks: string[] = [];
  if (bwJobs.length > 0) {
    checks.push("Printer BW selesai & margin aman");
  }
  if (colorJobs.length > 0) {
    checks.push("Printer Warna selesai & cek halaman");
  }
  checks.push(
    hasMixedPapers
      ? `Gabung urutan hal. ${formattedPaperSizes.join(" / ")} rapi`
      : "Urutan halaman & hasil cetak rapi",
  );
  checks.push(
    order.bindingType === "NONE"
      ? "Serah terima hasil cetak ke pelanggan"
      : "Jilid & serah terima pelanggan",
  );
  checks.forEach((label, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const cx = PAGE_MARGIN + 10 + col * 205;
    const cy = footerTop - 34 - row * 18;
    page.drawRectangle({
      x: cx,
      y: cy,
      width: 9,
      height: 9,
      color: COLORS.white,
      borderColor: COLORS.inkNavy,
      borderWidth: 0.9,
    });
    page.drawText(safeText(label), {
      x: cx + 14,
      y: cy + 1.5,
      size: 7.8,
      font,
      color: COLORS.inkDark,
    });
  });

  const signX = A4_WIDTH - PAGE_MARGIN - 108;
  page.drawText("Paraf Operator:", {
    x: signX,
    y: footerTop - 22,
    size: 7.2,
    font,
    color: COLORS.subtle,
  });
  page.drawLine({
    start: { x: signX, y: 66 },
    end: { x: A4_WIDTH - PAGE_MARGIN - 10, y: 66 },
    thickness: 0.6,
    color: COLORS.inkDark,
  });

  // Stamp accurate page numbers on every page
  const allPages = doc.getPages();
  allPages.forEach((p, idx) => {
    p.drawLine({
      start: { x: PAGE_MARGIN, y: 38 },
      end: { x: A4_WIDTH - PAGE_MARGIN, y: 38 },
      thickness: 0.5,
      color: COLORS.border,
    });
    p.drawText(
      "Dokumen dibuat otomatis setelah persetujuan HITL operator CetakTepat.",
      {
        x: PAGE_MARGIN,
        y: 25,
        size: 7.5,
        font,
        color: COLORS.subtle,
      },
    );
    const pageLabel = safeText(`${order.orderCode} | Hal. ${idx + 1}/${allPages.length}`);
    p.drawText(pageLabel, {
      x: A4_WIDTH - PAGE_MARGIN - mono.widthOfTextAtSize(pageLabel, 7.5),
      y: 25,
      size: 7.5,
      font: mono,
      color: COLORS.subtle,
    });
  });

  return doc.save();
}
