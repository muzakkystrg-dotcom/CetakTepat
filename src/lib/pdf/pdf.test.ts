import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument, StandardFonts } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { MARGIN_THRESHOLD_MM } from "../constants";
import type { OrderWithDetails, PdfInspectionResult } from "../types";
import {
  applyAffineTransform,
  classifyColorRatio,
  classifyPaperSize,
  compressPageRanges,
  computeColorRatioFromRgba,
  computeMinLeftMarginFromRgba,
  computeMinLeftMarginMm,
  normalizePdfInspection,
  ptToMm,
  validatePdfInspectionResult,
} from "./inspector";
import { generateWorkTicketPdf, wrapText } from "./ticket";

test("ptToMm converts PDF points to millimeters accurately", () => {
  assert.ok(Math.abs(ptToMm(72) - 25.4) < 0.001);
  assert.ok(Math.abs(ptToMm(595.28) - 210) < 0.05);
  assert.ok(Math.abs(ptToMm(841.89) - 297) < 0.05);
  assert.ok(Math.abs(ptToMm(26) - 9.172) < 0.01);
});

test("classifyPaperSize detects A4, F4 (215/216x330), Letter, OTHER, and landscape", () => {
  assert.equal(classifyPaperSize(210, 297), "A4");
  assert.equal(classifyPaperSize(297, 210), "A4");
  assert.equal(classifyPaperSize(212, 295), "A4");
  assert.equal(classifyPaperSize(215, 330), "F4");
  assert.equal(classifyPaperSize(216, 330), "F4");
  assert.equal(classifyPaperSize(330, 215), "F4");
  assert.equal(classifyPaperSize(216, 279), "LETTER");
  assert.equal(classifyPaperSize(279, 216), "LETTER");
  assert.equal(classifyPaperSize(148, 210), "OTHER");
  assert.equal(classifyPaperSize(250, 350), "OTHER");
});

test("classifyColorRatio respects BW, ACCIDENTAL_COLOR, and FULL_COLOR boundaries", () => {
  assert.equal(classifyColorRatio(0), "BW");
  assert.equal(classifyColorRatio(0.00099), "BW");
  assert.equal(classifyColorRatio(0.001), "ACCIDENTAL_COLOR");
  assert.equal(classifyColorRatio(0.012), "ACCIDENTAL_COLOR");
  assert.equal(classifyColorRatio(0.035), "ACCIDENTAL_COLOR");
  assert.equal(classifyColorRatio(0.03501), "FULL_COLOR");
  assert.equal(classifyColorRatio(0.22), "FULL_COLOR");
});

test("computeColorRatioFromRgba separates monochrome/slate ink, blue links, and full color", () => {
  const pixelCount = 1000;

  // White + gray + dark navy ink (rgb 15,23,41 -> diff 26) must remain BW.
  const bwBuf = new Uint8ClampedArray(pixelCount * 4);
  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    if (i < 700) {
      bwBuf[o] = 255; bwBuf[o + 1] = 255; bwBuf[o + 2] = 255; bwBuf[o + 3] = 255;
    } else if (i < 850) {
      bwBuf[o] = 128; bwBuf[o + 1] = 128; bwBuf[o + 2] = 128; bwBuf[o + 3] = 255;
    } else {
      bwBuf[o] = 15; bwBuf[o + 1] = 23; bwBuf[o + 2] = 41; bwBuf[o + 3] = 255;
    }
  }
  assert.equal(computeColorRatioFromRgba(bwBuf, pixelCount), 0);
  assert.equal(classifyColorRatio(computeColorRatioFromRgba(bwBuf, pixelCount)), "BW");

  // 12 blue hyperlink pixels out of 1000 = 1.2% -> ACCIDENTAL_COLOR
  const linkBuf = bwBuf.slice();
  for (let i = 0; i < 12; i++) {
    const o = i * 4;
    linkBuf[o] = 37; linkBuf[o + 1] = 99; linkBuf[o + 2] = 235; linkBuf[o + 3] = 255;
  }
  const linkRatio = computeColorRatioFromRgba(linkBuf, pixelCount);
  assert.ok(Math.abs(linkRatio - 0.012) < 0.0001);
  assert.equal(classifyColorRatio(linkRatio), "ACCIDENTAL_COLOR");

  // 180 saturated chart pixels out of 1000 = 18% -> FULL_COLOR
  const chartBuf = bwBuf.slice();
  for (let i = 0; i < 180; i++) {
    const o = i * 4;
    chartBuf[o] = 220; chartBuf[o + 1] = 38; chartBuf[o + 2] = 38; chartBuf[o + 3] = 255;
  }
  const chartRatio = computeColorRatioFromRgba(chartBuf, pixelCount);
  assert.ok(Math.abs(chartRatio - 0.18) < 0.0001);
  assert.equal(classifyColorRatio(chartRatio), "FULL_COLOR");
});

test("computeMinLeftMarginMm ignores blank strings, clamps negative X, and falls back", () => {
  assert.equal(
    computeMinLeftMarginMm([
      { str: "   ", transform: [1, 0, 0, 1, 5, 100] },
      { str: "BAB I", transform: [1, 0, 0, 1, 62, 700] },
      { str: "Isi", transform: [1, 0, 0, 1, 26, 650] },
    ]),
    9.17,
  );
  assert.equal(
    computeMinLeftMarginMm([{ str: "Offpage", transform: [1, 0, 0, 1, -12, 100] }]),
    0,
  );
  assert.equal(computeMinLeftMarginMm([], 215), 215);
});

test("compressPageRanges compresses sorted, unsorted, duplicate, and empty lists", () => {
  assert.equal(compressPageRanges([]), "-");
  assert.equal(compressPageRanges([4]), "4");
  assert.equal(compressPageRanges([1, 2, 3, 5, 7, 8]), "1-3, 5, 7-8");
  assert.equal(compressPageRanges([10, 8, 9, 8, 2, 1, 0, -3]), "1-2, 8-10");
});

