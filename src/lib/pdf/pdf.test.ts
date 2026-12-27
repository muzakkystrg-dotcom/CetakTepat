import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { MARGIN_THRESHOLD_MM } from "../constants";
import type { OrderWithDetails, PdfInspectionResult } from "../types";
import {
  classifyColorRatio,
  classifyPaperSize,
  compressPageRanges,
  computeColorRatioFromRgba,
  computeMinLeftMarginMm,
  ptToMm,
  validatePdfInspectionResult,
} from "./inspector";
import { generateWorkTicketPdf } from "./ticket";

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
