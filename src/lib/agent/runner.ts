import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  ensureSchema,
  executeAtomicBatch,
  getDb,
  type AtomicSqlStatement,
} from "@/db";
import {
  computeQueueVersion,
  ensureWorkspaceSeeded,
  getCurrentRevision,
  getDashboardState,
  hashQueueState,
} from "@/db/queries";
import {
  agentTraces,
  inventoryItems,
  machineJobs,
  orderPages,
  orders,
  pricingRules,
} from "@/db/schema";
import { BINDING_LABELS, PIPELINE_STEPS } from "../constants";
import type {
  BindingType,
  CoverColor,
  DashboardState,
  HitlDecisions,
  InventoryItemRecord,
  MachineJobRecord,
  MachineType,
  OrderWithDetails,
  PdfInspectionResult,
  PrintMode,
  QueueConflictPayload,
  QuoteBreakdown,
  RiskItem,
  ScheduleSimulation,
  StockCheckItem,
  TracePhase,
  WaNotificationRecord,
} from "../types";
import { DEFAULT_WORKSPACE_ID } from "../workspace";
import { normalizeWaMePhone } from "../format";
import { normalizePdfInspection } from "../pdf/inspector";
import {
  parseNoteWithGemini,
  stripMarkdown,
  summarizeAuditWithGemini,
  validateGeminiSummaryAmounts,
} from "./gemini";
import { simulateMachineSchedule } from "./scheduler";
import {
  AgentHttpError,
  buildInspectionFromOrderPages,
  calculatePrintQuote,
  checkConsumableStock,
  commitOrderAndDispatch,
  detectPrintRisks,
  formatHumanDecisionSummary,
  formatRupiah,
  formatWibTime,
  inspectPdfDocumentTool,
  isSqlConstraintError,
  parseCustomerNote,
  sanitizeHitlDecisions,
  stripThumbnails,
} from "./tools";

export class QueueConflictError extends AgentHttpError {
  payload: QueueConflictPayload;
  constructor(payload: QueueConflictPayload) {
    super(409, payload.error, "QUEUE_VERSION_CONFLICT");
    this.payload = payload;
  }
}

export interface AuditAgentInput {
  inspection: PdfInspectionResult;
  customerName: string;
  customerPhone: string;
  bindingType: BindingType;
  coverColor: CoverColor;
  copies?: number;
  printMode?: PrintMode;
  isRush: boolean;
  deadlineMinutesFromNow?: number;
  deadlineAt?: string;
  customerNote?: string;
  scenarioId?: string;
}

export interface AuditAgentOutput {
  order: OrderWithDetails;
  inspection: PdfInspectionResult;
  quote: QuoteBreakdown;
  stockChecks: StockCheckItem[];
  risks: RiskItem[];
  schedule: ScheduleSimulation;
  engineUsed: "gemini" | "deterministic";
  fallbackReason?: string;
  queueVersion: string;
  state: DashboardState;
}

interface PendingTrace {
  stepIndex: number;
  phase: TracePhase;
  toolName: string;
  summary: string;
  payload: unknown;
  durationMs: number;
}

function generateNextOrderCode(existingCodes: string[]): string {
  let maxNum = 14;
  for (const code of existingCodes) {
    const match = code.match(/(\d+)$/);
    if (!match) continue;
    const num = Number.parseInt(match[1], 10);
    if (Number.isFinite(num) && num > maxNum) {
      maxNum = num;
    }
  }
  return `#CT-${String(maxNum + 1).padStart(3, "0")}`;
}

