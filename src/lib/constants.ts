import type { BindingType, DemoScenarioMeta } from "./types";

export const MACHINE_SPEEDS = {
  BW_PAGES_PER_MIN: 40,
  COLOR_PAGES_PER_MIN: 8,
} as const;

export const BINDING_DURATION_MINUTES: Record<BindingType, number> = {
  NONE: 0,
  STEPLES: 2,
  LAKBAN: 4,
  SPIRAL: 8,
  SOFT_COVER: 12,
  HARD_COVER: 25,
};

export const DEFAULT_PRICING = {
  BW_A4: 300,
  BW_F4: 350,
  COLOR_A4: 1500,
  COLOR_F4: 1750,
  BINDING_STEPLES: 2000,
  BINDING_LAKBAN: 4000,
  BINDING_SPIRAL: 15000,
  BINDING_SOFT_COVER: 12000,
  BINDING_HARD_COVER: 35000,
  RUSH_FEE: 5000,
} as const;

export const PAPER_DIMENSIONS_MM = {
  A4: { width: 210, height: 297 },
  F4: { width: 215, height: 330 },
  LETTER: { width: 216, height: 279 },
  TOLERANCE_MM: 3,
} as const;

export const MARGIN_THRESHOLD_MM = 15;
export const COLOR_RATIO_THRESHOLDS = {
  ACCIDENTAL_MIN: 0.001, // 0.1%
  FULL_COLOR_MIN: 0.035, // 3.5%
} as const;

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_UPLOAD_PAGES = 150;

export const DEMO_SCENARIOS: DemoScenarioMeta[] = [
  {
    id: "skenario-1",
    title: "Skenario 1: Skripsi Warna Nyempil & Margin Sempit",
    shortTitle: "Skripsi: Link Biru & Margin",
    description:
      "36 hal. A4: 10 hal. berisi hyperlink biru tipis, 2 hal. grafik penuh, dan 6 hal. margin kiri ~9 mm dengan jilid Soft Cover Biru.",
    fileUrl: "/samples/skenario-1-skripsi-margin.pdf",
    fileName: "skenario-1-skripsi-margin.pdf",
    customerName: "Rina Maharani",
    customerPhone: "0812-0000-0111",
    bindingType: "SOFT_COVER",
    coverColor: "BIRU",
    isRush: false,
    deadlineMinutesFromNow: 120,
    customerNote:
      "Tolong print skripsi jilid soft cover biru. Kalau ada halaman link biru saja, konversi ke BW biar hemat ya.",
  },
  {
    id: "skenario-2",
    title: "Skenario 2: Laporan Campur A4 & F4/Folio",
    shortTitle: "Laporan: Campur A4 + F4",
    description:
      "18 hal.: 14 hal. A4 dan 4 hal. lampiran tabel F4 (215×330 mm) saat stok kertas F4 menipis.",
    fileUrl: "/samples/skenario-2-laporan-campur-f4.pdf",
    fileName: "skenario-2-laporan-campur-f4.pdf",
    customerName: "Dimas Pratama",
    customerPhone: "0812-0000-0112",
    bindingType: "LAKBAN",
    coverColor: "NONE",
    isRush: false,
    deadlineMinutesFromNow: 90,
    customerNote:
      "Laporan praktikum jilid lakban hitam. Hati-hati bagian lampiran belakang ada tabel ukuran F4.",
  },
  {
    id: "skenario-3",
    title: "Skenario 3: Konflik Order Kilat Sidang",
    shortTitle: "Kilat: Konflik Antrean",
    description:
      "50 hal. A4 (46 BW, 4 grafik warna) dengan permintaan kilat 35 menit lagi, menggeser antrean #CT-014 melewati deadline.",
    fileUrl: "/samples/skenario-3-rush-sidang.pdf",
    fileName: "skenario-3-rush-sidang.pdf",
    customerName: "Nadia Kusuma",
    customerPhone: "0812-0000-0113",
    bindingType: "HARD_COVER",
    coverColor: "BIRU",
    isRush: true,
    deadlineMinutesFromNow: 35,
    customerNote:
      "Bang tolong kilat, sidang 35 menit lagi! Print 50 halaman jilid hard cover biru.",
  },
];

export const BINDING_LABELS: Record<BindingType, string> = {
  NONE: "Tanpa Jilid",
  STEPLES: "Steples Pinggir",
  LAKBAN: "Jilid Lakban",
  SPIRAL: "Spiral Kawat",
  SOFT_COVER: "Soft Cover",
  HARD_COVER: "Hard Cover",
};

export const PIPELINE_STEPS = [
  { toolName: "parse_customer_note", label: "Analisis catatan pelanggan" },
  { toolName: "inspect_pdf_document", label: "Validasi metrik PDF nyata" },
  { toolName: "calculate_print_quote", label: "Kalkulasi tarif standar & hemat" },
  { toolName: "check_consumable_stock", label: "Cek stok kertas & cover" },
  {
    toolName: "simulate_machine_schedule",
    label: "Simulasi antrean 3 mesin & konflik kilat",
  },
  { toolName: "detect_print_risks", label: "Evaluasi risiko pra-cetak" },
  {
    toolName: "commit_order_and_dispatch",
    label: "Terbitkan tiket mesin, potong stok & WA",
  },
] as const;
