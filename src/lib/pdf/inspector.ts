import { z } from "zod";
import {
  COLOR_RATIO_THRESHOLDS,
  MARGIN_THRESHOLD_MM,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_PAGES,
  PAPER_DIMENSIONS_MM,
} from "../constants";
import type {
  ColorType,
  PageInspection,
  PaperSize,
  PdfInspectionResult,
} from "../types";

const PT_PER_MM = 72 / 25.4;
// Exceeds dark-navy/slate ink anti-aliasing (e.g. rgb(15,23,41) diff=26) while catching blue links.
const COLOR_CHANNEL_DIFF_THRESHOLD = 30;
const PAPER_SIZE_ORDER: Record<PaperSize, number> = {
  A4: 0,
  F4: 1,
  LETTER: 2,
  OTHER: 3,
};

const PAPER_SIZE_SCHEMA = z.enum(["A4", "F4", "LETTER", "OTHER"]);
const COLOR_TYPE_SCHEMA = z.enum(["BW", "ACCIDENTAL_COLOR", "FULL_COLOR"]);

const pageInspectionSchema = z.object({
  pageNumber: z.number().int().min(1),
  paperSize: PAPER_SIZE_SCHEMA,
  widthMm: z.number().finite().positive(),
  heightMm: z.number().finite().positive(),
  colorType: COLOR_TYPE_SCHEMA,
  colorRatio: z.number().finite().min(0).max(1),
  leftMarginMm: z.number().finite().min(0),
  marginRisk: z.boolean(),
  thumbnailDataUrl: z.string().optional(),
});