async function buildConflictPayload(params: {
  orderId: string;
  workspaceId: string;
  expectedQueueVersion: string;
  decisions: Partial<HitlDecisions>;
  forHold?: boolean;
}): Promise<QueueConflictPayload> {
  const { orderId, workspaceId, expectedQueueVersion, decisions, forHold = false } = params;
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

  const [pageRows, invRows, priceRows, approvedOrderRows, jobRows] =
    await Promise.all([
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
    ]);

  const sortedPages = [...pageRows].sort((a, b) => a.pageNumber - b.pageNumber);
  const inspection = buildInspectionFromOrderPages(orderRow.fileName, sortedPages);
  const bindingType = orderRow.bindingType as BindingType;
  const coverColor = orderRow.coverColor as CoverColor;
  const copies = Math.max(1, orderRow.copies ?? 1);
  const printMode = (orderRow.printMode as PrintMode) ?? "SINGLE_SIDED";
  const sanitized = sanitizeHitlDecisions(
    forHold
      ? {
          ...decisions,
          rushDecision: orderRow.isRush ? "HOLD_AND_WA" : null,
        }
      : decisions,
    {
      accidentalColorPages: inspection.accidentalColorPages,
      marginRiskPagesCount: inspection.marginRiskPages.length,
      bindingType,
      hasMixedPaperSizes: inspection.hasMixedPaperSizes,
      isRush: orderRow.isRush,
    },
  );
  // SEC-H1: Keep /hold 409 quotes free of rushFee while still simulating orderRow.isRush schedule conflict.
  const effectivePreempt =
    !forHold && orderRow.isRush && sanitized.rushDecision === "ACCEPT_AND_PREEMPT";

  const quote = calculatePrintQuote(
    inspection,
    priceRows,
    bindingType,
    effectivePreempt,
    sanitized.convertAccidentalColorToBw,
    { copies, printMode },
  );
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

  const otherApprovedOrders = approvedOrderRows.filter((o) => o.id !== orderId);
  const otherApprovedIds = new Set(otherApprovedOrders.map((o) => o.id));
  const existingJobs: MachineJobRecord[] = jobRows
    .filter((j) => otherApprovedIds.has(j.orderId))
    .map((j) => ({
      ...j,
      machineType: j.machineType as MachineType,
    }));

  const now = new Date();
  now.setSeconds(0, 0);
  const schedule = simulateMachineSchedule({
    inspection,
    bindingType,
    isRush: orderRow.isRush,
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
  });
  const parsedNoteForConflict = parseCustomerNote(orderRow.customerNote ?? "", {
    bindingType,
    coverColor,
    isRush: orderRow.isRush,
    deadlineMinutesFromNow: 60,
    copies,
    printMode,
  });
  const risks = detectPrintRisks(
    inspection,
    bindingType,
    stockChecks,
    schedule,
    parsedNoteForConflict,
  );
  const state = await getDashboardState(workspaceId);

  return {
    error:
      "Antrean mesin atau stok bahan telah berubah sejak audit dijalankan. Tinjau ulang estimasi selesai dan stok terbaru sebelum menyetujui.",
    code: "QUEUE_VERSION_CONFLICT",
    currentQueueVersion: state.queueVersion,
    expectedQueueVersion,
    refreshed: {
      quote,
      stockChecks,
      risks,
      schedule,
      state,
    },
  };
}

