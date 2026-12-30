"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BINDING_LABELS,
  DEMO_SCENARIOS,
  MARGIN_THRESHOLD_MM,
  MAX_UPLOAD_BYTES,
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
  paymentStatusLabel,
  printModeLabel,
} from "@/lib/format";
import type {
  BindingType,
  CoverColor,
  DemoScenarioMeta,
  HitlDecisions,
  InventoryItemRecord,
  MachineJobRecord,
  OrderWithDetails,
  PageInspection,
  ParsedCustomerNote,
  PaymentStatus,
  PdfInspectionResult,
  PricingRuleRecord,
  PrintMode,
  QuoteBreakdown,
  RiskItem,
  RushDecision,
  ScheduleSimulation,
  StockCheckItem,
  WaNotificationRecord,
} from "@/lib/types";
import { AgentTraceDrawer } from "./AgentTraceDrawer";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  FileText,
  Info,
  Layers,
  Lock,
  MessageSquare,
  PauseCircle,
  Printer,
  RefreshCw,
  Ruler,
  ShieldAlert,
  Terminal,
  Upload,
} from "./Icons";

export interface AuditFormState {
  customerName: string;
  customerPhone: string;
  bindingType: BindingType;
  coverColor: CoverColor;
  copies: number;
  printMode: PrintMode;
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
  wallClockMs?: number;
}