export const pdfInspectionSchema = z
  .object({
    fileName: z.string().trim().min(1).max(260),
    fileSizeBytes: z.number().int().min(0).max(MAX_UPLOAD_BYTES),
    pageCount: z.number().int().min(1).max(MAX_UPLOAD_PAGES),
    paperSizes: z.array(PAPER_SIZE_SCHEMA).min(1).max(4),
    hasMixedPaperSizes: z.boolean(),
    bwPages: z.number().int().min(0),
    accidentalColorPages: z.number().int().min(0),
    fullColorPages: z.number().int().min(0),
    marginRiskPages: z.array(z.number().int().min(1)),
    pages: z.array(pageInspectionSchema).min(1).max(MAX_UPLOAD_PAGES),
    inspectionMs: z.number().finite().min(0),
  })
  .superRefine((val, ctx) => {
    if (val.pages.length !== val.pageCount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["pages"],
        message: `Jumlah item pages (${val.pages.length}) harus sama dengan pageCount (${val.pageCount}).`,
      });
    }

    const seenPages = new Set<number>();
    const expectedMarginRiskPages: number[] = [];
    const distinctPaperSizes = new Set<PaperSize>();
    let bwCount = 0;
    let accidentalCount = 0;
    let fullCount = 0;

    for (let i = 0; i < val.pages.length; i++) {
      const page = val.pages[i];
      if (page.pageNumber < 1 || page.pageNumber > val.pageCount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pages", i, "pageNumber"],
          message: `pageNumber ${page.pageNumber} berada di luar rentang 1..${val.pageCount}.`,
        });
      } else if (seenPages.has(page.pageNumber)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pages", i, "pageNumber"],
          message: `pageNumber ${page.pageNumber} duplikat.`,
        });
      }
      seenPages.add(page.pageNumber);

      const expectedPaperSize = classifyPaperSize(page.widthMm, page.heightMm);
      if (page.paperSize !== expectedPaperSize) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pages", i, "paperSize"],
          message: `paperSize halaman ${page.pageNumber} harus ${expectedPaperSize} untuk dimensi ${page.widthMm}x${page.heightMm} mm.`,
        });
      }
      distinctPaperSizes.add(expectedPaperSize);

      if (page.leftMarginMm > page.widthMm) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pages", i, "leftMarginMm"],
          message: `leftMarginMm halaman ${page.pageNumber} (${page.leftMarginMm}) tidak boleh melebihi widthMm (${page.widthMm}).`,
        });
      }

      const expectedMarginRisk = page.leftMarginMm < MARGIN_THRESHOLD_MM;
      if (page.marginRisk !== expectedMarginRisk) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pages", i, "marginRisk"],
          message: `marginRisk halaman ${page.pageNumber} harus ${expectedMarginRisk} untuk leftMarginMm=${page.leftMarginMm}.`,
        });
      }
      if (expectedMarginRisk) {
        expectedMarginRiskPages.push(page.pageNumber);
      }

      const expectedColorType = classifyColorRatio(page.colorRatio);
      if (page.colorType !== expectedColorType) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pages", i, "colorType"],
          message: `colorType halaman ${page.pageNumber} harus ${expectedColorType} untuk colorRatio=${page.colorRatio}.`,
        });
      }

      if (page.colorType === "BW") bwCount++;
      else if (page.colorType === "ACCIDENTAL_COLOR") accidentalCount++;
      else fullCount++;
    }

    expectedMarginRiskPages.sort((a, b) => a - b);

    if (val.bwPages + val.accidentalColorPages + val.fullColorPages !== val.pageCount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["bwPages"],
        message: "Total bwPages + accidentalColorPages + fullColorPages harus sama dengan pageCount.",
      });
    }

    if (
      val.bwPages !== bwCount ||
      val.accidentalColorPages !== accidentalCount ||
      val.fullColorPages !== fullCount
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["pages"],
        message: "Ringkasan jumlah halaman warna tidak cocok dengan rincian array pages.",
      });
    }

    const seenRisk = new Set<number>();
    for (let i = 0; i < val.marginRiskPages.length; i++) {
      const p = val.marginRiskPages[i];
      if (p < 1 || p > val.pageCount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["marginRiskPages", i],
          message: `marginRiskPages ${p} berada di luar rentang 1..${val.pageCount}.`,
        });
      } else if (seenRisk.has(p)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["marginRiskPages", i],
          message: `marginRiskPages ${p} duplikat.`,
        });
      }
      seenRisk.add(p);
    }

    const marginListMatches =
      val.marginRiskPages.length === expectedMarginRiskPages.length &&
      val.marginRiskPages.every((p, idx) => p === expectedMarginRiskPages[idx]);
    if (!marginListMatches) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["marginRiskPages"],
        message: `marginRiskPages harus berupa daftar terurut tepat: [${expectedMarginRiskPages.join(", ")}].`,
      });
    }

    const uniquePaperSizes = new Set(val.paperSizes);
    const hasDuplicatePaperSizes = val.paperSizes.length !== uniquePaperSizes.size;
    if (hasDuplicatePaperSizes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["paperSizes"],
        message: "paperSizes tidak boleh mengandung duplikat.",
      });
    }
    const paperSetMatches =
      uniquePaperSizes.size === distinctPaperSizes.size &&
      Array.from(distinctPaperSizes).every((s) => uniquePaperSizes.has(s));
    if (!paperSetMatches) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["paperSizes"],
        message: "paperSizes harus sama persis dengan himpunan ukuran kertas unik pada pages.",
      });
    }

    if (val.hasMixedPaperSizes !== (distinctPaperSizes.size > 1)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["hasMixedPaperSizes"],
        message: `hasMixedPaperSizes harus ${distinctPaperSizes.size > 1}.`,
      });
    }
  });

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function ptToMm(pt: number): number {
  return pt / PT_PER_MM;
}

export function classifyPaperSize(widthMm: number, heightMm: number): PaperSize {
  const [shortSide, longSide] =
    widthMm <= heightMm ? [widthMm, heightMm] : [heightMm, widthMm];
  const tol = PAPER_DIMENSIONS_MM.TOLERANCE_MM;

  const matches = (w: number, h: number) =>
    Math.abs(shortSide - w) <= tol && Math.abs(longSide - h) <= tol;

  if (matches(PAPER_DIMENSIONS_MM.A4.width, PAPER_DIMENSIONS_MM.A4.height)) {
    return "A4";
  }
  if (
    matches(PAPER_DIMENSIONS_MM.F4.width, PAPER_DIMENSIONS_MM.F4.height) ||
    matches(216, 330)
  ) {
    return "F4";
  }
  if (
    matches(PAPER_DIMENSIONS_MM.LETTER.width, PAPER_DIMENSIONS_MM.LETTER.height)
  ) {
    return "LETTER";
  }
  return "OTHER";
}