export async function runAuditAgent(
  input: AuditAgentInput,
  workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<AuditAgentOutput> {
  await ensureWorkspaceSeeded(workspaceId);
  const db = await getDb();
  const now = new Date();
  now.setSeconds(0, 0);

  const [existingOrders, existingJobRows, invRows, priceRows, revision] =
    await Promise.all([
      db.select().from(orders).where(eq(orders.workspaceId, workspaceId)),
      db.select().from(machineJobs).where(eq(machineJobs.workspaceId, workspaceId)),
      db.select().from(inventoryItems).where(eq(inventoryItems.workspaceId, workspaceId)),
      db.select().from(pricingRules).where(eq(pricingRules.workspaceId, workspaceId)),
      getCurrentRevision(workspaceId),
    ]);

  const auditQueueVersion = hashQueueState(
    existingJobRows,
    invRows,
    priceRows,
    revision,
  );

  const inventory: InventoryItemRecord[] = invRows.map((i) => ({
    ...i,
    category: i.category as "PAPER" | "COVER",
  }));
  const approvedOrders = existingOrders.filter((o) => o.status === "APPROVED");
  const approvedIds = new Set(approvedOrders.map((o) => o.id));
  const activeJobs: MachineJobRecord[] = existingJobRows
    .filter((j) => approvedIds.has(j.orderId))
    .map((j) => ({
      ...j,
      machineType: j.machineType as MachineType,
    }));

  const hasExplicitDeadline =
    input.deadlineMinutesFromNow !== undefined || input.deadlineAt !== undefined;
  const defaultDeadlineMinutes =
    input.deadlineMinutesFromNow ??
    (input.deadlineAt
      ? Math.max(
          5,
          Math.round((Date.parse(input.deadlineAt) - now.getTime()) / 60_000),
        )
      : 60);

  const traces: PendingTrace[] = [];
  let step = 0;
  const pushTrace = (
    phase: TracePhase,
    toolName: string,
    summary: string,
    payload: unknown,
    durationMs: number,
  ) => {
    step += 1;
    traces.push({
      stepIndex: step,
      phase,
      toolName,
      summary,
      payload,
      durationMs: Math.max(0, Math.round(durationMs)),
    });
  };

  // Follow canonical PIPELINE_STEPS[0..5] order 1-to-1.
  const copies = Math.max(1, Math.min(100, Math.round(input.copies ?? 1)));
  const printMode: PrintMode = input.printMode ?? "SINGLE_SIDED";
  const t1 = Date.now();
  const trimmedNote = (input.customerNote ?? "").trim();
  const parsed = parseCustomerNote(
    trimmedNote,
    {
      bindingType: input.bindingType,
      coverColor: input.coverColor,
      isRush: input.isRush,
      deadlineMinutesFromNow: defaultDeadlineMinutes,
      copies,
      printMode,
    },
    { allowDeadlineFromNote: !hasExplicitDeadline },
  );

  // B-2: Skip Gemini entirely when customerNote is empty so default path runs purely deterministically.
  const geminiResult = trimmedNote
    ? await parseNoteWithGemini(trimmedNote)
    : { engineUsed: "deterministic" as const, noteHints: undefined, fallbackReason: undefined };
  const step1Engine: "gemini" | "deterministic" = geminiResult.engineUsed;
  const step1FallbackReason = geminiResult.fallbackReason ?? null;
  let engineUsed: "gemini" | "deterministic" = step1Engine;
  let fallbackReason = geminiResult.fallbackReason;

  // B-1: Form bindingType and coverColor stay authoritative; note/Gemini extractions are advisory hints only.
  const effectiveBinding: BindingType = input.bindingType;
  let effectiveCover: CoverColor = input.coverColor;
  // H-10: ensure cover bindings resolve a concrete cover SKU for stock check and deduction.
  if (
    (effectiveBinding === "SOFT_COVER" || effectiveBinding === "HARD_COVER") &&
    effectiveCover === "NONE"
  ) {
    effectiveCover = "BIRU";
  }
  const suggestedBinding =
    geminiResult.noteHints?.bindingType ??
    (parsed.bindingType !== input.bindingType ? parsed.bindingType : undefined);
  if (suggestedBinding && suggestedBinding !== effectiveBinding) {
    parsed.suggestedBindingType = suggestedBinding;
    parsed.extractedHints.push(
      `Saran catatan jilid: ${BINDING_LABELS[suggestedBinding]} (form tetap ${BINDING_LABELS[effectiveBinding]})`,
    );
  }
  const suggestedCover =
    geminiResult.noteHints?.coverColor ??
    (parsed.coverColor !== input.coverColor ? parsed.coverColor : undefined);
  if (suggestedCover && suggestedCover !== effectiveCover) {
    parsed.suggestedCoverColor = suggestedCover;
    parsed.extractedHints.push(
      `Saran catatan cover: ${suggestedCover} (form tetap ${effectiveCover})`,
    );
  }
  // SEC-C1: Keep isRush authoritative from form; note/Gemini extractions are advisory only.
  const effectiveRush = input.isRush;
  const noteSuggestedRush =
    Boolean(parsed.isRush && !input.isRush) || Boolean(geminiResult.noteHints?.isRush);
  if (noteSuggestedRush && !effectiveRush) {
    parsed.suggestedIsRush = true;
    parsed.extractedHints.push("Saran catatan prioritas: Kilat (form tetap Reguler)");
  }
  const effectiveDeadlineAt =
    input.deadlineAt ??
    new Date(now.getTime() + parsed.deadlineMinutesFromNow * 60_000).toISOString();

  pushTrace(
    "TOOL_CALL",
    PIPELINE_STEPS[0].toolName,
    parsed.extractedHints.length > 0
      ? `Catatan dianalisis (${engineUsed}): ${parsed.extractedHints.join(" · ")}.`
      : `Tidak ada instruksi khusus tambahan di catatan pelanggan (${engineUsed}).`,
    {
      customerNote: input.customerNote ?? "",
      parsed,
      engineUsed: step1Engine,
      stepEngine: step1Engine,
      fallbackReason: step1FallbackReason,
      stepFallbackReason: step1FallbackReason,
    },
    Date.now() - t1,
  );

  const t2 = Date.now();
  const safeInspection = normalizePdfInspection(stripThumbnails(input.inspection));
  const metrics = inspectPdfDocumentTool(safeInspection);
  pushTrace(
    "TOOL_CALL",
    PIPELINE_STEPS[1].toolName,
    `${metrics.pageCount} hal. [${metrics.paperSizes.join("+")}]: ${metrics.bwPages} BW, ${metrics.accidentalColorPages} link biru, ${metrics.fullColorPages} warna penuh, ${metrics.marginRiskPages.length} margin < 15 mm.`,
    {
      fileName: safeInspection.fileName,
      fileSizeBytes: safeInspection.fileSizeBytes,
      metrics,
    },
    Date.now() - t2 + safeInspection.inspectionMs,
  );

  const t3 = Date.now();
  const quote = calculatePrintQuote(
    safeInspection,
    priceRows,
    effectiveBinding,
    effectiveRush,
    parsed.preferEcoBw,
    { copies, printMode },
  );
  const hasEcoSavings = quote.ecoTotal < quote.standardTotal;
  const useEcoPreview = hasEcoSavings && parsed.preferEcoBw;
  const displayedFinal = useEcoPreview ? quote.ecoTotal : quote.standardTotal;
  const displayedSavings =
    quote.standardTotal === displayedFinal
      ? 0
      : Math.max(0, quote.standardTotal - displayedFinal);
  pushTrace(
    "TOOL_CALL",
    PIPELINE_STEPS[2].toolName,
    quote.savingsAmount > 0
      ? `Standar ${formatRupiah(quote.standardTotal)}, atau ${formatRupiah(quote.ecoTotal)} jika link biru dikonversi ke BW (hemat ${formatRupiah(quote.savingsAmount)}).`
      : `Estimasi total ${formatRupiah(quote.standardTotal)} (${BINDING_LABELS[effectiveBinding]}).`,
    quote,
    Date.now() - t3,
  );

  const t4 = Date.now();
  const stockChecks = checkConsumableStock(
    safeInspection,
    effectiveBinding,
    effectiveCover,
    inventory,
    { copies, printMode },
  );
  const stockOutCount = stockChecks.filter((s) => !s.sufficient).length;
  const stockLowCount = stockChecks.filter((s) => s.sufficient && s.lowStockAfter).length;
  pushTrace(
    "TOOL_CALL",
    PIPELINE_STEPS[3].toolName,
    stockOutCount > 0
      ? `${stockOutCount} bahan habis/kurang.`
      : stockLowCount > 0
        ? `Stok cukup, namun ${stockLowCount} bahan akan menipis.`
        : `Semua stok bahan (${stockChecks.length} item) mencukupi.`,
    { stockChecks },
    Date.now() - t4,
  );

  const t5 = Date.now();
  const schedule = simulateMachineSchedule({
    inspection: safeInspection,
    bindingType: effectiveBinding,
    isRush: effectiveRush,
    convertAccidentalColorToBw: parsed.preferEcoBw,
    copies,
    splitPaperTrays: safeInspection.hasMixedPaperSizes,
    existingJobs: activeJobs,
    existingOrders: approvedOrders.map((o) => ({
      id: o.id,
      orderCode: o.orderCode,
      customerName: o.customerName,
      deadlineAt: o.deadlineAt,
      status: o.status,
      isRush: o.isRush,
      createdAt: o.createdAt,
    })),
    now,
    newOrderDeadlineAt: effectiveDeadlineAt,
  });
  const activePlan =
    effectiveRush && schedule.rushPlan ? schedule.rushPlan : schedule.regularPlan;
  const planSummary = [...activePlan]
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))
    .map((p) => `${p.machineType.replace("_STATION", "").replace("_PRINTER", "")} ${p.estimatedMinutes}m`)
    .join(" -> ");
  pushTrace(
    "TOOL_CALL",
    PIPELINE_STEPS[4].toolName,
    schedule.hasConflict
      ? schedule.impactedOrders.length > 0
        ? `KONFLIK: order kilat menggeser ${schedule.impactedOrders.map((i) => `${i.orderCode} (+${i.delayMinutes}m)`).join(", ")}.`
        : `KONFLIK: deadline target terlalu mepet untuk jadwal kilat (selesai ${formatWibTime(schedule.estimatedFinishRush ?? schedule.estimatedFinishRegular)}).`
      : `Simulasi 3 mesin: ${planSummary}. Selesai ${formatWibTime(effectiveRush && schedule.estimatedFinishRush ? schedule.estimatedFinishRush : schedule.estimatedFinishRegular)}.`,
    schedule,
    Date.now() - t5,
  );

  const t6 = Date.now();
  const risks = detectPrintRisks(
    safeInspection,
    effectiveBinding,
    stockChecks,
    schedule,
    parsed,
  );
  const criticalCount = risks.filter((r) => r.severity === "CRITICAL").length;
  const warningCount = risks.filter((r) => r.severity === "WARNING").length;
  pushTrace(
    "OBSERVATION",
    PIPELINE_STEPS[5].toolName,
    criticalCount === 0 && warningCount === 0
      ? "Tidak ada risiko kritis atau peringatan ditemukan."
      : `Terdeteksi ${criticalCount} risiko kritis dan ${warningCount} peringatan/hemat.`,
    { risks },
    Date.now() - t6,
  );

  const orderId = `ord-${randomUUID().slice(0, 8)}`;
  let candidateCodes = existingOrders.map((o) => o.orderCode);
  let orderCode = generateNextOrderCode(candidateCodes);

  const ecoHint =
    quote.accidentalColorCount > 0 && quote.savingsAmount > 0
      ? ` Estimasi standar ${formatRupiah(quote.standardTotal)}, atau ${formatRupiah(quote.ecoTotal)} jika ${quote.accidentalColorCount} hal. link biru dikonversi ke BW.`
      : "";
  let hitlSummary =
    criticalCount > 0
      ? `Berhenti sebelum cetak (${criticalCount} risiko kritis).${ecoHint} Tinjau opsi di kartu HITL sebelum menyetujui.`
      : warningCount > 0
        ? `Berhenti sebelum cetak (${warningCount} catatan hemat/stok).${ecoHint} Menunggu konfirmasi operator.`
        : `Audit aman (${formatRupiah(quote.standardTotal)}). Menunggu persetujuan operator sebelum menerbitkan tiket mesin.`;

  const tHitl = Date.now();
  let step7Engine: "gemini" | "deterministic" = "deterministic";
  let step7FallbackReason: string | null = null;
  const skippedGeminiAfterStep1Fallback = Boolean(step1FallbackReason);
  // R3-P0-04: Skip second Gemini call if Step 1 already timed out / 429 / 503.
  if (step1Engine === "gemini" && !step1FallbackReason && trimmedNote.length > 0) {
    const summaryRes = await summarizeAuditWithGemini({
      orderCode,
      fileName: safeInspection.fileName,
      pageCount: safeInspection.pageCount,
      risks,
      quote,
    });
    if (summaryRes.summary) {
      const cleaned = stripMarkdown(summaryRes.summary);
      if (validateGeminiSummaryAmounts(cleaned, quote)) {
        hitlSummary = cleaned;
        step7Engine = "gemini";
      } else {
        step7FallbackReason =
          "Nominal Rupiah ringkasan Gemini tidak cocok dengan kalkulasi deterministik";
        fallbackReason = step7FallbackReason;
        engineUsed = "deterministic";
      }
    } else if (summaryRes.fallbackReason) {
      step7FallbackReason = summaryRes.fallbackReason;
      fallbackReason = fallbackReason ?? summaryRes.fallbackReason;
      engineUsed = "deterministic";
    }
  }

  pushTrace(
    "HITL_PAUSE",
    "hitl_approval_gate",
    hitlSummary,
    {
      status: "AWAITING_APPROVAL",
      engineUsed,
      stepEngine: step7Engine,
      fallbackReason: step7FallbackReason ?? fallbackReason ?? null,
      stepFallbackReason: step7FallbackReason,
      skippedGeminiAfterStep1Fallback,
    },
    Date.now() - tHitl,
  );

  // H-2: retry atomic batch insert on concurrent order_code collision.
  const createdAt = new Date().toISOString();
  let inserted = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    const statements: AtomicSqlStatement[] = [
      {
        sql: `INSERT INTO orders (id, workspace_id, order_code, customer_name, customer_phone, file_name, page_count, binding_type, cover_color, copies, print_mode, payment_status, is_rush, deadline_at, customer_note, status, quote_standard, quote_final, savings_amount, risk_summary_json, hitl_decisions_json, audit_queue_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNPAID', ?, ?, ?, 'AWAITING_APPROVAL', ?, ?, ?, ?, NULL, ?, ?)`,
        params: [
          orderId,
          workspaceId,
          orderCode,
          input.customerName.trim(),
          input.customerPhone.trim(),
          safeInspection.fileName,
          metrics.pageCount,
          effectiveBinding,
          effectiveCover,
          copies,
          printMode,
          effectiveRush ? 1 : 0,
          effectiveDeadlineAt,
          (input.customerNote ?? "").trim(),
          quote.standardTotal,
          displayedFinal,
          displayedSavings,
          JSON.stringify(risks),
          auditQueueVersion,
          createdAt,
        ],
      },
    ];

    for (const p of safeInspection.pages) {
      statements.push({
        sql: `INSERT INTO order_pages (workspace_id, order_id, page_number, paper_size, width_mm, height_mm, color_type, color_ratio, left_margin_mm, margin_risk) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          workspaceId,
          orderId,
          p.pageNumber,
          p.paperSize,
          p.widthMm,
          p.heightMm,
          p.colorType,
          p.colorRatio,
          p.leftMarginMm,
          p.marginRisk ? 1 : 0,
        ],
      });
    }

    for (const t of traces) {
      statements.push({
        sql: `INSERT INTO agent_traces (id, workspace_id, order_id, step_index, phase, tool_name, summary, payload_json, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          `tr-${randomUUID().slice(0, 8)}`,
          workspaceId,
          orderId,
          t.stepIndex,
          t.phase,
          t.toolName,
          t.summary,
          JSON.stringify(t.payload),
          t.durationMs,
          createdAt,
        ],
      });
    }

    try {
      await executeAtomicBatch(statements);
      inserted = true;
      break;
    } catch (err) {
      if (isSqlConstraintError(err, "order_code") || isSqlConstraintError(err, "orders_ws_code_idx") || isSqlConstraintError(err, "UNIQUE constraint failed: orders")) {
        const latestCodes = await db
          .select({ orderCode: orders.orderCode })
          .from(orders)
          .where(eq(orders.workspaceId, workspaceId));
        candidateCodes = latestCodes.map((r) => r.orderCode);
        orderCode = generateNextOrderCode(candidateCodes);
        continue;
      }
      throw err;
    }
  }

  if (!inserted) {
    throw new AgentHttpError(409, "Gagal mengalokasikan kode order karena antrean sibuk. Silakan coba lagi.");
  }

  const state = await getDashboardState(workspaceId);
  const order = state.orders.find((o) => o.id === orderId);
  if (!order) {
    throw new AgentHttpError(500, "Gagal menyimpan hasil audit order.");
  }

  return {
    order,
    inspection: safeInspection,
    quote,
    stockChecks,
    risks,
    schedule,
    engineUsed,
    fallbackReason,
    queueVersion: auditQueueVersion,
    state,
  };
}

