import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

const PT_PER_MM = 72 / 25.4;
const A4: [number, number] = [595.28, 841.89];
const F4: [number, number] = [Math.round(215 * PT_PER_MM * 100) / 100, Math.round(330 * PT_PER_MM * 100) / 100];

const SAFE_X = 62; // ~21.87 mm
const NARROW_X = 26; // ~9.17 mm (< 15 mm)

const INK = rgb(0.06, 0.09, 0.16);
const MUTED = rgb(0.32, 0.36, 0.44);
const LINK_BLUE = rgb(0.145, 0.388, 0.922);

function drawParagraphs(
  page: PDFPage,
  font: PDFFont,
  x: number,
  startY: number,
  lines: string[],
  size = 10.5,
  lineHeight = 16,
  color = INK,
): number {
  let y = startY;
  for (const line of lines) {
    page.drawText(line, { x, y, size, font, color });
    y -= lineHeight;
  }
  return y;
}

function drawFooter(page: PDFPage, font: PDFFont, pageNum: number, total: number, label: string, x: number) {
  const { width } = page.getSize();
  page.drawLine({
    start: { x, y: 48 },
    end: { x: width - 48, y: 48 },
    thickness: 0.6,
    color: rgb(0.75, 0.78, 0.82),
  });
  page.drawText(`${label}  |  Halaman ${pageNum} dari ${total}`, {
    x,
    y: 34,
    size: 8.5,
    font,
    color: MUTED,
  });
}

function drawFullColorChart(
  page: PDFPage,
  font: PDFFont,
  bold: PDFFont,
  x: number,
  yTop: number,
  title: string,
  bars: Array<{ label: string; value: number; color: ReturnType<typeof rgb> }>,
) {
  const panelWidth = 470;
  const panelHeight = 290;
  const panelBottom = yTop - panelHeight;

  // Saturated backdrop + bars ensure pixel color ratio exceeds the 3.5% full-color threshold.
  page.drawRectangle({
    x,
    y: panelBottom,
    width: panelWidth,
    height: panelHeight,
    color: rgb(0.92, 0.96, 1),
    borderColor: rgb(0.12, 0.25, 0.48),
    borderWidth: 1.5,
  });

  page.drawRectangle({
    x,
    y: yTop - 42,
    width: panelWidth,
    height: 42,
    color: rgb(0.12, 0.25, 0.48),
  });

  page.drawText(title, {
    x: x + 16,
    y: yTop - 27,
    size: 13,
    font: bold,
    color: rgb(1, 1, 1),
  });

  const maxValue = Math.max(...bars.map((b) => b.value));
  const chartBaseY = panelBottom + 48;
  const maxBarHeight = 165;
  const gap = 22;
  const barWidth = (panelWidth - 64 - gap * (bars.length - 1)) / bars.length;

  bars.forEach((bar, i) => {
    const bx = x + 32 + i * (barWidth + gap);
    const bh = Math.max(24, (bar.value / maxValue) * maxBarHeight);
    page.drawRectangle({
      x: bx,
      y: chartBaseY,
      width: barWidth,
      height: bh,
      color: bar.color,
    });
    page.drawText(`${bar.value}%`, {
      x: bx + barWidth / 2 - 12,
      y: chartBaseY + bh + 8,
      size: 10,
      font: bold,
      color: INK,
    });
    page.drawText(bar.label, {
      x: bx + 2,
      y: chartBaseY - 18,
      size: 9,
      font,
      color: INK,
    });
  });

  // Secondary color summary banner below chart.
  page.drawRectangle({
    x,
    y: panelBottom - 120,
    width: panelWidth,
    height: 98,
    color: rgb(0.99, 0.9, 0.7),
    borderColor: rgb(0.85, 0.45, 0.05),
    borderWidth: 1.5,
  });
  page.drawRectangle({
    x: x + 14,
    y: panelBottom - 104,
    width: 140,
    height: 66,
    color: rgb(0.09, 0.56, 0.3),
  });
  page.drawText("Efisiensi", { x: x + 52, y: panelBottom - 62, size: 10, font: bold, color: rgb(1, 1, 1) });
  page.drawText("+34.2%", { x: x + 46, y: panelBottom - 84, size: 15, font: bold, color: rgb(1, 1, 1) });

  page.drawRectangle({
    x: x + 168,
    y: panelBottom - 104,
    width: 140,
    height: 66,
    color: rgb(0.85, 0.2, 0.2),
  });
  page.drawText("Ulang Cetak", { x: x + 206, y: panelBottom - 62, size: 10, font: bold, color: rgb(1, 1, 1) });
  page.drawText("-61.8%", { x: x + 205, y: panelBottom - 84, size: 15, font: bold, color: rgb(1, 1, 1) });

  page.drawRectangle({
    x: x + 322,
    y: panelBottom - 104,
    width: 134,
    height: 66,
    color: rgb(0.14, 0.39, 0.92),
  });
  page.drawText("Tepat Waktu", { x: x + 354, y: panelBottom - 62, size: 10, font: bold, color: rgb(1, 1, 1) });
  page.drawText("96.4%", { x: x + 362, y: panelBottom - 84, size: 15, font: bold, color: rgb(1, 1, 1) });
}

