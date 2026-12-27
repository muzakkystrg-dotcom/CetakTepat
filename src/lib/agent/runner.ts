import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { ensureSchema, getDb, runAtomic } from "@/db";
import { computeQueueVersion, getDashboardState, hashQueueState } from "@/db/queries";
import {
  agentTraces,
  inventoryItems,
  machineJobs,
  orderPages,
  orders,
  pricingRules,
  waNotifications,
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
  QueueConflictPayload,
  QuoteBreakdown,
  RiskItem,
  ScheduleSimulation,
  StockCheckItem,
  TracePhase,
  WaNotificationRecord,
} from "../types";
import { DEFAULT_WORKSPACE_ID } from "../workspace";
import { parseNoteWithGemini, stripMarkdown, summarizeAuditWithGemini } from "./gemini";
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
  parseCustomerNote,
  sanitizeHitlDecisions,
  stripThumbnails,
} from "./tools";

export class QueueConflictError extends AgentHttpError {
  payload: QueueConflictPayload;
  constructor(payload: QueueConflictPayload) {
    super(409, payload.error);
    this.payload = payload;
  }
}

export interface AuditAgentInput {
  inspection: PdfInspectionResult;
  customerName: string;
  customerPhone: string;
  bindingType: BindingType;
  coverColor: CoverColor;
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

export async function runAuditAgent(
  input: AuditAgentInput,
  workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<AuditAgentOutput> {
  await ensureSchema();
  const db = await getDb();
  const now = new Date();
  now.setSeconds(0, 0);

  const [existingOrders, existingJobRows, invRows, priceRows] = await Promise.all([
    db.select().from(orders).where(eq(orders.workspaceId, workspaceId)),
    db.select().from(machineJobs).where(eq(machineJobs.workspaceId, workspaceId)),
    db.select().from(inventoryItems).where(eq(inventoryItems.workspaceId, workspaceId)),
    db.select().from(pricingRules).where(eq(pricingRules.workspaceId, workspaceId)),
  ]);

  const auditQueueVersion = hashQueueState(existingJobRows, invRows, priceRows);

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
  const t1 = Date.now();
  const parsed = parseCustomerNote(input.customerNote ?? "", {
    bindingType: input.bindingType,
    coverColor: input.coverColor,
    isRush: input.isRush,
    deadlineMinutesFromNow: defaultDeadlineMinutes,
  });

  const geminiResult = await parseNoteWithGemini(input.customerNote ?? "");
  let engineUsed: "gemini" | "deterministic" = geminiResult.engineUsed;
  let fallbackReason = geminiResult.fallbackReason;

  // Merge Gemini intent only when note hints exist; explicit form inputs stay authoritative for numbers.
  const effectiveBinding =
    input.bindingType !== "NONE"
      ? input.bindingType
      : (geminiResult.noteHints?.bindingType ?? parsed.bindingType);
  const effectiveCover =
    input.coverColor !== "NONE"
      ? input.coverColor
      : (geminiResult.noteHints?.coverColor ?? parsed.coverColor);
  const effectiveRush =
    input.isRush || parsed.isRush || Boolean(geminiResult.noteHints?.isRush);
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
      engineUsed,
      fallbackReason: fallbackReason ?? null,
    },
    Date.now() - t1,
  );