test("validatePdfInspectionResult accepts valid payloads and rejects invalid ones", () => {
  const valid: PdfInspectionResult = {
    fileName: "uji.pdf",
    fileSizeBytes: 12345,
    pageCount: 2,
    paperSizes: ["A4", "F4"],
    hasMixedPaperSizes: true,
    bwPages: 1,
    accidentalColorPages: 1,
    fullColorPages: 0,
    marginRiskPages: [1],
    pages: [
      {
        pageNumber: 1,
        paperSize: "A4",
        widthMm: 210,
        heightMm: 297,
        colorType: "BW",
        colorRatio: 0,
        leftMarginMm: 9.2,
        marginRisk: true,
      },
      {
        pageNumber: 2,
        paperSize: "F4",
        widthMm: 215,
        heightMm: 330,
        colorType: "ACCIDENTAL_COLOR",
        colorRatio: 0.012,
        leftMarginMm: 21.8,
        marginRisk: false,
      },
    ],
    inspectionMs: 420,
  };
  assert.deepEqual(validatePdfInspectionResult(valid), valid);
  assert.throws(() => validatePdfInspectionResult({ ...valid, pageCount: 200 }));
  assert.throws(() => validatePdfInspectionResult({ ...valid, paperSizes: ["B5"] }));
  // C-4 cross-field validation checks
  assert.throws(() => validatePdfInspectionResult({ ...valid, pageCount: 50, pages: [] }));
  assert.throws(() => validatePdfInspectionResult({ ...valid, fileName: "   " }));
  assert.throws(() =>
    validatePdfInspectionResult({
      ...valid,
      pages: [valid.pages[0], { ...valid.pages[1], pageNumber: 1 }],
    }),
  );
  assert.throws(() =>
    validatePdfInspectionResult({
      ...valid,
      pages: [{ ...valid.pages[0], leftMarginMm: -2 }, valid.pages[1]],
    }),
  );
  assert.throws(() =>
    validatePdfInspectionResult({ ...valid, bwPages: 2, accidentalColorPages: 1 }),
  );
  assert.throws(() =>
    validatePdfInspectionResult({ ...valid, bwPages: 2, accidentalColorPages: 0 }),
  );
  assert.throws(() =>
    validatePdfInspectionResult({ ...valid, marginRiskPages: [1, 1] }),
  );
  assert.throws(() =>
    validatePdfInspectionResult({ ...valid, marginRiskPages: [5] }),
  );
  // H-6 strict cross-field invariants
  assert.throws(() =>
    validatePdfInspectionResult({
      ...valid,
      pages: [{ ...valid.pages[0], leftMarginMm: 5, marginRisk: false }, valid.pages[1]],
    }),
  );
  assert.throws(() =>
    validatePdfInspectionResult({
      ...valid,
      pages: [{ ...valid.pages[0], colorRatio: 0.92, colorType: "BW" }, valid.pages[1]],
    }),
  );
  assert.throws(() =>
    validatePdfInspectionResult({ ...valid, marginRiskPages: [] }),
  );
  assert.throws(() =>
    validatePdfInspectionResult({ ...valid, paperSizes: ["A4"] }),
  );
  assert.throws(() =>
    validatePdfInspectionResult({ ...valid, hasMixedPaperSizes: false }),
  );
});

test("H-7: computeMinLeftMarginMm preserves /UserUnit scale and evaluates all 4 rotated text corners", () => {
  // /UserUnit = 2 on Rotate 180 A4: viewport scales X by -2 and translates by 2 * 595.28 = 1190.56pt
  const userUnit2Rot180Vp = [-2, 0, 0, 2, 1190.56, 0];
  const rot180Margin = computeMinLeftMarginMm(
    [{ str: "Terbalik", transform: [12, 0, 0, 12, 460, 700], width: 100, height: 12 }],
    420,
    userUnit2Rot180Vp,
  );
  // Visual left edge = (-2 * 560 + 1190.56) = 70.56pt -> ~24.89mm (2x unscaled 12.45mm)
  assert.ok(Math.abs(rot180Margin - 24.89) < 0.05);

  // 135 deg rotation: baseline goes (-0.707, +0.707), ascender goes (-0.707, -0.707)
  // Corner P3 (e + ux*w + vx*h) reaches strictly left of P0, P1, and P2
  const s = Math.SQRT1_2;
  const rot135Item = {
    str: "Miring",
    transform: [-12 * s, 12 * s, -12 * s, -12 * s, 200, 300],
    width: 100,
    height: 20,
  };
  const margin135 = computeMinLeftMarginMm([rot135Item], 210, [1, 0, 0, -1, 0, 841.89]);
  const expectedXPt = 200 - 100 * s - 20 * s;
  assert.ok(Math.abs(margin135 - ptToMm(expectedXPt)) < 0.05);
});

test("H-11: applyAffineTransform and computeMinLeftMarginMm handle shifted CropBox and Rotate 180", () => {
  // Shifted CropBox [50, 0, 645.28, 841.89] translates X by -50pt
  const shiftedVp = [1, 0, 0, -1, -50, 841.89];
  const tx = applyAffineTransform(shiftedVp, [12, 0, 0, 12, 76, 700]);
  assert.equal(tx[4], 26);
  const shiftedMargin = computeMinLeftMarginMm(
    [{ str: "BAB I", transform: [12, 0, 0, 12, 76, 700], width: 40 }],
    210,
    shiftedVp,
  );
  assert.equal(shiftedMargin, 9.17);

  // Rotate 180 on A4 (595.28pt wide): raw x=460, width=100 -> visual left edge 595.28 - 560 = 35.28pt (~12.45mm)
  const rot180Vp = [-1, 0, 0, 1, 595.28, 0];
  const rot180Margin = computeMinLeftMarginMm(
    [{ str: "Terbalik", transform: [12, 0, 0, 12, 460, 700], width: 100 }],
    210,
    rot180Vp,
  );
  assert.ok(Math.abs(rot180Margin - 12.45) < 0.05);
});

test("H-11: computeMinLeftMarginFromRgba detects first ink column and ignores noise/blank", () => {
  const width = 100;
  const height = 50;
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    buf[o] = 255; buf[o + 1] = 255; buf[o + 2] = 255; buf[o + 3] = 255;
  }
  assert.equal(computeMinLeftMarginFromRgba(buf, width, height, 210), null);

  // Single noise pixel at col=2 must be ignored
  const noiseO = (10 * width + 2) * 4;
  buf[noiseO] = 0; buf[noiseO + 1] = 0; buf[noiseO + 2] = 0;
  assert.equal(computeMinLeftMarginFromRgba(buf, width, height, 210), null);

  // 4 ink pixels at col=5 -> (5 / 100) * 210 = 10.5 mm
  for (let row = 5; row < 9; row++) {
    const o = (row * width + 5) * 4;
    buf[o] = 20; buf[o + 1] = 20; buf[o + 2] = 20;
  }
  assert.equal(computeMinLeftMarginFromRgba(buf, width, height, 210), 10.5);
});