async function generateScenario1(outDir: string): Promise<string> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const totalPages = 36;
  const linkPages = new Set([11, 12, 13, 16, 17, 18, 19, 20, 21, 22]);
  const fullColorPages = new Set([14, 15]);
  const narrowMarginPages = new Set([5, 6, 7, 8, 9, 10]);

  for (let p = 1; p <= totalPages; p++) {
    const page = doc.addPage(A4);
    const x = narrowMarginPages.has(p) ? NARROW_X : SAFE_X;

    if (p === 1) {
      page.drawText("DOKUMEN SINTETIS — SKRIPSI DEMO", { x, y: 740, size: 12, font: bold, color: MUTED });
      page.drawText("OPTIMASI ANTREAN LAYANAN CETAK", { x, y: 690, size: 22, font: bold, color: INK });
      page.drawText("DENGAN PREFLIGHT DOKUMEN OTOMATIS", { x, y: 662, size: 22, font: bold, color: INK });
      drawParagraphs(
        page,
        font,
        x,
        590,
        [
          "Penulis (Sintetis): Rina Maharani",
          "Nomor Referensi: CT-DEMO-S1-2026",
          "Catatan: Seluruh data dalam dokumen ini bersifat fiktif untuk uji CetakTepat.",
        ],
        12,
        22,
      );
      drawFooter(page, font, p, totalPages, "Skenario 1 — Skripsi (A4)", x);
      continue;
    }

    page.drawText(
      narrowMarginPages.has(p)
        ? `BAB II — LANDASAN TEORI (HALAMAN ${p})`
        : fullColorPages.has(p)
          ? `BAB III — HASIL GRAFIK PENELITIAN (HALAMAN ${p})`
          : linkPages.has(p)
            ? `BAB III — PEMBAHASAN & RUJUKAN (HALAMAN ${p})`
            : `BAGIAN DOKUMEN — HALAMAN ${p}`,
      { x, y: 775, size: 14, font: bold, color: INK },
    );

    const bodyLines = [
      `Paragraf ${p}.1: Pengujian ini menggunakan berkas sintetis 36 halaman ukuran A4`,
      "untuk memvalidasi deteksi ukuran kertas, klasifikasi halaman warna, serta",
      "pemeriksaan batas aman margin kiri minimal 15 mm untuk kebutuhan jilid.",
      "",
      `Paragraf ${p}.2: Pada proses produksi cetak sekitar kampus, pemeriksaan manual`,
      "sering melewatkan halaman dengan tautan biru kecil sehingga biaya cetak",
      "meningkat tanpa disadari oleh pelanggan maupun operator mesin.",
      "",
      `Paragraf ${p}.3: Dengan pemisahan otomatis ke mesin hitam-putih dan warna,`,
      "operator dapat memberikan estimasi harga dan waktu selesai secara transparan.",
    ];

    let cursorY = drawParagraphs(page, font, x, 738, bodyLines, 11, 18);

    if (narrowMarginPages.has(p)) {
      drawParagraphs(
        page,
        font,
        x,
        cursorY - 12,
        [
          "Catatan Tata Letak: Paragraf pada halaman ini sengaja dimulai pada x = 26 pt",
          "(sekitar 9.2 mm dari tepi kiri kertas) untuk menguji deteksi risiko jilid.",
          "Jika langsung dilakban atau di-soft cover, huruf awal berpotensi terpotong.",
        ],
        10.5,
        17,
      );
    }

    if (linkPages.has(p)) {
      // Modest blue hyperlinks keep pixel color ratio cleanly inside 0.1% - 3.5% (ACCIDENTAL_COLOR).
      cursorY -= 26;
      page.drawText("Referensi daring terkait:", { x, y: cursorY, size: 11, font: bold, color: INK });
      cursorY -= 22;
      const url1 = `https://example.edu/penelitian/preflight-dokumen-bagian-${p}`;
      const url2 = `https://example.org/standar-margin-jilid/lampiran-${p}`;
      const u1Width = font.widthOfTextAtSize(url1, 11);
      const u2Width = font.widthOfTextAtSize(url2, 11);
      page.drawText(url1, { x, y: cursorY, size: 11, font, color: LINK_BLUE });
      page.drawLine({
        start: { x, y: cursorY - 2 },
        end: { x: x + u1Width, y: cursorY - 2 },
        thickness: 1.2,
        color: LINK_BLUE,
      });
      cursorY -= 22;
      page.drawText(url2, { x, y: cursorY, size: 11, font, color: LINK_BLUE });
      page.drawLine({
        start: { x, y: cursorY - 2 },
        end: { x: x + u2Width, y: cursorY - 2 },
        thickness: 1.2,
        color: LINK_BLUE,
      });
    }

    if (fullColorPages.has(p)) {
      drawFullColorChart(
        page,
        font,
        bold,
        x,
        520,
        p === 14
          ? "Gambar 3.1 — Perbandingan Keterlambatan Antrean (%)"
          : "Gambar 3.2 — Distribusi Jenis Kesalahan Cetak (%)",
        p === 14
          ? [
              { label: "FCFS", value: 48, color: rgb(0.86, 0.18, 0.18) },
              { label: "Manual", value: 36, color: rgb(0.92, 0.55, 0.08) },
              { label: "Preflight", value: 19, color: rgb(0.14, 0.42, 0.9) },
              { label: "CetakTepat", value: 6, color: rgb(0.08, 0.58, 0.28) },
            ]
          : [
              { label: "Link Biru", value: 42, color: rgb(0.14, 0.39, 0.92) },
              { label: "Margin", value: 29, color: rgb(0.85, 0.2, 0.2) },
              { label: "F4/A4", value: 18, color: rgb(0.85, 0.52, 0.05) },
              { label: "Stok", value: 11, color: rgb(0.08, 0.58, 0.3) },
            ],
      );
    }

    drawFooter(page, font, p, totalPages, "Skenario 1 — Skripsi (A4)", x);
  }

  const outPath = resolve(outDir, "skenario-1-skripsi-margin.pdf");
  writeFileSync(outPath, await doc.save());
  return outPath;
}