export function classifyColorRatio(colorRatio: number): ColorType {
  if (colorRatio < COLOR_RATIO_THRESHOLDS.ACCIDENTAL_MIN) {
    return "BW";
  }
  if (colorRatio <= COLOR_RATIO_THRESHOLDS.FULL_COLOR_MIN) {
    return "ACCIDENTAL_COLOR";
  }
  return "FULL_COLOR";
}

export function computeColorRatioFromRgba(
  data: Uint8ClampedArray | Uint8Array,
  pixelCount: number,
): number {
  const limit = Math.min(pixelCount, Math.floor(data.length / 4));
  if (limit <= 0) {
    return 0;
  }

  let coloredPixels = 0;
  let validPixels = 0;

  for (let i = 0; i < limit; i++) {
    const offset = i * 4;
    const a = data[offset + 3];
    if (a < 16) {
      continue;
    }

    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];

    const max = r >= g && r >= b ? r : g >= b ? g : b;
    const min = r <= g && r <= b ? r : g <= b ? g : b;

    validPixels++;
    if (max - min > COLOR_CHANNEL_DIFF_THRESHOLD) {
      coloredPixels++;
    }
  }

  if (validPixels === 0) {
    return 0;
  }
  return coloredPixels / validPixels;
}

export function applyAffineTransform(
  m1: readonly number[],
  m2: readonly number[],
): [number, number, number, number, number, number] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

export function normalizePdfInspection(
  inspection: PdfInspectionResult,
): PdfInspectionResult {
  const paperSizeSet = new Set<PaperSize>();
  const marginRiskPages: number[] = [];
  let bwPages = 0;
  let accidentalColorPages = 0;
  let fullColorPages = 0;

  const pages: PageInspection[] = inspection.pages.map((page) => {
    const paperSize = classifyPaperSize(page.widthMm, page.heightMm);
    const colorType = classifyColorRatio(page.colorRatio);
    const leftMarginMm = Math.min(page.widthMm, Math.max(0, page.leftMarginMm));
    const marginRisk = leftMarginMm < MARGIN_THRESHOLD_MM;

    paperSizeSet.add(paperSize);
    if (colorType === "BW") bwPages++;
    else if (colorType === "ACCIDENTAL_COLOR") accidentalColorPages++;
    else fullColorPages++;
    if (marginRisk) marginRiskPages.push(page.pageNumber);

    return {
      ...page,
      paperSize,
      colorType,
      leftMarginMm,
      marginRisk,
    };
  });

  marginRiskPages.sort((a, b) => a - b);
  const paperSizes = Array.from(paperSizeSet).sort(
    (a, b) => PAPER_SIZE_ORDER[a] - PAPER_SIZE_ORDER[b],
  );

  return {
    ...inspection,
    pageCount: pages.length > 0 ? pages.length : inspection.pageCount,
    paperSizes: paperSizes.length > 0 ? paperSizes : inspection.paperSizes,
    hasMixedPaperSizes: paperSizes.length > 1,
    bwPages,
    accidentalColorPages,
    fullColorPages,
    marginRiskPages,
    pages,
  };
}