test("real sample PDFs load with pdf-lib and match expected page counts and dimensions", async () => {
  const cases = [
    { file: "skenario-1-skripsi-margin.pdf", pages: 36, f4From: null },
    { file: "skenario-2-laporan-campur-f4.pdf", pages: 18, f4From: 15 },
    { file: "skenario-3-rush-sidang.pdf", pages: 50, f4From: null },
  ];

  for (const c of cases) {
    const bytes = readFileSync(resolve("public/samples", c.file));
    const doc = await PDFDocument.load(bytes);
    assert.equal(doc.getPageCount(), c.pages, c.file);

    for (let i = 0; i < doc.getPageCount(); i++) {
      const { width, height } = doc.getPage(i).getSize();
      const size = classifyPaperSize(ptToMm(width), ptToMm(height));
      if (c.f4From && i + 1 >= c.f4From) {
        assert.equal(size, "F4", `${c.file} p${i + 1}`);
      } else {
        assert.equal(size, "A4", `${c.file} p${i + 1}`);
      }
    }
  }
});

test("real sample PDFs classify accurately with pdfjs-dist rendering + inspector helpers", async () => {
  async function inspectSample(fileName: string) {
    const data = new Uint8Array(readFileSync(resolve("public/samples", fileName)));
    const doc = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
    const bw: number[] = [];
    const accidental: number[] = [];
    const full: number[] = [];
    const narrow: number[] = [];
    const f4: number[] = [];

    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const vp1 = page.getViewport({ scale: 1 });
      const widthMm = ptToMm(vp1.width);
      const heightMm = ptToMm(vp1.height);
      if (classifyPaperSize(widthMm, heightMm) === "F4") f4.push(p);

      const vp = page.getViewport({ scale: 0.45 });
      const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport: vp,
        canvas: canvas as unknown as HTMLCanvasElement,
      }).promise;

      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const ratio = computeColorRatioFromRgba(img.data, canvas.width * canvas.height);
      const colorType = classifyColorRatio(ratio);
      if (colorType === "BW") bw.push(p);
      else if (colorType === "ACCIDENTAL_COLOR") accidental.push(p);
      else full.push(p);

      const tc = await page.getTextContent();
      const items = tc.items.flatMap((it) =>
        "str" in it && Array.isArray(it.transform)
          ? [{ str: it.str, transform: it.transform }]
          : [],
      );
      const leftMarginMm = computeMinLeftMarginMm(items, widthMm);
      if (leftMarginMm < MARGIN_THRESHOLD_MM) narrow.push(p);
    }

    await doc.destroy();
    return { bw, accidental, full, narrow, f4 };
  }

  const s1 = await inspectSample("skenario-1-skripsi-margin.pdf");
  assert.equal(s1.bw.length, 24);
  assert.deepEqual(s1.accidental, [11, 12, 13, 16, 17, 18, 19, 20, 21, 22]);
  assert.deepEqual(s1.full, [14, 15]);
  assert.deepEqual(s1.narrow, [5, 6, 7, 8, 9, 10]);
  assert.deepEqual(s1.f4, []);

  const s2 = await inspectSample("skenario-2-laporan-campur-f4.pdf");
  assert.equal(s2.bw.length, 18);
  assert.deepEqual(s2.accidental, []);
  assert.deepEqual(s2.full, []);
  assert.deepEqual(s2.narrow, []);
  assert.deepEqual(s2.f4, [15, 16, 17, 18]);

  const s3 = await inspectSample("skenario-3-rush-sidang.pdf");
  assert.equal(s3.bw.length, 46);
  assert.deepEqual(s3.accidental, []);
  assert.deepEqual(s3.full, [20, 21, 22, 23]);
  assert.deepEqual(s3.narrow, []);
  assert.deepEqual(s3.f4, []);
});

test("generateWorkTicketPdf produces a valid parseable PDF for full and minimal orders", async () => {
  const baseOrder: OrderWithDetails = {
    id: "ord-test-15",
    orderCode: "#CT-015",
    customerName: "Rina Maharani",
    customerPhone: "0812-0000-0111",
    fileName: "skenario-1-skripsi-margin.pdf",
    pageCount: 36,
    bindingType: "SOFT_COVER",
    coverColor: "BIRU",
    isRush: true,
    deadlineAt: "2026-12-27T06:00:00.000Z",
    customerNote: "Tolong jilid soft cover biru, link biru ubah ke BW biar hemat.",
    status: "APPROVED",
    quoteStandard: 42000,
    quoteFinal: 30000,
    savingsAmount: 12000,
    riskSummaryJson: "[]",
    hitlDecisionsJson: "{}",
    auditQueueVersion: null,
    createdAt: "2026-12-27T04:00:00.000Z",
    pages: Array.from({ length: 36 }, (_, idx) => {
      const p = idx + 1;
      const isF4 = p >= 35;
      const isLink = [11, 12, 13, 16, 17, 18, 19, 20, 21, 22].includes(p);
      const isFull = p === 14 || p === 15;
      const isNarrow = p >= 5 && p <= 10;
      return {
        id: p,
        orderId: "ord-test-15",
        pageNumber: p,
        paperSize: isF4 ? "F4" : "A4",
        widthMm: isF4 ? 215 : 210,
        heightMm: isF4 ? 330 : 297,
        colorType: isFull ? "FULL_COLOR" : isLink ? "ACCIDENTAL_COLOR" : "BW",
        colorRatio: isFull ? 0.2 : isLink ? 0.011 : 0,
        leftMarginMm: isNarrow ? 9.17 : 21.87,
        marginRisk: isNarrow,
      };
    }),
    machineJobs: [
      {
        id: "mj-bw",
        orderId: "ord-test-15",
        machineType: "BW_PRINTER",
        pageRanges: "1-13, 16-36",
        paperSize: "A4 + F4",
        estimatedMinutes: 1,
        startAt: "2026-12-27T04:05:00.000Z",
        endAt: "2026-12-27T04:06:00.000Z",
        status: "QUEUED",
        isDelayed: false,
      },
      {
        id: "mj-col",
        orderId: "ord-test-15",
        machineType: "COLOR_PRINTER",
        pageRanges: "14-15",
        paperSize: "A4",
        estimatedMinutes: 1,
        startAt: "2026-12-27T04:05:00.000Z",
        endAt: "2026-12-27T04:06:00.000Z",
        status: "QUEUED",
        isDelayed: false,
      },
      {
        id: "mj-bind",
        orderId: "ord-test-15",
        machineType: "BINDING_STATION",
        pageRanges: "1-36",
        paperSize: "A4 + F4",
        estimatedMinutes: 12,
        startAt: "2026-12-27T04:06:00.000Z",
        endAt: "2026-12-27T04:18:00.000Z",
        status: "QUEUED",
        isDelayed: true,
      },
    ],
    traces: [],
    waNotifications: [],
    risks: [],
    hitlDecisions: {
      convertAccidentalColorToBw: true,
      autoScaleNarrowMargin: true,
      splitPaperTrays: true,
      rushDecision: "ACCEPT_AND_PREEMPT",
      overrideReason: "Sudah konfirmasi pelanggan via WA",
    },
  };

  const fullBytes = await generateWorkTicketPdf(baseOrder);
  assert.ok(fullBytes.byteLength > 1000);
  const loadedFull = await PDFDocument.load(fullBytes);
  assert.equal(loadedFull.getPageCount(), 1);

  const minimalOrder: OrderWithDetails = {
    ...baseOrder,
    orderCode: "#CT-016",
    bindingType: "NONE",
    coverColor: "NONE",
    isRush: false,
    savingsAmount: 0,
    machineJobs: [baseOrder.machineJobs[0]],
    hitlDecisions: {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: false,
      splitPaperTrays: false,
      rushDecision: "REJECT_RUSH_TO_REGULAR",
    },
  };
  const minBytes = await generateWorkTicketPdf(minimalOrder);
  assert.ok(minBytes.byteLength > 1000);
  const loadedMin = await PDFDocument.load(minBytes);
  assert.equal(loadedMin.getPageCount(), 1);
});

