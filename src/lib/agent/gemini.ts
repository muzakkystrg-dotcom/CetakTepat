import { GoogleGenAI, Type } from "@google/genai";
import { getRuntimeEnv } from "@/db";
import type { BindingType, CoverColor, QuoteBreakdown, RiskItem } from "../types";
import { formatRupiah } from "./tools";

export interface GeminiNoteHints {
  bindingType?: BindingType;
  coverColor?: CoverColor;
  isRush?: boolean;
  deadlineMinutesFromNow?: number;
  preferEcoBw?: boolean;
}

export interface GeminiAssistResult {
  engineUsed: "gemini" | "deterministic";
  fallbackReason?: string;
  noteHints?: GeminiNoteHints;
  operatorSummary?: string;
}

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const GEMINI_TIMEOUT_MS = 1800;

export function validateGeminiSummaryAmounts(
  summary: string,
  quote: QuoteBreakdown,
): boolean {
  const allowed = new Set([
    quote.standardTotal,
    quote.ecoTotal,
    quote.savingsAmount,
  ]);
  const matches = summary.match(/Rp\s*[\d.]+/gi) ?? [];
  for (const token of matches) {
    const digits = token.replace(/[^\d]/g, "");
    const value = Number.parseInt(digits, 10);
    if (!Number.isFinite(value) || !allowed.has(value)) {
      return false;
    }
  }
  return true;
}

export function stripMarkdown(text: string): string {
  return text
    .replace(/(\d)\s*[–—]\s*(\d)/g, "$1-$2")
    .replace(/[—–]/g, ",")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__|[*_`])/g, "")
    .replace(/\s+,/g, ",")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

async function getGeminiConfig(): Promise<{ apiKey?: string; model: string }> {
  const [rawKey, rawModel] = await Promise.all([
    getRuntimeEnv("GEMINI_API_KEY"),
    getRuntimeEnv("GEMINI_MODEL"),
  ]);
  return {
    apiKey: rawKey?.trim() || undefined,
    model: rawModel?.trim() || DEFAULT_GEMINI_MODEL,
  };
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Gemini timeout setelah ${ms}ms`));
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function parseNoteWithGemini(note: string): Promise<GeminiAssistResult> {
  const { apiKey, model } = await getGeminiConfig();
  if (!apiKey) {
    return { engineUsed: "deterministic" };
  }
  if (!note.trim()) {
    return { engineUsed: "gemini" };
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await withTimeout(
      ai.models.generateContent({
        model,
        contents: `Ekstrak preferensi cetak mahasiswa dari catatan berikut (Bahasa Indonesia): "${note}". Panggil fungsi extract_order_intent dengan nilai yang sesuai hanya jika disebut jelas. JANGAN petakan 'spiral', 'spiral kawat', 'steples', atau 'booklet' ke SOFT_COVER, HARD_COVER, atau LAKBAN; kosongkan bindingType jika jilid di luar keempat opsi itu.`,
        config: {
          temperature: 0,
          tools: [
            {
              functionDeclarations: [
                {
                  name: "extract_order_intent",
                  description:
                    "Ekstrak jenis jilid, warna cover, prioritas kilat, deadline menit, dan preferensi hemat BW dari catatan pelanggan.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      bindingType: {
                        type: Type.STRING,
                        enum: ["NONE", "LAKBAN", "SOFT_COVER", "HARD_COVER"],
                      },
                      coverColor: {
                        type: Type.STRING,
                        enum: ["NONE", "BIRU", "MERAH", "HIJAU", "KUNING"],
                      },
                      isRush: { type: Type.BOOLEAN },
                      deadlineMinutesFromNow: { type: Type.INTEGER },
                      preferEcoBw: { type: Type.BOOLEAN },
                    },
                  },
                },
              ],
            },
          ],
        },
      }),
      GEMINI_TIMEOUT_MS,
    );

    const fnCall = response.functionCalls?.find(
      (call) => call.name === "extract_order_intent",
    );
    const args = (fnCall?.args ?? {}) as Record<string, unknown>;
    const noteHints: GeminiNoteHints = {};

    if (
      args.bindingType === "NONE" ||
      args.bindingType === "LAKBAN" ||
      args.bindingType === "SOFT_COVER" ||
      args.bindingType === "HARD_COVER"
    ) {
      noteHints.bindingType = args.bindingType;
    }
    if (
      args.coverColor === "NONE" ||
      args.coverColor === "BIRU" ||
      args.coverColor === "MERAH" ||
      args.coverColor === "HIJAU" ||
      args.coverColor === "KUNING"
    ) {
      noteHints.coverColor = args.coverColor;
    }
    if (typeof args.isRush === "boolean") {
      noteHints.isRush = args.isRush;
    }
    if (
      typeof args.deadlineMinutesFromNow === "number" &&
      Number.isFinite(args.deadlineMinutesFromNow) &&
      args.deadlineMinutesFromNow >= 5 &&
      args.deadlineMinutesFromNow <= 1440
    ) {
      noteHints.deadlineMinutesFromNow = Math.round(args.deadlineMinutesFromNow);
    }
    if (typeof args.preferEcoBw === "boolean") {
      noteHints.preferEcoBw = args.preferEcoBw;
    }

    return {
      engineUsed: "gemini",
      noteHints,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Kesalahan Gemini API";
    return {
      engineUsed: "deterministic",
      fallbackReason: message,
    };
  }
}

export async function summarizeAuditWithGemini(params: {
  orderCode: string;
  fileName: string;
  pageCount: number;
  risks: RiskItem[];
  quote: QuoteBreakdown;
}): Promise<{ summary?: string; fallbackReason?: string }> {
  const { apiKey, model } = await getGeminiConfig();
  if (!apiKey) return {};

  try {
    const ai = new GoogleGenAI({ apiKey });
    const riskText = params.risks
      .map((r) => `- [${r.severity}] ${r.title}: ${r.detail}`)
      .join("\n");
    const hasSavingsOption =
      params.quote.savingsAmount > 0 && params.quote.accidentalColorCount > 0;
    const priceContext = hasSavingsOption
      ? `Harga standar: ${formatRupiah(params.quote.standardTotal)}, atau ${formatRupiah(params.quote.ecoTotal)} jika ${params.quote.accidentalColorCount} hal. link biru dikonversi ke BW. JANGAN mengasumsikan operator sudah memilih opsi hemat; sebutkan keduanya secara netral sebagai pilihan.`
      : `Total tarif: ${formatRupiah(params.quote.standardTotal)}. Tidak ada halaman link biru; jangan menyebut opsi hemat atau konversi BW.`;
    const response = await withTimeout(
      ai.models.generateContent({
        model,
        contents: `Tulis tepat 1-2 kalimat ringkas berbahasa Indonesia dalam teks biasa (TANPA markdown seperti *, **, _, backtick, atau tanda pisah panjang —). Jangan ubah angka.\nOrder: ${params.orderCode} (${params.fileName}, ${params.pageCount} hal.)\n${priceContext}\nTemuan:\n${riskText}`,
        config: {
          temperature: 0.2,
          maxOutputTokens: 200,
        },
      }),
      GEMINI_TIMEOUT_MS,
    );

    const text = response.text ? stripMarkdown(response.text) : "";
    return text ? { summary: text } : {};
  } catch (err) {
    return {
      fallbackReason: err instanceof Error ? err.message : "Kesalahan Gemini API",
    };
  }
}