  const t2 = Date.now();
  const safeInspection = stripThumbnails(input.inspection);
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
  );
  const displayedFinal = parsed.preferEcoBw ? quote.ecoTotal : quote.standardTotal;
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
    existingJobs: activeJobs,
    existingOrders: approvedOrders.map((o) => ({
      id: o.id,
      orderCode: o.orderCode,
      customerName: o.customerName,
      deadlineAt: o.deadlineAt,
      status: o.status,
    })),
    now,
    newOrderDeadlineAt: effectiveDeadlineAt,
  });
  const activePlan =
    effectiveRush && schedule.rushPlan ? schedule.rushPlan : schedule.regularPlan;
  const planSummary = activePlan
    .map((p) => `${p.machineType.replace("_STATION", "").replace("_PRINTER", "")} ${p.estimatedMinutes}m`)
    .join(" → ");
  pushTrace(
    "TOOL_CALL",
    PIPELINE_STEPS[4].toolName,
    schedule.hasConflict
      ? `KONFLIK: order kilat menggeser ${schedule.impactedOrders.map((i) => `${i.orderCode} (+${i.delayMinutes}m)`).join(", ")}.`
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
  const orderCode = generateNextOrderCode(existingOrders.map((o) => o.orderCode));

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

  if (engineUsed === "gemini") {
    const summaryRes = await summarizeAuditWithGemini({
      orderCode,
      fileName: safeInspection.fileName,
      pageCount: safeInspection.pageCount,
      risks,
      quote,
    });
    if (summaryRes.summary) {
      hitlSummary = stripMarkdown(summaryRes.summary);
    } else if (summaryRes.fallbackReason) {
      fallbackReason = fallbackReason ?? summaryRes.fallbackReason;
      engineUsed = "deterministic";
    }
  }

  pushTrace(
    "HITL_PAUSE",
    "hitl_approval_gate",
    hitlSummary,
    { status: "AWAITING_APPROVAL", engineUsed, fallbackReason: fallbackReason ?? null },
    0,
  );

  // Persist order, pages, and traces ONLY; inventory, machine_jobs, and WA remain untouched until HITL approve.
  const createdAt = new Date().toISOString();
  await runAtomic(async (tx) => {
    await tx.insert(orders).values({
      id: orderId,
      workspaceId,
      orderCode,
      customerName: input.customerName.trim(),
      customerPhone: input.customerPhone.trim(),
      fileName: safeInspection.fileName,
      pageCount: metrics.pageCount,
      bindingType: effectiveBinding,
      coverColor: effectiveCover,
      isRush: effectiveRush,
      deadlineAt: effectiveDeadlineAt,
      customerNote: (input.customerNote ?? "").trim(),
      status: "AWAITING_APPROVAL",
      quoteStandard: quote.standardTotal,
      quoteFinal: displayedFinal,
      savingsAmount: quote.savingsAmount,
      riskSummaryJson: JSON.stringify(risks),
      hitlDecisionsJson: null,
      auditQueueVersion,
      createdAt,
    });

    if (safeInspection.pages.length > 0) {
      const pageRows = safeInspection.pages.map((p) => ({
        workspaceId,
        orderId,
        pageNumber: p.pageNumber,
        paperSize: p.paperSize,
        widthMm: p.widthMm,
        heightMm: p.heightMm,
        colorType: p.colorType,
        colorRatio: p.colorRatio,
        leftMarginMm: p.leftMarginMm,
        marginRisk: p.marginRisk,
      }));
      // Chunk inserts to stay under Cloudflare D1's 100 bind-parameter limit per statement (10 * 10 = 100).
      for (let i = 0; i < pageRows.length; i += 9) {
        await tx.insert(orderPages).values(pageRows.slice(i, i + 9));
      }
    }

    await tx.insert(agentTraces).values(
      traces.map((t) => ({
        id: `tr-${randomUUID().slice(0, 8)}`,
        workspaceId,
        orderId,
        stepIndex: t.stepIndex,
        phase: t.phase,
        toolName: t.toolName,
        summary: t.summary,
        payloadJson: JSON.stringify(t.payload),
        durationMs: t.durationMs,
        createdAt,
      })),
    );
  });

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
    );
  }

  const effectiveExpected =
    expectedQueueVersion ?? orderRow.auditQueueVersion ?? undefined;

  if (effectiveExpected) {
    const currentQueueVersion = await computeQueueVersion(workspaceId);
    if (currentQueueVersion !== effectiveExpected) {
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
      const sanitized = sanitizeHitlDecisions(decisions, {
        accidentalColorPages: inspection.accidentalColorPages,
        marginRiskPagesCount: inspection.marginRiskPages.length,
        bindingType,
        hasMixedPaperSizes: inspection.hasMixedPaperSizes,
        isRush: orderRow.isRush,
      });
      const effectivePreempt =
        orderRow.isRush && sanitized.rushDecision === "ACCEPT_AND_PREEMPT";

      const quote = calculatePrintQuote(
        inspection,
        priceRows,
        bindingType,
        effectivePreempt,
        sanitized.convertAccidentalColorToBw,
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
        isRush: effectivePreempt,
        convertAccidentalColorToBw: sanitized.convertAccidentalColorToBw,
        existingJobs,
        existingOrders: otherApprovedOrders.map((o) => ({
          id: o.id,
          orderCode: o.orderCode,
          customerName: o.customerName,
          deadlineAt: o.deadlineAt,
          status: o.status,
        })),
        now,
        newOrderDeadlineAt: orderRow.deadlineAt,
      });
      const risks = detectPrintRisks(inspection, bindingType, stockChecks, schedule);
      const state = await getDashboardState(workspaceId);

      throw new QueueConflictError({
        error:
          "Antrean mesin atau stok bahan telah berubah sejak audit dijalankan. Tinjau ulang estimasi selesai dan stok terbaru sebelum menyetujui.",
        code: "QUEUE_VERSION_CONFLICT",
        currentQueueVersion: state.queueVersion,
        expectedQueueVersion: effectiveExpected,
        refreshed: {
          quote,
          stockChecks,
          risks,
          schedule,
          state,
        },
      });
    }
  }

  const result = await commitOrderAndDispatch(orderId, decisions, workspaceId);
  return {
    ...result,
    ticketUrl: `/api/orders/${orderId}/ticket`,
  };
}