async function extractTicketPageTexts(bytes: Uint8Array): Promise<string[]> {
  const doc = await pdfjsLib.getDocument({ data: bytes.slice(), useSystemFonts: true }).promise;
  try {
    const out: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      out.push(tc.items.flatMap((it) => ("str" in it ? [it.str] : [])).join(" "));
    }
    return out;
  } finally {
    await doc.destroy();
  }
}

async function extractTicketText(bytes: Uint8Array): Promise<string> {
  return (await extractTicketPageTexts(bytes))[0] ?? "";
}

test("M-2 & L-2: work ticket hides KILAT when rejected, mirrors color margin/tray rules, and wraps long lines cleanly", async () => {
  const rejectedRushOrder: OrderWithDetails = {
    id: "ord-m2-l2",
    orderCode: "#CT-099",
    customerName: "Sari Wulandari",
    customerPhone: "0812-0000-0999",
    fileName: "dokumen-uji-nama-file-sangat-panjang-sekali-untuk-memastikan-pembungkusan-teks-rapih.pdf",
    pageCount: 6,
    bindingType: "SOFT_COVER",
    coverColor: "BIRU",
    isRush: true,
    deadlineAt: "2026-12-27T06:00:00.000Z",
    customerNote:
      "Tolong dicetak rapi dengan catatan pelanggan yang cukup panjang agar memastikan area HITL tidak melampaui batas bingkai kartu tiket kerja.",
    status: "APPROVED",
    quoteStandard: 15000,
    quoteFinal: 15000,
    savingsAmount: 0,
    riskSummaryJson: "[]",
    hitlDecisionsJson: "{}",
    auditQueueVersion: null,
    createdAt: "2026-12-27T04:00:00.000Z",
    pages: [
      { id: 1, orderId: "ord-m2-l2", pageNumber: 1, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "BW", colorRatio: 0, leftMarginMm: 22, marginRisk: false },
      { id: 2, orderId: "ord-m2-l2", pageNumber: 2, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "FULL_COLOR", colorRatio: 0.2, leftMarginMm: 8.5, marginRisk: true },
      { id: 3, orderId: "ord-m2-l2", pageNumber: 3, paperSize: "F4", widthMm: 215, heightMm: 330, colorType: "FULL_COLOR", colorRatio: 0.18, leftMarginMm: 22, marginRisk: false },
      { id: 4, orderId: "ord-m2-l2", pageNumber: 4, paperSize: "F4", widthMm: 215, heightMm: 330, colorType: "BW", colorRatio: 0, leftMarginMm: 22, marginRisk: false },
      { id: 5, orderId: "ord-m2-l2", pageNumber: 5, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "BW", colorRatio: 0, leftMarginMm: 22, marginRisk: false },
      { id: 6, orderId: "ord-m2-l2", pageNumber: 6, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "BW", colorRatio: 0, leftMarginMm: 22, marginRisk: false },
    ],
    machineJobs: [
      { id: "mj1", orderId: "ord-m2-l2", machineType: "BW_PRINTER", pageRanges: "1, 4-6", paperSize: "A4 + F4", estimatedMinutes: 1, startAt: "2026-12-27T04:05:00.000Z", endAt: "2026-12-27T04:06:00.000Z", status: "QUEUED", isDelayed: false },
      { id: "mj2", orderId: "ord-m2-l2", machineType: "COLOR_PRINTER", pageRanges: "2-3", paperSize: "A4 + F4", estimatedMinutes: 1, startAt: "2026-12-27T04:05:00.000Z", endAt: "2026-12-27T04:06:00.000Z", status: "QUEUED", isDelayed: false },
      { id: "mj3", orderId: "ord-m2-l2", machineType: "BINDING_STATION", pageRanges: "1-6", paperSize: "A4 + F4", estimatedMinutes: 12, startAt: "2026-12-27T04:06:00.000Z", endAt: "2026-12-27T04:18:00.000Z", status: "QUEUED", isDelayed: false },
    ],
    traces: [],
    waNotifications: [],
    risks: [],
    hitlDecisions: {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: true,
      splitPaperTrays: true,
      rushDecision: "REJECT_RUSH_TO_REGULAR",
      overrideReason:
        "Antrean order sebelumnya harus tetap tepat waktu sehingga permintaan kilat dialihkan ke jadwal reguler sesuai persetujuan pelanggan melalui telepon.",
    },
  };

  const bytes = await generateWorkTicketPdf(rejectedRushOrder);
  const loaded = await PDFDocument.load(bytes);
  assert.equal(loaded.getPageCount(), 1);

  const text = await extractTicketText(bytes);
  // Header badge must be REGULER, not KILAT, when rush was rejected
  assert.ok(text.includes("REGULER"));
  assert.ok(!/\bKILAT\b/.test(text));
  // Color printer card must carry auto-scale 94% split batch and tray separation notes
  assert.ok(text.includes("Batch 2 warna (WAJIB Auto-scale 94% geser kanan): hal. 2."));
  assert.ok(text.includes("Pisahkan tray kertas sesuai ukuran (A4 + F4) agar halaman warna tidak terpotong."));
});