export function computeMinLeftMarginMm(
  items: Array<{
    str: string;
    transform: number[];
    width?: number;
    height?: number;
    dir?: string;
  }>,
  fallbackWidthMm: number = PAPER_DIMENSIONS_MM.A4.width,
  viewportTransform?: readonly number[],
): number {
  let minXPt = Number.POSITIVE_INFINITY;

  for (const item of items) {
    if (!item.str || item.str.trim().length === 0) {
      continue;
    }
    if (!Array.isArray(item.transform) || item.transform.length < 6) {
      continue;
    }

    const [a, b, c, d, e, f] = item.transform;
    if (![a, b, c, d, e, f].every(Number.isFinite)) {
      continue;
    }

    // Evaluate all text-box corners including descender offset (-0.25 * h) and vertical writing mode (ttb),
    // then apply full un-normalized viewportTransform for /UserUnit and rotations.
    const lenX = Math.hypot(a, b);
    const lenY = Math.hypot(c, d);
    const ux = lenX > 1e-6 ? a / lenX : 1;
    const uy = lenX > 1e-6 ? b / lenX : 0;
    const vx = lenY > 1e-6 ? c / lenY : -uy;
    const vy = lenY > 1e-6 ? d / lenY : ux;

    const w =
      typeof item.width === "number" && Number.isFinite(item.width) && item.width >= 0
        ? item.width
        : 0;
    const h =
      typeof item.height === "number" && Number.isFinite(item.height) && item.height >= 0
        ? item.height
        : lenY;
    const desc = 0.25 * h;

    const corners: Array<[number, number]> =
      item.dir === "ttb"
        ? [
            [e - ux * (0.5 * w) + vx * desc, f - uy * (0.5 * w) + vy * desc],
            [e + ux * w + vx * desc, f + uy * w + vy * desc],
            [e - ux * (0.5 * w) - vx * h, f - uy * (0.5 * w) - vy * h],
            [e + ux * w - vx * h, f + uy * w - vy * h],
          ]
        : [
            [e, f],
            [e + ux * w, f + uy * w],
            [e + vx * h, f + vy * h],
            [e + ux * w + vx * h, f + uy * w + vy * h],
            [e - vx * desc, f - vy * desc],
            [e + ux * w - vx * desc, f + uy * w - vy * desc],
          ];

    const hasViewport = Boolean(
      viewportTransform &&
        viewportTransform.length >= 6 &&
        viewportTransform.slice(0, 6).every(Number.isFinite),
    );
    const va = hasViewport ? viewportTransform![0] : 1;
    const vc = hasViewport ? viewportTransform![2] : 0;
    const ve = hasViewport ? viewportTransform![4] : 0;

    let itemMinX = Number.POSITIVE_INFINITY;
    for (const [px, py] of corners) {
      const tx = va * px + vc * py + ve;
      if (Number.isFinite(tx) && tx < itemMinX) {
        itemMinX = tx;
      }
    }

    if (!Number.isFinite(itemMinX)) {
      continue;
    }

    const maxXPt = fallbackWidthMm * PT_PER_MM;
    const clampedX = Math.min(maxXPt, Math.max(0, itemMinX));
    if (clampedX < minXPt) {
      minXPt = clampedX;
    }
  }

  if (!Number.isFinite(minXPt)) {
    return Math.min(fallbackWidthMm, Math.max(0, roundTo(fallbackWidthMm, 2)));
  }
  return Math.min(fallbackWidthMm, Math.max(0, roundTo(ptToMm(minXPt), 2)));
}

