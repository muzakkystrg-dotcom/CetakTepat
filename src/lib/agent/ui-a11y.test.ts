import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AuditWorkspace } from "../../components/AuditWorkspace";
import type { AuditFormState } from "../../components/AuditWorkspace";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { InventoryAndLogs } from "../../components/InventoryAndLogs";
import { Topbar } from "../../components/Topbar";
import { WaDrawer } from "../../components/WaDrawer";
import type {
  HitlDecisions,
  MachineJobRecord,
  OrderWithDetails,
  PdfInspectionResult,
} from "../types";

Object.assign(globalThis, { React });

const SRC = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

const noop = () => {};
const asyncNoop = async () => {};

const FORM: AuditFormState = {
  customerName: "Budi",
  customerPhone: "0812",
  bindingType: "SOFT_COVER",
  coverColor: "BIRU",
  copies: 2,
  printMode: "DUPLEX",
  isRush: false,
  deadlineMinutesFromNow: 60,
  customerNote: "",
};

const DECISIONS: HitlDecisions = {
  convertAccidentalColorToBw: true,
  autoScaleNarrowMargin: true,
  splitPaperTrays: true,
  rushDecision: null,
};

const LONG_NAME = `${"laporan_praktikum_".repeat(12)}final.pdf`;

const INSPECTION: PdfInspectionResult = {
  fileName: LONG_NAME,
  fileSizeBytes: 900_000,
  pageCount: 20,
  paperSizes: ["A4"],
  hasMixedPaperSizes: false,
  bwPages: 20,
  accidentalColorPages: 0,
  fullColorPages: 0,
  marginRiskPages: [],
  inspectionMs: 120,
  pages: [],
};

const JOB: MachineJobRecord = {
  id: "j1",
  orderId: "o1",
  orderCode: "#CT-001",
  customerName: "Budi",
  machineType: "BW_PRINTER",
  pageRanges: "1-20",
  paperSize: "A4",
  estimatedMinutes: 1,
  startAt: "2027-01-01T02:00:00.000Z",
  endAt: "2027-01-01T02:01:00.000Z",
  status: "QUEUED",
  isDelayed: false,
};

function makeOrder(overrides: Partial<OrderWithDetails> = {}): OrderWithDetails {
  return {
    id: "o1",
    orderCode: "#CT-001",
    customerName: "Budi",
    customerPhone: "0812",
    fileName: LONG_NAME,
    pageCount: 20,
    bindingType: "SOFT_COVER",
    coverColor: "BIRU",
    copies: 2,
    printMode: "DUPLEX",
    isRush: false,
    deadlineAt: "2027-01-01T04:00:00.000Z",
    customerNote: "",
    status: "APPROVED",
    quoteStandard: 10000,
    quoteFinal: 10000,
    savingsAmount: 0,
    riskSummaryJson: "[]",
    hitlDecisionsJson: null,
    auditQueueVersion: null,
    createdAt: "2027-01-01T01:00:00.000Z",
    pages: [],
    machineJobs: [JOB],
    traces: [],
    waNotifications: [],
    risks: [],
    hitlDecisions: null,
    ...overrides,
  };
}

function renderAudit(opts: {
  activeOrder?: OrderWithDetails | null;
  activeInspection?: PdfInspectionResult | null;
  activeScenarioId?: string | null;
  isInspecting?: boolean;
  inspectProgress?: { done: number; total: number } | null;
  isAuditing?: boolean;
}): string {
  return renderToStaticMarkup(
    createElement(AuditWorkspace, {
      activeOrder: opts.activeOrder ?? null,
      activeInspection: opts.activeInspection ?? null,
      activeMeta: null,
      inventory: [],
      machineJobs: [JOB],
      serverTime: "2027-01-01T02:00:00.000Z",
      pricingRules: [],
      engineMode: "deterministic",
      form: FORM,
      onFormChange: noop,
      decisions: DECISIONS,
      onDecisionsChange: noop,
      isInspecting: opts.isInspecting ?? false,
      inspectProgress: opts.inspectProgress ?? null,
      isAuditing: opts.isAuditing ?? false,
      isCommitting: false,
      activeScenarioId: opts.activeScenarioId ?? null,
      loadingScenarioId: null,
      queueConflictMessage: null,
      isTraceDrawerOpen: false,
      onTraceDrawerOpenChange: noop,
      onRunScenario: noop,
      onUploadPdf: noop,
      onRunAudit: noop,
      onNewOrder: noop,
      onReviseOrder: noop,
      onApprove: noop,
      onHold: noop,
      onCancelOrder: noop,
      onUpdatePaymentStatus: asyncNoop,
      onPrintReceipt: noop,
      onOpenPagePreview: noop,
      onOpenWa: noop,
      onJumpToQueue: noop,
      onJumpToInventory: noop,
    }),
  );
}