export async function approveOrder(
  orderId: string,
  decisions: HitlDecisions,
  options?: { workspaceId?: string; expectedQueueVersion?: string },
): Promise<{
  order: OrderWithDetails;
  ticketUrl: string;
  waNotification: WaNotificationRecord;
  state: DashboardState;
}> {
  if (decisions.rushDecision === "HOLD_AND_WA") {
    throw new AgentHttpError(
      400,
      "Gunakan endpoint tahan order (/hold) untuk keputusan HOLD_AND_WA.",
    );
  }

  const workspaceId = options?.workspaceId ?? DEFAULT_WORKSPACE_ID;
  const expectedQueueVersion = options?.expectedQueueVersion;

  await ensureSchema();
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
  if (orderRow.isRush && decisions.rushDecision == null) {
    throw new AgentHttpError(
      400,
      "Pilih keputusan prioritas order kilat sebelum menyetujui.",
    );
  }

  const effectiveExpected =
    expectedQueueVersion ?? orderRow.auditQueueVersion ?? undefined;
  const currentRevision = await getCurrentRevision(workspaceId);

  if (effectiveExpected) {
    const currentQueueVersion = await computeQueueVersion(workspaceId);
    if (currentQueueVersion !== effectiveExpected) {
      throw new QueueConflictError(
        await buildConflictPayload({
          orderId,
          workspaceId,
          expectedQueueVersion: effectiveExpected,
          decisions,
        }),
      );
    }
  }

  try {
    const result = await commitOrderAndDispatch(orderId, decisions, workspaceId, {
      expectedRevision: currentRevision,
    });
    return {
      ...result,
      ticketUrl: `/api/orders/${orderId}/ticket`,
    };
  } catch (err) {
    if (err instanceof AgentHttpError && err.code === "QUEUE_VERSION_CONFLICT") {
      throw new QueueConflictError(
        await buildConflictPayload({
          orderId,
          workspaceId,
          expectedQueueVersion: effectiveExpected ?? `qv-r${currentRevision}`,
          decisions,
        }),
      );
    }
    throw err;
  }
}