export function extractScheduleFromOrder(
  order: OrderWithDetails | null | undefined,
): Partial<ScheduleSimulation> | null {
  if (!order) return null;
  const trace = order.traces.find((t) => t.toolName === "simulate_machine_schedule");
  if (!trace) return null;
  try {
    const parsed = JSON.parse(trace.payloadJson) as Partial<ScheduleSimulation>;
    if (
      parsed &&
      (parsed.estimatedFinishRegular ||
        parsed.estimatedFinishRush ||
        Array.isArray(parsed.impactedOrders))
    ) {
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
  inventory: InventoryItemRecord[];
  machineJobs: MachineJobRecord[];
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
  isTraceDrawerOpen: boolean;
  onTraceDrawerOpenChange: (open: boolean) => void;
  onRunScenario: (scenario: DemoScenarioMeta) => void;
  onUploadPdf: (file: File) => void;
  onRunAudit: () => void;
  onNewOrder: () => void;
  onReviseOrder: (order: OrderWithDetails) => void;
  onApprove: () => void;
  onHold: () => void;
  onCancelOrder: () => void;
  onUpdatePaymentStatus: (orderId: string, status: PaymentStatus) => Promise<void>;
  onPrintReceipt: (order: OrderWithDetails) => void;
  onOpenPagePreview: (page: PageInspection) => void;
  onOpenWa: (notification: WaNotificationRecord) => void;
  onJumpToQueue: () => void;
  onJumpToInventory: () => void;
}

type MobileAuditTab = "dokumen" | "bukti" | "keputusan";

const SAMPLE_CHIP_LABELS = ["Skripsi 36 hal.", "Laporan A4/F4", "Order Kilat"] as const;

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
        label: "Perlu cek",
      };
    case "INFO":
      return {
        container:
          "border-[var(--color-border)] bg-[var(--color-background)] text-[var(--color-secondary)]",
        Icon: Info,
        badge: "bg-[var(--color-info)] text-white",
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
      cls: "bg-[var(--color-primary-soft)] text-[var(--color-primary)]",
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

function isPageFlagged(page: PageInspection, bindingEnabled: boolean): boolean {
  return (
    (page.marginRisk && bindingEnabled) ||
    page.paperSize !== "A4" ||
    page.colorType === "ACCIDENTAL_COLOR"
  );
}

function HitlToggleSwitch({
  id,
  name,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  name: string;
  checked: boolean;
  disabled: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <span className="relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center">
      <input
        id={id}
        name={name}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className="h-5 w-9 rounded-full bg-[var(--color-input-border)] transition-colors peer-checked:bg-[var(--color-primary)] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--color-primary)] peer-disabled:opacity-60"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-0.5 h-4 w-4 rounded-full bg-white transition-transform peer-checked:translate-x-4"
      />
    </span>
  );
}

export function AuditWorkspace({
  activeOrder,
  activeInspection,
  activeMeta,
  inventory,
  machineJobs,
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
  isTraceDrawerOpen,
  onTraceDrawerOpenChange,
  onRunScenario,
  onUploadPdf,
  onRunAudit,
  onNewOrder,
  onReviseOrder,
  onApprove,
  onHold,
  onCancelOrder,
  onUpdatePaymentStatus,
  onPrintReceipt,
  onOpenPagePreview,
  onOpenWa,
  onJumpToQueue,
  onJumpToInventory,
}: AuditWorkspaceProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [pageFilter, setPageFilter] = useState<"flagged" | "all">("flagged");
  const [showAllFlagged, setShowAllFlagged] = useState(false);
  const [showAllLimit, setShowAllLimit] = useState(12);
  const [dragError, setDragError] = useState<string | null>(null);
  const [deadlineDraft, setDeadlineDraft] = useState(String(form.deadlineMinutesFromNow));
  const [deadlineHint, setDeadlineHint] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileAuditTab>("keputusan");
  const [manualNoteChecked, setManualNoteChecked] = useState(false);
  const [copiesClampedHint, setCopiesClampedHint] = useState(false);

  useEffect(() => {
    setDeadlineDraft(String(form.deadlineMinutesFromNow));
  }, [form.deadlineMinutesFromNow]);

  useEffect(() => {
    setDeadlineHint(null);
  }, [activeOrder?.id, activeScenarioId]);

  useEffect(() => {
    if (activeOrder?.id) {
      setMobileTab("keputusan");
      setPageFilter("flagged");
      setShowAllFlagged(false);
      setShowAllLimit(12);
      setManualNoteChecked(false);
    }
  }, [activeOrder?.id]);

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
  const effectiveCopies = Math.max(1, activeOrder ? (activeOrder.copies ?? 1) : form.copies);
  const effectivePrintMode: PrintMode = activeOrder
    ? (activeOrder.printMode ?? "SINGLE_SIDED")
    : form.printMode;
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

  const rushApplied = activeOrder
    ? effectiveIsRush && effectiveDecisions.rushDecision === "ACCEPT_AND_PREEMPT"
    : effectiveIsRush;

  const liveQuote = useMemo(() => {
    if (!displayInspection) return null;
    return computeLiveQuote(
      displayInspection,
      pricingRules,
      effectiveBinding,
      rushApplied,
      effectiveDecisions.convertAccidentalColorToBw,
      { copies: effectiveCopies, printMode: effectivePrintMode },
    );
  }, [
    displayInspection,
    pricingRules,
    effectiveBinding,
    rushApplied,
    effectiveDecisions.convertAccidentalColorToBw,
    effectiveCopies,
    effectivePrintMode,
  ]);

  const liveSplit = useMemo(() => {
    if (!displayInspection) return null;
    return computeLiveMachineSplit(
      displayInspection,
      effectiveBinding,
      effectiveDecisions.convertAccidentalColorToBw,
      effectiveCopies,
    );
  }, [
    displayInspection,
    effectiveBinding,
    effectiveDecisions.convertAccidentalColorToBw,
    effectiveCopies,
  ]);

  const preferRefreshedQuote = Boolean(
    queueConflictMessage &&
      activeMeta?.refreshedQuote &&
      (activeMeta.refreshedQuote.rushFee > 0) === rushApplied,
  );

  const displayStandardTotal = useMemo(() => {
    if (isLocked && activeOrder) return activeOrder.quoteStandard;
    if (preferRefreshedQuote && activeMeta?.refreshedQuote) {
      return activeMeta.refreshedQuote.standardTotal;
    }
    if (liveQuote) return liveQuote.standardTotal;
    if (activeMeta?.refreshedQuote) return activeMeta.refreshedQuote.standardTotal;
    return activeOrder ? activeOrder.quoteStandard : 0;
  }, [isLocked, activeOrder, preferRefreshedQuote, liveQuote, activeMeta?.refreshedQuote]);

  const displayFinalTotal = useMemo(() => {
    if (isLocked && activeOrder) return activeOrder.quoteFinal;
    if (preferRefreshedQuote && activeMeta?.refreshedQuote) {
      return effectiveDecisions.convertAccidentalColorToBw
        ? activeMeta.refreshedQuote.ecoTotal
        : activeMeta.refreshedQuote.standardTotal;
    }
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
    preferRefreshedQuote,
    liveQuote,
    activeMeta?.refreshedQuote,
    effectiveDecisions.convertAccidentalColorToBw,
  ]);

  const displaySavings = Math.max(0, displayStandardTotal - displayFinalTotal);
  const rawRisks = activeMeta?.refreshedRisks ?? activeOrder?.risks ?? [];

  // H-4: Re-evaluate stock risks live from current inventory while awaiting approval so restocking immediately unlocks Approve.
  const displayRisks = useMemo(() => {
    if (!activeOrder) return rawRisks;
    // R3-P1-03: Hide pre-decision "Perlu cek" / risk callouts once order is APPROVED.
    if (activeOrder.status === "APPROVED") return [];
    const rejectRushSelected =
      effectiveDecisions.rushDecision === "REJECT_RUSH_TO_REGULAR";
    if (activeOrder.status !== "AWAITING_APPROVAL" || !displayInspection) {
      return rejectRushSelected
        ? rawRisks.filter(
            (r) =>
              r.code !== "RUSH_DEADLINE_CONFLICT" &&
              r.code !== "RUSH_SELF_DEADLINE_MISS",
          )
        : rawRisks;
    }
    const bySku = new Map<string, InventoryItemRecord>();
    for (const item of inventory) bySku.set(item.sku, item);

    let rawA4 = 0;
    let rawF4 = 0;
    for (const p of displayInspection.pages) {
      if (p.paperSize === "F4") rawF4++;
      else rawA4++;
    }
    const a4Req =
      (effectivePrintMode === "DUPLEX" ? Math.ceil(rawA4 / 2) : rawA4) * effectiveCopies;
    const f4Req =
      (effectivePrintMode === "DUPLEX" ? Math.ceil(rawF4 / 2) : rawF4) * effectiveCopies;

    const liveStockChecks: Array<{
      sku: string;
      name: string;
      required: number;
      available: number;
      unit: string;
      sufficient: boolean;
      lowStockAfter: boolean;
    }> = [];
    if (a4Req > 0) {
      const item = bySku.get("KERTAS_A4");
      const avail = item?.stockQty ?? 0;
      const threshold = item?.lowStockThreshold ?? 100;
      liveStockChecks.push({
        sku: "KERTAS_A4",
        name: item?.name ?? "Kertas HVS A4 80gsm",
        required: a4Req,
        available: avail,
        unit: item?.unit ?? "lbr",
        sufficient: avail >= a4Req,
        lowStockAfter: avail - a4Req <= threshold,
      });
    }
    if (f4Req > 0) {
      const item = bySku.get("KERTAS_F4");
      const avail = item?.stockQty ?? 0;
      const threshold = item?.lowStockThreshold ?? 50;
      liveStockChecks.push({
        sku: "KERTAS_F4",
        name: item?.name ?? "Kertas HVS F4/Folio 80gsm",
        required: f4Req,
        available: avail,
        unit: item?.unit ?? "lbr",
        sufficient: avail >= f4Req,
        lowStockAfter: avail - f4Req <= threshold,
      });
    }
    if (effectiveBinding === "SOFT_COVER" || effectiveBinding === "HARD_COVER") {
      const coverColor = activeOrder.coverColor;
      if (coverColor && coverColor !== "NONE") {
        const sku = `COVER_${coverColor}`;
        const item = bySku.get(sku);
        const avail = item?.stockQty ?? 0;
        const threshold = item?.lowStockThreshold ?? 5;
        liveStockChecks.push({
          sku,
          name: item?.name ?? `Cover Jilid ${coverColor}`,
          required: effectiveCopies,
          available: avail,
          unit: item?.unit ?? "pcs",
          sufficient: avail >= effectiveCopies,
          lowStockAfter: avail - effectiveCopies <= threshold,
        });
      }
    }

    const nonStockRisks = rawRisks.filter(
      (r) =>
        r.code !== "STOCK_INSUFFICIENT" &&
        r.code !== "STOCK_LOW" &&
        r.code !== "ALL_CLEAR",
    );
    const updatedStockRisks: RiskItem[] = [];
    for (const item of liveStockChecks) {
      if (!item.sufficient) {
        updatedStockRisks.push({
          id: `risk-stock-out-${item.sku.toLowerCase()}`,
          severity: "CRITICAL",
          code: "STOCK_INSUFFICIENT",
          title: `Stok ${item.name} tidak cukup`,
          detail: `Butuh ${item.required} ${item.unit}, tersedia ${item.available} ${item.unit}. Restok atau tahan order sebelum mencetak.`,
        });
      } else if (item.lowStockAfter) {
        updatedStockRisks.push({
          id: `risk-stock-low-${item.sku.toLowerCase()}`,
          severity: "WARNING",
          code: "STOCK_LOW",
          title: `Stok ${item.name} menipis setelah order ini`,
          detail: `Tersedia ${item.available} ${item.unit}, akan tersisa ${item.available - item.required} ${item.unit} setelah dipakai ${item.required} ${item.unit}.`,
        });
      }
    }

    const merged = [...nonStockRisks, ...updatedStockRisks].filter((r) =>
      effectiveDecisions.rushDecision === "REJECT_RUSH_TO_REGULAR"
        ? r.code !== "RUSH_DEADLINE_CONFLICT" && r.code !== "RUSH_SELF_DEADLINE_MISS"
        : true,
    );
    const hasWarnOrCrit = merged.some(
      (r) => r.severity === "CRITICAL" || r.severity === "WARNING",
    );
    if (!hasWarnOrCrit) {
      merged.push({
        id: "risk-all-clear",
        severity: "OK",
        code: "ALL_CLEAR",
        title: "Semua pemeriksaan aman",
        detail: "Ukuran kertas, margin jilid, stok bahan, dan antrean mesin dalam kondisi aman.",
      });
    }
    return merged;
  }, [activeOrder, displayInspection, effectiveBinding, effectiveCopies, effectiveDecisions.rushDecision, effectivePrintMode, inventory, rawRisks]);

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
  const hasEcoSavingsOption = Boolean(
    hasAccidentalColor && (!liveQuote || liveQuote.ecoTotal < liveQuote.standardTotal),
  );
  const hasMixedPaper = displayInspection?.hasMixedPaperSizes ?? false;
  const hasUnsupportedDirective = displayRisks.some(
    (r) => r.code === "UNSUPPORTED_NOTE_DIRECTIVE",
  );
  const needsManualNoteCheck =
    hasUnsupportedDirective &&
    activeOrder?.status === "AWAITING_APPROVAL" &&
    !manualNoteChecked;
  const hasShortStock = Boolean(displayRisks.some((r) => r.code === "STOCK_INSUFFICIENT"));
  const needsShortStockBlock =
    hasShortStock && activeOrder?.status === "AWAITING_APPROVAL";
  const rushConflictRaw = Boolean(
    effectiveSchedule?.hasConflict ||
      rawRisks.some((r) => r.code === "RUSH_DEADLINE_CONFLICT"),
  );
  const rushConflict =
    rushConflictRaw && effectiveDecisions.rushDecision !== "REJECT_RUSH_TO_REGULAR";
  const showRushPanel = Boolean(activeOrder?.isRush || rushConflictRaw);
  const potentialEcoSavings = liveQuote?.savingsAmount ?? 0;
  const rushFeeRate =
    pricingRules.find((r) => r.ruleKey === "RUSH_FEE")?.unitPrice ?? 5000;
  const paperCounts = useMemo(() => {
    let f4 = 0;
    let letter = 0;
    for (const p of displayInspection?.pages ?? []) {
      if (p.paperSize === "F4") f4++;
      else if (p.paperSize === "LETTER") letter++;
    }
    return { f4, letter };
  }, [displayInspection?.pages]);
  const mixedPaperLabel = useMemo(() => {
    const names = (displayInspection?.paperSizes ?? []).map((s) =>
      s === "LETTER" ? "Letter" : s === "OTHER" ? "Lainnya" : s,
    );
    return names.length > 1 ? names.join(" dan ") : "A4 dan F4";
  }, [displayInspection?.paperSizes]);
  const isCleanBwFastTrack = Boolean(
    activeOrder?.status === "AWAITING_APPROVAL" &&
      !hasMarginRisk &&
      !hasAccidentalColor &&
      !hasMixedPaper &&
      !showRushPanel &&
      !hasUnsupportedDirective &&
      !needsShortStockBlock &&
      displayRisks.every((r) => r.severity === "OK"),
  );

  const liveQueueSummary = useMemo(() => {
    const active = machineJobs.filter(
      (j) => j.status !== "CANCELLED" && j.status !== "DONE",
    );
    let bwCount = 0;
    let colorCount = 0;
    let bwMins = 0;
    let colorMins = 0;
    let bindingMins = 0;
    for (const job of active) {
      if (job.machineType === "BW_PRINTER") {
        bwCount++;
        bwMins += job.estimatedMinutes;
      } else if (job.machineType === "COLOR_PRINTER") {
        colorCount++;
        colorMins += job.estimatedMinutes;
      } else {
        bindingMins += job.estimatedMinutes;
      }
    }
    const estMinutes = Math.max(bwMins, colorMins) || bindingMins;
    return { total: active.length, bwCount, colorCount, estMinutes };
  }, [machineJobs]);

  const flaggedPagesList = useMemo(() => {
    if (!displayInspection) return [];
    return displayInspection.pages.filter((p) => isPageFlagged(p, bindingEnabled));
  }, [displayInspection, bindingEnabled]);

  const flaggedCount = flaggedPagesList.length;

  const previewPages = useMemo(() => {
    if (!displayInspection) return [];
    if (pageFilter === "all") {
      return displayInspection.pages.slice(0, showAllLimit);
    }
    return showAllFlagged ? flaggedPagesList : flaggedPagesList.slice(0, 6);
  }, [displayInspection, pageFilter, showAllLimit, showAllFlagged, flaggedPagesList]);

  const traces = useMemo(() => activeOrder?.traces ?? [], [activeOrder?.traces]);

  const parsedNoteHints = useMemo(() => {
    const row = traces.find((t) => t.toolName === "parse_customer_note");
    if (!row) return null;
    try {
      const payload = JSON.parse(row.payloadJson) as { parsed?: ParsedCustomerNote };
      return payload.parsed ?? null;
    } catch {
      return null;
    }
  }, [traces]);

  const totalTraceMs = useMemo(
    () => traces.reduce((acc, t) => acc + (Number.isFinite(t.durationMs) ? t.durationMs : 0), 0),
    [traces],
  );
  const displayTotalMs =
    activeMeta?.wallClockMs && activeMeta.wallClockMs > totalTraceMs
      ? activeMeta.wallClockMs
      : totalTraceMs;

  const traceEngineLabel = useMemo(() => {
    const parseTrace = traces.find((t) => t.toolName === "parse_customer_note");
    const hitlTrace = traces.find((t) => t.toolName === "hitl_approval_gate");
    if (parseTrace || hitlTrace) {
      const readPayload = (raw?: string) => {
        if (!raw) return null;
        try {
          return JSON.parse(raw) as {
            engineUsed?: string;
            stepEngine?: string;
            fallbackReason?: string | null;
            stepFallbackReason?: string | null;
          };
        } catch {
          return null;
        }
      };
      const p1 = readPayload(parseTrace?.payloadJson);
      const p7 = readPayload(hitlTrace?.payloadJson);
      const hasFallback = Boolean(
        p1?.stepFallbackReason || p1?.fallbackReason || p7?.stepFallbackReason || p7?.fallbackReason,
      );
      if (hasFallback) return "Gemini (Fallback Deterministik)";
      const usedGemini =
        p1?.stepEngine === "gemini" ||
        p7?.stepEngine === "gemini" ||
        p1?.engineUsed === "gemini" ||
        p7?.engineUsed === "gemini";
      if (usedGemini) return "Deterministik + Gemini";
      return "Deterministik";
    }
    if (activeMeta?.engineUsed === "gemini") return "Deterministik + Gemini";
    if (activeMeta?.fallbackReason) return "Gemini (Fallback Deterministik)";
    return engineMode === "gemini" ? "Deterministik + Gemini" : "Deterministik";
  }, [activeMeta?.engineUsed, activeMeta?.fallbackReason, engineMode, traces]);

  const previewPageWidthMm = useMemo(() => {
    const pages = activeInspection?.pages ?? [];
    if (pages.length === 0) return 210;
    const maxW = Math.max(
      ...pages.map((p) => (Number.isFinite(p.widthMm) && p.widthMm > 0 ? p.widthMm : 210)),
    );
    return Number.isFinite(maxW) && maxW > 0 ? maxW : 210;
  }, [activeInspection?.pages]);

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

  const showCoverColor =
    form.bindingType === "SOFT_COVER" || form.bindingType === "HARD_COVER";
  const latestWa = activeOrder?.waNotifications[0] ?? null;
  const isBusyLoading = isInspecting || isAuditing || loadingScenarioId !== null;
  const currentFileName = displayInspection?.fileName ?? activeOrder?.fileName ?? "";
  const coverSuffix =
    activeOrder?.coverColor && activeOrder.coverColor !== "NONE"
      ? ` ${coverColorLabel(activeOrder.coverColor)}`
      : "";

  const currentStep = !activeOrder
    ? 1
    : activeOrder.status === "AWAITING_APPROVAL"
      ? 2
      : 3;

  const renderSampleChips = () => (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-[var(--color-muted-foreground)]">
        Coba sampel:
      </span>
      {DEMO_SCENARIOS.map((scenario, idx) => {
        const isLoadingThis = loadingScenarioId === scenario.id;
        const isSelected = activeScenarioId === scenario.id;
        const label = SAMPLE_CHIP_LABELS[idx] ?? scenario.shortTitle;
        return (
          <button
            key={scenario.id}
            type="button"
            disabled={isBusyLoading}
            onClick={() => onRunScenario(scenario)}
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-[var(--radius-sm)] border px-3 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 lg:min-h-[36px] ${
              isSelected
                ? "border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]"
                : "border-[var(--color-input-border)] bg-[var(--color-muted)] text-[var(--color-foreground)] hover:border-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]"
            }`}
          >
            {isLoadingThis && (
              <RefreshCw aria-hidden="true" className="h-3 w-3 shrink-0 animate-spin" />
            )}
            <span>{isLoadingThis ? "Memuat..." : label}</span>
          </button>
        );
      })}
    </div>
  );

  const renderThumbnailCard = (page: PageInspection, compact = false) => {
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
        className={`group flex flex-col overflow-hidden rounded-[var(--radius-md)] border bg-[var(--color-card)] text-left transition-colors hover:border-[var(--color-primary)] ${
          compact ? "w-[148px] shrink-0" : "w-full"
        } ${
          isMarginAlert
            ? "border-[var(--color-destructive-border)]"
            : page.paperSize === "F4"
              ? "border-[var(--color-accent-border)]"
              : "border-[var(--color-border)]"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-1 border-b border-[var(--color-border)] bg-[var(--color-background)] px-2 py-1">
          <span
            className={`whitespace-nowrap rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${badge.cls}`}
          >
            {badge.label}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--color-muted-foreground)]">
            {isMarginAlert && (
              <span className="mono rounded-[var(--radius-sm)] bg-[var(--color-destructive)] px-1 py-0 text-[10px] font-bold leading-tight text-white">
                15mm
              </span>
            )}
            <span>{page.paperSize === "LETTER" ? "Letter" : page.paperSize === "OTHER" ? "Lain" : page.paperSize}</span>
          </span>
        </div>

        <div
          className={`relative flex w-full items-center justify-center overflow-hidden bg-[var(--color-muted)]/60 p-2 ${
            compact ? "aspect-[210/250]" : "aspect-[210/270]"
          }`}
        >
          {page.thumbnailDataUrl ? (
            <div
              className="relative max-h-full max-w-full overflow-hidden border border-[var(--color-border)] bg-[var(--color-card)]"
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
                className="block h-full w-full bg-[var(--color-card)]"
              />
              {isMarginAlert && (
                <div
                  className="pointer-events-none absolute top-0 bottom-0"
                  style={{
                    left: `${linePct}%`,
                    borderLeft: "2px dashed var(--color-destructive)",
                  }}
                />
              )}
            </div>
          ) : (
            <div
              className="relative flex max-h-full max-w-full w-full flex-col items-center justify-center border border-dashed border-[var(--color-border)] bg-[var(--color-card)] p-2.5 text-center"
              style={{
                aspectRatio: `${page.widthMm || 210} / ${page.heightMm || 297}`,
              }}
            >
              {isMarginAlert && (
                <div
                  className="pointer-events-none absolute top-0 bottom-0"
                  style={{
                    left: `${linePct}%`,
                    borderLeft: "2px dashed var(--color-destructive)",
                  }}
                />
              )}
              <FileText aria-hidden="true" className="mb-1.5 h-5 w-5 text-[var(--color-muted-foreground)]" />
              <p className="relative z-10 text-[11px] leading-snug text-[var(--color-muted-foreground)]">
                Pratinjau gambar tidak disimpan pasca-reload. Unggah ulang PDF bila perlu melihat halaman.
              </p>
              <div className="relative z-10 mt-1.5 text-[11px] font-medium text-[var(--color-secondary)] tabular-nums">
                Margin kiri: {page.leftMarginMm.toFixed(1)} mm
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--color-border)] px-2 py-1 text-[11px] tabular-nums">
          <span className="font-semibold text-[var(--color-foreground)]">
            Hal. {page.pageNumber}
          </span>
          <span className="text-[11px] text-[var(--color-muted-foreground)] group-hover:text-[var(--color-primary)]">
            {(page.colorRatio * 100).toFixed(1)}% warna
          </span>
        </div>
      </button>
    );
  };

  const renderStatusPill = (status: OrderWithDetails["status"]) => (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-semibold ${
        status === "APPROVED"
          ? "bg-[var(--color-success-soft)] text-[var(--color-success-ink)]"
          : status === "AWAITING_APPROVAL"
            ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]"
            : "bg-[var(--color-muted)] text-[var(--color-secondary)]"
      }`}
    >
      {status === "AWAITING_APPROVAL" && (
        <PauseCircle aria-hidden="true" className="h-3.5 w-3.5" />
      )}
      {status === "APPROVED" && (
        <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
      )}
      {orderStatusLabel(status)}
    </span>
  );

  return (
    <div className="min-w-0">
      {/* Shared hidden file input so mobile Dokumen tab and desktop Launchpad both trigger upload */}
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

      {/* Workflow Progress Bar 3 Langkah */}
      <div className="border-b border-[var(--color-border)] bg-[var(--color-card)]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-6">
          <ol
            aria-label="Langkah alur kerja"
            className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-[13px]"
          >
            {[
              { step: 1, label: "1. Pilih Dokumen" },
              { step: 2, label: "2. Periksa & Putuskan" },
              { step: 3, label: "3. Tiket & Antrean" },
            ].map((item, idx) => {
              const isDone = item.step < currentStep;
              const isActive = item.step === currentStep;
              return (
                <li key={item.step} className="inline-flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 ${
                      isActive
                        ? "font-semibold text-[var(--color-primary)]"
                        : isDone
                          ? "font-medium text-[var(--color-success-ink)]"
                          : "font-medium text-[var(--color-muted-foreground)]"
                    }`}
                  >
                    {isDone && (
                      <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{item.label}</span>
                  </span>
                  {idx < 2 && (
                    <span
                      aria-hidden="true"
                      className="text-[var(--color-border)] select-none"
                    >
                      /
                    </span>
                  )}
                </li>
              );
            })}
          </ol>

          {(traces.length > 0 || isAuditing) && (
            <button
              type="button"
              onClick={() => onTraceDrawerOpenChange(true)}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-background)] px-3 py-1 text-xs font-medium text-[var(--color-foreground)] transition-colors hover:border-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] hover:text-[var(--color-primary)] tabular-nums lg:min-h-[36px]"
            >
              <Terminal aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--color-primary)]" />
              <span className="sm:hidden">
                {traces.length === 0 ? "Jejak..." : `Jejak (${traces.length})`}
              </span>
              <span className="hidden sm:inline">
                {traces.length === 0
                  ? "Memproses..."
                  : `Jejak Agen: ${traces.length} langkah · ${formatDurationMs(displayTotalMs)}`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* STATE AWAL: GUIDED LAUNCHPAD (65% / 35%) */}
      {!activeOrder ? (
        <div className="mx-auto max-w-[1440px] p-3 sm:p-6">
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Kartu Kiri (8 cols) */}
            <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] p-5 sm:p-7 lg:col-span-8">
              <div className="space-y-2">
                <h1 className="text-xl font-bold tracking-tight text-[var(--color-foreground)] sm:text-2xl">
                  Periksa file PDF sebelum dicetak
                </h1>
                <p className="max-w-[65ch] text-sm text-[var(--color-muted-foreground)]">
                  Cek ukuran kertas, batas margin jilid, dan pemisahan warna sebelum masuk ke mesin.
                </p>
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
                className={`relative mt-6 overflow-hidden rounded-[var(--radius-lg)] border-2 border-dashed px-5 pt-10 pb-14 text-center transition-colors sm:pt-12 ${
                  isDragging
                    ? "border-[var(--color-primary)] bg-[var(--color-primary-soft)]"
                    : "border-[var(--color-border)] bg-[var(--color-background)]"
                }`}
              >
                <div className="mx-auto grid h-11 w-11 place-items-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] text-[var(--color-primary)]">
                  <Upload aria-hidden="true" className="h-5 w-5" />
                </div>

                <p className="mt-4 text-sm font-semibold text-[var(--color-foreground)]">
                  Ketuk atau seret file PDF ke sini
                </p>
                <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">
                  Atau{" "}
                  <button
                    type="button"
                    disabled={isBusyLoading}
                    aria-describedby={dragError ? "pdf-upload-error" : undefined}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex min-h-[44px] items-center font-semibold text-[var(--color-primary)] underline underline-offset-2 transition-colors hover:text-[var(--color-primary-hover)] disabled:opacity-50 lg:min-h-[28px]"
                  >
                    <span className="sm:hidden">pilih file</span>
                    <span className="hidden sm:inline">pilih file dari komputer</span>
                  </button>{" "}
                  (maks. 25 MB, hingga 150 halaman).
                </p>

                {dragError && (
                  <p
                    id="pdf-upload-error"
                    role="alert"
                    className="mt-3 inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--color-destructive-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--color-destructive-ink)]"
                  >
                    <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    {dragError}
                  </p>
                )}

                {isInspecting && (
                  <div className="mx-auto mt-5 max-w-sm rounded-[var(--radius-md)] border border-[var(--color-primary)] bg-[var(--color-card)] p-3 text-left text-xs">
                    <div className="flex items-center justify-between font-semibold text-[var(--color-primary)]">
                      <span>Memindai halaman PDF...</span>
                      {inspectProgress && (
                        <span className="tabular-nums">
                          {inspectProgress.done}/{inspectProgress.total}
                        </span>
                      )}
                    </div>
                    {inspectProgress && inspectProgress.total > 0 && (
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--color-muted)]">
                        <div
                          className="h-full w-full origin-left bg-[var(--color-primary)] transition-transform duration-150"
                          style={{
                            transform: `scaleX(${Math.min(
                              1,
                              Math.max(0, inspectProgress.done / inspectProgress.total),
                            )})`,
                          }}
                        />
                      </div>
                    )}
                  </div>
                )}

                {activeInspection && !isInspecting && (
                  <div className="mx-auto mt-5 flex max-w-md flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2.5 text-left text-xs">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FileText
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 text-[var(--color-primary)]"
                      />
                      <div className="min-w-0">
                        <div
                          title={activeInspection.fileName}
                          className="truncate font-semibold text-[var(--color-foreground)]"
                        >
                          {activeInspection.fileName}
                        </div>
                        <div className="mt-1 text-xs text-[var(--color-muted-foreground)] tabular-nums">
                          {activeInspection.pageCount} halaman ·{" "}
                          {activeInspection.paperSizes.join(" + ")}
                          {activeInspection.fileSizeBytes > 0
                            ? ` · ${formatBytes(activeInspection.fileSizeBytes)}`
                            : ""}{" "}
                          · {formatDurationMs(activeInspection.inspectionMs)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[44px] shrink-0 rounded-[var(--radius-sm)] border border-[var(--color-input-border)] bg-[var(--color-background)] px-3 py-1 text-xs font-semibold text-[var(--color-secondary)] hover:bg-[var(--color-muted)] lg:min-h-[32px]"
                    >
                      Ganti
                    </button>
                  </div>
                )}

                {/* Penggaris margin jilid 15 mm di tepi bawah dropzone */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-10 border-t border-[var(--color-border)] bg-[var(--color-card)]"
                >
                  <div
                    className="absolute inset-y-0 left-0 bg-[var(--color-destructive-soft)]"
                    style={{ width: "14%" }}
                  />
                  <div
                    className="absolute inset-y-0 flex items-center"
                    style={{
                      left: "14%",
                      borderLeft: "2px dashed var(--color-destructive)",
                    }}
                  >
                    <span className="mono ml-2 whitespace-nowrap rounded-[var(--radius-sm)] bg-[var(--color-destructive)] px-2 py-0.5 text-[11px] font-semibold text-white">
                      15 mm
                    </span>
                  </div>
                  <div className="mono flex h-full items-end justify-between px-3 pb-1 text-[11px]">
                    <span className="relative z-10 font-semibold text-[var(--color-destructive-ink)]">
                      0 mm
                    </span>
                    <span className="relative z-10 font-medium text-[var(--color-muted-foreground)]">
                      {Math.round(previewPageWidthMm)} mm
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4">{renderSampleChips()}</div>
            </section>

            {/* Kartu Kanan (4 cols): Pengaturan Cetak Inti */}
            <section className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] p-5 lg:col-span-4">
              <div>
                <h2 className="text-base font-bold text-[var(--color-foreground)]">
                  Pengaturan cetak inti
                </h2>
                <p className="mt-1 max-w-[65ch] text-xs text-[var(--color-muted-foreground)]">
                  Atur jilid, prioritas, dan target ambil sebelum pemeriksaan.
                </p>
              </div>

              <div className="space-y-4">
                <div className={`grid grid-cols-1 gap-3 ${showCoverColor ? "sm:grid-cols-2" : ""}`}>
                  <label htmlFor="binding-type" className="block">
                    <span className="text-xs font-semibold text-[var(--color-secondary)]">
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
                      className="mt-1.5 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-base text-[var(--color-foreground)] sm:min-h-[38px] sm:text-sm"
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
                      <span className="text-xs font-semibold text-[var(--color-secondary)]">
                        Warna cover
                      </span>
                      <select
                        id="cover-color"
                        name="coverColor"
                        value={form.coverColor}
                        onChange={(e) =>
                          onFormChange({ ...form, coverColor: e.target.value as CoverColor })
                        }
                        className="mt-1.5 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-base text-[var(--color-foreground)] sm:min-h-[38px] sm:text-sm"
                      >
                        <option value="BIRU">Biru</option>
                        <option value="MERAH">Merah</option>
                        <option value="HIJAU">Hijau</option>
                        <option value="KUNING">Kuning</option>
                      </select>
                    </label>
                  )}
                </div>

                {/* F-1: Jumlah rangkap & mode cetak 1 Muka / Bolak-Balik */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label htmlFor="copies-count" className="block">
                    <span className="text-xs font-semibold text-[var(--color-secondary)]">
                      Jumlah rangkap
                    </span>
                    <input
                      id="copies-count"
                      name="copies"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={100}
                      value={form.copies}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10);
                        if (Number.isFinite(val) && val > 100) {
                          setCopiesClampedHint(true);
                          onFormChange({ ...form, copies: 100 });
                        } else {
                          setCopiesClampedHint(false);
                          onFormChange({
                            ...form,
                            copies: Number.isFinite(val) ? Math.max(1, val) : 1,
                          });
                        }
                      }}
                      className="mt-1.5 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-base font-medium text-[var(--color-foreground)] tabular-nums sm:min-h-[38px] sm:text-sm"
                    />
                    {copiesClampedHint && (
                      <span className="mt-1 block text-[11px] font-medium text-[var(--color-accent-ink)]">
                        Maksimal 100 rangkap per order, disesuaikan ke 100.
                      </span>
                    )}
                  </label>

                  <div>
                    <span className="text-xs font-semibold text-[var(--color-secondary)]">
                      Mode cetak
                    </span>
                    <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-muted)] p-1">
                      {(
                        [
                          { value: "SINGLE_SIDED" as PrintMode, label: "1 Muka" },
                          { value: "DUPLEX" as PrintMode, label: "Bolak-Balik" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => onFormChange({ ...form, printMode: opt.value })}
                          className={`min-h-[44px] rounded-[var(--radius-sm)] px-2 text-xs font-semibold transition-colors sm:min-h-[32px] ${
                            form.printMode === opt.value
                              ? "bg-[var(--color-card)] text-[var(--color-primary)]"
                              : "text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <span className="text-xs font-semibold text-[var(--color-secondary)]">
                    Prioritas
                  </span>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-muted)] p-1">
                    <label
                      htmlFor="priority-regular"
                      className={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-xs font-semibold transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--color-primary)] sm:min-h-[34px] ${
                        !form.isRush
                          ? "bg-[var(--color-card)] text-[var(--color-primary)]"
                          : "text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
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
                      className={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-xs font-semibold transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--color-primary)] sm:min-h-[34px] ${
                        form.isRush
                          ? "bg-[var(--color-destructive-soft)] text-[var(--color-destructive-ink)]"
                          : "text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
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

                <div>
                  <label htmlFor="deadline-minutes" className="block">
                    <span className="text-xs font-semibold text-[var(--color-secondary)]">
                      Target ambil
                    </span>
                    <div className="relative mt-1.5">
                      <input
                        id="deadline-minutes"
                        name="deadlineMinutesFromNow"
                        type="number"
                        inputMode="numeric"
                        min={5}
                        max={10080}
                        step={5}
                        aria-describedby="deadline-hint"
                        value={deadlineDraft}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setDeadlineDraft(raw);
                          setDeadlineHint(null);
                          const parsed = Number(raw);
                          if (
                            raw !== "" &&
                            Number.isFinite(parsed) &&
                            parsed >= 5 &&
                            parsed <= 10080
                          ) {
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
                            setDeadlineHint("Diatur ke default 60 menit (batas 5-10080).");
                            if (form.deadlineMinutesFromNow !== 60) {
                              onFormChange({ ...form, deadlineMinutesFromNow: 60 });
                            }
                            return;
                          }
                          const rounded = Math.round(parsed);
                          const clamped = Math.min(10080, Math.max(5, rounded));
                          setDeadlineDraft(String(clamped));
                          if (clamped !== rounded) {
                            setDeadlineHint(
                              `Disesuaikan ke ${clamped} menit (maks. 7 hari / 10080 menit).`,
                            );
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
                        className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] py-2 pr-16 pl-3 text-base font-medium text-[var(--color-foreground)] tabular-nums sm:min-h-[38px] sm:text-sm"
                      />
                      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-[var(--color-muted-foreground)]">
                        menit
                      </span>
                    </div>
                  </label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {[
                      { label: "30 mnt", mins: 30 },
                      { label: "60 mnt", mins: 60 },
                      { label: "3 jam", mins: 180 },
                      { label: "24 jam", mins: 1440 },
                    ].map((preset) => (
                      <button
                        key={preset.mins}
                        type="button"
                        onClick={() => {
                          setDeadlineDraft(String(preset.mins));
                          setDeadlineHint(null);
                          onFormChange({ ...form, deadlineMinutesFromNow: preset.mins });
                        }}
                        className={`min-h-[44px] rounded-[var(--radius-sm)] border px-2.5 text-xs font-medium tabular-nums transition-colors lg:min-h-[28px] ${
                          form.deadlineMinutesFromNow === preset.mins
                            ? "border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]"
                            : "border-[var(--color-border)] bg-[var(--color-background)] text-[var(--color-secondary)] hover:bg-[var(--color-muted)]"
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <p
                    id="deadline-hint"
                    className={`mt-1 text-xs tabular-nums ${
                      deadlineHint
                        ? "font-medium text-[var(--color-accent-ink)]"
                        : "text-[var(--color-muted-foreground)]"
                    }`}
                  >
                    {deadlineHint ?? "Dari sekarang (hingga 7 hari / 10.080 menit)."}
                  </p>
                </div>

                {/* Akordeon Detail Pelanggan (Tertutup Default) */}
                <details className="group rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)]">
                  <summary className="flex min-h-[44px] list-none items-center justify-between gap-2 px-3 py-2 text-xs font-semibold text-[var(--color-secondary)] sm:min-h-[38px]">
                    <span>Detail pelanggan &amp; catatan (opsional)</span>
                    <ChevronDown
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0 text-[var(--color-muted-foreground)] transition-transform group-open:rotate-180"
                    />
                  </summary>
                  <div className="space-y-3 rounded-b-[var(--radius-md)] border-t border-[var(--color-border)] bg-[var(--color-card)] p-3">
                    <label htmlFor="customer-name" className="block">
                      <span className="text-xs font-semibold text-[var(--color-secondary)]">
                        Nama pelanggan (opsional)
                      </span>
                      <input
                        id="customer-name"
                        name="customerName"
                        type="text"
                        autoComplete="name"
                        value={form.customerName}
                        onChange={(e) =>
                          onFormChange({ ...form, customerName: e.target.value })
                        }
                        placeholder="Nama pelanggan"
                        className="mt-1 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-base text-[var(--color-foreground)] lg:min-h-[36px] lg:text-xs"
                      />
                    </label>

                    <label htmlFor="customer-phone" className="block">
                      <span className="text-xs font-semibold text-[var(--color-secondary)]">
                        No. WA (opsional)
                      </span>
                      <input
                        id="customer-phone"
                        name="customerPhone"
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        value={form.customerPhone}
                        onChange={(e) =>
                          onFormChange({ ...form, customerPhone: e.target.value })
                        }
                        placeholder="08xx-xxxx-xxxx"
                        className="mt-1 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-base text-[var(--color-foreground)] tabular-nums lg:min-h-[36px] lg:text-xs"
                      />
                    </label>

                    <label htmlFor="customer-note" className="block">
                      <span className="text-xs font-semibold text-[var(--color-secondary)]">
                        Catatan pelanggan (opsional)
                      </span>
                      <textarea
                        id="customer-note"
                        name="customerNote"
                        rows={2}
                        value={form.customerNote}
                        onChange={(e) =>
                          onFormChange({ ...form, customerNote: e.target.value })
                        }
                        placeholder="Contoh: Jilid soft cover biru, kalau ada link biru ubah ke BW saja."
                        className="mt-1 w-full resize-none rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-base text-[var(--color-foreground)] lg:text-xs"
                      />
                    </label>
                  </div>
                </details>

                {/* Tray Status Antrean Hidup */}
                <div className="rounded-[var(--radius-md)] bg-[var(--color-muted)] p-4 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-[var(--color-foreground)] tabular-nums">
                    <Clock
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 text-[var(--color-primary)]"
                    />
                    {liveQueueSummary.total === 0 ? (
                      <span>Antrean saat ini: Kosong (siap cetak)</span>
                    ) : (
                      <span>
                        Antrean saat ini: ~{liveQueueSummary.estMinutes} menit
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-[var(--color-muted-foreground)] tabular-nums">
                    Printer BW: {liveQueueSummary.bwCount} job · Printer Warna:{" "}
                    {liveQueueSummary.colorCount} job
                  </p>
                </div>

                <button
                  type="button"
                  onClick={onRunAudit}
                  disabled={!activeInspection || isBusyLoading}
                  title="Periksa dokumen (Ctrl/Cmd+Enter)"
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-primary)] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--color-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[42px]"
                >
                  {isAuditing && (
                    <RefreshCw aria-hidden="true" className="h-4 w-4 animate-spin" />
                  )}
                  <span>
                    {isAuditing
                      ? "Memeriksa Dokumen..."
                      : isInspecting
                        ? "Memindai PDF..."
                        : "Periksa Dokumen"}
                  </span>
                </button>
              </div>
            </section>
          </div>
        </div>
      ) : (
        /* STATE AKTIF: SPLIT 2 KOLOM (55% / 45%) */
        <div className="mx-auto max-w-[1440px] space-y-4 p-3 pb-6 sm:p-6">
          {/* Desktop Context Header */}
          <div className="hidden flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] px-5 py-4 lg:flex">
            <div className="flex min-w-0 items-center gap-3">
              <span className="mono shrink-0 rounded-[var(--radius-sm)] bg-[var(--color-primary-soft)] px-2 py-1 text-xs font-semibold text-[var(--color-primary)]">
                {activeOrder.orderCode}
              </span>
              <h1
                title={currentFileName}
                className="truncate text-sm font-bold text-[var(--color-foreground)] tabular-nums"
              >
                {currentFileName} · {displayInspection?.pageCount ?? activeOrder.pageCount} hal. x{" "}
                {effectiveCopies} ({printModeLabel(effectivePrintMode)}) ·{" "}
                {bindingLabel(effectiveBinding)}
                {coverSuffix}
              </h1>
              {effectiveIsRush &&
                effectiveDecisions.rushDecision !== "REJECT_RUSH_TO_REGULAR" && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--color-destructive-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--color-destructive-ink)]">
                  <Clock aria-hidden="true" className="h-3 w-3" />
                  Kilat
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-3">
              {renderStatusPill(activeOrder.status)}
              <button
                type="button"
                onClick={onNewOrder}
                disabled={isBusyLoading || isCommitting}
                className="min-h-[36px] rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-xs font-semibold text-[var(--color-secondary)] transition-colors hover:bg-[var(--color-muted)] disabled:opacity-50"
              >
                Ganti dokumen
              </button>
            </div>
          </div>

          {/* Mobile 3-Segment View Switcher */}
          <div
            role="tablist"
            aria-label="Tampilan pemeriksaan mobile"
            className="grid grid-cols-3 gap-1 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-muted)] p-1 lg:hidden"
          >
            {(
              [
                { id: "dokumen", label: "Dokumen" },
                { id: "bukti", label: `Bukti PDF (${flaggedCount})` },
                { id: "keputusan", label: "Keputusan" },
              ] as Array<{ id: MobileAuditTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={mobileTab === tab.id}
                onClick={() => setMobileTab(tab.id)}
                className={`min-h-[44px] rounded-[var(--radius-sm)] px-2 py-1.5 text-xs font-semibold transition-colors tabular-nums ${
                  mobileTab === tab.id
                    ? "bg-[var(--color-card)] text-[var(--color-primary)]"
                    : "text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Mobile Tab: Dokumen */}
          {mobileTab === "dokumen" && (
            <section className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] p-4 lg:hidden">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="mono text-xs font-bold text-[var(--color-primary)]">
                      {activeOrder.orderCode}
                    </span>
                    {renderStatusPill(activeOrder.status)}
                  </div>
                  <h2
                    title={currentFileName}
                    className="mt-1.5 truncate text-sm font-bold text-[var(--color-foreground)]"
                  >
                    {currentFileName}
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)] tabular-nums">
                    {displayInspection?.pageCount ?? activeOrder.pageCount} halaman ·{" "}
                    {displayInspection?.paperSizes.join(" + ") ?? "A4"} ·{" "}
                    {bindingLabel(effectiveBinding)}
                    {coverSuffix}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onNewOrder}
                  disabled={isBusyLoading || isCommitting}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-xs font-semibold text-[var(--color-secondary)]"
                >
                  Ganti dokumen
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isBusyLoading}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-primary)] px-3 py-2 text-xs font-semibold text-white"
                >
                  <Upload aria-hidden="true" className="h-3.5 w-3.5" />
                  Unggah PDF baru
                </button>
              </div>

              <div className="border-t border-[var(--color-border)] pt-3">
                {renderSampleChips()}
              </div>
            </section>
          )}

          {/* Split 2 Kolom Desktop */}
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Kolom Kiri (7 cols ~58%): Meja Bukti PDF */}
            <section
              className={`space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] p-4 sm:p-5 lg:col-span-7 ${
                mobileTab === "bukti" ? "block" : "hidden lg:block"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-[var(--color-foreground)]">
                    Meja bukti PDF
                  </h2>
                  <p className="mt-1 max-w-[65ch] text-xs text-[var(--color-muted-foreground)]">
                    Garis merah putus-putus menandai batas aman jilid 15 mm. Klik halaman untuk memperbesar.
                  </p>
                </div>

                <div className="inline-flex rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-muted)] p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setPageFilter("flagged")}
                    className={`min-h-[44px] rounded-[var(--radius-sm)] px-3 py-1 font-semibold tabular-nums transition-colors lg:min-h-[32px] ${
                      pageFilter === "flagged"
                        ? "bg-[var(--color-card)] text-[var(--color-primary)]"
                        : "text-[var(--color-muted-foreground)]"
                    }`}
                  >
                    Bermasalah ({flaggedCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPageFilter("all")}
                    className={`min-h-[44px] rounded-[var(--radius-sm)] px-3 py-1 font-semibold tabular-nums transition-colors lg:min-h-[32px] ${
                      pageFilter === "all"
                        ? "bg-[var(--color-card)] text-[var(--color-primary)]"
                        : "text-[var(--color-muted-foreground)]"
                    }`}
                  >
                    Semua ({displayInspection?.pageCount ?? 0})
                  </button>
                </div>
              </div>

              {/* Chip Metrik Ringkas (tabular-nums, bukan mono) */}
              <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                <span className="rounded-[var(--radius-sm)] bg-[var(--color-muted)] px-2.5 py-1 text-[var(--color-secondary)]">
                  BW: <strong className="font-semibold text-[var(--color-foreground)]">{displayInspection?.bwPages ?? 0}</strong>
                </span>
                <span className="rounded-[var(--radius-sm)] bg-[var(--color-accent-soft)] px-2.5 py-1 text-[var(--color-accent-ink)]">
                  Link Biru: <strong className="font-semibold">{displayInspection?.accidentalColorPages ?? 0}</strong>
                </span>
                <span className="rounded-[var(--radius-sm)] bg-[var(--color-primary-soft)] px-2.5 py-1 text-[var(--color-primary)]">
                  Warna Penuh: <strong className="font-semibold">{displayInspection?.fullColorPages ?? 0}</strong>
                </span>
                {paperCounts.f4 > 0 && (
                  <span className="rounded-[var(--radius-sm)] bg-[var(--color-accent-soft)] px-2.5 py-1 text-[var(--color-accent-ink)]">
                    F4: <strong className="font-semibold">{paperCounts.f4}</strong>
                  </span>
                )}
                {paperCounts.letter > 0 && (
                  <span className="rounded-[var(--radius-sm)] bg-[var(--color-muted)] px-2.5 py-1 text-[var(--color-secondary)]">
                    Letter: <strong className="font-semibold text-[var(--color-foreground)]">{paperCounts.letter}</strong>
                  </span>
                )}
                {bindingEnabled && (
                  <span
                    className={`rounded-[var(--radius-sm)] px-2.5 py-1 ${
                      (displayInspection?.marginRiskPages.length ?? 0) > 0
                        ? "bg-[var(--color-destructive-soft)] text-[var(--color-destructive-ink)]"
                        : "bg-[var(--color-muted)] text-[var(--color-secondary)]"
                    }`}
                  >
                    Margin &lt;15mm:{" "}
                    <strong className="font-semibold">
                      {displayInspection?.marginRiskPages.length ?? 0}
                    </strong>
                  </span>
                )}
              </div>

              {pageFilter === "flagged" && flaggedCount === 0 ? (
                <div className="space-y-2.5 rounded-[var(--radius-md)] border border-dashed border-[var(--color-border)] bg-[var(--color-background)] p-6 text-center text-xs text-[var(--color-muted-foreground)]">
                  <p className="font-medium text-[var(--color-foreground)]">
                    Semua halaman aman tanpa temuan masalah
                  </p>
                  <button
                    type="button"
                    onClick={() => setPageFilter("all")}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--color-primary)] transition-colors hover:bg-[var(--color-primary-soft)] lg:min-h-[34px]"
                  >
                    Lihat semua halaman
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {previewPages.map((page) => renderThumbnailCard(page, false))}
                </div>
              )}

              {pageFilter === "flagged" && flaggedCount > previewPages.length && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-muted-foreground)] tabular-nums">
                  <span>
                    Menampilkan {previewPages.length} dari {flaggedCount} halaman
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAllFlagged(true)}
                    className="min-h-[44px] rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--color-primary)] transition-colors hover:bg-[var(--color-primary-soft)] lg:min-h-[34px]"
                  >
                    Tampilkan semua
                  </button>
                </div>
              )}

              {pageFilter === "all" &&
                displayInspection &&
                displayInspection.pages.length > showAllLimit && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-muted-foreground)] tabular-nums">
                    <span>
                      Menampilkan {previewPages.length} dari{" "}
                      {displayInspection.pages.length} halaman
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAllLimit(displayInspection.pages.length)}
                      className="min-h-[44px] rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--color-primary)] transition-colors hover:bg-[var(--color-primary-soft)] lg:min-h-[34px]"
                    >
                      Tampilkan semua
                    </button>
                  </div>
                )}
            </section>

            {/* Kolom Kanan (5 cols ~42%, sticky desktop): Kartu Stop-Before-Print */}
            <div
              className={`space-y-3 lg:sticky lg:top-[76px] lg:col-span-5 lg:max-h-[calc(100dvh-216px)] lg:overflow-y-auto ${
                mobileTab === "keputusan" ? "block" : "hidden lg:block"
              }`}
            >
              {/* Mobile Compact Context Strip + Horizontal Thumbnail Strip */}
              <div className="space-y-3 lg:hidden">
                <div className="flex items-center justify-between gap-2 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="mono text-xs font-bold text-[var(--color-primary)]">
                        {activeOrder.orderCode}
                      </span>
                      {renderStatusPill(activeOrder.status)}
                    </div>
                    <p
                      title={currentFileName}
                      className="mt-0.5 truncate text-xs font-medium text-[var(--color-foreground)]"
                    >
                      {currentFileName}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onNewOrder}
                    className="min-h-[44px] shrink-0 rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-background)] px-3 text-xs font-semibold text-[var(--color-secondary)]"
                  >
                    Ganti
                  </button>
                </div>

                {previewPages.length > 0 && (
                  <div className="-mx-3 flex gap-2.5 overflow-x-auto px-3 pb-1">
                    {previewPages.slice(0, 4).map((page) => renderThumbnailCard(page, true))}
                  </div>
                )}
              </div>

              {/* Kartu Keputusan HITL: Stop-Before-Print */}
              <section
                className={`overflow-clip rounded-[var(--radius-lg)] bg-[var(--color-card)] ${
                  activeOrder.status === "AWAITING_APPROVAL"
                    ? "border border-[var(--color-accent)]"
                    : activeOrder.status === "APPROVED"
                      ? "border border-[var(--color-success)]"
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
                  className={`flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 ${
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
                    <span>Cek Sebelum Cetak</span>
                  </div>
                  <span className="rounded-[var(--radius-sm)] bg-[var(--color-card)]/90 px-2 py-0.5 text-xs font-bold">
                    {orderStatusLabel(activeOrder.status)}
                  </span>
                </div>

                {/* F-4: Jalur Cepat BW banner for clean monochrome orders */}
                {isCleanBwFastTrack && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-success-border)] bg-[var(--color-success-soft)] px-4 py-2.5 text-xs text-[var(--color-success-ink-strong)]">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />
                      Jalur Cepat BW: Semua halaman aman, siap langsung cetak
                    </span>
                    <button
                      type="button"
                      disabled={isCommitting}
                      onClick={onApprove}
                      className="min-h-[44px] rounded-[var(--radius-md)] bg-[var(--color-success)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 lg:min-h-[32px]"
                    >
                      Setujui &amp; Terbitkan Tiket
                    </button>
                  </div>
                )}

                <div className="space-y-4 p-4">
                  {/* Catatan Pelanggan (Baca-saja) */}
                  {activeOrder.customerNote.trim().length > 0 && (
                    <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-2.5 text-xs">
                      <div className="font-semibold text-[var(--color-secondary)]">
                        Catatan pelanggan
                      </div>
                      <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[var(--color-foreground)]">
                        {activeOrder.customerNote}
                      </p>
                      {(parsedNoteHints?.suggestedBindingType &&
                        parsedNoteHints.suggestedBindingType !== activeOrder.bindingType) ||
                      (parsedNoteHints?.suggestedCoverColor &&
                        parsedNoteHints.suggestedCoverColor !== activeOrder.coverColor) ? (
                        <p className="mt-1.5 text-[11px] font-medium text-[var(--color-accent-ink)]">
                          Pilihan form tetap dipakai tanpa mengubah tarif/stok otomatis: jilid{" "}
                          {bindingLabel(activeOrder.bindingType)}
                          {activeOrder.coverColor !== "NONE"
                            ? `, cover ${coverColorLabel(activeOrder.coverColor)}`
                            : ""}
                          .
                        </p>
                      ) : null}
                    </div>
                  )}

                  {/* Daftar Risiko */}
                  {displayRisks.length > 0 && (
                    <div className="space-y-2">
                      {displayRisks.map((risk) => {
                        const style = getRiskRowStyle(risk.severity);
                        const RiskIcon = style.Icon;
                        return (
                          <div
                            key={risk.id}
                            className={`flex items-start gap-2 rounded-[var(--radius-md)] border px-3 py-2 text-xs ${style.container}`}
                          >
                            <RiskIcon aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`rounded-[var(--radius-sm)] px-2 py-0.5 text-xs font-bold ${style.badge}`}
                                >
                                  {style.label}
                                </span>
                                <strong className="font-semibold">{risk.title}</strong>
                              </div>
                              <p className="mt-1 text-xs leading-relaxed opacity-95">
                                {risk.detail}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Toggle Switch Interaktif */}
                  {(hasEcoSavingsOption || hasMarginRisk || hasMixedPaper || needsShortStockBlock) && (
                    <div className="space-y-2">
                      {hasEcoSavingsOption && (
                        <label
                          htmlFor="hitl-convert-eco"
                          className={`flex min-h-[44px] items-start justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-2.5 text-xs transition-colors ${
                            isLocked ? "opacity-75" : "cursor-pointer hover:bg-[var(--color-muted)]/70"
                          }`}
                        >
                          <span className="flex items-start gap-2.5">
                            <HitlToggleSwitch
                              id="hitl-convert-eco"
                              name="convertAccidentalColorToBw"
                              disabled={isLocked}
                              checked={effectiveDecisions.convertAccidentalColorToBw}
                              onChange={(checked) =>
                                onDecisionsChange({
                                  ...decisions,
                                  convertAccidentalColorToBw: checked,
                                })
                              }
                            />
                            <span className="leading-snug text-[var(--color-foreground)]">
                              Cetak{" "}
                              <strong className="font-semibold tabular-nums">
                                {displayInspection?.accidentalColorPages ?? 0}
                              </strong>{" "}
                              halaman link biru sebagai hitam-putih
                            </span>
                          </span>
                          <strong className="shrink-0 font-bold text-[var(--color-success)] tabular-nums">
                            -{formatRupiah(potentialEcoSavings)}
                          </strong>
                        </label>
                      )}

                      {hasMarginRisk && (
                        <label
                          htmlFor="hitl-autoscale"
                          className={`flex min-h-[44px] items-start justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-2.5 text-xs transition-colors ${
                            isLocked ? "opacity-75" : "cursor-pointer hover:bg-[var(--color-muted)]/70"
                          }`}
                        >
                          <span className="flex items-start gap-2.5">
                            <HitlToggleSwitch
                              id="hitl-autoscale"
                              name="autoScaleNarrowMargin"
                              disabled={isLocked}
                              checked={effectiveDecisions.autoScaleNarrowMargin}
                              onChange={(checked) =>
                                onDecisionsChange({
                                  ...decisions,
                                  autoScaleNarrowMargin: checked,
                                })
                              }
                            />
                            <span className="leading-snug text-[var(--color-foreground)]">
                              Kecilkan otomatis <strong className="tabular-nums">94%</strong>{" "}
                              untuk halaman berisiko terpotong jilid
                            </span>
                          </span>
                          {effectiveDecisions.autoScaleNarrowMargin ? (
                            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--color-muted-foreground)]">
                              <Ruler aria-hidden="true" className="h-3 w-3" />
                              Aman jilid
                            </span>
                          ) : (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--color-destructive-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--color-destructive-ink)]">
                              <AlertTriangle aria-hidden="true" className="h-3 w-3" />
                              Risiko terpotong
                            </span>
                          )}
                        </label>
                      )}

                      {hasMixedPaper && (
                        <label
                          htmlFor="hitl-split-trays"
                          className={`flex min-h-[44px] items-start justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-2.5 text-xs transition-colors ${
                            isLocked ? "opacity-75" : "cursor-pointer hover:bg-[var(--color-muted)]/70"
                          }`}
                        >
                          <span className="flex items-start gap-2.5">
                            <HitlToggleSwitch
                              id="hitl-split-trays"
                              name="splitPaperTrays"
                              disabled={isLocked}
                              checked={effectiveDecisions.splitPaperTrays}
                              onChange={(checked) =>
                                onDecisionsChange({
                                  ...decisions,
                                  splitPaperTrays: checked,
                                })
                              }
                            />
                            <span className="leading-snug text-[var(--color-foreground)]">
                              Pisahkan baki kertas {mixedPaperLabel} di tiket mesin
                            </span>
                          </span>
                          <span className="shrink-0 text-xs font-medium text-[var(--color-muted-foreground)]">
                            Cegah potong
                          </span>
                        </label>
                      )}

                      {needsShortStockBlock && (
                        <div
                          role="alert"
                          className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive-border)] bg-[var(--color-destructive-surface-subtle)] px-3 py-2.5 text-xs text-[var(--color-destructive-ink-strong)]"
                        >
                          <div className="flex items-start gap-2">
                            <AlertTriangle
                              aria-hidden="true"
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-destructive)]"
                            />
                            <span>
                              Stok bahan tidak mencukupi. Restok bahan di tab Stok &amp; Tarif terlebih dahulu atau klik Tahan &amp; Kirim WA.
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={onJumpToInventory}
                            className="inline-flex min-h-[44px] shrink-0 items-center rounded-[var(--radius-sm)] border border-[var(--color-destructive-border)] bg-[var(--color-card)] px-3 py-1 text-xs font-semibold text-[var(--color-destructive-ink)] hover:bg-[var(--color-destructive-soft)] lg:min-h-[36px]"
                          >
                            Buka Tab Stok
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Panel Order Kilat (R2-02: amber/neutral when no conflict, red when conflict) */}
                  {showRushPanel && (
                    <div
                      className={`space-y-2.5 rounded-[var(--radius-md)] border p-3 text-xs ${
                        rushConflict
                          ? "border-[var(--color-destructive-border)] bg-[var(--color-destructive-surface-subtle)]"
                          : "border-[var(--color-accent-border)] bg-[var(--color-accent-soft)]/50"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div
                          className={`flex items-center gap-1.5 font-bold ${
                            rushConflict
                              ? "text-[var(--color-destructive-ink)]"
                              : "text-[var(--color-accent-ink)]"
                          }`}
                        >
                          <Clock aria-hidden="true" className="h-3.5 w-3.5" />
                          {rushConflict
                            ? "Simulasi konflik order kilat"
                            : effectiveDecisions.rushDecision === "REJECT_RUSH_TO_REGULAR"
                              ? "Order dialihkan ke antrean reguler"
                              : "Pengaturan prioritas order kilat"}
                        </div>
                        <button
                          type="button"
                          onClick={onJumpToQueue}
                          className="inline-flex min-h-[44px] items-center text-xs font-semibold text-[var(--color-primary)] underline underline-offset-2 lg:min-h-[28px]"
                        >
                          Lihat di Antrean 3 Mesin
                        </button>
                      </div>

                      {rushConflict &&
                      effectiveSchedule?.impactedOrders &&
                      effectiveSchedule.impactedOrders.length > 0 ? (
                        <ul className="space-y-1.5">
                          {effectiveSchedule.impactedOrders.map((imp) => (
                            <li
                              key={imp.orderId}
                              className="rounded-[var(--radius-sm)] border border-[var(--color-destructive-border)] bg-[var(--color-card)] px-2.5 py-1.5 text-[var(--color-destructive-ink-strong)] tabular-nums"
                            >
                              <strong className="mono">{imp.orderCode}</strong> a.n.{" "}
                              <strong>{imp.customerName}</strong> telat{" "}
                              <strong>{imp.delayMinutes} menit</strong> dari deadline{" "}
                              {formatTimeWib(imp.deadlineAt)} (estimasi baru{" "}
                              {formatTimeWib(imp.newEndAt)} WIB)
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-[var(--color-secondary)]">
                          {effectiveDecisions.rushDecision === "REJECT_RUSH_TO_REGULAR"
                            ? "Biaya kilat dihapus dan order dijadwalkan reguler tanpa menggeser antrean eksisting."
                            : "Order ini ditandai prioritas kilat. Pastikan keputusan antrean sebelum mencetak."}
                        </p>
                      )}

                      <div className="grid grid-cols-1 gap-1.5">
                        {(
                          [
                            {
                              value: "ACCEPT_AND_PREEMPT" as RushDecision,
                              label: "Terima & geser antrean",
                              desc: "Dahulukan order ini di depan antrean dan tandai order terdampak.",
                            },
                            {
                              value: "REJECT_RUSH_TO_REGULAR" as RushDecision,
                              label: "Tolak kilat (masuk reguler)",
                              desc: "Jaga deadline order lain dan hapus biaya kilat.",
                            },
                            {
                              value: "HOLD_AND_WA" as RushDecision,
                              label: "Tahan order & konfirmasi WA",
                              desc: "Jangan ubah antrean/stok, kirim opsi jadwal lewat WA.",
                            },
                          ] as const
                        ).map((opt) => (
                          <label
                            key={opt.value}
                            htmlFor={`rush-decision-${opt.value}`}
                            className={`flex min-h-[44px] items-start gap-2 rounded-[var(--radius-sm)] border px-2.5 py-2 transition-colors ${
                              effectiveDecisions.rushDecision === opt.value
                                ? "border-[var(--color-primary)] bg-[var(--color-card)]"
                                : "border-[var(--color-border)] bg-[var(--color-card)]/70"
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
                              <span className="text-xs text-[var(--color-muted-foreground)]">
                                {opt.desc}
                              </span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Alasan Override Operator */}
                  <label htmlFor="hitl-override-reason" className="block">
                    <span className="text-xs font-semibold text-[var(--color-secondary)]">
                      Catatan operator (opsional)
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
                      placeholder="Dicatat di log keputusan operator..."
                      className="mt-1 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-base text-[var(--color-foreground)] disabled:bg-[var(--color-background)] disabled:text-[var(--color-muted-foreground)] lg:min-h-[36px] lg:text-xs"
                    />
                  </label>

                  {/* R2-04: Mandatory manual confirmation for UNSUPPORTED_NOTE_DIRECTIVE */}
                  {hasUnsupportedDirective && activeOrder.status === "AWAITING_APPROVAL" && (
                    <label
                      htmlFor="manual-note-check"
                      className="flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] px-3 py-2.5 text-xs font-medium text-[var(--color-accent-ink)]"
                    >
                      <input
                        id="manual-note-check"
                        type="checkbox"
                        checked={manualNoteChecked}
                        onChange={(e) => setManualNoteChecked(e.target.checked)}
                        className="mt-0.5 accent-[var(--color-primary)]"
                      />
                      <span>
                        Saya sudah mengecek catatan khusus pelanggan secara manual.
                      </span>
                    </label>
                  )}

                  {/* F-4: Sticky bottom summary + CTA tray for 1280x720 desktop */}
                  <div className="space-y-3 rounded-[var(--radius-md)] bg-[var(--color-muted)] p-3.5 lg:sticky lg:bottom-0 lg:z-10 lg:border lg:border-[var(--color-border)] lg:bg-[var(--color-card)]">
                    {currentEtaIso && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 text-[var(--color-secondary)]">
                          <Clock
                            aria-hidden="true"
                            className={`h-3.5 w-3.5 shrink-0 ${
                              hasEtaShift
                                ? "text-[var(--color-destructive)]"
                                : "text-[var(--color-primary)]"
                            }`}
                          />
                          Estimasi selesai
                        </span>
                        <span className="inline-flex flex-wrap items-center gap-1.5 tabular-nums">
                          {hasEtaShift && previousEtaIso ? (
                            <>
                              <span className="text-[var(--color-muted-foreground)] line-through">
                                {formatTimeWib(previousEtaIso)} WIB
                              </span>
                              <span className="text-[var(--color-muted-foreground)]">
                                menjadi
                              </span>
                              <strong className="font-bold text-[var(--color-destructive-ink)]">
                                {formatTimeWib(currentEtaIso)} WIB
                              </strong>
                              {etaDeltaMinutes !== 0 && (
                                <span className="rounded-[var(--radius-sm)] bg-[var(--color-destructive-soft)] px-2 py-0.5 text-xs font-bold text-[var(--color-destructive-ink)]">
                                  {etaDeltaMinutes > 0
                                    ? `+${etaDeltaMinutes}`
                                    : etaDeltaMinutes}{" "}
                                  mnt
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
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--color-secondary)]">
                        <span className="inline-flex items-center gap-1">
                          <Printer
                            aria-hidden="true"
                            className="h-3 w-3 text-[var(--color-primary)]"
                          />
                          BW: <strong className="mono text-[var(--color-foreground)]">{liveSplit.bwRanges}</strong>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Layers
                            aria-hidden="true"
                            className="h-3 w-3 text-[var(--color-info)]"
                          />
                          Warna: <strong className="mono text-[var(--color-foreground)]">{liveSplit.colorRanges}</strong>
                        </span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock
                            aria-hidden="true"
                            className="h-3 w-3 text-[var(--color-accent)]"
                          />
                          Jilid: <strong className="text-[var(--color-foreground)]">{liveSplit.bindingMinutes} menit</strong>
                        </span>
                      </div>
                    )}

                    {/* R2-06: Clear per-line quote breakdown */}
                    {liveQuote && liveQuote.lines.length > 0 && (
                      <ul className="space-y-1 border-t border-[var(--color-border)] pt-2 text-[11px] text-[var(--color-secondary)] tabular-nums">
                        {liveQuote.lines.map((line, idx) => (
                          <li key={`${line.label}-${idx}`} className="flex justify-between gap-2">
                            <span className="truncate">
                              {line.label} ({line.qty} x {formatRupiah(line.unitPrice)})
                            </span>
                            <span className="shrink-0 font-medium text-[var(--color-foreground)]">
                              {formatRupiah(line.subtotal)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className="flex flex-wrap items-end justify-between gap-2 pt-0.5">
                      <div>
                        <div className="text-xs text-[var(--color-muted-foreground)] tabular-nums">
                          Total ({activeOrder.pageCount} hal. x {effectiveCopies} ·{" "}
                          {bindingLabel(activeOrder.bindingType)})
                        </div>
                        {showRushPanel && !rushApplied && activeOrder.status === "AWAITING_APPROVAL" && (
                          <div className="mt-0.5 text-[11px] text-[var(--color-muted-foreground)] tabular-nums">
                            Estimasi Reguler: {formatRupiah(displayFinalTotal)} (atau Kilat +
                            {formatRupiah(rushFeeRate)} ={" "}
                            {formatRupiah(displayFinalTotal + rushFeeRate)})
                          </div>
                        )}
                        {displaySavings > 0 && (
                          <div className="mt-1 flex flex-wrap items-center gap-2 tabular-nums">
                            <span className="text-xs text-[var(--color-muted-foreground)] line-through">
                              {formatRupiah(displayStandardTotal)}
                            </span>
                            <span className="rounded-[var(--radius-sm)] bg-[var(--color-success-soft)] px-2 py-0.5 text-xs font-bold text-[var(--color-success-ink)]">
                              Hemat {formatRupiah(displaySavings)} dari konversi link biru
                            </span>
                          </div>
                        )}
                      </div>
                      <div className="text-2xl font-bold tracking-tight text-[var(--color-foreground)] tabular-nums">
                        {formatRupiah(displayFinalTotal)}
                      </div>
                    </div>

                    {/* Desktop Action Buttons inside sticky tray */}
                    {activeOrder.status === "AWAITING_APPROVAL" && (
                      showRushPanel ? (
                        <div className="hidden pt-1 lg:flex">
                          <button
                            type="button"
                            disabled={
                              isCommitting ||
                              (effectiveDecisions.rushDecision !== "HOLD_AND_WA" &&
                                (needsShortStockBlock || needsManualNoteCheck))
                            }
                            onClick={
                              effectiveDecisions.rushDecision === "HOLD_AND_WA"
                                ? onHold
                                : onApprove
                            }
                            className={`inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-[var(--radius-md)] px-4 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                              effectiveDecisions.rushDecision === "HOLD_AND_WA"
                                ? "border border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)] hover:opacity-90"
                                : "bg-[var(--color-primary)] text-white hover:bg-[var(--color-primary-hover)]"
                            }`}
                          >
                            {effectiveDecisions.rushDecision === "HOLD_AND_WA" ? (
                              <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
                            ) : (
                              <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
                            )}
                            {isCommitting
                              ? "Memproses..."
                              : effectiveDecisions.rushDecision === "HOLD_AND_WA"
                                ? "Tahan Order & Siapkan Pesan WA"
                                : effectiveDecisions.rushDecision === "REJECT_RUSH_TO_REGULAR"
                                  ? "Setujui Reguler & Terbitkan Tiket"
                                  : "Setujui Kilat & Terbitkan Tiket"}
                          </button>
                        </div>
                      ) : (
                        <div className="hidden items-center justify-end gap-3 pt-1 lg:flex">
                          <button
                            type="button"
                            disabled={isCommitting}
                            onClick={onHold}
                            className="inline-flex min-h-[40px] items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-4 py-2 text-xs font-semibold text-[var(--color-secondary)] transition-colors hover:bg-[var(--color-muted)] disabled:opacity-50"
                          >
                            <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
                            {isCommitting ? "Memproses..." : "Tahan & Kirim WA"}
                          </button>
                          <button
                            type="button"
                            disabled={isCommitting || needsShortStockBlock || needsManualNoteCheck}
                            title={
                              needsShortStockBlock
                                ? "Stok bahan tidak mencukupi, restok terlebih dahulu atau tahan via WA"
                                : needsManualNoteCheck
                                  ? "Centang konfirmasi catatan khusus terlebih dahulu"
                                  : undefined
                            }
                            onClick={onApprove}
                            className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--color-primary)] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--color-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
                            {isCommitting
                              ? "Menerbitkan tiket..."
                              : "Setujui & Terbitkan Tiket"}
                          </button>
                        </div>
                      )
                    )}
                  </div>

                  {/* Konflik Versi Antrean (HTTP 409) */}
                  {queueConflictMessage && activeOrder.status === "AWAITING_APPROVAL" && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive-border)] bg-[var(--color-destructive-soft)] px-3 py-2.5 text-xs text-[var(--color-destructive-ink-strong)]"
                    >
                      <AlertTriangle
                        aria-hidden="true"
                        className="mt-0.5 h-3.5 w-3.5 shrink-0"
                      />
                      <span>{queueConflictMessage}</span>
                    </div>
                  )}

                  {activeOrder.status === "APPROVED" && (
                    <div className="flex flex-col gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-success-border)] bg-[var(--color-success-soft)] p-3 text-xs text-[var(--color-success-ink-strong)]">
                      <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                        <span className="flex items-center gap-2">
                          <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />
                          Order disetujui. Stok &amp; antrean telah diperbarui.
                        </span>
                        <select
                          aria-label="Status pembayaran order"
                          value={activeOrder.paymentStatus ?? "UNPAID"}
                          onChange={(e) => {
                            void onUpdatePaymentStatus(
                              activeOrder.id,
                              e.target.value as PaymentStatus,
                            );
                          }}
                          className="min-h-[44px] rounded-[var(--radius-sm)] border border-[var(--color-success-border)] bg-[var(--color-card)] px-2 text-xs font-semibold text-[var(--color-foreground)] lg:min-h-[30px]"
                        >
                          <option value="UNPAID">{paymentStatusLabel("UNPAID")}</option>
                          <option value="DP">{paymentStatusLabel("DP")}</option>
                          <option value="PAID">{paymentStatusLabel("PAID")}</option>
                        </select>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={`/api/orders/${activeOrder.id}/ticket`}
                          download={`Tiket-${activeOrder.orderCode.replace(/^#/, "")}.pdf`}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--color-primary)] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--color-primary-hover)] lg:min-h-[34px]"
                        >
                          <Download aria-hidden="true" className="h-3.5 w-3.5" />
                          Unduh Tiket Kerja PDF
                        </a>
                        <button
                          type="button"
                          onClick={() => onPrintReceipt(activeOrder)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--color-secondary)] transition-colors hover:bg-[var(--color-muted)] lg:min-h-[34px]"
                        >
                          <Printer aria-hidden="true" className="h-3.5 w-3.5" />
                          Cetak Struk
                        </button>
                        {latestWa && (
                          <button
                            type="button"
                            onClick={() => onOpenWa(latestWa)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-success-border)] bg-[var(--color-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--color-success-ink)] transition-colors hover:bg-[var(--color-success-surface-subtle)] lg:min-h-[34px]"
                          >
                            <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
                            Lihat preview WA
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {activeOrder.status === "HELD" && (
                    <div className="flex flex-col gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] p-3 text-xs text-[var(--color-accent-ink)]">
                      <div className="font-medium">
                        Order ditahan untuk konfirmasi pelanggan.{" "}
                        <strong>Tidak ada stok atau antrean mesin yang diubah.</strong>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onReviseOrder(activeOrder)}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--color-primary)] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--color-primary-hover)] lg:min-h-[34px]"
                        >
                          Buat Revisi / Order Baru
                        </button>
                        <button
                          type="button"
                          disabled={isCommitting}
                          onClick={onCancelOrder}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-destructive-border)] bg-[var(--color-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--color-destructive-ink)] transition-colors hover:bg-[var(--color-destructive-soft)] disabled:opacity-50 lg:min-h-[34px]"
                        >
                          Batalkan Order
                        </button>
                        {latestWa && (
                          <button
                            type="button"
                            onClick={() => onOpenWa(latestWa)}
                            className="inline-flex min-h-[44px] w-fit items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-accent)] bg-[var(--color-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--color-accent-ink)] transition-colors hover:bg-[var(--color-background)] lg:min-h-[34px]"
                          >
                            <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
                            Lihat pesan WA konfirmasi
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {activeOrder.status === "REJECTED" && (
                    <div className="flex flex-col gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-destructive-border)] bg-[var(--color-destructive-soft)] p-3 text-xs text-[var(--color-destructive-ink-strong)]">
                      <div className="font-medium">
                        Order ini telah dibatalkan. Tidak ada stok atau antrean mesin yang diubah.
                      </div>
                      <button
                        type="button"
                        onClick={() => onReviseOrder(activeOrder)}
                        className="inline-flex min-h-[44px] w-fit items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--color-primary)] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--color-primary-hover)] lg:min-h-[34px]"
                      >
                        Buat Order Baru
                      </button>
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>

          {/* Mobile Sticky Bottom Action Dock */}
          {activeOrder.status === "AWAITING_APPROVAL" && (
            <div
              className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--color-border)] bg-[var(--color-card)] px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] lg:hidden"
              style={{ boxShadow: "0 -4px 16px rgba(15, 23, 42, 0.08)" }}
            >
              <div className="mx-auto flex max-w-lg items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-[var(--color-muted-foreground)]">
                    <span>Total</span>
                    {displaySavings > 0 && (
                      <span className="rounded-[var(--radius-sm)] bg-[var(--color-success-soft)] px-2 py-0.5 text-xs font-bold text-[var(--color-success-ink)] tabular-nums">
                        Hemat {formatRupiah(displaySavings)}
                      </span>
                    )}
                  </div>
                  <div className="text-lg font-bold leading-tight text-[var(--color-foreground)] tabular-nums">
                    {formatRupiah(displayFinalTotal)}
                  </div>
                </div>

                {showRushPanel ? (
                  <button
                    type="button"
                    disabled={
                      isCommitting ||
                      (effectiveDecisions.rushDecision !== "HOLD_AND_WA" &&
                        (needsShortStockBlock || needsManualNoteCheck))
                    }
                    onClick={
                      effectiveDecisions.rushDecision === "HOLD_AND_WA"
                        ? onHold
                        : onApprove
                    }
                    className={`inline-flex h-12 shrink-0 items-center justify-center rounded-[var(--radius-md)] px-4 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                      effectiveDecisions.rushDecision === "HOLD_AND_WA"
                        ? "border border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]"
                        : "bg-[var(--color-primary)] text-white"
                    }`}
                  >
                    {isCommitting
                      ? "Proses..."
                      : effectiveDecisions.rushDecision === "HOLD_AND_WA"
                        ? "Tahan & Siapkan WA"
                        : effectiveDecisions.rushDecision === "REJECT_RUSH_TO_REGULAR"
                          ? "Setujui Reguler"
                          : "Setujui Kilat"}
                  </button>
                ) : (
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={isCommitting}
                      onClick={onHold}
                      className="inline-flex h-12 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 text-xs font-semibold text-[var(--color-secondary)] disabled:opacity-50"
                    >
                      Tahan WA
                    </button>
                    <button
                      type="button"
                      disabled={isCommitting || needsShortStockBlock || needsManualNoteCheck}
                      onClick={onApprove}
                      className="inline-flex h-12 items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-primary)] px-4 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isCommitting ? "Proses..." : "Setujui Tiket"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <AgentTraceDrawer
        isOpen={isTraceDrawerOpen}
        onClose={() => onTraceDrawerOpenChange(false)}
        order={activeOrder}
        engineLabel={traceEngineLabel}
        isAuditing={isAuditing}
        wallClockMs={activeMeta?.wallClockMs}
      />
    </div>
  );
}