test("desktop ticket title wraps long filename and keeps metadata readable", () => {
  const html = renderAudit({
    activeOrder: makeOrder(),
    activeInspection: INSPECTION,
  });
  const h1Match = html.match(/<h1[^>]*>[\s\S]*?<\/h1>/);
  assert.ok(h1Match, "desktop ticket h1 must exist");
  const h1 = h1Match[0];
  assert.ok(h1.includes("title="), "h1 keeps full tooltip title");
  assert.ok(h1.includes("overflow-wrap:anywhere"), "filename wraps safely");
  assert.ok(!/class="[^"]*\btruncate\b/.test(h1), "h1 no longer ellipsizes the order");
  assert.ok(h1.includes("20 hal. x 2 (Bolak-Balik)"), "metadata stays in the title");
  assert.ok(h1.includes("Soft Cover Biru"), "binding stays readable in the title");
});

test("mobile stepper markup keeps all three named steps with aria-current", () => {
  const html = renderAudit({});
  const ol = html.match(/<ol[^>]*aria-label="Langkah alur kerja"[^>]*>[\s\S]*?<\/ol>/);
  assert.ok(ol, "stepper list must render");
  const items = ol[0].match(/<li\b/g) ?? [];
  assert.equal(items.length, 3);
  for (const name of ["Pilih dokumen", "Periksa &amp; putuskan", "Tiket &amp; antrean"]) {
    assert.ok(ol[0].includes(name), `step name present: ${name}`);
  }
  assert.ok(ol[0].includes('aria-current="step"'));
  const css = read("app/press.css");
  assert.ok(!/\.press-steps[^{]*display:\s*none/.test(css), "no display:none for steps");
  assert.ok(
    !/\.press-steps li:not\(\[aria-current\]\)\s*\{\s*display:\s*none/.test(css),
    "non-current steps are never display:none",
  );
  assert.ok(/\.press-steps li:not\(\[aria-current\]\)\s*>\s*span/.test(css), "uses visually-hidden text instead");
});

test("upload limits stay visible before and after upload and are described by controls", () => {
  const before = renderAudit({});
  assert.ok(before.includes('id="pdf-limits"'));
  assert.ok(before.includes("Maks. 25 MB, 150 halaman."));
  assert.ok(
    /<button class="pick-pdf"[^>]*aria-describedby="pdf-limits"/.test(before) ||
      /<button[^>]*class="pick-pdf"[^>]*aria-describedby="pdf-limits"/.test(before),
    "pick button describes limits",
  );

  const after = renderAudit({
    activeOrder: null,
    activeInspection: INSPECTION,
  });
  assert.ok(after.includes('id="pdf-limits"'), "limits remain after upload");
  assert.ok(after.includes("Maks. 25 MB, 150 halaman."));
  const ganti = after.match(/<button[^>]*>\s*Ganti\s*<\/button>/);
  assert.ok(ganti, "Ganti button present after upload");
  assert.ok(ganti[0].includes('aria-describedby="pdf-limits"'));

  const review = renderAudit({
    activeOrder: makeOrder(),
    activeInspection: INSPECTION,
  });
  assert.ok(review.includes('id="pdf-limits"'), "review controls can reference limits");
  const workspaceSource = read("components/AuditWorkspace.tsx");
  assert.ok(
    /aria-describedby=\{dragError \? "pdf-upload-error" : "pdf-limits"\}[\s\S]{0,400}Unggah PDF baru/.test(
      workspaceSource,
    ),
    "mobile upload button describes limits/error",
  );
  assert.ok(
    /handleFileCheck[\s\S]{0,120}setDragError\(null\)/.test(workspaceSource),
    "valid replacement clears prior upload error state before inspecting",
  );
});

test("topbar reset accessible name matches its visible label", () => {
  const html = renderToStaticMarkup(
    createElement(Topbar, {
      activeTab: "queue",
      onTabChange: noop,
      activeJobCount: 2,
      isResetting: false,
      onResetDemo: noop,
    }),
  );
  assert.ok(!/aria-label="Reset Data Demo"/.test(html), "no overriding aria-label");
  assert.ok(/class="press-reset"[^>]*>[\s\S]*?Reset demo/.test(html));
  const busy = renderToStaticMarkup(
    createElement(Topbar, {
      activeTab: "queue",
      onTabChange: noop,
      activeJobCount: 2,
      isResetting: true,
      onResetDemo: noop,
    }),
  );
  assert.ok(busy.includes("Mereset..."));
  assert.ok(!/aria-label="Reset Data Demo"/.test(busy));
});

test("forced-colors active nav has a non-shadow indicator", () => {
  const css = read("app/press.css");
  const block = css.match(/@media \(forced-colors: active\)\s*\{[\s\S]*?\n\}/);
  assert.ok(block, "forced-colors block exists");
  assert.ok(block[0].includes("border-bottom"));
  assert.ok(block[0].includes(".press-bar nav button[aria-current]"));
  assert.ok(!/^\s*box-shadow/.test(block[0].split("\n").slice(1).join("\n")), "indicator is not only box-shadow");
});

test("receipt-only print CSS hides surrounding UI only while mounted", () => {
  const css = read("app/globals.css");
  const printBlock = css.slice(css.indexOf("@media print"));
  assert.ok(
    printBlock.includes(".print-receipt-active > *:not(.print-receipt-only) { display: none !important; }"),
    "print hides all non-receipt siblings when receipt is mounted",
  );
  assert.ok(printBlock.includes(".print-receipt-only"), "receipt itself stays visible");
  const app = read("components/CetakTepatApp.tsx");
  assert.ok(app.includes('printingOrder ? " print-receipt-active" : ""'), "class is conditional on mounted receipt");
  assert.ok(app.includes('className="print-receipt-only hidden font-sans text-xs"'));
  assert.ok(!/\.print-receipt-only\s*\{\s*display:\s*none/.test(css), "receipt hidden on screen only via utility class");
});

test("UX-02: Step 2 h1 order ticket is visible on all viewports and focusable programmatically", () => {
  const html = renderAudit({
    activeOrder: makeOrder(),
    activeInspection: INSPECTION,
  });
  const ticketMatch = html.match(/<div class="press-order-ticket[^"]*"/);
  assert.ok(ticketMatch, "order ticket wrapper exists");
  assert.ok(!ticketMatch[0].includes("hidden lg:flex"), "order ticket must not hide h1 below lg");
  assert.ok(ticketMatch[0].includes("flex"), "order ticket uses flex layout");
  assert.ok(/<h1[^>]*tabindex="-1"/i.test(html), "Step 2 h1 supports programmatic focus");
});

test("UX-05: tablists use roving tabIndex and support arrow key navigation", () => {
  const reviewHtml = renderAudit({
    activeOrder: makeOrder(),
    activeInspection: INSPECTION,
  });
  const mobileTablist = reviewHtml.match(/aria-label="Tampilan pemeriksaan mobile"[\s\S]*?<\/div>/);
  assert.ok(mobileTablist, "mobile Step 2 tablist exists");
  assert.ok(mobileTablist[0].includes('tabindex="0"'), "active tab has tabindex=0");
  assert.ok(mobileTablist[0].includes('tabindex="-1"'), "inactive tabs have tabindex=-1");

  const invHtml = renderToStaticMarkup(
    createElement(InventoryAndLogs, {
      inventory: [
        {
          id: "inv1",
          sku: "KERTAS_A4",
          name: "Kertas HVS A4 80gsm",
          category: "PAPER",
          unit: "lembar",
          stockQty: 500,
          lowStockThreshold: 100,
        },
        {
          id: "inv2",
          sku: "COVER_BIRU",
          name: "Soft Cover Biru",
          category: "COVER",
          unit: "lembar",
          stockQty: 30,
          lowStockThreshold: 10,
        },
      ],
      pricingRules: [],
      orders: [],
      waNotifications: [],
      onRestock: asyncNoop,
      onUpdateThreshold: async () => true,
      onUpdatePrice: async () => true,
      onUpdatePaymentStatus: asyncNoop,
      onPrintReceipt: noop,
      onOpenWa: noop,
      onSelectOrder: noop,
      onOpenAudit: noop,
    }),
  );
  const subTablist = invHtml.match(/aria-label="Sub-halaman stok dan riwayat"[\s\S]*?<\/div>/);
  assert.ok(subTablist, "inventory sub-tablist exists");
  assert.ok(subTablist[0].includes('tabindex="0"'));
  assert.ok(subTablist[0].includes('tabindex="-1"'));

  const auditSrc = read("components/AuditWorkspace.tsx");
  const invSrc = read("components/InventoryAndLogs.tsx");
  for (const src of [auditSrc, invSrc]) {
    assert.ok(src.includes("ArrowRight") && src.includes("ArrowLeft") && src.includes("Home") && src.includes("End"));
  }
});

test("UX-06: ConfirmDialog renders contextual busyLabel instead of hardcoded Mereset...", () => {
  const holdHtml = renderToStaticMarkup(
    createElement(ConfirmDialog, {
      isOpen: true,
      title: "Tahan order?",
      description: "Desc",
      confirmLabel: "Tahan & Siapkan WA",
      busyLabel: "Menahan...",
      isBusy: true,
      onConfirm: noop,
      onClose: noop,
    }),
  );
  assert.ok(holdHtml.includes("Menahan..."));
  assert.ok(!holdHtml.includes("Mereset..."));

  const cancelHtml = renderToStaticMarkup(
    createElement(ConfirmDialog, {
      isOpen: true,
      title: "Batalkan order?",
      description: "Desc",
      confirmLabel: "Batalkan Order",
      busyLabel: "Membatalkan...",
      isBusy: true,
      onConfirm: noop,
      onClose: noop,
    }),
  );
  assert.ok(cancelHtml.includes("Membatalkan..."));
  assert.ok(!cancelHtml.includes("Mereset..."));

  const resetHtml = renderToStaticMarkup(
    createElement(ConfirmDialog, {
      isOpen: true,
      title: "Reset demo?",
      description: "Desc",
      confirmLabel: "Reset Data Demo",
      busyLabel: "Mereset...",
      confirmIcon: "reset",
      isBusy: true,
      onConfirm: noop,
      onClose: noop,
    }),
  );
  assert.ok(resetHtml.includes("Mereset..."));
});

test("UX-07 and UX-09: switch role, unique Min labels, Terapkan button, pending verbs, and WaDrawer live region", () => {
  const reviewHtml = renderAudit({
    activeOrder: makeOrder({ status: "AWAITING_APPROVAL" }),
    activeInspection: {
      ...INSPECTION,
      accidentalColorPages: 2,
      marginRiskPages: [1],
      hasMixedPaperSizes: true,
      paperSizes: ["A4", "F4"],
    },
  });
  assert.ok(reviewHtml.includes('role="switch"'), "HITL toggles expose role=switch");

  const invHtml = renderToStaticMarkup(
    createElement(InventoryAndLogs, {
      inventory: [
        {
          id: "inv1",
          sku: "KERTAS_A4",
          name: "Kertas HVS A4 80gsm",
          category: "PAPER",
          unit: "lembar",
          stockQty: 500,
          lowStockThreshold: 100,
        },
        {
          id: "inv2",
          sku: "COVER_BIRU",
          name: "Soft Cover Biru",
          category: "COVER",
          unit: "lembar",
          stockQty: 30,
          lowStockThreshold: 10,
        },
      ],
      pricingRules: [],
      orders: [],
      waNotifications: [],
      onRestock: asyncNoop,
      onUpdateThreshold: async () => true,
      onUpdatePrice: async () => true,
      onUpdatePaymentStatus: asyncNoop,
      onPrintReceipt: noop,
      onOpenWa: noop,
      onSelectOrder: noop,
      onOpenAudit: noop,
    }),
  );
  const a4Matches = invHtml.match(/aria-label="Batas minimum Kertas HVS A4 80gsm"/g) ?? [];
  const coverMatches = invHtml.match(/aria-label="Batas minimum Soft Cover Biru"/g) ?? [];
  assert.equal(a4Matches.length, 2, "mobile and desktop A4 Min inputs have unique aria-label");
  assert.equal(coverMatches.length, 2, "mobile and desktop Cover Min inputs have unique aria-label");
  assert.ok(!/>\s*OK\s*</.test(invHtml), "desktop stock button uses Terapkan, not OK");
  assert.ok(invHtml.includes("Terapkan"));

  assert.ok(!read("components/QueueBoard.tsx").includes('? "..." :'));
  assert.ok(!read("components/InventoryAndLogs.tsx").includes('? "..." :'));
  const waSrc = read("components/WaDrawer.tsx");
  assert.ok(waSrc.includes('role="status" aria-live="polite" className="sr-only"'));
  assert.ok(waSrc.includes("if (!ok) return;\n    setCopied(true);"));
});

test("Agentic Flow: 4A file-selected reveal, honest 2-phase loading, and dynamic demo badge", () => {
  const empty = renderAudit({});
  assert.ok(empty.includes("Mulai audit PDF pelanggan"));
  assert.ok(!empty.includes("Pengaturan cetak"));
  assert.ok(empty.includes("Yang dilakukan agen"));

  const fileSelected = renderAudit({ activeInspection: INSPECTION });
  assert.ok(fileSelected.includes("PDF pelanggan siap diperiksa"));
  assert.ok(fileSelected.includes("Pengaturan cetak"));
  assert.ok(fileSelected.includes("Jalankan pemeriksaan agen"));
  assert.ok(fileSelected.includes("Pemeriksaan tidak mengubah stok atau antrean."));

  const phase1 = renderAudit({
    isInspecting: true,
    inspectProgress: { done: 16, total: 36 },
  });
  assert.ok(phase1.includes("Memeriksa halaman 16 dari 36"));
  assert.ok(phase1.includes("Memeriksa isi dan ukuran halaman"));
  assert.ok(phase1.includes("Menunggu keputusan kasir"));

  const phase2 = renderAudit({
    activeInspection: INSPECTION,
    isAuditing: true,
  });
  assert.ok(phase2.includes("PDF selesai diperiksa"));
  assert.ok(
    phase2.includes(
      "Agen membaca catatan pelanggan, menghitung tarif, memeriksa stok, mensimulasikan jadwal, dan menilai risiko",
    ),
  );
  assert.ok(phase2.includes("Lihat detail proses agen"));

  const manualStep2 = renderAudit({
    activeOrder: makeOrder({ id: "ord-manual-9", orderCode: "#CT-099", status: "AWAITING_APPROVAL" }),
    activeInspection: INSPECTION,
  });
  assert.ok(manualStep2.includes("Agen selesai memeriksa PDF"));
  assert.ok(!manualStep2.includes("Data demo"), "manual upload must not show Data demo badge");

  const demoStep2 = renderAudit({
    activeOrder: makeOrder({ id: "ord-ct-012", orderCode: "#CT-012", status: "AWAITING_APPROVAL" }),
    activeInspection: INSPECTION,
  });
  assert.ok(demoStep2.includes("Data demo"), "seeded demo order shows Data demo badge in Step 2");

  const scenarioStep2 = renderAudit({
    activeOrder: makeOrder({ id: "ord-live-1", orderCode: "#CT-015", status: "AWAITING_APPROVAL" }),
    activeInspection: INSPECTION,
    activeScenarioId: "skenario-1",
  });
  assert.ok(scenarioStep2.includes("Data demo"), "active demo scenario shows Data demo badge in Step 2");
});

test("Agentic Flow: finding-attached HitlDecisions controls and read-only info cards", () => {
  const html = renderAudit({
    activeOrder: makeOrder({
      status: "AWAITING_APPROVAL",
      isRush: true,
      risks: [
        {
          id: "r-margin",
          severity: "CRITICAL",
          code: "NARROW_LEFT_MARGIN",
          title: "Margin kiri sempit",
          detail: "Halaman 1 margin 9,2 mm.",
        },
        {
          id: "r-eco",
          severity: "WARNING",
          code: "ACCIDENTAL_COLOR_SAVINGS",
          title: "Link biru tipis",
          detail: "2 halaman link biru.",
        },
        {
          id: "r-mixed",
          severity: "WARNING",
          code: "MIXED_PAPER_SIZE",
          title: "Ukuran campur",
          detail: "A4 dan F4.",
        },
        {
          id: "r-rush",
          severity: "CRITICAL",
          code: "RUSH_DEADLINE_CONFLICT",
          title: "Konflik antrean kilat",
          detail: "Menggeser deadline.",
        },
        {
          id: "r-info",
          severity: "INFO",
          code: "FULL_COLOR_PAGES",
          title: "Grafik warna penuh",
          detail: "Halaman 3 dicetak warna.",
        },
      ],
    }),
    activeInspection: {
      ...INSPECTION,
      accidentalColorPages: 2,
      marginRiskPages: [1],
      hasMixedPaperSizes: true,
      paperSizes: ["A4", "F4"],
      pages: [
        {
          pageNumber: 1,
          paperSize: "A4",
          widthMm: 210,
          heightMm: 297,
          colorType: "ACCIDENTAL_COLOR",
          colorRatio: 0.01,
          leftMarginMm: 9.2,
          marginRisk: true,
        },
        {
          pageNumber: 2,
          paperSize: "F4",
          widthMm: 215,
          heightMm: 330,
          colorType: "ACCIDENTAL_COLOR",
          colorRatio: 0.01,
          leftMarginMm: 20,
          marginRisk: false,
        },
      ],
    },
  });

  const infoIdx = html.indexOf("Grafik warna penuh");
  const infoSlice = html.slice(infoIdx, infoIdx + 260);
  assert.ok(infoIdx > -1);
  assert.ok(!infoSlice.includes("<input"), "read-only info card stays non-form");

  assert.ok(html.indexOf("Margin kiri sempit") < html.indexOf('id="hitl-autoscale"'));
  assert.ok(html.indexOf("Link biru tipis") < html.indexOf('id="hitl-convert-eco"'));
  assert.ok(html.indexOf("Ukuran campur") < html.indexOf('id="hitl-split-trays"'));
  assert.ok(html.indexOf("Konflik antrean kilat") < html.indexOf('id="rush-decision-ACCEPT_AND_PREEMPT"'));
  assert.ok(html.includes('id="rush-decision-REJECT_RUSH_TO_REGULAR"'));
  assert.ok(html.includes('id="rush-decision-HOLD_AND_WA"'));
  assert.ok(html.includes("Keputusan kasir"));
});

test("Agentic Flow: honest WA status labels and immediate post-approve PDF download", () => {
  const noPhoneHtml = renderAudit({
    activeOrder: makeOrder({
      status: "APPROVED",
      orderCode: "#CT-015",
      customerPhone: "",
      waNotifications: [
        {
          id: "wa-1",
          orderId: "o1",
          orderCode: "#CT-015",
          recipientName: "Pelanggan",
          recipientPhone: "",
          messageBody: "Halo, tiket siap.",
          webhookStatus: "INVALID_PHONE",
          sentAt: "2027-01-01T02:00:00.000Z",
        },
      ],
    }),
    activeInspection: INSPECTION,
  });
  assert.ok(noPhoneHtml.includes("Tiket #CT-015 berhasil dibuat"));
  assert.ok(noPhoneHtml.includes("Unduh Tiket Kerja PDF"));
  assert.ok(noPhoneHtml.includes("Draft WA siap, tanpa nomor WhatsApp"));
  assert.ok(!noPhoneHtml.includes("https://wa.me/"), "Kirim WA hidden when phone is missing");

  const validPhoneHtml = renderAudit({
    activeOrder: makeOrder({
      status: "APPROVED",
      orderCode: "#CT-016",
      customerPhone: "081234567890",
      waNotifications: [
        {
          id: "wa-2",
          orderId: "o1",
          orderCode: "#CT-016",
          recipientName: "Rina",
          recipientPhone: "081234567890",
          messageBody: "Halo Rina, tiket siap.",
          webhookStatus: "SIMULATED_SENT",
          sentAt: "2027-01-01T02:00:00.000Z",
        },
      ],
    }),
    activeInspection: INSPECTION,
  });
  assert.ok(validPhoneHtml.includes("https://wa.me/6281234567890"));
  assert.ok(validPhoneHtml.includes("Siap dibuka lewat wa.me"));
  assert.ok(validPhoneHtml.includes("Simulasi lokal"));
  assert.ok(validPhoneHtml.includes("Salin pesan"));
  assert.ok(validPhoneHtml.includes("Cetak Struk"));

  const drawerValid = renderToStaticMarkup(
    createElement(WaDrawer, {
      notification: {
        id: "wa-2",
        orderId: "o1",
        orderCode: "#CT-016",
        recipientName: "Rina",
        recipientPhone: "081234567890",
        messageBody: "Halo Rina, tiket siap.",
        webhookStatus: "SIMULATED_SENT",
        sentAt: "2027-01-01T02:00:00.000Z",
      },
      onClose: noop,
    }),
  );
  assert.ok(drawerValid.includes("Siap dibuka lewat wa.me"));
  assert.ok(drawerValid.includes("Simulasi lokal"));
  assert.ok(!drawerValid.includes("Terkirim (Simulasi)"));

  const drawerEmpty = renderToStaticMarkup(
    createElement(WaDrawer, {
      notification: {
        id: "wa-3",
        orderId: "o1",
        orderCode: "#CT-017",
        recipientName: "Tamu",
        recipientPhone: "",
        messageBody: "Draft pesan.",
        webhookStatus: "INVALID_PHONE",
        sentAt: "2027-01-01T02:00:00.000Z",
      },
      onClose: noop,
    }),
  );
  assert.ok(drawerEmpty.includes("Draft WA siap, tanpa nomor WhatsApp"));
});