test("M-5: BW card omits narrow-margin and F4 tray warnings when only color pages have them", async () => {
  const colorOnlyRiskOrder: OrderWithDetails = {
    id: "ord-m5",
    orderCode: "#CT-105",
    customerName: "Bima Saputra",
    customerPhone: "0812-0000-0105",
    fileName: "laporan-m5.pdf",
    pageCount: 4,
    bindingType: "LAKBAN",
    coverColor: "NONE",
    isRush: false,
    deadlineAt: "2026-12-27T06:00:00.000Z",
    customerNote: "",
    status: "APPROVED",
    quoteStandard: 5000,
    quoteFinal: 5000,
    savingsAmount: 0,
    riskSummaryJson: "[]",
    hitlDecisionsJson: "{}",
    auditQueueVersion: null,
    createdAt: "2026-12-27T04:00:00.000Z",
    pages: [
      { id: 1, orderId: "ord-m5", pageNumber: 1, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "BW", colorRatio: 0, leftMarginMm: 22, marginRisk: false },
      { id: 2, orderId: "ord-m5", pageNumber: 2, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "BW", colorRatio: 0, leftMarginMm: 22, marginRisk: false },
      { id: 3, orderId: "ord-m5", pageNumber: 3, paperSize: "F4", widthMm: 215, heightMm: 330, colorType: "FULL_COLOR", colorRatio: 0.25, leftMarginMm: 8, marginRisk: true },
      { id: 4, orderId: "ord-m5", pageNumber: 4, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "FULL_COLOR", colorRatio: 0.22, leftMarginMm: 22, marginRisk: false },
    ],
    machineJobs: [
      { id: "mj-bw", orderId: "ord-m5", machineType: "BW_PRINTER", pageRanges: "1-2", paperSize: "A4", estimatedMinutes: 1, startAt: "2026-12-27T04:05:00.000Z", endAt: "2026-12-27T04:06:00.000Z", status: "QUEUED", isDelayed: false },
      { id: "mj-col", orderId: "ord-m5", machineType: "COLOR_PRINTER", pageRanges: "3-4", paperSize: "A4 + F4", estimatedMinutes: 1, startAt: "2026-12-27T04:05:00.000Z", endAt: "2026-12-27T04:06:00.000Z", status: "QUEUED", isDelayed: false },
      { id: "mj-bind", orderId: "ord-m5", machineType: "BINDING_STATION", pageRanges: "1-4", paperSize: "A4 + F4", estimatedMinutes: 4, startAt: "2026-12-27T04:06:00.000Z", endAt: "2026-12-27T04:10:00.000Z", status: "QUEUED", isDelayed: false },
    ],
    traces: [],
    waNotifications: [],
    risks: [],
    hitlDecisions: {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: true,
      splitPaperTrays: true,
      rushDecision: null,
    },
  };

  const bytes = await generateWorkTicketPdf(colorOnlyRiskOrder);
  const text = await extractTicketText(bytes);
  const bwIdx = text.indexOf("1. Printer BW Cepat");
  const colorIdx = text.indexOf("2. Printer Warna");
  const bindIdx = text.indexOf("3. Meja Jilid");
  assert.ok(bwIdx >= 0 && colorIdx > bwIdx && bindIdx > colorIdx);

  const bwSection = text.slice(bwIdx, colorIdx);
  const colorSection = text.slice(colorIdx, bindIdx);
  assert.ok(bwSection.includes("Margin kiri seluruh halaman aman"));
  assert.ok(!bwSection.includes("Auto-scale 94%"));
  assert.ok(!bwSection.includes("Pisahkan tray kertas"));
  assert.ok(colorSection.includes("Batch 1 warna (Skala 100%): hal. 4."));
  assert.ok(colorSection.includes("Batch 2 warna (WAJIB Auto-scale 94% geser kanan): hal. 3."));
  assert.ok(colorSection.includes("Pisahkan tray kertas sesuai ukuran (F4 + A4)"));
});

test("M-4: wrapText adds ellipsis for maxLines=1 and ticket overflows cleanly across A4 pages", async () => {
  const probe = await PDFDocument.create();
  const font = await probe.embedFont(StandardFonts.Helvetica);
  const truncated = wrapText("Nama Pelanggan Panjang Sekali Untuk Satu Baris", font, 8.2, 85, 1);
  assert.equal(truncated.length, 1);
  assert.ok(truncated[0].endsWith("..."));
  assert.ok(font.widthOfTextAtSize(truncated[0], 8.2) <= 85);

  const longRanges = Array.from({ length: 40 }, (_, i) => `${i * 3 + 1}-${i * 3 + 2}`).join(", ");
  const overflowOrder: OrderWithDetails = {
    id: "ord-m4",
    orderCode: "#CT-104",
    customerName: "Dewi Anggraini",
    customerPhone: "0812-0000-0104",
    fileName: "dokumen-multi-halaman-overflow.pdf",
    pageCount: 120,
    bindingType: "HARD_COVER",
    coverColor: "BIRU",
    isRush: false,
    deadlineAt: "2026-12-27T08:00:00.000Z",
    customerNote: "Catatan sangat panjang ".repeat(14),
    status: "APPROVED",
    quoteStandard: 90000,
    quoteFinal: 72000,
    savingsAmount: 18000,
    riskSummaryJson: "[]",
    hitlDecisionsJson: "{}",
    auditQueueVersion: null,
    createdAt: "2026-12-27T04:00:00.000Z",
    pages: Array.from({ length: 120 }, (_, idx) => {
      const p = idx + 1;
      const isF4 = p % 2 === 0;
      const isLink = p % 3 === 0 && p <= 45;
      const isFull = p % 3 === 1 && p <= 45;
      const isNarrow = p <= 90;
      return {
        id: p,
        orderId: "ord-m4",
        pageNumber: p,
        paperSize: isF4 ? "F4" : "A4",
        widthMm: isF4 ? 215 : 210,
        heightMm: isF4 ? 330 : 297,
        colorType: isFull ? "FULL_COLOR" : isLink ? "ACCIDENTAL_COLOR" : "BW",
        colorRatio: isFull ? 0.2 : isLink ? 0.01 : 0,
        leftMarginMm: isNarrow ? 8.5 : 22,
        marginRisk: isNarrow,
      };
    }),
    machineJobs: [
      { id: "mj-bw", orderId: "ord-m4", machineType: "BW_PRINTER", pageRanges: longRanges, paperSize: "A4 + F4", estimatedMinutes: 3, startAt: "2026-12-27T04:05:00.000Z", endAt: "2026-12-27T04:08:00.000Z", status: "QUEUED", isDelayed: false },
      { id: "mj-col", orderId: "ord-m4", machineType: "COLOR_PRINTER", pageRanges: longRanges, paperSize: "A4 + F4", estimatedMinutes: 6, startAt: "2026-12-27T04:05:00.000Z", endAt: "2026-12-27T04:11:00.000Z", status: "QUEUED", isDelayed: false },
      { id: "mj-bind", orderId: "ord-m4", machineType: "BINDING_STATION", pageRanges: "1-120", paperSize: "A4 + F4", estimatedMinutes: 25, startAt: "2026-12-27T04:11:00.000Z", endAt: "2026-12-27T04:36:00.000Z", status: "QUEUED", isDelayed: false },
    ],
    traces: [],
    waNotifications: [],
    risks: [],
    hitlDecisions: {
      convertAccidentalColorToBw: true,
      autoScaleNarrowMargin: true,
      splitPaperTrays: true,
      rushDecision: null,
      overrideReason: "Alasan panjang ".repeat(14),
    },
  };

  const bytes = await generateWorkTicketPdf(overflowOrder);
  const loaded = await PDFDocument.load(bytes);
  assert.ok(loaded.getPageCount() >= 2, `Expected >= 2 pages, got ${loaded.getPageCount()}`);

  const texts = await extractTicketPageTexts(bytes);
  assert.ok(texts[0].includes(`Hal. 1/${loaded.getPageCount()}`));
  assert.ok(texts[1].includes(`Hal. 2/${loaded.getPageCount()}`));
  assert.ok(texts[1].includes("(Lanjutan)"));
});

