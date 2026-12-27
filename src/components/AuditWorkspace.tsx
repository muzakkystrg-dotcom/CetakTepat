"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BINDING_LABELS,
  DEMO_SCENARIOS,
  MARGIN_THRESHOLD_MM,
  MAX_UPLOAD_BYTES,
  PIPELINE_STEPS,
} from "@/lib/constants";
import {
  bindingLabel,
  computeLiveMachineSplit,
  computeLiveQuote,
  coverColorLabel,
  formatBytes,
  formatDurationMs,
  formatRupiah,
  formatTimeWib,
  orderStatusLabel,
} from "@/lib/format";
import type {
  BindingType,
  CoverColor,
  DemoScenarioMeta,
  HitlDecisions,
  OrderWithDetails,
  PageInspection,
  PdfInspectionResult,
  PricingRuleRecord,
  QuoteBreakdown,
  RiskItem,
  RushDecision,
  ScheduleSimulation,
  StockCheckItem,
  TracePhase,
  WaNotificationRecord,
} from "@/lib/types";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  Download,
  FileText,
  Info,
  Layers,
  Lock,
  MessageSquare,
  PauseCircle,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Ruler,
  ShieldAlert,
  Upload,
} from "./Icons";

export interface AuditFormState {
  customerName: string;
  customerPhone: string;
  bindingType: BindingType;
  coverColor: CoverColor;
  isRush: boolean;
  deadlineMinutesFromNow: number;
  customerNote: string;
  scenarioId?: string;
}

export interface AuditRuntimeMeta {
  quoteStandard?: number;
  refreshedQuote?: QuoteBreakdown;
  stockChecks?: StockCheckItem[];
  schedule?: ScheduleSimulation;
  refreshedRisks?: RiskItem[];
  previousFinishAt?: string;
  engineUsed?: "gemini" | "deterministic";
  fallbackReason?: string;
}