async function generateScenario2(outDir: string): Promise<string> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const totalPages = 18;

  for (let p = 1; p <= totalPages; p++) {
    const isF4 = p >= 15;
    const page = doc.addPage(isF4 ? F4 : A4);
    const { width, height } = page.getSize();
    const x = SAFE_X;

    if (!isF4) {
      page.drawText(
        p === 1 ? "LAPORAN PRAKTIKUM — CAMPUR A4 & F4" : `BAGIAN A4 — HALAMAN ${p}`,
        { x, y: height - 70, size: p === 1 ? 18 : 14, font: bold, color: INK },
      );
      drawParagraphs(
        page,
        font,
        x,
        height - 115,
        [
          "Pelanggan (Sintetis): Dimas Pratama",
          `Halaman ${p} menggunakan ukuran kertas standar A4 (210 x 297 mm).`,
          "Seluruh teks menggunakan warna hitam-putih dengan margin kiri aman (> 21 mm).",
          "",
          "Ringkasan Pengamatan:",
          "Bagian utama laporan dicetak pada tray kertas A4. Empat halaman lampiran",
          "di bagian akhir (halaman 15-18) menggunakan ukuran kertas F4/Folio",
          "(215 x 330 mm) untuk menampung tabel observasi memanjang.",
        ],
        11,
        18,
      );
      drawFooter(page, font, p, totalPages, "Skenario 2 — Laporan A4/F4", x);
    } else {
      page.drawText(`LAMPIRAN TABEL F4/FOLIO — HALAMAN ${p}`, {
        x,
        y: height - 64,
        size: 14,
        font: bold,
        color: INK,
      });
      page.drawText("Ukuran halaman: 215 x 330 mm (F4 / Folio) — Jangan cetak di tray A4!", {
        x,
        y: height - 86,
        size: 10,
        font,
        color: MUTED,
      });

      const tableTop = height - 116;
      const colWidths = [52, 165, 90, 90, 95];
      const headers = ["No", "Komponen Pengukuran", "Sampel A", "Sampel B", "Status"];
      const rowHeight = 32;
      const rows = 21;
      const tableWidth = colWidths.reduce((a, b) => a + b, 0);

      // Header row
      page.drawRectangle({
        x,
        y: tableTop - rowHeight,
        width: tableWidth,
        height: rowHeight,
        color: rgb(0.9, 0.9, 0.9),
        borderColor: INK,
        borderWidth: 1,
      });

      let cx = x;
      headers.forEach((h, i) => {
        page.drawText(h, { x: cx + 8, y: tableTop - 20, size: 9.5, font: bold, color: INK });
        cx += colWidths[i];
      });

      for (let r = 1; r <= rows; r++) {
        const ry = tableTop - rowHeight * (r + 1);
        page.drawRectangle({
          x,
          y: ry,
          width: tableWidth,
          height: rowHeight,
          borderColor: rgb(0.45, 0.45, 0.45),
          borderWidth: 0.7,
        });

        let vx = x;
        const vals = [
          `${(p - 15) * rows + r}`,
          `Pengujian Batch ${(p - 14)}.${String(r).padStart(2, "0")}`,
          `${(72 + (r * 3) % 24).toFixed(1)}`,
          `${(68 + (r * 5) % 26).toFixed(1)}`,
          r % 4 === 0 ? "VERIFIKASI" : "OK",
        ];
        vals.forEach((v, i) => {
          page.drawText(v, { x: vx + 8, y: ry + 11, size: 9, font, color: INK });
          if (i > 0) {
            page.drawLine({
              start: { x: vx, y: tableTop },
              end: { x: vx, y: ry },
              thickness: 0.5,
              color: rgb(0.6, 0.6, 0.6),
            });
          }
          vx += colWidths[i];
        });
      }

      // Outer vertical right border sanity.
      page.drawLine({
        start: { x: x + tableWidth, y: tableTop },
        end: { x: x + tableWidth, y: tableTop - rowHeight * (rows + 1) },
        thickness: 0.8,
        color: INK,
      });

      if (width < 600) {
        throw new Error("Expected F4 width");
      }
      drawFooter(page, font, p, totalPages, "Skenario 2 — Lampiran F4 (215x330 mm)", x);
    }
  }

  const outPath = resolve(outDir, "skenario-2-laporan-campur-f4.pdf");
  writeFileSync(outPath, await doc.save());
  return outPath;
}