test("Delta audit ccba393: H-3 schema/normalize, M-3 descender/ttb margin, M-4 wrap/mono WA, M-5 NONE/F4 ticket", async () => {
  // H-3: Reject spoofed paperSize, leftMarginMm > widthMm, and duplicate paperSizes.
  const basePage = {
    pageNumber: 1,
    paperSize: "A4" as const,
    widthMm: 215,
    heightMm: 330,
    colorType: "BW" as const,
    colorRatio: 0,
    leftMarginMm: 20,
    marginRisk: false,
  };
  assert.throws(() =>
    validatePdfInspectionResult({
      fileName: "spoof.pdf",
      fileSizeBytes: 100,
      pageCount: 1,
      paperSizes: ["A4"],
      hasMixedPaperSizes: false,
      bwPages: 1,
      accidentalColorPages: 0,
      fullColorPages: 0,
      marginRiskPages: [],
      pages: [basePage],
      inspectionMs: 1,
    }),
  );
  assert.throws(() =>
    validatePdfInspectionResult({
      fileName: "dup.pdf",
      fileSizeBytes: 100,
      pageCount: 1,
      paperSizes: ["F4", "F4"],
      hasMixedPaperSizes: false,
      bwPages: 1,
      accidentalColorPages: 0,
      fullColorPages: 0,
      marginRiskPages: [],
      pages: [{ ...basePage, paperSize: "F4" }],
      inspectionMs: 1,
    }),
  );
  assert.throws(() =>
    validatePdfInspectionResult({
      fileName: "oob.pdf",
      fileSizeBytes: 100,
      pageCount: 1,
      paperSizes: ["F4"],
      hasMixedPaperSizes: false,
      bwPages: 1,
      accidentalColorPages: 0,
      fullColorPages: 0,
      marginRiskPages: [],
      pages: [{ ...basePage, paperSize: "F4", leftMarginMm: 300 }],
      inspectionMs: 1,
    }),
  );
  const normalized = normalizePdfInspection({
    fileName: "norm.pdf",
    fileSizeBytes: 100,
    pageCount: 1,
    paperSizes: ["A4", "A4"],
    hasMixedPaperSizes: true,
    bwPages: 1,
    accidentalColorPages: 0,
    fullColorPages: 0,
    marginRiskPages: [],
    pages: [{ ...basePage, colorRatio: 0.2, leftMarginMm: 9 }],
    inspectionMs: 1,
  });
  assert.deepEqual(normalized.paperSizes, ["F4"]);
  assert.equal(normalized.hasMixedPaperSizes, false);
  assert.equal(normalized.fullColorPages, 1);
  assert.deepEqual(normalized.marginRiskPages, [1]);

  // M-3: Descender on /Rotate 90 text and vertical ttb text extend measured left edge.
  const rot90Desc = computeMinLeftMarginMm(
    [{ str: "gyp", transform: [0, 12, -12, 0, 44, 100], width: 20, height: 12 }],
    210,
  );
  // Baseline x=44pt, h=12pt along vx=-1 -> top is 32pt; without descender = 11.29mm, with -0.25*h stays 32pt.
  const rot90Flip = computeMinLeftMarginMm(
    [{ str: "gyp", transform: [0, -12, 12, 0, 44, 200], width: 20, height: 12 }],
    210,
  );
  // Here vx=+1 so -0.25*h moves left to 41pt (14.46mm < 15.52mm baseline).
  assert.ok(rot90Desc < 12);
  assert.ok(rot90Flip < ptToMm(44));

  const ttbMargin = computeMinLeftMarginMm(
    [{ str: "A", transform: [12, 0, 0, 12, 48, 200], width: 12, height: 12, dir: "ttb" }],
    210,
  );
  // Vertical ttb includes -0.5*w -> 42pt (14.82mm < 16.93mm origin).
  assert.ok(ttbMargin < ptToMm(48));

  // M-4: wrapText splits oversized token across available lines before ellipsis on last line.
  const doc = await PDFDocument.create();
  const mono = await doc.embedFont(StandardFonts.Courier);
  const longToken = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const wrapped = wrapText(`prefix ${longToken}`, mono, 8, 90, 3);
  assert.equal(wrapped.length, 3);
  assert.equal(wrapped[0], "prefix");
  assert.ok(!wrapped[1].endsWith("..."));
  assert.ok(wrapped[2].endsWith("..."));

  // M-5: BW-only F4 on mixed A4+F4 order still emits F4 tray note; NONE binding omits narrow-margin warning.
  const mixedBwF4NoneOrder: OrderWithDetails = {
    id: "ord-m5-none",
    orderCode: "#CT-150",
    customerName: "Dika",
    customerPhone: "0812-0000-0123-4567-8901-2345-6789",
    fileName: "m5.pdf",
    pageCount: 2,
    bindingType: "NONE",
    coverColor: "NONE",
    isRush: false,
    deadlineAt: "2026-12-28T08:00:00.000Z",
    customerNote: "",
    status: "APPROVED",
    quoteStandard: 1850,
    quoteFinal: 1850,
    savingsAmount: 0,
    riskSummaryJson: "[]",
    hitlDecisionsJson: "{}",
    auditQueueVersion: null,
    createdAt: "2026-12-28T04:00:00.000Z",
    pages: [
      { id: 1, orderId: "ord-m5-none", pageNumber: 1, paperSize: "F4", widthMm: 215, heightMm: 330, colorType: "BW", colorRatio: 0, leftMarginMm: 8, marginRisk: true },
      { id: 2, orderId: "ord-m5-none", pageNumber: 2, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "FULL_COLOR", colorRatio: 0.2, leftMarginMm: 8, marginRisk: true },
    ],
    machineJobs: [
      { id: "mj-bw", orderId: "ord-m5-none", machineType: "BW_PRINTER", pageRanges: "1", paperSize: "F4", estimatedMinutes: 1, startAt: "2026-12-28T04:05:00.000Z", endAt: "2026-12-28T04:06:00.000Z", status: "QUEUED", isDelayed: false },
      { id: "mj-col", orderId: "ord-m5-none", machineType: "COLOR_PRINTER", pageRanges: "2", paperSize: "A4", estimatedMinutes: 1, startAt: "2026-12-28T04:05:00.000Z", endAt: "2026-12-28T04:06:00.000Z", status: "QUEUED", isDelayed: false },
    ],
    traces: [],
    waNotifications: [],
    risks: [],
    hitlDecisions: {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: false,
      splitPaperTrays: true,
      rushDecision: null,
    },
  };
  const m5Bytes = await generateWorkTicketPdf(mixedBwF4NoneOrder);
  const m5Text = await extractTicketText(m5Bytes);
  assert.ok(m5Text.includes("F4"));
  assert.ok(m5Text.includes("Tanpa jilid. Gunakan skala cetak 100%."));
  assert.ok(!m5Text.includes("auto-scale NONAKTIF"));
  assert.ok(!m5Text.includes("margin kiri < 15 mm"));
});