export function computeMinLeftMarginFromRgba(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  pageWidthMm: number,
  mode: "full" | "content_band" = "full",
): number | null {
  if (width <= 0 || height <= 0 || pageWidthMm <= 0 || data.length < width * height * 4) {
    return null;
  }

  const rowStart = mode === "content_band" ? Math.floor(height * 0.12) : 0;
  const rowEnd = mode === "content_band" ? Math.ceil(height * 0.88) : height;
  const bandHeight = Math.max(1, rowEnd - rowStart);

  for (let col = 0; col < width; col++) {
    let inkPixels = 0;
    if (mode === "content_band") {
      // Skip uniform solid backgrounds and full-height vertical decorative borders.
      let firstR = -1;
      let firstG = -1;
      let firstB = -1;
      let similarCount = 0;
      let validRows = 0;
      let darkCount = 0;
      for (let row = rowStart; row < rowEnd; row++) {
        const offset = (row * width + col) * 4;
        const a = data[offset + 3];
        if (a < 16) continue;
        const r = data[offset];
        const g = data[offset + 1];
        const b = data[offset + 2];
        validRows++;
        if (firstR === -1) {
          firstR = r;
          firstG = g;
          firstB = b;
        }
        if (
          Math.abs(r - firstR) <= 12 &&
          Math.abs(g - firstG) <= 12 &&
          Math.abs(b - firstB) <= 12
        ) {
          similarCount++;
        }
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum < 215) {
          darkCount++;
        }
      }
      if (validRows === 0) continue;
      if (similarCount / validRows >= 0.85) continue;
      if (darkCount >= Math.min(8, Math.max(3, Math.floor(bandHeight * 0.04)))) {
        return Math.min(pageWidthMm, Math.max(0, roundTo((col / width) * pageWidthMm, 2)));
      }
    } else {
      for (let row = rowStart; row < rowEnd; row++) {
        const offset = (row * width + col) * 4;
        const a = data[offset + 3];
        if (a < 16) {
          continue;
        }
        const r = data[offset];
        const g = data[offset + 1];
        const b = data[offset + 2];
        if (r < 240 || g < 240 || b < 240) {
          inkPixels++;
          if (inkPixels >= 3) {
            return Math.min(pageWidthMm, Math.max(0, roundTo((col / width) * pageWidthMm, 2)));
          }
        }
      }
    }
  }

  return null;
}

export function compressPageRanges(pages: number[]): string {
  const sorted = Array.from(
    new Set(pages.filter((p) => Number.isInteger(p) && p > 0)),
  ).sort((a, b) => a - b);

  if (sorted.length === 0) {
    return "-";
  }

  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i];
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

export function validatePdfInspectionResult(
  data: unknown,
): PdfInspectionResult {
  return pdfInspectionSchema.parse(data);
}

async function loadPdfJs() {
  const pdfjsLib = await import("pdfjs-dist");
  if (typeof window !== "undefined") {
    pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  }
  return pdfjsLib;
}

async function toBytesCopy(
  input: File | ArrayBuffer | Uint8Array,
): Promise<{ bytes: Uint8Array; size: number }> {
  if (input instanceof Uint8Array) {
    // Copy so pdf.js worker transfer cannot detach the caller's buffer.
    return { bytes: input.slice(), size: input.byteLength };
  }
  if (input instanceof ArrayBuffer) {
    return { bytes: new Uint8Array(input.slice(0)), size: input.byteLength };
  }
  const buffer = await input.arrayBuffer();
  return { bytes: new Uint8Array(buffer), size: input.size || buffer.byteLength };
}

function getTextItems(
  items: Array<{
    str?: string;
    transform?: number[];
    width?: number;
    height?: number;
    dir?: string;
  }>,
): Array<{
  str: string;
  transform: number[];
  width?: number;
  height?: number;
  dir?: string;
}> {
  const out: Array<{
    str: string;
    transform: number[];
    width?: number;
    height?: number;
    dir?: string;
  }> = [];
  for (const item of items) {
    if (typeof item.str === "string" && Array.isArray(item.transform)) {
      out.push({
        str: item.str,
        transform: item.transform,
        ...(typeof item.width === "number" ? { width: item.width } : {}),
        ...(typeof item.height === "number" ? { height: item.height } : {}),
        ...(typeof item.dir === "string" ? { dir: item.dir } : {}),
      });
    }
  }
  return out;
}