export async function holdOrder(
  orderId: string,
  reason?: string,
  decisions?: Partial<HitlDecisions>,
  workspaceId: string = DEFAULT_WORKSPACE_ID,
  options?: { expectedQueueVersion?: string },
): Promise<{
  order: OrderWithDetails;
  waNotification: WaNotificationRecord;
  state: DashboardState;
}> {
  await ensureSchema();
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

  // H-1: Read revision before computeQueueVersion so any concurrent pricing/inventory/approve write triggers 409.
  const currentRev = await getCurrentRevision(workspaceId);
  const effectiveExpected =
    options?.expectedQueueVersion ?? orderRow.auditQueueVersion ?? undefined;
  if (effectiveExpected) {
    const currentQueueVersion = await computeQueueVersion(workspaceId);
    if (currentQueueVersion !== effectiveExpected) {
      throw new QueueConflictError(
        await buildConflictPayload({
          orderId,
          workspaceId,
          expectedQueueVersion: effectiveExpected,
          decisions: decisions ?? {},
          forHold: true,
        }),
      );
    }
  }

  const [traceRows, pageRows, invRows, priceRows, approvedOrderRows, jobRows] =
    await Promise.all([
      db
        .select()
        .from(agentTraces)
        .where(and(eq(agentTraces.orderId, orderId), eq(agentTraces.workspaceId, workspaceId))),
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
    ]);
  const maxStep = traceRows.reduce((acc, t) => Math.max(acc, t.stepIndex), 0);
  const nowDate = new Date();
  nowDate.setSeconds(0, 0);
  const nowIso = nowDate.toISOString();

  const sortedPages = [...pageRows].sort((a, b) => a.pageNumber - b.pageNumber);
  const inspection = buildInspectionFromOrderPages(orderRow.fileName, sortedPages);
  const bindingType = orderRow.bindingType as BindingType;
  const coverColor = orderRow.coverColor as CoverColor;
  const copies = Math.max(1, orderRow.copies ?? 1);
  const printMode = (orderRow.printMode as PrintMode) ?? "SINGLE_SIDED";

  // SEC-H2: Recompute quote, stock, schedule, and risks from live DB state on hold.
  const storedDecisions = sanitizeHitlDecisions(
    {
      convertAccidentalColorToBw: decisions?.convertAccidentalColorToBw ?? false,
      autoScaleNarrowMargin: decisions?.autoScaleNarrowMargin ?? false,
      splitPaperTrays: decisions?.splitPaperTrays ?? false,
      rushDecision: orderRow.isRush ? "HOLD_AND_WA" : null,
      overrideReason: reason?.trim() || decisions?.overrideReason?.trim() || undefined,
    },
    {
      accidentalColorPages: inspection.accidentalColorPages,
      marginRiskPagesCount: inspection.marginRiskPages.length,
      bindingType,
      hasMixedPaperSizes: inspection.hasMixedPaperSizes,
      isRush: orderRow.isRush,
    },
  );

  const liveQuote = calculatePrintQuote(
    inspection,
    priceRows,
    bindingType,
    false,
    storedDecisions.convertAccidentalColorToBw,
    { copies, printMode },
  );
  const hasEcoSavings =
    liveQuote.ecoTotal < liveQuote.standardTotal && inspection.accidentalColorPages > 0;
  if (!hasEcoSavings) {
    storedDecisions.convertAccidentalColorToBw = false;
  }
  const auditedStandard = liveQuote.standardTotal;
  const quoteFinal =
    hasEcoSavings && storedDecisions.convertAccidentalColorToBw
      ? liveQuote.ecoTotal
      : liveQuote.standardTotal;
  const savingsApplied =
    auditedStandard === quoteFinal
      ? 0
      : Math.max(0, auditedStandard - quoteFinal);

  const invRecords: InventoryItemRecord[] = invRows.map((i) => ({
    ...i,
    category: i.category as "PAPER" | "COVER",
  }));
  const liveStockChecks = checkConsumableStock(
    inspection,
    bindingType,
    coverColor,
    invRecords,
    { copies, printMode },
  );
  const otherApprovedOrders = approvedOrderRows.filter((o) => o.id !== orderId);
  const otherApprovedIds = new Set(otherApprovedOrders.map((o) => o.id));
  const liveJobs: MachineJobRecord[] = jobRows
    .filter((j) => otherApprovedIds.has(j.orderId))
    .map((j) => ({ ...j, machineType: j.machineType as MachineType }));
  const liveSchedule = simulateMachineSchedule({
    inspection,
    bindingType,
    isRush: false,
    convertAccidentalColorToBw: storedDecisions.convertAccidentalColorToBw,
    copies,
    splitPaperTrays: storedDecisions.splitPaperTrays,
    existingJobs: liveJobs,
    existingOrders: otherApprovedOrders.map((o) => ({
      id: o.id,
      orderCode: o.orderCode,
      customerName: o.customerName,
      deadlineAt: o.deadlineAt,
      status: o.status,
      isRush: o.isRush,
      createdAt: o.createdAt,
    })),
    now: nowDate,
    newOrderDeadlineAt: orderRow.deadlineAt,
  });
  const parsedNote = parseCustomerNote(orderRow.customerNote ?? "", {
    bindingType,
    coverColor,
    isRush: orderRow.isRush,
    deadlineMinutesFromNow: 60,
    copies,
    printMode,
  });
  const liveRisks = detectPrintRisks(
    inspection,
    bindingType,
    liveStockChecks,
    liveSchedule,
    parsedNote,
  );
  const riskTitles: string[] = [];
  const seenRiskLabels = new Set<string>();
  for (const r of liveRisks) {
    if (r.severity === "OK") continue;
    const label =
      r.code === "STOCK_INSUFFICIENT" || r.code === "STOCK_LOW"
        ? "ketersediaan bahan sedang kami pastikan"
        : r.title;
    if (!seenRiskLabels.has(label)) {
      seenRiskLabels.add(label);
      riskTitles.push(label);
    }
    if (riskTitles.length >= 3) break;
  }
  const hasCustomerNote = (orderRow.customerNote ?? "").trim().length > 0;
  const holdReason =
    reason?.trim() ||
    decisions?.overrideReason?.trim() ||
    (riskTitles.length > 0
      ? "konfirmasi penyesuaian cetak dan estimasi biaya sebelum kami proses."
      : "konfirmasi jadwal dan detail pesanan sebelum kami cetak.");
  storedDecisions.overrideReason = holdReason;

  const rushFeeValue =
    priceRows.find((r) => r.ruleKey === "RUSH_FEE")?.unitPrice ?? 5000;
  const priceLine = orderRow.isRush
    ? `Estimasi Reguler: ${formatRupiah(quoteFinal)} (atau Kilat +${formatRupiah(rushFeeValue)} = ${formatRupiah(quoteFinal + rushFeeValue)} bila disetujui geser antrean).`
    : `Estimasi total: ${formatRupiah(quoteFinal)}.`;
  const riskLine =
    riskTitles.length > 0 ? ` Temuan: ${riskTitles.join("; ")}.` : "";
  const extraParts: string[] = [];
  if (storedDecisions.autoScaleNarrowMargin) {
    extraParts.push("Auto-scale 94% direkomendasikan agar tepi jilid aman.");
  }
  if (hasCustomerNote && (parsedNote.unsupportedDirectives?.length ?? 0) > 0) {
    extraParts.push(
      `Catatan khusus perlu dicek manual: ${parsedNote.unsupportedDirectives!.join(", ")}.`,
    );
  }
  const extraLine = extraParts.length > 0 ? ` ${extraParts.join(" ")}` : "";
  const messageBody = `Halo ${orderRow.customerName}, pesanan ${orderRow.orderCode} (${orderRow.fileName}, ${orderRow.pageCount} hal. x ${copies}) kami tahan sementara sebelum dicetak untuk ${holdReason}${riskLine}${extraLine} ${priceLine} Mohon balas pesan ini agar bisa segera kami proses. Terima kasih!`;
  const createdWaId = `wa-${randomUUID().slice(0, 8)}`;

  const statements: AtomicSqlStatement[] = [
    {
      sql: `INSERT INTO order_decisions (order_id, workspace_id, decision, created_at) VALUES (?, ?, 'HOLD', ?)`,
      params: [orderId, workspaceId, nowIso],
    },
    // H-2: Atomic revision lock ensures concurrent pricing/inventory/approve cannot both succeed with hold.
    {
      sql: `INSERT INTO workspace_revisions (workspace_id, revision, updated_at) VALUES (?, ?, ?)`,
      params: [workspaceId, currentRev + 1, nowIso],
    },
    {
      sql: `UPDATE orders SET status = 'HELD', quote_standard = ?, quote_final = ?, savings_amount = ?, risk_summary_json = ?, hitl_decisions_json = ? WHERE id = ? AND workspace_id = ? AND status = 'AWAITING_APPROVAL'`,
      params: [
        auditedStandard,
        quoteFinal,
        savingsApplied,
        JSON.stringify(liveRisks),
        JSON.stringify(storedDecisions),
        orderId,
        workspaceId,
      ],
    },
    {
      sql: `INSERT INTO agent_traces (id, workspace_id, order_id, step_index, phase, tool_name, summary, payload_json, duration_ms, created_at) VALUES (?, ?, ?, ?, 'HUMAN_DECISION', 'hold_order_and_notify', ?, ?, 0, ?)`,
      params: [
        `tr-${randomUUID().slice(0, 8)}`,
        workspaceId,
        orderId,
        maxStep + 1,
        formatHumanDecisionSummary(storedDecisions, {
          isRush: orderRow.isRush,
          isHeld: true,
          reason: holdReason,
        }),
        JSON.stringify({ status: "HELD", reason: holdReason, decisions: storedDecisions }),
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
  ];

  try {
    await executeAtomicBatch(statements);
  } catch (err) {
    if (isSqlConstraintError(err, "order_decisions")) {
      throw new AgentHttpError(
        409,
        "Order ini sudah diproses oleh keputusan operator sebelumnya.",
        "ORDER_STATE_CONFLICT",
      );
    }
    if (isSqlConstraintError(err, "workspace_revisions")) {
      throw new QueueConflictError(
        await buildConflictPayload({
          orderId,
          workspaceId,
          expectedQueueVersion: effectiveExpected ?? `qv-r${currentRev}`,
          decisions: decisions ?? {},
          forHold: true,
        }),
      );
    }
    throw err;
  }

  const state = await getDashboardState(workspaceId);
  const order = state.orders.find((o) => o.id === orderId);
  const waNotification = state.waNotifications.find((w) => w.id === createdWaId);
  if (!order || !waNotification) {
    throw new AgentHttpError(500, "Gagal memuat status penahanan order.");
  }

  return { order, waNotification, state };
}