async function generateScenario3(outDir: string): Promise<string> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const totalPages = 50;
  const fullColorPages = new Set([20, 21, 22, 23]);

  for (let p = 1; p <= totalPages; p++) {
    const page = doc.addPage(A4);
    const x = SAFE_X;

    if (p === 1) {
      page.drawText("NASKAH SIDANG TUGAS AKHIR — ORDER KILAT", { x, y: 740, size: 12, font: bold, color: MUTED });
      page.drawText("ANALISIS PERFORMA PENJADWALAN", { x, y: 690, size: 22, font: bold, color: INK });
      page.drawText("MULTI-MESIN SKALA MIKRO", { x, y: 662, size: 22, font: bold, color: INK });
      drawParagraphs(
        page,
        font,
        x,
        590,
        [
          "Pelanggan (Sintetis): Nadia Kusuma",
          "Target Pengambilan: 35 menit lagi (Prioritas Kilat)",
          "Spesifikasi: 50 halaman A4 (46 BW, 4 Warna Penuh) + Hard Cover Biru.",
        ],
        12,
        22,
      );
      drawFooter(page, font, p, totalPages, "Skenario 3 — Rush Order Sidang (A4)", x);
      continue;
    }

    page.drawText(
      fullColorPages.has(p)
        ? `PRESENTASI VISUAL & GRAFIK — HALAMAN ${p}`
        : `NASKAH SIDANG — HALAMAN ${p}`,
      { x, y: 775, size: 14, font: bold, color: INK },
    );

    drawParagraphs(
      page,
      font,
      x,
      738,
      [
        `Halaman ${p} dari 50 — seluruh teks menggunakan margin kiri aman (x = 62 pt).`,
        "Skenario ini dirancang untuk menguji simulasi konflik antrean ketika",
        "pesanan kilat 50 halaman dengan jilid hard cover mencoba menyela antrean.",
        "",
        "Hasil simulasi menunjukkan Order #CT-014 (Budi Santoso) berpotensi",
        "melewati target waktu pengambilan apabila order kilat langsung diprioritaskan.",
      ],
      11,
      18,
    );

    if (fullColorPages.has(p)) {
      drawFullColorChart(
        page,
        font,
        bold,
        x,
        540,
        `Visualisasi Data Sidang — Seri ${p - 19}`,
        [
          { label: "BW Fast", value: 40 + (p % 4) * 5, color: rgb(0.12, 0.36, 0.85) },
          { label: "Color", value: 24 + (p % 3) * 8, color: rgb(0.88, 0.22, 0.22) },
          { label: "Lakban", value: 32, color: rgb(0.9, 0.54, 0.06) },
          { label: "HardCvr", value: 65, color: rgb(0.08, 0.58, 0.3) },
        ],
      );
    }

    drawFooter(page, font, p, totalPages, "Skenario 3 — Rush Order Sidang (A4)", x);
  }

  const outPath = resolve(outDir, "skenario-3-rush-sidang.pdf");
  writeFileSync(outPath, await doc.save());
  return outPath;
}

export async function generateAllSamplePdfs(): Promise<string[]> {
  const outDir = resolve("public/samples");
  mkdirSync(outDir, { recursive: true });
  return Promise.all([
    generateScenario1(outDir),
    generateScenario2(outDir),
    generateScenario3(outDir),
  ]);
}