test("B-7: work ticket splits BW into Batch 1 (100%) and Batch 2 (94%), hides A4/F4 when uniform, and names Letter when mixed", async () => {
  const splitOrder: OrderWithDetails = {
    id: "ord-b7-split",
    orderCode: "#CT-151",
    customerName: "Nisa",
    customerPhone: "0812-0000-0151",
    fileName: "skripsi-split.pdf",
    pageCount: 5,
    bindingType: "SOFT_COVER",
    coverColor: "BIRU",
    isRush: false,
    deadlineAt: "2026-12-28T08:00:00.000Z",
    customerNote: "",
    status: "APPROVED",
    quoteStandard: 13500,
    quoteFinal: 13500,
    savingsAmount: 0,
    riskSummaryJson: "[]",
    hitlDecisionsJson: "{}",
    auditQueueVersion: null,
    createdAt: "2026-12-28T04:00:00.000Z",
    pages: [
      { id: 1, orderId: "ord-b7-split", pageNumber: 1, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "BW", colorRatio: 0, leftMarginMm: 22, marginRisk: false },
      { id: 2, orderId: "ord-b7-split", pageNumber: 2, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "BW", colorRatio: 0, leftMarginMm: 22, marginRisk: false },
      { id: 3, orderId: "ord-b7-split", pageNumber: 3, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "BW", colorRatio: 0, leftMarginMm: 9.5, marginRisk: true },
      { id: 4, orderId: "ord-b7-split", pageNumber: 4, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "BW", colorRatio: 0, leftMarginMm: 10.2, marginRisk: true },
      { id: 5, orderId: "ord-b7-split", pageNumber: 5, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "BW", colorRatio: 0, leftMarginMm: 20, marginRisk: false },
    ],
    machineJobs: [
      { id: "mj-bw", orderId: "ord-b7-split", machineType: "BW_PRINTER", pageRanges: "1-5", paperSize: "A4", estimatedMinutes: 1, startAt: "2026-12-28T04:05:00.000Z", endAt: "2026-12-28T04:06:00.000Z", status: "QUEUED", isDelayed: false },
      { id: "mj-bind", orderId: "ord-b7-split", machineType: "BINDING_STATION", pageRanges: "1-5", paperSize: "A4", estimatedMinutes: 12, startAt: "2026-12-28T04:06:00.000Z", endAt: "2026-12-28T04:18:00.000Z", status: "QUEUED", isDelayed: false },
    ],
    traces: [],
    waNotifications: [],
    risks: [],
    hitlDecisions: {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: true,
      splitPaperTrays: false,
      rushDecision: null,
    },
  };
  const splitBytes = await generateWorkTicketPdf(splitOrder);
  const splitText = await extractTicketText(splitBytes);
  assert.ok(splitText.includes("Batch 1 (Skala 100%): hal. 1-2, 5."));
  assert.ok(splitText.includes("Batch 2 (WAJIB Auto-scale 94% geser kanan): hal. 3-4."));
  assert.ok(!splitText.includes("Gabung urutan hal. A4 / F4"));
  assert.ok(splitText.includes("Urutan halaman & hasil cetak rapi"));

  const letterOrder: OrderWithDetails = {
    ...splitOrder,
    id: "ord-b7-letter",
    orderCode: "#CT-152",
    pages: [
      ...splitOrder.pages.slice(0, 4),
      { id: 5, orderId: "ord-b7-letter", pageNumber: 5, paperSize: "LETTER", widthMm: 216, heightMm: 279, colorType: "BW", colorRatio: 0, leftMarginMm: 20, marginRisk: false },
    ],
  };
  const letterText = await extractTicketText(await generateWorkTicketPdf(letterOrder));
  assert.ok(letterText.includes("Letter"));
  assert.ok(letterText.includes("Gabung urutan hal. A4 / Letter rapi"));
});