export function extractScheduleFromOrder(
  order: OrderWithDetails | null | undefined,
): Partial<ScheduleSimulation> | null {
  if (!order) return null;
  const trace = order.traces.find((t) => t.toolName === "simulate_machine_schedule");
  if (!trace) return null;
  try {
    const parsed = JSON.parse(trace.payloadJson) as Partial<ScheduleSimulation>;
    if (parsed && (parsed.estimatedFinishRegular || parsed.estimatedFinishRush || Array.isArray(parsed.impactedOrders))) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

interface AuditWorkspaceProps {
  activeOrder: OrderWithDetails | null;
  activeInspection: PdfInspectionResult | null;
  activeMeta: AuditRuntimeMeta | null;
  pricingRules: PricingRuleRecord[];
  engineMode: "gemini" | "deterministic";
  form: AuditFormState;
  onFormChange: (next: AuditFormState) => void;
  decisions: HitlDecisions;
  onDecisionsChange: (next: HitlDecisions) => void;
  isInspecting: boolean;
  inspectProgress: { done: number; total: number } | null;
  isAuditing: boolean;
  isCommitting: boolean;
  activeScenarioId: string | null;
  loadingScenarioId: string | null;
  queueConflictMessage: string | null;
  onRunScenario: (scenario: DemoScenarioMeta) => void;
  onUploadPdf: (file: File) => void;
  onRunAudit: () => void;
  onNewOrder: () => void;
  onApprove: () => void;
  onHold: () => void;
  onOpenPagePreview: (page: PageInspection) => void;
  onOpenWa: (notification: WaNotificationRecord) => void;
  onJumpToQueue: () => void;
  onJumpToInventory: () => void;
}

function getPhaseStyle(phase: TracePhase): { label: string; badgeCls: string; cardCls: string } {
  switch (phase) {
    case "HITL_PAUSE":
      return {
        label: "HITL_PAUSE",
        badgeCls: "bg-[var(--color-accent-border-soft)] text-[var(--color-accent-ink)]",
        cardCls: "border-[var(--color-accent)] bg-[var(--color-accent-soft)]",
      };
    case "HUMAN_DECISION":
      return {
        label: "HUMAN_DECISION",
        badgeCls: "bg-[var(--color-info-badge)] text-[var(--color-info-ink)]",
        cardCls: "border-[var(--color-info-border)] bg-[var(--color-info-soft)]",
      };
    case "ACTION_EXECUTED":
      return {
        label: "ACTION_EXECUTED",
        badgeCls: "bg-[var(--color-success-soft)] text-[var(--color-success-ink)]",
        cardCls: "border-[var(--color-success-border)] bg-[var(--color-success-surface-subtle)]",
      };
    case "TOOL_CALL":
      return {
        label: "TOOL_CALL",
        badgeCls: "bg-[var(--color-muted)] text-[var(--color-primary)]",
        cardCls: "border-[var(--color-border)] bg-white",
      };
    case "OBSERVATION":
      return {
        label: "OBSERVATION",
        badgeCls: "bg-[var(--color-surface-subtle)] text-[var(--color-secondary)]",
        cardCls: "border-[var(--color-border)] bg-white",
      };
    case "THOUGHT":
    default:
      return {
        label: "THOUGHT",
        badgeCls: "bg-[var(--color-muted)] text-[var(--color-secondary)]",
        cardCls: "border-[var(--color-border)] bg-white",
      };
  }
}

function getRiskRowStyle(severity: RiskItem["severity"]) {
  switch (severity) {
    case "CRITICAL":
      return {
        container:
          "border-[var(--color-destructive-border)] bg-[var(--color-destructive-soft)] text-[var(--color-destructive-ink-strong)]",
        Icon: ShieldAlert,
        badge: "bg-[var(--color-destructive)] text-white",
        label: "Kritis",
      };
    case "WARNING":
      return {
        container:
          "border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]",
        Icon: AlertTriangle,
        badge: "bg-[var(--color-accent)] text-white",
        label: "Peringatan",
      };
    case "INFO":
      return {
        container:
          "border-[var(--color-border)] bg-[var(--color-background)] text-[var(--color-secondary)]",
        Icon: Info,
        badge: "bg-[var(--color-primary)] text-white",
        label: "Info",
      };
    case "OK":
    default:
      return {
        container:
          "border-[var(--color-success-border)] bg-[var(--color-success-soft)] text-[var(--color-success-ink-strong)]",
        Icon: CheckCircle2,
        badge: "bg-[var(--color-success)] text-white",
        label: "Aman",
      };
  }
}

function getPageBadge(page: PageInspection, bindingEnabled: boolean) {
  if (page.marginRisk && bindingEnabled) {
    return {
      label: `Margin ${page.leftMarginMm.toFixed(1)}mm`,
      cls: "bg-[var(--color-destructive-soft)] text-[var(--color-destructive-ink)]",
    };
  }
  if (page.paperSize === "F4") {
    return {
      label: "F4/Folio",
      cls: "bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]",
    };
  }
  if (page.colorType === "FULL_COLOR") {
    return {
      label: "Warna Penuh",
      cls: "bg-[var(--color-info-badge)] text-[var(--color-info-ink)]",
    };
  }
  if (page.colorType === "ACCIDENTAL_COLOR") {
    return {
      label: "Link Biru",
      cls: "bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]",
    };
  }
  return {
    label: "BW Aman",
    cls: "bg-[var(--color-success-soft)] text-[var(--color-success-ink)]",
  };
}

function orderToFallbackInspection(order: OrderWithDetails): PdfInspectionResult {
  const paperSizes = Array.from(new Set(order.pages.map((p) => p.paperSize)));
  return {
    fileName: order.fileName,
    fileSizeBytes: 0,
    pageCount: order.pageCount,
    paperSizes: paperSizes.length > 0 ? paperSizes : ["A4"],
    hasMixedPaperSizes: paperSizes.length > 1,
    bwPages: order.pages.filter((p) => p.colorType === "BW").length,
    accidentalColorPages: order.pages.filter((p) => p.colorType === "ACCIDENTAL_COLOR").length,
    fullColorPages: order.pages.filter((p) => p.colorType === "FULL_COLOR").length,
    marginRiskPages: order.pages.filter((p) => p.marginRisk).map((p) => p.pageNumber),
    pages: order.pages.map((p) => ({
      pageNumber: p.pageNumber,
      paperSize: p.paperSize,
      widthMm: p.widthMm,
      heightMm: p.heightMm,
      colorType: p.colorType,
      colorRatio: p.colorRatio,
      leftMarginMm: p.leftMarginMm,
      marginRisk: p.marginRisk,
    })),
    inspectionMs: 0,
  };
}

export function AuditWorkspace({
  activeOrder,
  activeInspection,
  activeMeta,
  pricingRules,
  engineMode,
  form,
  onFormChange,
  decisions,
  onDecisionsChange,
  isInspecting,
  inspectProgress,
  isAuditing,
  isCommitting,
  activeScenarioId,
  loadingScenarioId,
  queueConflictMessage,
  onRunScenario,
  onUploadPdf,
  onRunAudit,
  onNewOrder,
  onApprove,
  onHold,
  onOpenPagePreview,
  onOpenWa,
  onJumpToQueue,
  onJumpToInventory,
}: AuditWorkspaceProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [pageFilter, setPageFilter] = useState<"flagged" | "all">("flagged");
  const [showAllLimit, setShowAllLimit] = useState(12);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [dragError, setDragError] = useState<string | null>(null);
  const [deadlineDraft, setDeadlineDraft] = useState(String(form.deadlineMinutesFromNow));
  const [deadlineHint, setDeadlineHint] = useState<string | null>(null);

  useEffect(() => {
    setDeadlineDraft(String(form.deadlineMinutesFromNow));
  }, [form.deadlineMinutesFromNow]);

  useEffect(() => {
    setDeadlineHint(null);
  }, [activeOrder?.id, activeScenarioId]);

  const displayInspection = useMemo(() => {
    if (
      activeOrder &&
      activeInspection &&
      activeInspection.fileName === activeOrder.fileName &&
      activeInspection.pageCount === activeOrder.pageCount
    ) {
      return activeInspection;
    }
    if (activeOrder) return orderToFallbackInspection(activeOrder);
    return activeInspection;
  }, [activeOrder, activeInspection]);

  const effectiveBinding = activeOrder ? activeOrder.bindingType : form.bindingType;
  const effectiveIsRush = activeOrder ? activeOrder.isRush : form.isRush;
  const bindingEnabled = effectiveBinding !== "NONE";
  const isLocked = activeOrder !== null && activeOrder.status !== "AWAITING_APPROVAL";
  const effectiveDecisions: HitlDecisions =
    isLocked && activeOrder?.hitlDecisions
      ? activeOrder.hitlDecisions
      : isLocked
        ? {
            ...decisions,
            convertAccidentalColorToBw: (activeOrder?.savingsAmount ?? 0) > 0,
          }
        : decisions;

  const liveQuote = useMemo(() => {
    if (!displayInspection) return null;
    const rushApplied =
      effectiveIsRush && effectiveDecisions.rushDecision !== "REJECT_RUSH_TO_REGULAR";
    return computeLiveQuote(
      displayInspection,
      pricingRules,
      effectiveBinding,
      rushApplied,
      effectiveDecisions.convertAccidentalColorToBw,
    );
  }, [
    displayInspection,
    pricingRules,
    effectiveBinding,
    effectiveIsRush,
    effectiveDecisions.convertAccidentalColorToBw,
    effectiveDecisions.rushDecision,
  ]);

  const liveSplit = useMemo(() => {
    if (!displayInspection) return null;
    return computeLiveMachineSplit(
      displayInspection,
      effectiveBinding,
      effectiveDecisions.convertAccidentalColorToBw,
    );
  }, [displayInspection, effectiveBinding, effectiveDecisions.convertAccidentalColorToBw]);

  const displayStandardTotal = useMemo(() => {
    if (isLocked && activeOrder) return activeOrder.quoteStandard;
    if (liveQuote) return liveQuote.standardTotal;
    if (activeMeta?.refreshedQuote) return activeMeta.refreshedQuote.standardTotal;
    return activeOrder ? activeOrder.quoteStandard : 0;
  }, [isLocked, activeOrder, liveQuote, activeMeta?.refreshedQuote]);

  const displayFinalTotal = useMemo(() => {
    if (isLocked && activeOrder) return activeOrder.quoteFinal;
    if (liveQuote) {
      return effectiveDecisions.convertAccidentalColorToBw
        ? liveQuote.ecoTotal
        : liveQuote.standardTotal;
    }
    if (activeMeta?.refreshedQuote) {
      return effectiveDecisions.convertAccidentalColorToBw
        ? activeMeta.refreshedQuote.ecoTotal
        : activeMeta.refreshedQuote.standardTotal;
    }
    return activeOrder?.quoteFinal ?? 0;
  }, [
    isLocked,
    activeOrder,
    liveQuote,
    activeMeta?.refreshedQuote,
    effectiveDecisions.convertAccidentalColorToBw,
  ]);

  const displaySavings = Math.max(0, displayStandardTotal - displayFinalTotal);

  const displayRisks = activeMeta?.refreshedRisks ?? activeOrder?.risks ?? [];

  const effectiveSchedule = useMemo(() => {
    if (activeMeta?.schedule) return activeMeta.schedule;
    return extractScheduleFromOrder(activeOrder);
  }, [activeMeta?.schedule, activeOrder]);

  const currentEtaIso = useMemo(() => {
    if (!activeOrder) return null;
    if (activeOrder.status === "APPROVED" && activeOrder.machineJobs.length > 0) {
      const maxEndMs = activeOrder.machineJobs.reduce((acc, j) => {
        const ms = new Date(j.endAt).getTime();
        return Number.isFinite(ms) && ms > acc ? ms : acc;
      }, 0);
      return maxEndMs > 0 ? new Date(maxEndMs).toISOString() : null;
    }
    const rushAccepted =
      effectiveIsRush && effectiveDecisions.rushDecision === "ACCEPT_AND_PREEMPT";
    if (rushAccepted && effectiveSchedule?.estimatedFinishRush) {
      return effectiveSchedule.estimatedFinishRush;
    }
    return effectiveSchedule?.estimatedFinishRegular ?? null;
  }, [activeOrder, effectiveIsRush, effectiveDecisions.rushDecision, effectiveSchedule]);

  const previousEtaIso = activeMeta?.previousFinishAt ?? null;
  const hasEtaShift = Boolean(
    previousEtaIso &&
      currentEtaIso &&
      formatTimeWib(previousEtaIso) !== formatTimeWib(currentEtaIso),
  );
  const etaDeltaMinutes =
    previousEtaIso && currentEtaIso
      ? Math.round(
          (new Date(currentEtaIso).getTime() - new Date(previousEtaIso).getTime()) /
            60_000,
        )
      : 0;

  const hasMarginRisk = (displayInspection?.marginRiskPages.length ?? 0) > 0 && bindingEnabled;
  const hasAccidentalColor = (displayInspection?.accidentalColorPages ?? 0) > 0;
  const hasMixedPaper = displayInspection?.hasMixedPaperSizes ?? false;
  const hasShortStock = Boolean(
    displayRisks.some((r) => r.code === "STOCK_INSUFFICIENT"),
  );
  const needsShortStockBlock =
    hasShortStock && activeOrder?.status === "AWAITING_APPROVAL";
  const rushConflict = Boolean(
    effectiveSchedule?.hasConflict ||
      displayRisks.some((r) => r.code === "RUSH_DEADLINE_CONFLICT"),
  );
  const showRushPanel = Boolean(activeOrder?.isRush || rushConflict);

  const potentialEcoSavings = liveQuote?.savingsAmount ?? 0;

  const riskCounts = useMemo(() => {
    return {
      critical: displayRisks.filter((r) => r.severity === "CRITICAL").length,
      warning: displayRisks.filter((r) => r.severity === "WARNING").length,
      ok: displayRisks.filter((r) => r.severity === "OK").length,
    };
  }, [displayRisks]);

  const previewPages = useMemo(() => {
    if (!displayInspection) return [];
    const pages = displayInspection.pages;
    if (pageFilter === "all") {
      return pages.slice(0, showAllLimit);
    }

    const picked: PageInspection[] = [];
    const seen = new Set<number>();
    const pushUnique = (p: PageInspection | undefined) => {
      if (!p || seen.has(p.pageNumber) || picked.length >= 6) return;
      seen.add(p.pageNumber);
      picked.push(p);
    };

    const marginPages = pages.filter((p) => p.marginRisk && bindingEnabled);
    const f4Pages = pages.filter((p) => p.paperSize === "F4");
    const fullColorPages = pages.filter((p) => p.colorType === "FULL_COLOR");
    const accidentalPages = pages.filter((p) => p.colorType === "ACCIDENTAL_COLOR");
    const bwSafePages = pages.filter(
      (p) => p.colorType === "BW" && !(p.marginRisk && bindingEnabled) && p.paperSize !== "F4",
    );

    pushUnique(marginPages[0]);
    pushUnique(f4Pages[0]);
    pushUnique(fullColorPages[0]);
    pushUnique(accidentalPages[0]);
    pushUnique(marginPages[1]);
    pushUnique(f4Pages[1]);
    pushUnique(fullColorPages[1]);
    pushUnique(accidentalPages[1]);
    pushUnique(bwSafePages[0]);
    for (const p of pages) {
      if (picked.length >= 6) break;
      pushUnique(p);
    }
    return picked.sort((a, b) => a.pageNumber - b.pageNumber);
  }, [displayInspection, pageFilter, showAllLimit, bindingEnabled]);

  const handleFileCheck = (file: File | null | undefined) => {
    setDragError(null);
    if (!file) return;
    const isPdf =
      file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!isPdf) {
      setDragError("Hanya file PDF yang didukung. Ubah dokumen ke .pdf lalu unggah ulang.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setDragError("Ukuran PDF melebihi 25 MB. Kompres file terlebih dahulu lalu unggah ulang.");
      return;
    }
    onUploadPdf(file);
  };

  const toggleTrace = (id: string) => {
    setExpandedTraces((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const showCoverColor =
    form.bindingType === "SOFT_COVER" || form.bindingType === "HARD_COVER";

  const latestWa = activeOrder?.waNotifications[0] ?? null;
  const traces = activeOrder?.traces ?? [];
  const isBusyLoading = isInspecting || isAuditing || loadingScenarioId !== null;
  const isAwaitingDecision = activeOrder?.status === "AWAITING_APPROVAL";

  const traceEngineLabel =
    activeMeta?.engineUsed === "gemini"
      ? "Det + Gemini"
      : activeMeta?.fallbackReason
        ? "Gemini → Fallback"
        : engineMode === "gemini"
          ? "Det + Gemini"
          : "Deterministik";

  const currentFileName = displayInspection?.fileName ?? activeOrder?.fileName ?? "";

  return (
    <div className="mx-auto max-w-[1440px] p-3 sm:p-4 lg:p-5">
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[310px_minmax(0,1fr)] xl:grid-cols-[310px_minmax(0,1fr)_330px]">
        {/* PANEL 1: INPUT & SKENARIO */}
        <section className="space-y-3.5 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] p-3.5">
          <div>
            <h2 className="text-[13px] font-bold text-[var(--color-foreground)]">
              1. Input &amp; skenario demo
            </h2>
            <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">
              Klik skenario untuk memindai PDF sampel nyata secara otomatis.
            </p>
          </div>

          <div className="space-y-2">
            {DEMO_SCENARIOS.map((scenario, idx) => {
              const isSelected = activeScenarioId === scenario.id;
              const isLoadingThis = loadingScenarioId === scenario.id;
              const badgeColor =
                idx === 0
                  ? "text-[var(--color-accent-ink)] bg-[var(--color-accent-soft)]"
                  : idx === 1
                    ? "text-[var(--color-primary)] bg-[var(--color-muted)]"
                    : "text-[var(--color-destructive-ink)] bg-[var(--color-destructive-soft)]";
              return (
                <button
                  key={scenario.id}
                  type="button"
                  disabled={isBusyLoading}
                  onClick={() => onRunScenario(scenario)}
                  className={`min-h-[44px] w-full rounded-[var(--radius-md)] border p-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-65 ${
                    isSelected
                      ? "border-[var(--color-primary)] bg-[var(--color-surface-subtle)]"
                      : "border-[var(--color-border)] bg-white hover:bg-[var(--color-background)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 mono text-[10px] font-bold ${badgeColor}`}
                    >
                      {isLoadingThis ? (
                        <RefreshCw aria-hidden="true" className="h-2.5 w-2.5 animate-spin" />
                      ) : idx === 2 ? (
                        <Clock aria-hidden="true" className="h-2.5 w-2.5" />
                      ) : (
                        <FileText aria-hidden="true" className="h-2.5 w-2.5" />
                      )}
                      {isLoadingThis ? "Memuat PDF..." : `Skenario ${idx + 1}`}
                    </span>
                    <span className="mono text-[10px] text-[var(--color-muted-foreground)]">
                      {scenario.isRush ? "Kilat" : "Reguler"}
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs font-semibold text-[var(--color-foreground)]">
                    {scenario.shortTitle}
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[var(--color-muted-foreground)]">
                    {scenario.description}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-[var(--color-muted-foreground)]">
            <span className="h-px flex-1 bg-[var(--color-border)]" />
            <span>atau unggah PDF sendiri</span>
            <span className="h-px flex-1 bg-[var(--color-border)]" />
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleFileCheck(e.dataTransfer.files?.[0]);
            }}
            className={`rounded-[var(--radius-md)] border border-dashed p-3 text-center transition-colors ${
              isDragging
                ? "border-[var(--color-primary)] bg-[var(--color-muted)]"
                : "border-[var(--color-border)] bg-[var(--color-background)]"
            }`}
          >
            <input
              id="pdf-upload-input"
              name="pdfFile"
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              aria-label="Pilih file PDF"
              aria-describedby={dragError ? "pdf-upload-error" : undefined}
              className="hidden"
              onChange={(e) => {
                handleFileCheck(e.target.files?.[0]);
                e.currentTarget.value = "";
              }}
            />
            <Upload aria-hidden="true" className="mx-auto h-5 w-5 text-[var(--color-primary)]" />
            <p className="mt-1 text-xs font-medium text-[var(--color-foreground)]">
              Tarik PDF ke sini atau{" "}
              <button
                type="button"
                disabled={isBusyLoading}
                aria-describedby={dragError ? "pdf-upload-error" : undefined}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[44px] items-center font-semibold text-[var(--color-primary)] underline underline-offset-2 hover:text-[var(--color-primary-hover)] disabled:opacity-50 sm:min-h-0"
              >
                pilih file
              </button>
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--color-muted-foreground)]">
              Maks. 25 MB · 150 halaman · Inspeksi lokal
            </p>
            {dragError && (
              <p
                id="pdf-upload-error"
                role="alert"
                className="mt-1.5 text-[11px] font-semibold text-[var(--color-destructive-ink)]"
              >
                {dragError}
              </p>
            )}
          </div>

          {isInspecting && (
            <div className="rounded-[var(--radius-md)] border border-[var(--color-primary)] bg-[var(--color-muted)] p-2.5 text-xs">
              <div className="flex items-center justify-between font-semibold text-[var(--color-primary)]">
                <span>Memindai PDF nyata...</span>
                {inspectProgress && (
                  <span className="mono">
                    {inspectProgress.done}/{inspectProgress.total}
                  </span>
                )}
              </div>
              {inspectProgress && inspectProgress.total > 0 && (
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white">
                  <div
                    className="h-full bg-[var(--color-primary)] transition-all duration-150"
                    style={{
                      width: `${Math.min(100, Math.round((inspectProgress.done / inspectProgress.total) * 100))}%`,
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {activeInspection && !isInspecting && (
            <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] p-2.5 text-[11px]">
              <div
                title={activeInspection.fileName}
                className="flex items-center gap-1.5 font-semibold text-[var(--color-foreground)]"
              >
                <FileText aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--color-primary)]" />
                <span className="truncate">{activeInspection.fileName}</span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 mono text-[var(--color-muted-foreground)]">
                <span>{activeInspection.pageCount} hal</span>
                <span>·</span>
                <span>{activeInspection.paperSizes.join("+")}</span>
                {activeInspection.fileSizeBytes > 0 && (
                  <>
                    <span>·</span>
                    <span>{formatBytes(activeInspection.fileSizeBytes)}</span>
                  </>
                )}
                <span>·</span>
                <span>{formatDurationMs(activeInspection.inspectionMs)}</span>
              </div>
            </div>
          )}

          <div className="space-y-2.5 border-t border-[var(--color-border)] pt-3">
            <div className="grid grid-cols-1 gap-2">
              <label htmlFor="customer-name" className="block">
                <span className="text-[11px] font-semibold text-[var(--color-secondary)]">
                  Nama pelanggan (sintetis, opsional)
                </span>
                <input
                  id="customer-name"
                  name="customerName"
                  type="text"
                  autoComplete="name"
                  value={form.customerName}
                  onChange={(e) => onFormChange({ ...form, customerName: e.target.value })}
                  placeholder="Nama pelanggan"
                  className="mt-1 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-2.5 py-1.5 text-base text-[var(--color-foreground)] sm:min-h-[34px] sm:text-xs"
                />
              </label>

              <label htmlFor="customer-phone" className="block">
                <span className="text-[11px] font-semibold text-[var(--color-secondary)]">
                  No. WA (sintetis, opsional)
                </span>
                <input
                  id="customer-phone"
                  name="customerPhone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={form.customerPhone}
                  onChange={(e) => onFormChange({ ...form, customerPhone: e.target.value })}
                  placeholder="08xx-xxxx-xxxx"
                  className="mt-1 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-2.5 py-1.5 mono text-base text-[var(--color-foreground)] sm:min-h-[34px] sm:text-xs"
                />
              </label>
            </div>

            <div className={`grid gap-2 ${showCoverColor ? "grid-cols-2" : "grid-cols-1"}`}>
              <label htmlFor="binding-type" className="block">
                <span className="text-[11px] font-semibold text-[var(--color-secondary)]">
                  Layanan jilid
                </span>
                <select
                  id="binding-type"
                  name="bindingType"
                  value={form.bindingType}
                  onChange={(e) => {
                    const nextBinding = e.target.value as BindingType;
                    const needsCover =
                      nextBinding === "SOFT_COVER" || nextBinding === "HARD_COVER";
                    onFormChange({
                      ...form,
                      bindingType: nextBinding,
                      coverColor: needsCover
                        ? form.coverColor === "NONE"
                          ? "BIRU"
                          : form.coverColor
                        : "NONE",
                    });
                  }}
                  className="mt-1 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-2 py-1.5 text-base text-[var(--color-foreground)] sm:min-h-[34px] sm:text-xs"
                >
                  {(Object.keys(BINDING_LABELS) as BindingType[]).map((key) => (
                    <option key={key} value={key}>
                      {BINDING_LABELS[key]}
                    </option>
                  ))}
                </select>
              </label>

              {showCoverColor && (
                <label htmlFor="cover-color" className="block">
                  <span className="text-[11px] font-semibold text-[var(--color-secondary)]">
                    Warna cover
                  </span>
                  <select
                    id="cover-color"
                    name="coverColor"
                    value={form.coverColor}
                    onChange={(e) =>
                      onFormChange({ ...form, coverColor: e.target.value as CoverColor })
                    }
                    className="mt-1 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-2 py-1.5 text-base text-[var(--color-foreground)] sm:min-h-[34px] sm:text-xs"
                  >
                    <option value="BIRU">Biru</option>
                    <option value="MERAH">Merah</option>
                    <option value="HIJAU">Hijau</option>
                    <option value="KUNING">Kuning</option>
                  </select>
                </label>
              )}
            </div>

            <div className="grid grid-cols-[1fr_98px] items-start gap-2">
              <div>
                <span className="text-[11px] font-semibold text-[var(--color-secondary)]">
                  Prioritas
                </span>
                <div className="mt-1 grid grid-cols-2 gap-1 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] p-0.5 text-xs">
                  <label
                    htmlFor="priority-regular"
                    className={`flex min-h-[44px] cursor-pointer items-center justify-center gap-1 rounded-[var(--radius-sm)] py-1 font-medium focus-within:outline focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--color-primary)] sm:min-h-[30px] ${
                      !form.isRush
                        ? "border border-[var(--color-border)] bg-white font-semibold text-[var(--color-primary)]"
                        : "text-[var(--color-muted-foreground)]"
                    }`}
                  >
                    <input
                      id="priority-regular"
                      type="radio"
                      name="priority"
                      value="regular"
                      className="sr-only"
                      checked={!form.isRush}
                      onChange={() => onFormChange({ ...form, isRush: false })}
                    />
                    Reguler
                  </label>
                  <label
                    htmlFor="priority-rush"
                    className={`flex min-h-[44px] cursor-pointer items-center justify-center gap-1 rounded-[var(--radius-sm)] py-1 font-medium focus-within:outline focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--color-primary)] sm:min-h-[30px] ${
                      form.isRush
                        ? "border border-[var(--color-destructive-border)] bg-[var(--color-destructive-soft)] font-semibold text-[var(--color-destructive-ink)]"
                        : "text-[var(--color-muted-foreground)]"
                    }`}
                  >
                    <input
                      id="priority-rush"
                      type="radio"
                      name="priority"
                      value="rush"
                      className="sr-only"
                      checked={form.isRush}
                      onChange={() => onFormChange({ ...form, isRush: true })}
                    />
                    Kilat
                  </label>
                </div>
              </div>

              <label htmlFor="deadline-minutes" className="block">
                <span className="text-[11px] font-semibold text-[var(--color-secondary)]">
                  Ambil (mnt)
                </span>
                <input
                  id="deadline-minutes"
                  name="deadlineMinutesFromNow"
                  type="number"
                  inputMode="numeric"
                  min={15}
                  max={720}
                  step={5}
                  aria-describedby="deadline-hint"
                  value={deadlineDraft}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setDeadlineDraft(raw);
                    setDeadlineHint(null);
                    const parsed = Number(raw);
                    if (raw !== "" && Number.isFinite(parsed) && parsed >= 15 && parsed <= 720) {
                      onFormChange({
                        ...form,
                        deadlineMinutesFromNow: Math.round(parsed),
                      });
                    }
                  }}
                  onBlur={() => {
                    const trimmed = deadlineDraft.trim();
                    const parsed = Number(deadlineDraft);
                    if (trimmed === "" || !Number.isFinite(parsed)) {
                      setDeadlineDraft("60");
                      setDeadlineHint("Diatur ke default 60 mnt (15–720).");
                      if (form.deadlineMinutesFromNow !== 60) {
                        onFormChange({ ...form, deadlineMinutesFromNow: 60 });
                      }
                      return;
                    }
                    const rounded = Math.round(parsed);
                    const clamped = Math.min(720, Math.max(15, rounded));
                    setDeadlineDraft(String(clamped));
                    if (clamped !== rounded) {
                      setDeadlineHint(`Disesuaikan ke ${clamped} mnt (batas 15–720).`);
                    } else {
                      setDeadlineHint(null);
                    }
                    if (clamped !== form.deadlineMinutesFromNow) {
                      onFormChange({
                        ...form,
                        deadlineMinutesFromNow: clamped,
                      });
                    }
                  }}
                  className="mt-1 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-2 py-1.5 mono text-base text-[var(--color-foreground)] sm:min-h-[34px] sm:text-xs"
                />
              </label>
            </div>
            <p
              id="deadline-hint"
              className={`text-[11px] ${
                deadlineHint
                  ? "font-medium text-[var(--color-accent-ink)]"
                  : "text-[var(--color-muted-foreground)]"
              }`}
            >
              {deadlineHint ?? "Target ambil dalam menit dari sekarang (15–720 mnt)."}
            </p>

            <label htmlFor="customer-note" className="block">
              <span className="text-[11px] font-semibold text-[var(--color-secondary)]">
                Catatan pelanggan (opsional)
              </span>
              <textarea
                id="customer-note"
                name="customerNote"
                rows={2}
                value={form.customerNote}
                onChange={(e) => onFormChange({ ...form, customerNote: e.target.value })}
                placeholder="Contoh: Jilid soft cover biru, kalau ada link biru ubah ke BW saja."
                className="mt-1 w-full resize-none rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-2.5 py-2 text-base text-[var(--color-foreground)] sm:py-1.5 sm:text-xs"
              />
            </label>

            <button
              type="button"
              onClick={onRunAudit}
              disabled={!activeInspection || isBusyLoading}
              title="Jalankan audit agen (Ctrl/Cmd+Enter)"
              className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-md)] px-3 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[36px] ${
                isAwaitingDecision
                  ? "border border-[var(--color-primary)] bg-white text-[var(--color-primary)] hover:bg-[var(--color-muted)]"
                  : "bg-[var(--color-primary)] text-white hover:bg-[var(--color-primary-hover)]"
              }`}
            >
              {isAuditing ? (
                <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play aria-hidden="true" className="h-3.5 w-3.5" />
              )}
              {isAuditing
                ? "Menjalankan audit agen..."
                : isInspecting
                  ? "Memindai PDF..."
                  : "Jalankan audit agen"}
            </button>
          </div>
        </section>

        {/* PANEL 2: HASIL AUDIT PDF & GERBANG HITL */}
        <section className="min-w-0 space-y-4">
          {!activeOrder && !displayInspection ? (
            <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] p-6 sm:p-8">
              <div className="max-w-xl space-y-5">
                <div className="space-y-2">
                  <h1 className="text-lg font-bold text-[var(--color-foreground)]">
                    Meja audit &amp; preflight cetak
                  </h1>
                  <p className="text-sm leading-relaxed text-[var(--color-muted-foreground)]">
                    Pilih salah satu dari 3 skenario demo di panel kiri atau unggah file PDF Anda sendiri. Agen membedah file PDF secara nyata, menghitung tarif &amp; stok, mensimulasikan antrean 3 mesin, lalu <strong>berhenti di kartu persetujuan</strong> sebelum satu lembar kertas pun dicetak.
                  </p>
                </div>

                {/* Swiss Print Preflight 15 mm Margin Ruler Motif */}
                <div className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)]">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border)] px-3 py-1.5 mono text-[10px] font-medium text-[var(--color-muted-foreground)] whitespace-nowrap">
                    <span>
                      0 mm<span className="hidden sm:inline"> (tepi jilid)</span>
                    </span>
                    <span>
                      <span className="hidden sm:inline">Batas aman </span>15 mm
                    </span>
                    <span>
                      <span className="sm:hidden">A4 / F4</span>
                      <span className="hidden sm:inline">A4 210 mm / F4 215 mm</span>
                    </span>
                  </div>
                  <div className="relative h-14 bg-white">
                    <div
                      className="absolute inset-y-0 left-0 bg-[var(--color-destructive-soft)]"
                      style={{ width: "16%" }}
                    />
                    <div
                      className="absolute inset-y-0 flex items-center"
                      style={{
                        left: "16%",
                        borderLeft: "2px dashed var(--color-destructive)",
                      }}
                    >
                      <span className="ml-2 rounded-[var(--radius-sm)] bg-[var(--color-destructive)] px-1.5 py-0.5 mono text-[10px] font-semibold text-white">
                        15 mm
                      </span>
                    </div>
                    <div className="absolute inset-y-0 right-0 flex items-end gap-2 px-3 pb-2 mono text-[10px] text-[var(--color-muted-foreground)]">
                      <span>Area teks aman</span>
                    </div>
                    <div className="absolute right-0 bottom-0 left-0 flex h-2 items-end justify-between border-t border-[var(--color-border)] px-2">
                      <span className="h-1.5 w-px bg-[var(--color-border)]" />
                      <span className="h-1 w-px bg-[var(--color-border)]" />
                      <span className="h-1.5 w-px bg-[var(--color-border)]" />
                      <span className="h-1 w-px bg-[var(--color-border)]" />
                      <span className="h-1.5 w-px bg-[var(--color-border)]" />
                      <span className="h-1 w-px bg-[var(--color-border)]" />
                      <span className="h-1.5 w-px bg-[var(--color-border)]" />
                      <span className="h-1 w-px bg-[var(--color-border)]" />
                      <span className="h-1.5 w-px bg-[var(--color-border)]" />
                    </div>
                  </div>
                </div>

                <ul className="divide-y divide-[var(--color-border)] border-y border-[var(--color-border)] text-xs">
                  <li className="flex items-start justify-between gap-3 py-2.5">
                    <span className="font-semibold text-[var(--color-foreground)]">
                      1. Ukuran kertas &amp; margin jilid
                    </span>
                    <span className="text-right text-[var(--color-muted-foreground)]">
                      Deteksi campur A4/F4/Letter dan teks di zona 0–15 mm
                    </span>
                  </li>
                  <li className="flex items-start justify-between gap-3 py-2.5">
                    <span className="font-semibold text-[var(--color-foreground)]">
                      2. Klasifikasi warna &amp; opsi hemat
                    </span>
                    <span className="text-right text-[var(--color-muted-foreground)]">
                      Pisahkan link biru tipis dari halaman grafik warna penuh
                    </span>
                  </li>
                  <li className="flex items-start justify-between gap-3 py-2.5">
                    <span className="font-semibold text-[var(--color-foreground)]">
                      3. Antrean 3 mesin &amp; stok bahan
                    </span>
                    <span className="text-right text-[var(--color-muted-foreground)]">
                      Simulasi dampak order kilat sebelum tiket kerja terbit
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          ) : (
            <>
              {/* Ringkasan Header & Risk Chips */}
              <div className="space-y-2.5 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="mono text-sm font-bold text-[var(--color-primary)]">
                        {activeOrder ? `Order ${activeOrder.orderCode}` : "Pra-audit dokumen"}
                      </h1>
                      <span
                        title={currentFileName}
                        className="max-w-[300px] truncate text-sm font-semibold text-[var(--color-foreground)]"
                      >
                        {currentFileName}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--color-muted-foreground)]">
                      <span className="mono font-medium text-[var(--color-foreground)]">
                        {displayInspection?.pageCount ?? 0} hal
                      </span>
                      <span>·</span>
                      <span className="mono font-medium text-[var(--color-foreground)]">
                        {displayInspection?.paperSizes.join(" + ") ?? "A4"}
                      </span>
                      <span>·</span>
                      <span>{bindingLabel(effectiveBinding)}</span>
                      {activeOrder?.coverColor && activeOrder.coverColor !== "NONE" && (
                        <span>({coverColorLabel(activeOrder.coverColor)})</span>
                      )}
                      {effectiveIsRush && (
                        <span className="inline-flex items-center gap-0.5 rounded-[var(--radius-sm)] bg-[var(--color-destructive-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--color-destructive-ink)]">
                          <Clock aria-hidden="true" className="h-2.5 w-2.5" />
                          Kilat
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={onNewOrder}
                      disabled={isBusyLoading || isCommitting}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-2.5 py-1 text-xs font-semibold text-[var(--color-secondary)] hover:bg-[var(--color-muted)] disabled:opacity-50 sm:min-h-[30px]"
                    >
                      <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                      Order baru
                    </button>

                    {activeOrder ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2.5 py-1 text-[11px] font-bold ${
                          activeOrder.status === "APPROVED"
                            ? "bg-[var(--color-success-soft)] text-[var(--color-success-ink)]"
                            : activeOrder.status === "AWAITING_APPROVAL"
                              ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]"
                              : "bg-[var(--color-muted)] text-[var(--color-secondary)]"
                        }`}
                      >
                        {activeOrder.status === "AWAITING_APPROVAL" && (
                          <PauseCircle aria-hidden="true" className="h-3.5 w-3.5" />
                        )}
                        {activeOrder.status === "APPROVED" && (
                          <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
                        )}
                        {orderStatusLabel(activeOrder.status)}
                      </span>
                    ) : (
                      <span className="rounded-[var(--radius-sm)] bg-[var(--color-muted)] px-2.5 py-1 text-[11px] font-semibold text-[var(--color-secondary)]">
                        Siap diaudit
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-border)] pt-2.5 text-xs">
                  <span className="mono rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-background)] px-2 py-0.5 text-[11px] text-[var(--color-secondary)]">
                    BW: <strong>{displayInspection?.bwPages ?? 0}</strong>
                  </span>
                  <span className="mono rounded-[var(--radius-sm)] border border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] px-2 py-0.5 text-[11px] text-[var(--color-accent-ink)]">
                    Link Biru: <strong>{displayInspection?.accidentalColorPages ?? 0}</strong>
                  </span>
                  <span className="mono rounded-[var(--radius-sm)] border border-[var(--color-info-border)] bg-[var(--color-info-soft)] px-2 py-0.5 text-[11px] text-[var(--color-info-ink)]">
                    Warna Penuh: <strong>{displayInspection?.fullColorPages ?? 0}</strong>
                  </span>
                  <span
                    className={`mono rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] ${
                      (displayInspection?.marginRiskPages.length ?? 0) > 0
                        ? "border border-[var(--color-destructive-border)] bg-[var(--color-destructive-soft)] text-[var(--color-destructive-ink)]"
                        : "border border-[var(--color-border)] bg-[var(--color-background)] text-[var(--color-secondary)]"
                    }`}
                  >
                    Margin &lt;15mm: <strong>{displayInspection?.marginRiskPages.length ?? 0}</strong>
                  </span>

                  {activeOrder && (
                    <div className="ml-auto flex flex-wrap items-center gap-1.5">
                      {riskCounts.critical > 0 && (
                        <span className="rounded-[var(--radius-sm)] bg-[var(--color-destructive-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-destructive-ink)]">
                          <span className="mono">{riskCounts.critical}</span> kritis
                        </span>
                      )}
                      {riskCounts.warning > 0 && (
                        <span className="rounded-[var(--radius-sm)] bg-[var(--color-accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-accent-ink)]">
                          <span className="mono">{riskCounts.warning}</span> peringatan/hemat
                        </span>
                      )}
                      {riskCounts.critical === 0 && riskCounts.warning === 0 && (
                        <span className="rounded-[var(--radius-sm)] bg-[var(--color-success-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-success-ink)]">
                          Aman
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Pratinjau Halaman Bermasalah */}
              {displayInspection && displayInspection.pages.length > 0 && (
                <div className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-[13px] font-bold text-[var(--color-foreground)]">
                        Pratinjau halaman PDF
                      </h2>
                      <p className="text-[11px] text-[var(--color-muted-foreground)]">
                        Garis merah putus-putus menandai batas aman jilid 15 mm. Klik halaman untuk memperbesar.
                      </p>
                    </div>
                    <div className="flex items-center gap-1 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPageFilter("flagged")}
                        className={`min-h-[44px] rounded-[var(--radius-sm)] px-2.5 py-1 font-semibold sm:min-h-[28px] sm:px-2 ${
                          pageFilter === "flagged"
                            ? "border border-[var(--color-border)] bg-white text-[var(--color-primary)]"
                            : "text-[var(--color-muted-foreground)]"
                        }`}
                      >
                        Halaman bermasalah
                      </button>
                      <button
                        type="button"
                        onClick={() => setPageFilter("all")}
                        className={`min-h-[44px] rounded-[var(--radius-sm)] px-2.5 py-1 font-semibold sm:min-h-[28px] sm:px-2 ${
                          pageFilter === "all"
                            ? "border border-[var(--color-border)] bg-white text-[var(--color-primary)]"
                            : "text-[var(--color-muted-foreground)]"
                        }`}
                      >
                        Semua ({displayInspection.pageCount})
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {previewPages.map((page) => {
                      const badge = getPageBadge(page, bindingEnabled);
                      const isMarginAlert = page.marginRisk && bindingEnabled;
                      const linePct = Math.min(
                        45,
                        Math.max(0, (MARGIN_THRESHOLD_MM / (page.widthMm || 210)) * 100),
                      );
                      return (
                        <button
                          key={page.pageNumber}
                          type="button"
                          onClick={() => onOpenPagePreview(page)}
                          className={`group flex flex-col overflow-hidden rounded-[var(--radius-md)] border bg-white text-left transition-colors hover:border-[var(--color-primary)] ${
                            isMarginAlert
                              ? "border-[var(--color-destructive-border)]"
                              : page.paperSize === "F4"
                                ? "border-[var(--color-accent-border)]"
                                : "border-[var(--color-border)]"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 border-b border-[var(--color-border)] bg-[var(--color-background)] px-2 py-1">
                            <span
                              className={`truncate rounded-[var(--radius-sm)] px-1.5 py-0.5 mono text-[10px] font-semibold ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                            <span className="shrink-0 mono text-[10px] text-[var(--color-muted-foreground)]">
                              {page.paperSize}
                            </span>
                          </div>

                          <div className="relative flex aspect-[210/270] w-full items-center justify-center overflow-hidden bg-[var(--color-background)] p-1.5">
                            {page.thumbnailDataUrl ? (
                              <div
                                className="relative max-h-full max-w-full overflow-hidden border border-slate-200 bg-white"
                                style={{
                                  aspectRatio: `${page.widthMm || 210} / ${page.heightMm || 297}`,
                                }}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={page.thumbnailDataUrl}
                                  alt={`Pratinjau halaman ${page.pageNumber}`}
                                  width={Math.round(page.widthMm || 210)}
                                  height={Math.round(page.heightMm || 297)}
                                  className="block h-full w-full bg-white"
                                />
                                {isMarginAlert && (
                                  <div
                                    className="pointer-events-none absolute top-0 bottom-0"
                                    style={{
                                      left: `${linePct}%`,
                                      borderLeft: "2px dashed var(--color-destructive)",
                                    }}
                                  >
                                    <span className="mono absolute top-1 left-0.5 rounded-[2px] bg-[var(--color-destructive)] px-1 py-0 text-[9px] font-bold leading-tight text-white">
                                      15mm
                                    </span>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="relative flex h-full w-full flex-col justify-between border border-slate-200 bg-white p-2">
                                {isMarginAlert && (
                                  <div
                                    className="pointer-events-none absolute top-0 bottom-0"
                                    style={{
                                      left: `${linePct}%`,
                                      borderLeft: "2px dashed var(--color-destructive)",
                                    }}
                                  />
                                )}
                                <div className="space-y-1.5 pt-2">
                                  <div
                                    className={`h-1.5 rounded-[1px] ${
                                      isMarginAlert
                                        ? "w-5/6 bg-[var(--color-destructive-ink)]"
                                        : "ml-2 w-4/5 bg-slate-300"
                                    }`}
                                  />
                                  <div
                                    className={`h-1.5 rounded-[1px] ${
                                      page.colorType === "ACCIDENTAL_COLOR"
                                        ? "ml-2 w-3/4 bg-[var(--color-info)]"
                                        : "w-full bg-slate-200"
                                    }`}
                                  />
                                  <div
                                    className={`h-1.5 rounded-[1px] ${
                                      page.colorType === "FULL_COLOR"
                                        ? "h-8 w-full bg-[var(--color-info)]"
                                        : "ml-2 w-2/3 bg-slate-200"
                                    }`}
                                  />
                                  <div className="ml-2 h-1.5 w-4/5 rounded-[1px] bg-slate-200" />
                                </div>
                                <div className="text-center mono text-[10px] text-[var(--color-muted-foreground)]">
                                  {page.leftMarginMm.toFixed(1)}mm
                                </div>
                              </div>
                            )}
                          </div>

                          <div className="flex items-center justify-between border-t border-[var(--color-border)] px-2 py-1 mono text-[11px]">
                            <span className="font-semibold text-[var(--color-foreground)]">
                              Hal. {page.pageNumber}
                            </span>
                            <span className="text-[10px] text-[var(--color-muted-foreground)] group-hover:text-[var(--color-primary)]">
                              {(page.colorRatio * 100).toFixed(1)}% warna
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {pageFilter === "all" && displayInspection.pages.length > showAllLimit && (
                    <div className="text-center">
                      <button
                        type="button"
                        onClick={() => setShowAllLimit((n) => n + 12)}
                        className="min-h-[44px] rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-muted)] sm:min-h-[32px]"
                      >
                        Tampilkan 12 halaman lagi ({displayInspection.pages.length - showAllLimit} tersisa)
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* KARTU KEPUTUSAN HITL: STOP-BEFORE-PRINT */}
              {activeOrder && (
                <div
                  className={`overflow-hidden rounded-[var(--radius-lg)] bg-[var(--color-card)] ${
                    activeOrder.status === "AWAITING_APPROVAL"
                      ? "border-[1.5px] border-[var(--color-accent)]"
                      : activeOrder.status === "APPROVED"
                        ? "border-[1.5px] border-[var(--color-success)]"
                        : "border border-[var(--color-border)]"
                  }`}
                  style={{
                    boxShadow:
                      activeOrder.status === "AWAITING_APPROVAL"
                        ? "var(--shadow-hitl)"
                        : undefined,
                  }}
                >
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 ${
                      activeOrder.status === "AWAITING_APPROVAL"
                        ? "border-[var(--color-accent-border-soft)] bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]"
                        : activeOrder.status === "APPROVED"
                          ? "border-[var(--color-success-border)] bg-[var(--color-success-soft)] text-[var(--color-success-ink-strong)]"
                          : "border-[var(--color-border)] bg-[var(--color-muted)] text-[var(--color-secondary)]"
                    }`}
                  >
                    <div className="flex items-center gap-2 text-sm font-bold">
                      {activeOrder.status === "AWAITING_APPROVAL" ? (
                        <PauseCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
                      ) : activeOrder.status === "APPROVED" ? (
                        <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />
                      ) : (
                        <Lock aria-hidden="true" className="h-4 w-4 shrink-0" />
                      )}
                      <span>
                        Stop-Before-Print · Order{" "}
                        <span className="mono">{activeOrder.orderCode}</span>
                      </span>
                    </div>
                    <span className="rounded-[var(--radius-sm)] bg-white/85 px-2 py-0.5 text-[11px] font-bold">
                      {orderStatusLabel(activeOrder.status)}
                    </span>
                  </div>

                  <div className="space-y-3.5 p-4">
                    {displayRisks.length > 0 && (
                      <div className="space-y-1.5">
                        {displayRisks.map((risk) => {
                          const style = getRiskRowStyle(risk.severity);
                          const RiskIcon = style.Icon;
                          return (
                            <div
                              key={risk.id}
                              className={`flex items-start gap-2 rounded-[var(--radius-md)] border px-2.5 py-2 text-xs ${style.container}`}
                            >
                              <RiskIcon aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[10px] font-bold ${style.badge}`}
                                  >
                                    {style.label}
                                  </span>
                                  <strong className="font-semibold">{risk.title}</strong>
                                </div>
                                <p className="mt-0.5 text-[11px] opacity-95">{risk.detail}</p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Kontrol Interaktif HITL */}
                    <div className="space-y-2">
                      {hasAccidentalColor && (
                        <label
                          htmlFor="hitl-convert-eco"
                          className={`flex min-h-[44px] items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-2 text-xs ${
                            isLocked
                              ? "opacity-75"
                              : "cursor-pointer hover:bg-[var(--color-surface-subtle)]"
                          }`}
                        >
                          <span className="flex items-start gap-2">
                            <input
                              id="hitl-convert-eco"
                              name="convertAccidentalColorToBw"
                              type="checkbox"
                              disabled={isLocked}
                              checked={effectiveDecisions.convertAccidentalColorToBw}
                              onChange={(e) =>
                                onDecisionsChange({
                                  ...decisions,
                                  convertAccidentalColorToBw: e.target.checked,
                                })
                              }
                              className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]"
                            />
                            <span>
                              Konversi{" "}
                              <strong className="mono">
                                {displayInspection?.accidentalColorPages ?? 0}
                              </strong>{" "}
                              halaman link biru ke Printer BW
                            </span>
                          </span>
                          <strong className="shrink-0 mono text-[var(--color-success)]">
                            -{formatRupiah(potentialEcoSavings)}
                          </strong>
                        </label>
                      )}

                      {hasMarginRisk && (
                        <label
                          htmlFor="hitl-autoscale"
                          className={`flex min-h-[44px] items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-2 text-xs ${
                            isLocked
                              ? "opacity-75"
                              : "cursor-pointer hover:bg-[var(--color-surface-subtle)]"
                          }`}
                        >
                          <span className="flex items-start gap-2">
                            <input
                              id="hitl-autoscale"
                              name="autoScaleNarrowMargin"
                              type="checkbox"
                              disabled={isLocked}
                              checked={effectiveDecisions.autoScaleNarrowMargin}
                              onChange={(e) =>
                                onDecisionsChange({
                                  ...decisions,
                                  autoScaleNarrowMargin: e.target.checked,
                                })
                              }
                              className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]"
                            />
                            <span>
                              Auto-scale <strong className="mono">94%</strong> untuk halaman margin &lt; 15 mm
                            </span>
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1 mono text-[11px] text-[var(--color-muted-foreground)]">
                            <Ruler aria-hidden="true" className="h-3 w-3" />
                            Aman jilid
                          </span>
                        </label>
                      )}

                      {hasMixedPaper && (
                        <label
                          htmlFor="hitl-split-trays"
                          className={`flex min-h-[44px] items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-2 text-xs ${
                            isLocked
                              ? "opacity-75"
                              : "cursor-pointer hover:bg-[var(--color-surface-subtle)]"
                          }`}
                        >
                          <span className="flex items-start gap-2">
                            <input
                              id="hitl-split-trays"
                              name="splitPaperTrays"
                              type="checkbox"
                              disabled={isLocked}
                              checked={effectiveDecisions.splitPaperTrays}
                              onChange={(e) =>
                                onDecisionsChange({
                                  ...decisions,
                                  splitPaperTrays: e.target.checked,
                                })
                              }
                              className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]"
                            />
                            <span>Pisahkan tray kertas A4 dan F4 di tiket mesin</span>
                          </span>
                          <span className="shrink-0 mono text-[11px] text-[var(--color-muted-foreground)]">
                            Cegah crop
                          </span>
                        </label>
                      )}

                      {needsShortStockBlock && (
                        <div
                          role="alert"
                          className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive-border)] bg-[var(--color-destructive-surface-subtle)] px-3 py-2 text-xs text-[var(--color-destructive-ink-strong)]"
                        >
                          <div className="flex items-start gap-2">
                            <AlertTriangle
                              aria-hidden="true"
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-destructive)]"
                            />
                            <span>
                              Stok bahan tidak mencukupi. Restok bahan di tab Stok &amp; Tarif terlebih dahulu atau klik Tahan &amp; kirim WA.
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={onJumpToInventory}
                            className="inline-flex min-h-[44px] shrink-0 items-center rounded-[var(--radius-sm)] border border-[var(--color-destructive-border)] bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--color-destructive-ink)] hover:bg-[var(--color-destructive-soft)] sm:min-h-[30px]"
                          >
                            Buka Tab Stok
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Simulasi Konflik Order Kilat */}
                    {showRushPanel && (
                      <div className="space-y-2.5 rounded-[var(--radius-md)] border border-[var(--color-destructive-border)] bg-[var(--color-destructive-surface-subtle)] p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-bold text-[var(--color-destructive-ink)]">
                            <Clock aria-hidden="true" className="h-3.5 w-3.5" />
                            Simulasi konflik order kilat
                          </div>
                          <button
                            type="button"
                            onClick={onJumpToQueue}
                            className="min-h-[44px] text-[11px] font-semibold text-[var(--color-primary)] underline underline-offset-2 sm:min-h-0"
                          >
                            Lihat di Antrean 3 Mesin
                          </button>
                        </div>

                        {effectiveSchedule?.impactedOrders &&
                        effectiveSchedule.impactedOrders.length > 0 ? (
                          <ul className="space-y-1">
                            {effectiveSchedule.impactedOrders.map((imp) => (
                              <li
                                key={imp.orderId}
                                className="rounded-[var(--radius-sm)] border border-[var(--color-destructive-border)] bg-white px-2.5 py-1.5 text-[var(--color-destructive-ink-strong)]"
                              >
                                <strong className="mono">{imp.orderCode}</strong> a.n.{" "}
                                <strong>{imp.customerName}</strong> telat{" "}
                                <strong className="mono">{imp.delayMinutes} mnt</strong> dari deadline{" "}
                                <span className="mono">{formatTimeWib(imp.deadlineAt)}</span> (estimasi baru{" "}
                                <span className="mono">{formatTimeWib(imp.newEndAt)}</span> WIB)
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-[11px] text-[var(--color-destructive-ink-strong)]">
                            {rushConflict
                              ? "Order kilat menggeser antrean eksisting melewati deadline. Pilih keputusan operator sebelum lanjut."
                              : "Order ini ditandai prioritas kilat. Pastikan keputusan antrean sebelum mencetak."}
                          </p>
                        )}

                        <div className="grid grid-cols-1 gap-1.5">
                          {(
                            [
                              {
                                value: "ACCEPT_AND_PREEMPT" as RushDecision,
                                label: "Terima & geser antrean",
                                desc: "Dahulukan order ini di depan antrean; tandai order terdampak.",
                              },
                              {
                                value: "REJECT_RUSH_TO_REGULAR" as RushDecision,
                                label: "Tolak kilat (masuk reguler)",
                                desc: "Jaga deadline order lain; hapus biaya kilat.",
                              },
                              {
                                value: "HOLD_AND_WA" as RushDecision,
                                label: "Tahan order & konfirmasi WA",
                                desc: "Jangan ubah antrean/stok; kirim opsi jadwal lewat WA.",
                              },
                            ] as const
                          ).map((opt) => (
                            <label
                              key={opt.value}
                              htmlFor={`rush-decision-${opt.value}`}
                              className={`flex min-h-[44px] items-start gap-2 rounded-[var(--radius-sm)] border px-2.5 py-1.5 ${
                                effectiveDecisions.rushDecision === opt.value
                                  ? "border-[var(--color-primary)] bg-white"
                                  : "border-[var(--color-border)] bg-white/70"
                              } ${isLocked ? "opacity-75" : "cursor-pointer"}`}
                            >
                              <input
                                id={`rush-decision-${opt.value}`}
                                type="radio"
                                name="rushDecision"
                                value={opt.value}
                                disabled={isLocked}
                                checked={effectiveDecisions.rushDecision === opt.value}
                                onChange={() =>
                                  onDecisionsChange({
                                    ...decisions,
                                    rushDecision: opt.value,
                                  })
                                }
                                className="mt-0.5 accent-[var(--color-primary)]"
                              />
                              <span>
                                <strong className="block font-semibold text-[var(--color-foreground)]">
                                  {opt.label}
                                </strong>
                                <span className="text-[11px] text-[var(--color-muted-foreground)]">
                                  {opt.desc}
                                </span>
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Catatan / Alasan Override Operator */}
                    <label htmlFor="hitl-override-reason" className="block">
                      <span className="text-[11px] font-semibold text-[var(--color-secondary)]">
                        Alasan override / catatan operator (opsional)
                      </span>
                      <input
                        id="hitl-override-reason"
                        name="overrideReason"
                        type="text"
                        disabled={isLocked}
                        value={effectiveDecisions.overrideReason ?? ""}
                        onChange={(e) =>
                          onDecisionsChange({
                            ...decisions,
                            overrideReason: e.target.value,
                          })
                        }
                        placeholder="Dicatat di audit log keputusan manusia..."
                        className="mt-1 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-2.5 py-1.5 text-base text-[var(--color-foreground)] disabled:bg-[var(--color-background)] disabled:text-[var(--color-muted-foreground)] sm:min-h-[34px] sm:text-xs"
                      />
                    </label>

                    {/* Live Price Strip & Mini Breakdown 3 Mesin */}
                    <div className="space-y-2 border-t border-[var(--color-border)] pt-3">
                      {currentEtaIso && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-background)] px-2.5 py-1.5 text-xs">
                          <span className="inline-flex items-center gap-1.5 text-[var(--color-secondary)]">
                            <Clock
                              aria-hidden="true"
                              className={`h-3.5 w-3.5 shrink-0 ${
                                hasEtaShift
                                  ? "text-[var(--color-destructive)]"
                                  : "text-[var(--color-primary)]"
                              }`}
                            />
                            Estimasi selesai:
                          </span>
                          <span className="inline-flex flex-wrap items-center gap-1.5 mono">
                            {hasEtaShift && previousEtaIso ? (
                              <>
                                <span className="text-[var(--color-muted-foreground)] line-through">
                                  {formatTimeWib(previousEtaIso)} WIB
                                </span>
                                <span aria-hidden="true" className="text-[var(--color-muted-foreground)]">
                                  →
                                </span>
                                <strong className="font-bold text-[var(--color-destructive-ink)]">
                                  {formatTimeWib(currentEtaIso)} WIB
                                </strong>
                                {etaDeltaMinutes !== 0 && (
                                  <span className="rounded-[var(--radius-sm)] bg-[var(--color-destructive-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--color-destructive-ink)]">
                                    {etaDeltaMinutes > 0 ? `+${etaDeltaMinutes}` : etaDeltaMinutes} mnt
                                  </span>
                                )}
                              </>
                            ) : (
                              <strong className="font-bold text-[var(--color-foreground)]">
                                {formatTimeWib(currentEtaIso)} WIB
                              </strong>
                            )}
                          </span>
                        </div>
                      )}

                      {liveSplit && (
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mono text-[11px] text-[var(--color-secondary)]">
                          <span className="inline-flex items-center gap-1">
                            <Printer aria-hidden="true" className="h-3 w-3 text-[var(--color-primary)]" />
                            BW: <strong>{liveSplit.bwRanges}</strong>
                          </span>
                          <span className="text-[var(--color-border)]">·</span>
                          <span className="inline-flex items-center gap-1">
                            <Layers aria-hidden="true" className="h-3 w-3 text-[var(--color-info)]" />
                            Warna: <strong>{liveSplit.colorRanges}</strong>
                          </span>
                          <span className="text-[var(--color-border)]">·</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock aria-hidden="true" className="h-3 w-3 text-[var(--color-accent)]" />
                            Jilid: <strong>{liveSplit.bindingMinutes} mnt</strong>
                          </span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-end justify-between gap-2">
                        <div>
                          <div className="text-xs text-[var(--color-muted-foreground)]">
                            Total estimasi final ({activeOrder.pageCount} hal. · {bindingLabel(activeOrder.bindingType)})
                          </div>
                          {displaySavings > 0 && (
                            <div className="flex items-center gap-2">
                              <span className="mono text-xs text-[var(--color-muted-foreground)] line-through">
                                {formatRupiah(displayStandardTotal)}
                              </span>
                              <span className="mono rounded-[var(--radius-sm)] bg-[var(--color-success-soft)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--color-success-ink)]">
                                Hemat {formatRupiah(displaySavings)}
                              </span>
                            </div>
                          )}
                        </div>
                        <div className="mono text-2xl font-bold tracking-tight text-[var(--color-primary)]">
                          {formatRupiah(displayFinalTotal)}
                        </div>
                      </div>
                    </div>

                    {/* Konflik Versi Antrean (HTTP 409) */}
                    {queueConflictMessage && activeOrder.status === "AWAITING_APPROVAL" && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive-border)] bg-[var(--color-destructive-soft)] px-3 py-2 text-xs text-[var(--color-destructive-ink-strong)]"
                      >
                        <AlertTriangle
                          aria-hidden="true"
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                        />
                        <span>{queueConflictMessage}</span>
                      </div>
                    )}

                    {/* Action Footer sesuai Status */}
                    {activeOrder.status === "AWAITING_APPROVAL" && (
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isCommitting}
                          onClick={onHold}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-3.5 py-2 text-xs font-semibold text-[var(--color-secondary)] transition-colors hover:bg-[var(--color-muted)] disabled:opacity-50 sm:min-h-[36px]"
                        >
                          <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
                          {isCommitting ? "Memproses..." : "Tahan & kirim WA"}
                        </button>
                        <button
                          type="button"
                          disabled={isCommitting || needsShortStockBlock}
                          title={
                            needsShortStockBlock
                              ? "Stok bahan tidak mencukupi, restok terlebih dahulu atau tahan via WA"
                              : undefined
                          }
                          onClick={onApprove}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--color-primary)] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--color-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[36px]"
                        >
                          <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
                          {isCommitting
                            ? "Menerbitkan tiket..."
                            : "Setujui & terbitkan tiket mesin"}
                        </button>
                      </div>
                    )}

                    {activeOrder.status === "APPROVED" && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-success-border)] bg-[var(--color-success-soft)] px-3 py-2.5 text-xs text-[var(--color-success-ink-strong)]">
                        <div className="flex items-center gap-2 font-semibold">
                          <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />
                          Order disetujui. Stok bahan &amp; antrean 3 mesin telah diperbarui.
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <a
                            href={`/api/orders/${activeOrder.id}/ticket`}
                            download={`Tiket-${activeOrder.orderCode.replace(/^#/, "")}.pdf`}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--color-primary)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--color-primary-hover)] sm:min-h-[34px]"
                          >
                            <Download aria-hidden="true" className="h-3.5 w-3.5" />
                            Unduh tiket kerja PDF
                          </a>
                          {latestWa && (
                            <button
                              type="button"
                              onClick={() => onOpenWa(latestWa)}
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-success-border)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--color-success-ink)] hover:bg-[var(--color-success-surface-subtle)] sm:min-h-[34px]"
                            >
                              <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
                              Lihat preview WA
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {activeOrder.status === "HELD" && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] px-3 py-2.5 text-xs text-[var(--color-accent-ink)]">
                        <div className="font-medium">
                          Order ditahan untuk konfirmasi mahasiswa.{" "}
                          <strong>Tidak ada stok atau antrean mesin yang diubah.</strong>
                        </div>
                        {latestWa && (
                          <button
                            type="button"
                            onClick={() => onOpenWa(latestWa)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-accent)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--color-accent-ink)] hover:bg-[var(--color-background)] sm:min-h-[34px]"
                          >
                            <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
                            Lihat pesan WA konfirmasi
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {/* PANEL 3: LIVE AGENT EXECUTION TRACE */}
        <aside className="space-y-2.5 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-background)] p-3.5 lg:col-span-2 xl:col-span-1">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2.5">
            <h2 className="text-[13px] font-bold text-[var(--color-foreground)]">
              3. Live agent execution trace
            </h2>
            <span className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-white px-1.5 py-0.5 mono text-[10px] font-semibold text-[var(--color-primary)]">
              <Cpu aria-hidden="true" className="h-3 w-3" />
              {traceEngineLabel}
            </span>
          </div>

          {isAuditing && (
            <div className="flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-info-border)] bg-[var(--color-info-soft)] p-2.5 text-xs text-[var(--color-info-ink)]">
              <RefreshCw aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" />
              <div>
                <div className="font-semibold">Sedang mengaudit order...</div>
                <p className="mt-0.5 text-[11px]">
                  Menjalankan 6 tool audit &amp; simulasi 3 mesin...
                </p>
              </div>
            </div>
          )}

          {traces.length === 0 ? (
            !isAuditing && (
              activeOrder && activeOrder.status !== "AWAITING_APPROVAL" ? (
                <div className="rounded-[var(--radius-md)] border border-dashed border-[var(--color-border)] bg-white p-3 text-xs text-[var(--color-muted-foreground)]">
                  Jejak eksekusi belum tercatat untuk order ini.
                </div>
              ) : (
                <div className="space-y-2 rounded-[var(--radius-md)] border border-dashed border-[var(--color-border)] bg-white p-3 text-xs text-[var(--color-muted-foreground)]">
                  <p className="font-semibold text-[var(--color-foreground)]">
                    Pipeline 7 tool deterministik
                  </p>
                  <ol className="list-decimal space-y-1 pl-4 mono text-[11px]">
                    {PIPELINE_STEPS.map((step) => (
                      <li key={step.toolName}>{step.toolName}</li>
                    ))}
                  </ol>
                  <p className="text-[11px]">
                    Langkah 7 terkunci di belakang gerbang HITL{" "}
                    <strong className="font-semibold">Menunggu Persetujuan</strong>.
                  </p>
                </div>
              )
            )
          ) : (
            <div className="space-y-2">
              {traces.map((trace) => {
                const style = getPhaseStyle(trace.phase);
                const isExpanded = Boolean(expandedTraces[trace.id]);
                let prettyPayload = trace.payloadJson;
                try {
                  prettyPayload = JSON.stringify(JSON.parse(trace.payloadJson), null, 2);
                } catch {
                  // Keep raw string
                }
                return (
                  <div
                    key={trace.id}
                    className={`rounded-[var(--radius-md)] border p-2.5 text-xs ${style.cardCls}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span
                          className={`inline-block rounded-[var(--radius-sm)] px-1.5 py-0.5 mono text-[10px] font-bold ${style.badgeCls}`}
                        >
                          {style.label}
                        </span>
                        <div className="mt-1 break-all mono text-[11px] font-semibold text-[var(--color-primary)]">
                          {trace.stepIndex}. {trace.toolName}
                        </div>
                      </div>
                      <span className="shrink-0 mono text-[10px] font-medium text-[var(--color-muted-foreground)]">
                        {formatDurationMs(trace.durationMs)}
                      </span>
                    </div>

                    <p className="mt-1 text-[11px] leading-snug text-[var(--color-secondary)]">
                      {trace.summary}
                    </p>

                    <button
                      type="button"
                      onClick={() => toggleTrace(trace.id)}
                      className="mt-1.5 inline-flex min-h-[44px] items-center gap-1 mono text-[10px] font-semibold text-[var(--color-primary)] hover:underline sm:min-h-0"
                    >
                      {isExpanded ? (
                        <ChevronDown aria-hidden="true" className="h-3 w-3" />
                      ) : (
                        <ChevronRight aria-hidden="true" className="h-3 w-3" />
                      )}
                      {isExpanded ? "Sembunyikan JSON" : "Lihat payload JSON"}
                    </button>

                    {isExpanded && (
                      <pre className="mt-1.5 max-h-48 overflow-auto rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-background)] p-2 mono text-[10px] leading-relaxed text-[var(--color-foreground)]">
                        {prettyPayload}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