function createCanvasElement(width: number, height: number): HTMLCanvasElement {
  if (typeof document === "undefined") {
    throw new Error("Inspeksi PDF berbasis canvas hanya tersedia di browser.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export async function inspectPdfInBrowser(
  input: File | ArrayBuffer | Uint8Array,
  fileName: string,
  options: {
    fileSizeBytes?: number;
    renderThumbnails?: boolean;
    onProgress?: (done: number, total: number) => void;
  } = {},
): Promise<PdfInspectionResult> {
  const startedAt = performance.now();
  const { bytes, size } = await toBytesCopy(input);
  const fileSizeBytes = options.fileSizeBytes ?? size;

  if (fileSizeBytes > MAX_UPLOAD_BYTES) {
    throw new Error(
      `Ukuran file terlalu besar (${roundTo(fileSizeBytes / (1024 * 1024), 1)} MB). Maksimal 25 MB.`,
    );
  }
  if (bytes.byteLength === 0) {
    throw new Error("File PDF kosong atau gagal dibaca.");
  }

  const pdfjsLib = await loadPdfJs();
  let pdfDoc;
  try {
    pdfDoc = await pdfjsLib.getDocument({ data: bytes }).promise;
  } catch {
    throw new Error(
      "File tidak dapat dibuka sebagai PDF yang valid. Pastikan file tidak rusak atau terkunci kata sandi.",
    );
  }

  try {
    const pageCount = pdfDoc.numPages;
    if (pageCount < 1) {
      throw new Error("Dokumen PDF tidak memiliki halaman.");
    }
    if (pageCount > MAX_UPLOAD_PAGES) {
      throw new Error(
        `Jumlah halaman (${pageCount}) melebihi batas maksimal ${MAX_UPLOAD_PAGES} halaman.`,
      );
    }

    const renderThumbnails = options.renderThumbnails !== false;
    const renderScale = 0.45;
    const canvas = createCanvasElement(1, 1);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Browser gagal membuat konteks canvas 2D untuk inspeksi PDF.");
    }

    const pages: PageInspection[] = [];
    let bwPages = 0;
    let accidentalColorPages = 0;
    let fullColorPages = 0;
    const marginRiskPages: number[] = [];
    const paperSizeSet = new Set<PaperSize>();
    let capturedSafeBwThumb = false;

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      const page = await pdfDoc.getPage(pageNumber);
      const viewport1 = page.getViewport({ scale: 1 });
      const widthMm = roundTo(ptToMm(viewport1.width), 2);
      const heightMm = roundTo(ptToMm(viewport1.height), 2);
      const paperSize = classifyPaperSize(widthMm, heightMm);
      paperSizeSet.add(paperSize);

      const renderViewport = page.getViewport({ scale: renderScale });
      const targetWidth = Math.max(1, Math.ceil(renderViewport.width));
      const targetHeight = Math.max(1, Math.ceil(renderViewport.height));
      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
      }

      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      await page.render({ canvas, canvasContext: ctx, viewport: renderViewport }).promise;

      const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);
      const colorRatio = roundTo(
        computeColorRatioFromRgba(imageData.data, targetWidth * targetHeight),
        5,
      );
      const colorType = classifyColorRatio(colorRatio);

      if (colorType === "BW") bwPages++;
      else if (colorType === "ACCIDENTAL_COLOR") accidentalColorPages++;
      else fullColorPages++;

      const textContent = await page.getTextContent();
      const textItems = getTextItems(
        textContent.items as Array<{
          str?: string;
          transform?: number[];
          width?: number;
          height?: number;
          dir?: string;
        }>,
      );
      const hasVisibleText = textItems.some(
        (item) => item.str.trim().length > 0 && item.transform.length >= 6,
      );
      const rgbaMarginMm = computeMinLeftMarginFromRgba(
        imageData.data,
        targetWidth,
        targetHeight,
        widthMm,
        hasVisibleText ? "content_band" : "full",
      );
      const rawLeftMarginMm = hasVisibleText
        ? (() => {
            const textMarginMm = computeMinLeftMarginMm(
              textItems,
              widthMm,
              viewport1.transform,
            );
            return rgbaMarginMm !== null
              ? Math.min(textMarginMm, rgbaMarginMm)
              : textMarginMm;
          })()
        : (rgbaMarginMm ?? widthMm);
      const leftMarginMm = Math.min(widthMm, Math.max(0, rawLeftMarginMm));
      const marginRisk = leftMarginMm < MARGIN_THRESHOLD_MM;
      if (marginRisk) {
        marginRiskPages.push(pageNumber);
      }

      const isFlagged = colorType !== "BW" || marginRisk || paperSize !== "A4";
      const shouldCaptureThumb =
        renderThumbnails &&
        (pageCount <= 25 ||
          isFlagged ||
          pageNumber <= 3 ||
          pageNumber === pageCount ||
          (!capturedSafeBwThumb && !isFlagged));

      let thumbnailDataUrl: string | undefined;
      if (shouldCaptureThumb) {
        thumbnailDataUrl = canvas.toDataURL("image/jpeg", 0.72);
        if (!isFlagged && pageNumber > 3 && pageNumber < pageCount) {
          capturedSafeBwThumb = true;
        }
      }

      pages.push({
        pageNumber,
        paperSize,
        widthMm,
        heightMm,
        colorType,
        colorRatio,
        leftMarginMm,
        marginRisk,
        ...(thumbnailDataUrl ? { thumbnailDataUrl } : {}),
      });

      page.cleanup();
      options.onProgress?.(pageNumber, pageCount);
    }

    canvas.width = 0;
    canvas.height = 0;

    const paperSizes = Array.from(paperSizeSet).sort(
      (a, b) => PAPER_SIZE_ORDER[a] - PAPER_SIZE_ORDER[b],
    );

    return {
      fileName,
      fileSizeBytes,
      pageCount,
      paperSizes,
      hasMixedPaperSizes: paperSizes.length > 1,
      bwPages,
      accidentalColorPages,
      fullColorPages,
      marginRiskPages,
      pages,
      inspectionMs: Math.max(1, Math.round(performance.now() - startedAt)),
    };
  } finally {
    await pdfDoc.destroy();
  }
}