test("SEC-H3, SEC-H4, SEC-M3 & F-1: clamped margin, content_band ignores full-height border/letterhead, no lone Batch 2, duplex/copies metadata", async () => {
  const { computeMinLeftMarginMm, computeMinLeftMarginFromRgba } = await import("./inspector");

  // SEC-H3: text clipped past right edge clamps to widthMm (never > widthMm)
  const clipped = computeMinLeftMarginMm(
    [{ str: "OFF", transform: [1, 0, 0, 1, 700, 100], width: 20, height: 10 }],
    210,
  );
  assert.ok(clipped <= 210 && clipped >= 0);

  // SEC-H4: content_band ignores header band + full-height solid decorative border at x=0
  const w = 100;
  const h = 100;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  // Header dark band in top 10%
  for (let row = 0; row < 10; row++) {
    for (let col = 0; col < w; col++) {
      const off = (row * w + col) * 4;
      rgba[off] = 20;
      rgba[off + 1] = 30;
      rgba[off + 2] = 60;
    }
  }
  // Full-height decorative border at col=0..1
  for (let row = 0; row < h; row++) {
    for (const col of [0, 1]) {
      const off = (row * w + col) * 4;
      rgba[off] = 30;
      rgba[off + 1] = 30;
      rgba[off + 2] = 30;
    }
  }
  assert.equal(computeMinLeftMarginFromRgba(rgba, w, h, 210, "content_band"), null);
  assert.equal(computeMinLeftMarginFromRgba(rgba, w, h, 210, "full"), 0);

  // SEC-M3 & F-1: all-narrow ticket omits "Batch 2", replaces raw OTHER/LETTER, prints copies & duplex sheets
  const allNarrowOrder: OrderWithDetails = {
    id: "ord-sec-m3",
    orderCode: "#CT-199",
    customerName: "Tara",
    customerPhone: "0812-0000-0199",
    fileName: "sempit-semua.pdf",
    pageCount: 2,
    copies: 5,
    printMode: "DUPLEX",
    bindingType: "STEPLES",
    coverColor: "NONE",
    isRush: false,
    deadlineAt: "2026-12-30T08:00:00.000Z",
    customerNote: "",
    status: "APPROVED",
    quoteStandard: 13000,
    quoteFinal: 13000,
    savingsAmount: 0,
    riskSummaryJson: "[]",
    hitlDecisionsJson: "{}",
    auditQueueVersion: null,
    createdAt: "2026-12-30T04:00:00.000Z",
    pages: [
      { id: 1, orderId: "ord-sec-m3", pageNumber: 1, paperSize: "LETTER", widthMm: 216, heightMm: 279, colorType: "BW", colorRatio: 0, leftMarginMm: 9, marginRisk: true },
      { id: 2, orderId: "ord-sec-m3", pageNumber: 2, paperSize: "OTHER", widthMm: 190, heightMm: 260, colorType: "BW", colorRatio: 0, leftMarginMm: 8, marginRisk: true },
    ],
    machineJobs: [
      { id: "mj-bw", orderId: "ord-sec-m3", machineType: "BW_PRINTER", pageRanges: "1-2", paperSize: "LETTER+OTHER", estimatedMinutes: 1, startAt: "2026-12-30T04:05:00.000Z", endAt: "2026-12-30T04:06:00.000Z", status: "QUEUED", isDelayed: false },
    ],
    traces: [],
    waNotifications: [],
    risks: [],
    hitlDecisions: {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: true,
      splitPaperTrays: false,
      rushDecision: null,
    },
  };
  const m3Text = await extractTicketText(await generateWorkTicketPdf(allNarrowOrder));
  assert.ok(!m3Text.includes("Batch 2"));
  assert.ok(m3Text.includes("WAJIB Auto-scale 94% geser kanan: hal. 1-2."));
  assert.ok(!/\bOTHER\b/.test(m3Text));
  assert.ok(!/\bLETTER\b/.test(m3Text));
  assert.ok(m3Text.includes("Bolak-Balik"));
  assert.ok(m3Text.includes("5 lbr"));
});

test("R3-P0-02 & R3-P1-04: multi-tray ticket renders all BW sub-jobs and dynamic checklist omits Color/Binding when unused", async () => {
  const splitOrder: OrderWithDetails = {
    id: "ord-r3-split",
    orderCode: "#CT-202",
    customerName: "Rani Multi Tray",
    customerPhone: "0812-0000-0202",
    fileName: "campuran-a4-f4-letter.pdf",
    pageCount: 6,
    copies: 1,
    printMode: "SINGLE_SIDED",
    bindingType: "NONE",
    coverColor: "NONE",
    isRush: false,
    deadlineAt: "2026-12-30T08:00:00.000Z",
    customerNote: "",
    status: "APPROVED",
    quoteStandard: 2400,
    quoteFinal: 2400,
    savingsAmount: 0,
    riskSummaryJson: "[]",
    hitlDecisionsJson: "{}",
    auditQueueVersion: null,
    createdAt: "2026-12-30T04:00:00.000Z",
    pages: [
      { id: 1, orderId: "ord-r3-split", pageNumber: 1, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "BW", colorRatio: 0, leftMarginMm: 20, marginRisk: false },
      { id: 2, orderId: "ord-r3-split", pageNumber: 2, paperSize: "A4", widthMm: 210, heightMm: 297, colorType: "BW", colorRatio: 0, leftMarginMm: 20, marginRisk: false },
      { id: 3, orderId: "ord-r3-split", pageNumber: 3, paperSize: "F4", widthMm: 215, heightMm: 330, colorType: "BW", colorRatio: 0, leftMarginMm: 20, marginRisk: false },
      { id: 4, orderId: "ord-r3-split", pageNumber: 4, paperSize: "F4", widthMm: 215, heightMm: 330, colorType: "BW", colorRatio: 0, leftMarginMm: 20, marginRisk: false },
      { id: 5, orderId: "ord-r3-split", pageNumber: 5, paperSize: "LETTER", widthMm: 216, heightMm: 279, colorType: "BW", colorRatio: 0, leftMarginMm: 20, marginRisk: false },
      { id: 6, orderId: "ord-r3-split", pageNumber: 6, paperSize: "LETTER", widthMm: 216, heightMm: 279, colorType: "BW", colorRatio: 0, leftMarginMm: 20, marginRisk: false },
    ],
    machineJobs: [
      { id: "mj-bw-a4", orderId: "ord-r3-split", machineType: "BW_PRINTER", pageRanges: "1-2", paperSize: "A4", estimatedMinutes: 1, startAt: "2026-12-30T04:05:00.000Z", endAt: "2026-12-30T04:06:00.000Z", status: "QUEUED", isDelayed: false },
      { id: "mj-bw-f4", orderId: "ord-r3-split", machineType: "BW_PRINTER", pageRanges: "3-4", paperSize: "F4", estimatedMinutes: 1, startAt: "2026-12-30T04:06:00.000Z", endAt: "2026-12-30T04:07:00.000Z", status: "QUEUED", isDelayed: false },
      { id: "mj-bw-let", orderId: "ord-r3-split", machineType: "BW_PRINTER", pageRanges: "5-6", paperSize: "LETTER", estimatedMinutes: 1, startAt: "2026-12-30T04:07:00.000Z", endAt: "2026-12-30T04:08:00.000Z", status: "QUEUED", isDelayed: false },
    ],
    traces: [],
    waNotifications: [],
    risks: [],
    hitlDecisions: {
      convertAccidentalColorToBw: false,
      autoScaleNarrowMargin: false,
      splitPaperTrays: true,
      rushDecision: null,
    },
  };
  const text = await extractTicketText(await generateWorkTicketPdf(splitOrder));
  assert.ok(text.includes("1-2"), "Missing A4 sub-job range 1-2");
  assert.ok(text.includes("3-4"), "Missing F4 sub-job range 3-4");
  assert.ok(text.includes("5-6"), "Missing Letter sub-job range 5-6");
  assert.ok(text.includes("A4") && text.includes("F4") && text.includes("Letter"));
  assert.ok(!text.includes("Printer Warna selesai & cek halaman"), "Color checklist should be omitted");
  assert.ok(text.includes("Serah terima hasil cetak ke pelanggan"), "Expected no-binding handover checklist");
  assert.ok(!text.includes("Jilid & serah terima pelanggan"), "Binding checklist should be omitted");
});

test("H-3 blank-page fallback clamps leftMarginMm <= fallbackWidthMm on fractional A4 width", () => {
  assert.ok(computeMinLeftMarginMm([], 209.998) <= 209.998);
});