export async function holdOrder(
  orderId: string,
  reason?: string,
  decisions?: Partial<HitlDecisions>,
  workspaceId: string = DEFAULT_WORKSPACE_ID,
): Promise<{
  order: OrderWithDetails;
  waNotification: WaNotificationRecord;
  state: DashboardState;
}> {
  await ensureSchema();
  let createdWaId = "";

  await runAtomic(async (tx) => {
    const [orderRow] = await tx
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
      );
    }

    const [traceRows, pageRows, priceRows] = await Promise.all([
      tx
        .select()
        .from(agentTraces)
        .where(and(eq(agentTraces.orderId, orderId), eq(agentTraces.workspaceId, workspaceId))),
      tx
        .select()
        .from(orderPages)
        .where(and(eq(orderPages.orderId, orderId), eq(orderPages.workspaceId, workspaceId))),
      tx.select().from(pricingRules).where(eq(pricingRules.workspaceId, workspaceId)),
    ]);
    const maxStep = traceRows.reduce((acc, t) => Math.max(acc, t.stepIndex), 0);
    const nowIso = new Date().toISOString();

    const holdReason =
      reason?.trim() ||
      decisions?.overrideReason?.trim() ||
      "Menunggu konfirmasi pelanggan terkait penyesuaian cetak / antrean.";

    const sortedPages = [...pageRows].sort((a, b) => a.pageNumber - b.pageNumber);
    const inspection = buildInspectionFromOrderPages(orderRow.fileName, sortedPages);
    const bindingType = orderRow.bindingType as BindingType;
    const storedDecisions = sanitizeHitlDecisions(
      {
        convertAccidentalColorToBw: decisions?.convertAccidentalColorToBw ?? false,
        autoScaleNarrowMargin: decisions?.autoScaleNarrowMargin ?? false,
        splitPaperTrays: decisions?.splitPaperTrays ?? false,
        rushDecision: decisions?.rushDecision ?? "HOLD_AND_WA",
        overrideReason: holdReason,
      },
      {
        accidentalColorPages: inspection.accidentalColorPages,
        marginRiskPagesCount: inspection.marginRiskPages.length,
        bindingType,
        hasMixedPaperSizes: inspection.hasMixedPaperSizes,
        isRush: orderRow.isRush,
      },
    );

    const quote = calculatePrintQuote(
      inspection,
      priceRows,
      bindingType,
      orderRow.isRush,
      storedDecisions.convertAccidentalColorToBw,
    );
    const quoteFinal = storedDecisions.convertAccidentalColorToBw
      ? quote.ecoTotal
      : quote.standardTotal;
    const savingsApplied = storedDecisions.convertAccidentalColorToBw
      ? quote.savingsAmount
      : 0;

    await tx
      .update(orders)
      .set({
        status: "HELD",
        quoteFinal,
        savingsAmount: savingsApplied,
        hitlDecisionsJson: JSON.stringify(storedDecisions),
      })
      .where(and(eq(orders.id, orderId), eq(orders.workspaceId, workspaceId)));

    await tx.insert(agentTraces).values({
      id: `tr-${randomUUID().slice(0, 8)}`,
      workspaceId,
      orderId,
      stepIndex: maxStep + 1,
      phase: "HUMAN_DECISION",
      toolName: "hold_order_and_notify",
      summary: formatHumanDecisionSummary(storedDecisions, {
        isRush: orderRow.isRush,
        isHeld: true,
        reason: holdReason,
      }),
      payloadJson: JSON.stringify({ status: "HELD", reason: holdReason, decisions: storedDecisions }),
      durationMs: 0,
      createdAt: nowIso,
    });

    const messageBody = `Halo ${orderRow.customerName}, pesanan ${orderRow.orderCode} (${orderRow.fileName}, ${orderRow.pageCount} hal.) kami tahan sementara sebelum dicetak untuk konfirmasi: ${holdReason} Mohon balas pesan ini agar bisa segera kami proses. Terima kasih!`;

    createdWaId = `wa-${randomUUID().slice(0, 8)}`;
    await tx.insert(waNotifications).values({
      id: createdWaId,
      workspaceId,
      orderId,
      recipientName: orderRow.customerName,
      recipientPhone: orderRow.customerPhone,
      messageBody,
      webhookStatus: "SIMULATED_SENT",
      sentAt: nowIso,
    });
  });

  const state = await getDashboardState(workspaceId);
  const order = state.orders.find((o) => o.id === orderId);
  const waNotification = state.waNotifications.find((w) => w.id === createdWaId);
  if (!order || !waNotification) {
    throw new AgentHttpError(500, "Gagal memuat status penahanan order.");
  }

  return { order, waNotification, state };
}