export async function renderPagePreviewDataUrl(
  source: ArrayBuffer | Uint8Array,
  pageNumber: number,
  options: {
    scale?: number;
    drawMarginLine?: boolean;
    marginThresholdMm?: number;
  } = {},
): Promise<string> {
  const { bytes } = await toBytesCopy(source);
  const scale = options.scale ?? 1.1;
  const marginThresholdMm = options.marginThresholdMm ?? MARGIN_THRESHOLD_MM;

  const pdfjsLib = await loadPdfJs();
  const pdfDoc = await pdfjsLib.getDocument({ data: bytes }).promise;

  try {
    if (pageNumber < 1 || pageNumber > pdfDoc.numPages) {
      throw new Error(
        `Nomor halaman ${pageNumber} di luar rentang dokumen (1-${pdfDoc.numPages}).`,
      );
    }

    const page = await pdfDoc.getPage(pageNumber);
    const viewport = page.getViewport({ scale });
    const width = Math.max(1, Math.ceil(viewport.width));
    const height = Math.max(1, Math.ceil(viewport.height));
    const canvas = createCanvasElement(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Browser gagal membuat konteks canvas 2D untuk pratinjau halaman.");
    }

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, width, height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;

    if (options.drawMarginLine) {
      const lineX = marginThresholdMm * PT_PER_MM * scale;
      ctx.save();
      ctx.strokeStyle = "#DC2626";
      ctx.lineWidth = Math.max(1.5, scale * 1.4);
      ctx.setLineDash([Math.max(5, scale * 5), Math.max(4, scale * 3)]);
      ctx.beginPath();
      ctx.moveTo(lineX, 0);
      ctx.lineTo(lineX, height);
      ctx.stroke();

      ctx.setLineDash([]);
      const badgeText = `${marginThresholdMm} mm`;
      ctx.font = `600 ${Math.max(10, Math.round(scale * 10))}px monospace`;
      const textWidth = ctx.measureText(badgeText).width;
      const badgeX = Math.min(width - textWidth - 10, lineX + 4);
      const badgeY = 8;
      ctx.fillStyle = "#DC2626";
      ctx.fillRect(badgeX, badgeY, textWidth + 8, Math.max(16, Math.round(scale * 14)));
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(badgeText, badgeX + 4, badgeY + Math.max(12, Math.round(scale * 10.5)));
      ctx.restore();
    }

    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    page.cleanup();
    canvas.width = 0;
    canvas.height = 0;
    return dataUrl;
  } finally {
    await pdfDoc.destroy();
  }
}
