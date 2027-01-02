"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  BINDING_LABELS,
  DEMO_SCENARIOS,
  MARGIN_THRESHOLD_MM,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_PAGES,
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
  normalizeWaMePhone,
  orderStatusLabel,
  paymentStatusLabel,
  printModeLabel,
  webhookStatusLabel,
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
import { hasSeedDemoActiveJob, isSeedDemoOrder, summarizeActiveQueue } from "@/lib/queue";
import { PrintProof } from "./PrintProof";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  ExternalLink,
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
  serverTime?: string | null;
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
        role="switch"
        {...({ switch: "" } as Record<string, unknown>)}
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
  serverTime = null,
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
  const [copiesDraft, setCopiesDraft] = useState(String(form.copies));
  const [copiesHint, setCopiesHint] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileAuditTab>("keputusan");
  const [manualNoteChecked, setManualNoteChecked] = useState(false);
  const [waCopied, setWaCopied] = useState(false);
  const waCopyTimerRef = useRef<number | null>(null);
  const step2HeadingRef = useRef<HTMLHeadingElement>(null);
  const prevOrderIdRef = useRef<string | null>(activeOrder?.id ?? null);
  const mobileTabRefs = useRef<Record<MobileAuditTab, HTMLButtonElement | null>>({
    dokumen: null,
    bukti: null,
    keputusan: null,
  });

  useEffect(() => {
    setDeadlineDraft(String(form.deadlineMinutesFromNow));
  }, [form.deadlineMinutesFromNow]);

  useEffect(() => {
    setCopiesDraft(String(form.copies));
  }, [form.copies]);

  useEffect(() => {
    setDeadlineHint(null);
    setCopiesHint(null);
  }, [activeOrder?.id, activeScenarioId]);

  useEffect(() => {
    setWaCopied(false);
    return () => {
      if (waCopyTimerRef.current !== null) {
        window.clearTimeout(waCopyTimerRef.current);
      }
    };
  }, [activeOrder?.id]);

  useEffect(() => {
    const nextId = activeOrder?.id ?? null;
    if (nextId && nextId !== prevOrderIdRef.current) {
      setMobileTab("keputusan");
      setPageFilter("flagged");
      setShowAllFlagged(false);
      setShowAllLimit(12);
      setManualNoteChecked(false);
      window.requestAnimationFrame(() => {
        step2HeadingRef.current?.focus();
      });
    }
    prevOrderIdRef.current = nextId;
  }, [activeOrder?.id]);

  const handleMobileTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const order: MobileAuditTab[] = ["dokumen", "bukti", "keputusan"];
    const currentIdx = order.indexOf(mobileTab);
    let nextIdx = -1;
    if (event.key === "ArrowRight") nextIdx = (currentIdx + 1) % order.length;
    else if (event.key === "ArrowLeft") nextIdx = (currentIdx - 1 + order.length) % order.length;
    else if (event.key === "Home") nextIdx = 0;
    else if (event.key === "End") nextIdx = order.length - 1;
    if (nextIdx < 0) return;
    event.preventDefault();
    const nextTab = order[nextIdx];
    setMobileTab(nextTab);
    mobileTabRefs.current[nextTab]?.focus();
  };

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

  const liveQueueSummary = useMemo(
    () => summarizeActiveQueue(machineJobs, serverTime),
    [machineJobs, serverTime],
  );
  const hasSeedDemoQueue = useMemo(
    () => hasSeedDemoActiveJob(machineJobs),
    [machineJobs],
  );
  const isDemoOrder = useMemo(() => {
    if (!activeOrder) return false;
    if (isSeedDemoOrder(activeOrder)) return true;
    if (activeScenarioId && DEMO_SCENARIOS.some((s) => s.id === activeScenarioId)) {
      return true;
    }
    return DEMO_SCENARIOS.some(
      (s) =>
        s.fileName === activeOrder.fileName &&
        s.customerName === activeOrder.customerName &&
        s.customerPhone === activeOrder.customerPhone,
    );
  }, [activeOrder, activeScenarioId]);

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
  const latestWaDigits = latestWa ? normalizeWaMePhone(latestWa.recipientPhone) : "";
  const latestWaHref =
    latestWa && latestWaDigits
      ? `https://wa.me/${latestWaDigits}?text=${encodeURIComponent(latestWa.messageBody)}`
      : null;
  const latestWaStatusLabel = !latestWa || !latestWaDigits
    ? "Draft WA siap, tanpa nomor WhatsApp"
    : latestWa.webhookStatus === "INVALID_PHONE"
      ? webhookStatusLabel(latestWa.webhookStatus)
      : "Siap dibuka lewat wa.me";
  const handleCopyWa = async (body: string) => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(body);
      ok = true;
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = body;
      textarea.setAttribute("readonly", "true");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      } finally {
        document.body.removeChild(textarea);
      }
    }
    if (!ok) return;
    setWaCopied(true);
    if (waCopyTimerRef.current !== null) {
      window.clearTimeout(waCopyTimerRef.current);
    }
    waCopyTimerRef.current = window.setTimeout(() => setWaCopied(false), 2000);
  };
  const decisionRiskCount = displayRisks.filter(
    (r) => r.severity === "CRITICAL" || r.severity === "WARNING",
  ).length;
  const marginRiskCount = bindingEnabled ? (displayInspection?.marginRiskPages.length ?? 0) : 0;
  const agentSummaryItems = [
    marginRiskCount > 0 ? `${marginRiskCount} hal. margin sempit` : "Margin aman",
    (displayInspection?.accidentalColorPages ?? 0) > 0
      ? `${displayInspection?.accidentalColorPages ?? 0} hal. link biru`
      : "Tanpa link biru",
    hasShortStock ? "Stok kurang" : "Stok cukup",
    rushConflict
      ? "Konflik jadwal kilat"
      : currentEtaIso
        ? `Estimasi ${formatTimeWib(currentEtaIso)} WIB`
        : "Jadwal siap",
    decisionRiskCount > 0 ? `${decisionRiskCount} risiko perlu dicek` : "Risiko aman",
  ];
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
    <div className="press-samples">
      <span>Coba contoh demo</span>
      <span className="press-demo-badge">Data demo</span>
      {DEMO_SCENARIOS.map((scenario, idx) => (
        <button key={scenario.id} type="button" disabled={isBusyLoading}
          aria-current={activeScenarioId === scenario.id ? "true" : undefined}
          title={scenario.description} onClick={() => onRunScenario(scenario)}>
          {loadingScenarioId === scenario.id ? (
            <><RefreshCw size={15} aria-hidden="true" className="animate-spin" /> Memuat...</>
          ) : (
            <><FileText size={15} aria-hidden="true" /> {SAMPLE_CHIP_LABELS[idx] ?? scenario.shortTitle}</>
          )}
        </button>
      ))}
    </div>
  );

  const renderEcoToggleControl = () => (
    <label
      htmlFor="hitl-convert-eco"
      className={`mt-2.5 flex min-h-[44px] items-start justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-2.5 text-xs transition-colors ${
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
          Ubah{" "}
          <strong className="font-semibold tabular-nums">
            {displayInspection?.accidentalColorPages ?? 0}
          </strong>{" "}
          halaman link biru menjadi hitam-putih
        </span>
      </span>
      <strong className="shrink-0 font-bold text-[var(--color-success)] tabular-nums">
        -{formatRupiah(potentialEcoSavings)}
      </strong>
    </label>
  );

  const renderMarginToggleControl = () => (
    <label
      htmlFor="hitl-autoscale"
      className={`mt-2.5 flex min-h-[44px] items-start justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-2.5 text-xs transition-colors ${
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
          Kecilkan otomatis ke <strong className="tabular-nums">94%</strong>{" "}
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
  );

  const renderMixedPaperToggleControl = () => (
    <label
      htmlFor="hitl-split-trays"
      className={`mt-2.5 flex min-h-[44px] items-start justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-2.5 text-xs transition-colors ${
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
  );

  const renderRushDecisionPanel = (embedded = false) => (
    <div
      className={`${embedded ? "mt-2.5" : ""} space-y-2.5 rounded-[var(--radius-md)] border p-3 text-xs ${
        rushConflict
          ? "border-[var(--color-destructive-border)] bg-[var(--color-card)]"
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
            ? "Pilih keputusan order kilat"
            : effectiveDecisions.rushDecision === "REJECT_RUSH_TO_REGULAR"
              ? "Order dialihkan ke antrean reguler"
              : "Pengaturan prioritas order kilat"}
        </div>
        <button
          type="button"
          onClick={onJumpToQueue}
          className="inline-flex min-h-[44px] items-center text-xs font-semibold text-[var(--color-primary)] underline underline-offset-2 lg:min-h-[28px]"
        >
          Lihat di Antrean Mesin
        </button>
      </div>

      {rushConflict &&
      effectiveSchedule?.impactedOrders &&
      effectiveSchedule.impactedOrders.length > 0 ? (
        <ul className="space-y-1.5">
          {effectiveSchedule.impactedOrders.map((imp) => (
            <li
              key={imp.orderId}
              className="rounded-[var(--radius-sm)] border border-[var(--color-destructive-border)] bg-[var(--color-destructive-surface-subtle)] px-2.5 py-1.5 text-[var(--color-destructive-ink-strong)] tabular-nums"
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
              label: "Terima order kilat dan geser antrean",
              desc: "Dahulukan order ini di depan antrean dan tandai order terdampak.",
            },
            {
              value: "REJECT_RUSH_TO_REGULAR" as RushDecision,
              label: "Masukkan ke antrean reguler",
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
  );

  const renderShortStockAction = () => (
    <div
      role="alert"
      className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive-border)] bg-[var(--color-card)] px-3 py-2 text-xs text-[var(--color-destructive-ink-strong)]"
    >
      <span>
        Restok bahan di tab Stok &amp; Tarif terlebih dahulu atau gunakan tombol Tahan di bagian Keputusan kasir.
      </span>
      <button
        type="button"
        onClick={onJumpToInventory}
        className="inline-flex min-h-[44px] shrink-0 items-center rounded-[var(--radius-sm)] border border-[var(--color-destructive-border)] bg-[var(--color-card)] px-3 py-1 text-xs font-semibold text-[var(--color-destructive-ink)] hover:bg-[var(--color-destructive-soft)] lg:min-h-[36px]"
      >
        Buka Tab Stok
      </button>
    </div>
  );

  const renderManualNoteCheckbox = () => (
    <label
      htmlFor="manual-note-check"
      className="mt-2.5 flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-accent-border)] bg-[var(--color-card)] px-3 py-2.5 text-xs font-medium text-[var(--color-accent-ink)]"
    >
      <input
        id="manual-note-check"
        type="checkbox"
        checked={manualNoteChecked}
        onChange={(e) => setManualNoteChecked(e.target.checked)}
        className="mt-0.5 accent-[var(--color-primary)]"
      />
      <span>Saya sudah mengecek catatan khusus pelanggan secara manual.</span>
    </label>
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
        aria-describedby={dragError ? "pdf-upload-error" : "pdf-limits"}
        className="hidden"
        onChange={(e) => {
          handleFileCheck(e.target.files?.[0]);
          e.currentTarget.value = "";
        }}
      />

      <div className="press-width">
        <div className="press-flow">
          <ol className="press-steps" aria-label="Langkah alur kerja">
            {["Pilih dokumen", "Periksa & putuskan", "Tiket & antrean"].map((label, idx) => (
              <li key={label} aria-current={idx + 1 === currentStep ? "step" : undefined}
                className={idx + 1 < currentStep ? "step-done" : undefined}>
                <b className="mono">{idx + 1 < currentStep ? <Check size={14} aria-label="Selesai" /> : idx + 1}</b>
                <span>{label}</span>
              </li>
            ))}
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

      {!activeOrder ? (
        <div className="press-width">
          {isInspecting || isAuditing ? (
            <div className="press-desk press-desk--solo">
              <section className="press-sheet" aria-live="polite" aria-busy="true">
                <div>
                  <h1>Agen sedang memeriksa PDF</h1>
                  <p>
                    Sistem mencari masalah yang dapat memengaruhi biaya, kualitas cetak, dan waktu selesai.
                  </p>
                </div>

                <div className="press-loading-phase space-y-4">
                  {isInspecting ? (
                    <>
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-[var(--color-primary)]">
                          <span className="inline-flex items-center gap-2">
                            <RefreshCw aria-hidden="true" className="h-4 w-4 animate-spin" />
                            {inspectProgress && inspectProgress.total > 0
                              ? `Memeriksa halaman ${inspectProgress.done} dari ${inspectProgress.total}`
                              : "Memindai halaman PDF..."}
                          </span>
                          {inspectProgress && inspectProgress.total > 0 && (
                            <span className="tabular-nums text-xs">
                              {Math.round(
                                Math.min(1, Math.max(0, inspectProgress.done / inspectProgress.total)) *
                                  100,
                              )}
                              %
                            </span>
                          )}
                        </div>
                        {inspectProgress && inspectProgress.total > 0 && (
                          <div className="h-2 overflow-hidden rounded-full bg-[var(--color-muted)]">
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

                      <ol className="press-phase-list">
                        <li className="press-phase-item" data-state="active">
                          <span className="press-phase-tag">Aktif</span>
                          <span>Memeriksa isi dan ukuran halaman</span>
                        </li>
                        <li className="press-phase-item" data-state="waiting">
                          <span className="press-phase-tag">Menunggu</span>
                          <span>Menghitung tarif, memeriksa stok, mensimulasikan jadwal, menilai risiko</span>
                        </li>
                        <li className="press-phase-item" data-state="locked">
                          <span className="press-phase-tag">Terkunci</span>
                          <span>Menunggu keputusan kasir</span>
                        </li>
                      </ol>
                    </>
                  ) : (
                    <ol className="press-phase-list">
                      <li className="press-phase-item" data-state="done">
                        <span className="press-phase-tag">Selesai</span>
                        <span>
                          PDF selesai diperiksa
                          {activeInspection
                            ? ` (${activeInspection.fileName} · ${activeInspection.pageCount} halaman)`
                            : ""}
                        </span>
                      </li>
                      <li className="press-phase-item" data-state="active">
                        <span className="press-phase-tag">Aktif</span>
                        <span className="inline-flex items-center gap-2">
                          <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin" />
                          Agen membaca catatan pelanggan, menghitung tarif, memeriksa stok, mensimulasikan jadwal, dan menilai risiko
                        </span>
                      </li>
                      <li className="press-phase-item" data-state="locked">
                        <span className="press-phase-tag">Terkunci</span>
                        <span>Menunggu keputusan kasir</span>
                      </li>
                    </ol>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] pt-3 text-xs text-[var(--color-muted-foreground)]">
                    <span>
                      Agen tidak akan mencetak atau mengubah antrean tanpa persetujuan kasir.
                    </span>
                    <button
                      type="button"
                      onClick={() => onTraceDrawerOpenChange(true)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-1.5 text-xs font-semibold text-[var(--color-secondary)] hover:bg-[var(--color-muted)] lg:min-h-[34px]"
                    >
                      <Terminal aria-hidden="true" className="h-3.5 w-3.5 text-[var(--color-primary)]" />
                      Lihat detail proses agen
                    </button>
                  </div>
                </div>

                <p id="pdf-limits" className="text-xs text-[var(--color-muted-foreground)]">
                  Maks. {MAX_UPLOAD_BYTES / 1024 / 1024} MB, {MAX_UPLOAD_PAGES} halaman.
                </p>
              </section>
            </div>
          ) : !activeInspection ? (
            <div className="press-desk press-desk--solo">
              <section className="press-sheet">
                <div>
                  <h1>Mulai audit PDF pelanggan</h1>
                  <p>
                    Upload PDF. Agen memeriksa risiko cetak, menghitung biaya, lalu menunggu keputusan kasir sebelum mengubah antrean.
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
                  className="press-drop"
                  data-dragging={isDragging}
                  aria-busy={isBusyLoading}
                >
                  <PrintProof />
                  <button
                    className="pick-pdf"
                    type="button"
                    disabled={isBusyLoading}
                    aria-describedby={dragError ? "pdf-upload-error" : "pdf-limits"}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={18} aria-hidden="true" /> Upload PDF
                  </button>

                  <p id="pdf-limits" className="mt-3 text-xs text-[var(--color-muted-foreground)]">
                    <span className="hidden sm:inline">Atau seret PDF ke sini. </span>
                    Maks. {MAX_UPLOAD_BYTES / 1024 / 1024} MB, {MAX_UPLOAD_PAGES} halaman.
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
                </div>

                {renderSampleChips()}

                <div className="press-agent-brief">
                  <h2>Yang dilakukan agen</h2>
                  <ol>
                    {[
                      "Membaca catatan pelanggan",
                      "Memeriksa isi dan ukuran setiap halaman",
                      "Menghitung tarif, stok, dan estimasi selesai",
                      "Menemukan risiko sebelum cetak",
                      "Berhenti sebelum keputusan kasir",
                    ].map((item, idx) => (
                      <li key={item}>
                        <b className="mono">{idx + 1}</b>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ol>
                </div>

                <div className="press-load">
                  <Printer size={16} aria-hidden="true" className="text-[var(--color-primary)]" />
                  <span>
                    Antrean mesin:{" "}
                    <strong>
                      {liveQueueSummary.total ? `~${liveQueueSummary.etaMinutes} menit` : "Kosong"}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <button type="button" onClick={onJumpToQueue}>
                    Lihat antrean
                  </button>
                  {hasSeedDemoQueue && <span className="press-demo-badge">Data demo</span>}
                </div>
              </section>
            </div>
          ) : (
            <div className="press-desk">
              <section className="press-sheet">
                <div>
                  <h1>PDF pelanggan siap diperiksa</h1>
                  <p>
                    Periksa ringkasan file dan atur kebutuhan cetak sebelum menjalankan pemeriksaan agen.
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
                  className="press-drop"
                  data-dragging={isDragging}
                  aria-busy={isBusyLoading}
                >
                  <div className="mx-auto flex max-w-md flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2.5 text-left text-xs">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FileText
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 text-[var(--color-primary)]"
                      />
                      <div className="min-w-0">
                        <div
                          title={activeInspection.fileName}
                          className="font-semibold text-[var(--color-foreground)] [overflow-wrap:anywhere]"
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
                      aria-describedby={dragError ? "pdf-upload-error" : "pdf-limits"}
                      className="min-h-[44px] shrink-0 rounded-[var(--radius-sm)] border border-[var(--color-input-border)] bg-[var(--color-background)] px-3 py-1 text-xs font-semibold text-[var(--color-secondary)] hover:bg-[var(--color-muted)] lg:min-h-[32px]"
                    >
                      Ganti
                    </button>
                  </div>

                  <p className="inline-flex flex-wrap items-center justify-center gap-2">
                    <Ruler aria-hidden="true" size={16} /> Lebar maks. {Math.round(previewPageWidthMm)} mm
                    {bindingEnabled && ` · Margin aman jilid ${MARGIN_THRESHOLD_MM} mm`}
                  </p>

                  <p id="pdf-limits" className="mt-3 text-xs text-[var(--color-muted-foreground)]">
                    <span className="hidden sm:inline">Atau seret PDF lain ke sini. </span>
                    Maks. {MAX_UPLOAD_BYTES / 1024 / 1024} MB, {MAX_UPLOAD_PAGES} halaman.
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
                </div>

                {renderSampleChips()}

                <div className="press-load">
                  <Printer size={16} aria-hidden="true" className="text-[var(--color-primary)]" />
                  <span>
                    Antrean mesin:{" "}
                    <strong>
                      {liveQueueSummary.total ? `~${liveQueueSummary.etaMinutes} menit` : "Kosong"}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <button type="button" onClick={onJumpToQueue}>
                    Lihat antrean
                  </button>
                  {hasSeedDemoQueue && <span className="press-demo-badge">Data demo</span>}
                </div>
              </section>

              <section className="press-settings">
                <h2><Layers size={20} aria-hidden="true" /> Pengaturan cetak</h2>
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
                        className="mt-1.5 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-base text-[var(--color-foreground)] lg:min-h-[38px] lg:text-sm"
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
                          className="mt-1.5 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-base text-[var(--color-foreground)] lg:min-h-[38px] lg:text-sm"
                        >
                          <option value="BIRU">Biru</option>
                          <option value="MERAH">Merah</option>
                          <option value="HIJAU">Hijau</option>
                          <option value="KUNING">Kuning</option>
                        </select>
                      </label>
                    )}
                  </div>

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
                        aria-describedby={copiesHint ? "copies-hint" : undefined}
                        value={copiesDraft}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setCopiesDraft(raw);
                          setCopiesHint(null);
                          const trimmed = raw.trim();
                          if (trimmed === "") return;
                          const parsed = Number(trimmed);
                          if (
                            Number.isFinite(parsed) &&
                            Number.isInteger(parsed) &&
                            parsed >= 1 &&
                            parsed <= 100
                          ) {
                            onFormChange({ ...form, copies: parsed });
                          }
                        }}
                        onBlur={() => {
                          const trimmed = copiesDraft.trim();
                          const parsed = Number(trimmed);
                          if (trimmed === "" || !Number.isFinite(parsed) || Math.round(parsed) < 1) {
                            setCopiesDraft("1");
                            setCopiesHint("Minimal 1 rangkap. Disesuaikan ke 1.");
                            if (form.copies !== 1) onFormChange({ ...form, copies: 1 });
                            return;
                          }
                          const rounded = Math.round(parsed);
                          if (rounded > 100) {
                            setCopiesDraft("100");
                            setCopiesHint("Maksimal 100 rangkap per order, disesuaikan ke 100.");
                            if (form.copies !== 100) onFormChange({ ...form, copies: 100 });
                            return;
                          }
                          setCopiesDraft(String(rounded));
                          setCopiesHint(null);
                          if (form.copies !== rounded) onFormChange({ ...form, copies: rounded });
                        }}
                        className="mt-1.5 min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-base font-medium text-[var(--color-foreground)] tabular-nums lg:min-h-[38px] lg:text-sm"
                      />
                      {copiesHint && (
                        <span
                          id="copies-hint"
                          aria-live="polite"
                          className="mt-1 block text-[11px] font-medium text-[var(--color-accent-ink)]"
                        >
                          {copiesHint}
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
                            aria-pressed={form.printMode === opt.value}
                            type="button"
                            onClick={() => onFormChange({ ...form, printMode: opt.value })}
                            className={`min-h-[44px] rounded-[var(--radius-sm)] px-2 text-xs font-semibold transition-colors lg:min-h-[32px] ${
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
                              setDeadlineHint("Diatur ke default 60 menit (batas 5 sampai 10.080 menit).");
                              if (form.deadlineMinutesFromNow !== 60) {
                                onFormChange({ ...form, deadlineMinutesFromNow: 60 });
                              }
                              return;
                            }
                            const rounded = Math.round(parsed);
                            const clamped = Math.min(10080, Math.max(5, rounded));
                            setDeadlineDraft(String(clamped));
                            if (rounded < 5) {
                              setDeadlineHint("Minimal 5 menit. Disesuaikan ke 5 menit.");
                            } else if (rounded > 10080) {
                              setDeadlineHint(
                                "Maksimal 7 hari (10.080 menit). Disesuaikan ke 10.080 menit.",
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
                          className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] py-2 pr-16 pl-3 text-base font-medium text-[var(--color-foreground)] tabular-nums lg:min-h-[38px] lg:text-sm"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-[var(--color-muted-foreground)]">
                          menit
                        </span>
                      </div>
                    </label>
                    <div className="press-presets">
                      {[
                        { label: "30 mnt", mins: 30 },
                        { label: "60 mnt", mins: 60 },
                        { label: "3 jam", mins: 180 },
                        { label: "24 jam", mins: 1440 },
                      ].map((preset) => (
                        <button
                          key={preset.mins}
                          aria-pressed={form.deadlineMinutesFromNow === preset.mins}
                          type="button"
                          onClick={() => {
                            setDeadlineDraft(String(preset.mins));
                            setDeadlineHint(null);
                            onFormChange({ ...form, deadlineMinutesFromNow: preset.mins });
                          }}
                          className={`min-h-[44px] rounded-[var(--radius-sm)] border px-2.5 text-xs font-medium tabular-nums transition-colors lg:min-h-[32px] ${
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
                      aria-live="polite"
                      className={`mt-1 text-xs tabular-nums ${
                        deadlineHint
                          ? "font-medium text-[var(--color-accent-ink)]"
                          : "text-[var(--color-muted-foreground)]"
                      }`}
                    >
                      {deadlineHint ?? "Dari sekarang (hingga 7 hari / 10.080 menit)."}
                    </p>
                  </div>

                  <details
                    open={form.isRush}
                    className="group rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)]"
                  >
                    <summary className="flex min-h-[44px] list-none items-center justify-between gap-2 px-3 py-2 text-xs font-semibold text-[var(--color-secondary)] lg:min-h-[38px]">
                      <span>Opsi tambahan (prioritas kilat)</span>
                      <ChevronDown
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 text-[var(--color-muted-foreground)] transition-transform group-open:rotate-180"
                      />
                    </summary>
                    <div className="rounded-b-[var(--radius-md)] border-t border-[var(--color-border)] bg-[var(--color-card)] p-3">
                      <span className="text-xs font-semibold text-[var(--color-secondary)]">
                        Prioritas
                      </span>
                      <div className="mt-1.5 grid grid-cols-2 gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-muted)] p-1">
                        <label
                          htmlFor="priority-regular"
                          className={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-xs font-semibold transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--color-primary)] lg:min-h-[34px] ${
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
                          className={`flex min-h-[44px] cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-xs font-semibold transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--color-primary)] lg:min-h-[34px] ${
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
                  </details>

                  <details className="group rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)]">
                    <summary className="flex min-h-[44px] list-none items-center justify-between gap-2 px-3 py-2 text-xs font-semibold text-[var(--color-secondary)] lg:min-h-[38px]">
                      <span>Detail pelanggan &amp; catatan (opsional)</span>
                      <ChevronDown
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 text-[var(--color-muted-foreground)] transition-transform group-open:rotate-180"
                      />
                    </summary>
                    <div className="space-y-3 rounded-b-[var(--radius-md)] border-t border-[var(--color-border)] bg-[var(--color-card)] p-3">
                      <p className="text-[11px] text-[var(--color-muted-foreground)]">
                        Data order yang tersedia. Nama dan nomor WhatsApp tidak wajib untuk menjalankan pemeriksaan.
                      </p>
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

                  <button
                    type="button"
                    onClick={onRunAudit}
                    disabled={!activeInspection || isBusyLoading}
                    aria-describedby="run-audit-helper"
                    title="Jalankan pemeriksaan agen (Ctrl/Cmd+Enter)"
                    className="press-run"
                  >
                    <span>Jalankan pemeriksaan agen</span>
                  </button>
                  <p
                    id="run-audit-helper"
                    className="text-center text-xs text-[var(--color-muted-foreground)]"
                  >
                    Pemeriksaan tidak mengubah stok atau antrean. Agen akan berhenti sebelum keputusan akhir.
                  </p>
                </div>
              </section>
            </div>
          )}
        </div>
      ) : (
        <div className="press-width press-review space-y-4">
          <div className="press-order-ticket flex">
            <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
              <span className="mono shrink-0 rounded-[var(--radius-sm)] bg-[var(--color-primary-soft)] px-2 py-1 text-xs font-semibold text-[var(--color-primary)]">
                {activeOrder.orderCode}
              </span>
              <h1
                ref={step2HeadingRef}
                tabIndex={-1}
                title={`${currentFileName} · ${displayInspection?.pageCount ?? activeOrder.pageCount} hal. x ${effectiveCopies} (${printModeLabel(effectivePrintMode)}) · ${bindingLabel(effectiveBinding)}${coverSuffix}`}
                className="min-w-0 flex-1 whitespace-normal text-sm font-bold text-[var(--color-foreground)] tabular-nums focus:outline-none focus-visible:outline"
              >
                <span className="block [overflow-wrap:anywhere]">{currentFileName}</span>
                <span className="mt-0.5 block text-xs font-semibold text-[var(--color-secondary)] [overflow-wrap:anywhere]">
                  {displayInspection?.pageCount ?? activeOrder.pageCount} hal. x {effectiveCopies} (
                  {printModeLabel(effectivePrintMode)}) · {bindingLabel(effectiveBinding)}
                  {coverSuffix}
                </span>
              </h1>
              {isDemoOrder && <span className="press-demo-badge">Data demo</span>}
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
                className="hidden min-h-[36px] rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-xs font-semibold text-[var(--color-secondary)] transition-colors hover:bg-[var(--color-muted)] disabled:opacity-50 lg:inline-flex"
              >
                Ganti dokumen
              </button>
            </div>
          </div>

          {/* Upload limits + error shared across review controls */}
          <div className="space-y-2">
            <p id="pdf-limits" className="text-xs text-[var(--color-muted-foreground)]">
              Maks. {MAX_UPLOAD_BYTES / 1024 / 1024} MB, {MAX_UPLOAD_PAGES} halaman.
            </p>
            {dragError && (
              <p
                id="pdf-upload-error"
                role="alert"
                className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--color-destructive-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--color-destructive-ink)]"
              >
                <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                {dragError}
              </p>
            )}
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
                ref={(el) => {
                  mobileTabRefs.current[tab.id] = el;
                }}
                role="tab"
                type="button"
                tabIndex={mobileTab === tab.id ? 0 : -1}
                aria-selected={mobileTab === tab.id}
                onClick={() => setMobileTab(tab.id)}
                onKeyDown={handleMobileTabKeyDown}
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
                    className="mt-1.5 text-sm font-bold text-[var(--color-foreground)] [overflow-wrap:anywhere]"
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
                  aria-describedby={dragError ? "pdf-upload-error" : "pdf-limits"}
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
                      className="mt-0.5 text-xs font-medium text-[var(--color-foreground)] [overflow-wrap:anywhere]"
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
                  {/* Ringkasan Agen 3-Tier (selalu terlihat di Step 2) */}
                  <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-[var(--color-foreground)]">
                          Agen selesai memeriksa PDF
                        </div>
                        <p className="mt-0.5 text-[var(--color-muted-foreground)]">
                          {agentSummaryItems.join(" · ")}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-semibold ${
                          activeOrder.status === "AWAITING_APPROVAL"
                            ? "bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]"
                            : activeOrder.status === "APPROVED"
                              ? "bg-[var(--color-success-soft)] text-[var(--color-success-ink)]"
                              : "bg-[var(--color-muted)] text-[var(--color-secondary)]"
                        }`}
                      >
                        {activeOrder.status === "AWAITING_APPROVAL"
                          ? "Menunggu persetujuan kasir"
                          : orderStatusLabel(activeOrder.status)}
                      </span>
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2">
                      <span className="text-[11px] text-[var(--color-muted-foreground)]">
                        Agen memeriksa dan menyiapkan keputusan. Kasir tetap menentukan apakah order dijalankan.
                      </span>
                      <button
                        type="button"
                        onClick={() => onTraceDrawerOpenChange(true)}
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-2.5 py-1 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] lg:min-h-[30px]"
                      >
                        <Terminal aria-hidden="true" className="h-3.5 w-3.5" />
                        Lihat detail proses agen
                      </button>
                    </div>
                  </div>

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

                  {/* Daftar Temuan Agen + Kontrol HitlDecisions Terpasang Langsung */}
                  {(() => {
                    let renderedEco = false;
                    let renderedMargin = false;
                    let renderedMixed = false;
                    let renderedRush = false;
                    let renderedStockBlock = false;
                    let renderedManualNote = false;

                    const riskCards = displayRisks.map((risk) => {
                      const style = getRiskRowStyle(risk.severity);
                      const RiskIcon = style.Icon;
                      let attachedControl = null;

                      if (risk.code === "ACCIDENTAL_COLOR_SAVINGS" && hasEcoSavingsOption && !renderedEco) {
                        renderedEco = true;
                        attachedControl = renderEcoToggleControl();
                      } else if (risk.code === "NARROW_LEFT_MARGIN" && hasMarginRisk && !renderedMargin) {
                        renderedMargin = true;
                        attachedControl = renderMarginToggleControl();
                      } else if (risk.code === "MIXED_PAPER_SIZE" && hasMixedPaper && !renderedMixed) {
                        renderedMixed = true;
                        attachedControl = renderMixedPaperToggleControl();
                      } else if (risk.code === "RUSH_DEADLINE_CONFLICT" && showRushPanel && !renderedRush) {
                        renderedRush = true;
                        attachedControl = renderRushDecisionPanel(true);
                      } else if (risk.code === "STOCK_INSUFFICIENT" && needsShortStockBlock && !renderedStockBlock) {
                        renderedStockBlock = true;
                        attachedControl = renderShortStockAction();
                      } else if (
                        risk.code === "UNSUPPORTED_NOTE_DIRECTIVE" &&
                        activeOrder.status === "AWAITING_APPROVAL" &&
                        !renderedManualNote
                      ) {
                        renderedManualNote = true;
                        attachedControl = renderManualNoteCheckbox();
                      }

                      return (
                        <div
                          key={risk.id}
                          className={`flex items-start gap-2 rounded-[var(--radius-md)] border px-3 py-2.5 text-xs ${style.container}`}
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
                            {attachedControl}
                          </div>
                        </div>
                      );
                    });

                    const showFallbackEco = hasEcoSavingsOption && !renderedEco;
                    const showFallbackMargin = hasMarginRisk && !renderedMargin;
                    const showFallbackMixed = hasMixedPaper && !renderedMixed;
                    const showFallbackRush = showRushPanel && !renderedRush;
                    const showFallbackStock = needsShortStockBlock && !renderedStockBlock;
                    const showFallbackManual =
                      hasUnsupportedDirective &&
                      activeOrder.status === "AWAITING_APPROVAL" &&
                      !renderedManualNote;

                    return (
                      <>
                        {displayRisks.length > 0 && <div className="space-y-2">{riskCards}</div>}
                        {(showFallbackEco || showFallbackMargin || showFallbackMixed || showFallbackStock) && (
                          <div className="space-y-2">
                            {showFallbackEco && renderEcoToggleControl()}
                            {showFallbackMargin && renderMarginToggleControl()}
                            {showFallbackMixed && renderMixedPaperToggleControl()}
                            {showFallbackStock && renderShortStockAction()}
                          </div>
                        )}
                        {showFallbackRush && renderRushDecisionPanel(false)}
                        {showFallbackManual && renderManualNoteCheckbox()}
                      </>
                    );
                  })()}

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

                  {/* F-4: Sticky bottom summary + CTA tray for 1280x720 desktop */}
                  <div className="press-totals space-y-3 rounded-[var(--radius-md)] bg-[var(--color-muted)] p-3.5 lg:sticky lg:bottom-0 lg:z-10 lg:border lg:border-[var(--color-border)] lg:bg-[var(--color-card)]">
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

                    {/* Desktop Approval Gate inside sticky tray */}
                    {activeOrder.status === "AWAITING_APPROVAL" && (
                      <div className="hidden space-y-2 border-t border-[var(--color-border)] pt-2.5 lg:block">
                        <div>
                          <div className="text-xs font-bold text-[var(--color-foreground)]">
                            Keputusan kasir
                          </div>
                          <p className="mt-0.5 text-[11px] leading-snug text-[var(--color-muted-foreground)]">
                            Agen sudah menyiapkan rekomendasi. Tidak ada stok, antrean, tiket, atau pesan pelanggan yang diubah sebelum tombol di bawah dipilih.
                          </p>
                        </div>
                        {showRushPanel ? (
                          <div className="flex">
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
                                  ? "Tahan & kirim opsi lewat WA"
                                  : effectiveDecisions.rushDecision === "REJECT_RUSH_TO_REGULAR"
                                    ? "Setujui Reguler & Terbitkan Tiket"
                                    : "Setujui Kilat & Terbitkan Tiket"}
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={isCommitting}
                              onClick={onHold}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-xs font-semibold text-[var(--color-secondary)] transition-colors hover:bg-[var(--color-muted)] disabled:opacity-50"
                            >
                              <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
                              {isCommitting ? "Memproses..." : "Tahan & kirim opsi lewat WA"}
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
                        )}
                      </div>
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
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2 font-bold">
                            <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />
                            <span>Tiket {activeOrder.orderCode} berhasil dibuat</span>
                          </div>
                          <p className="text-[11px] opacity-90">
                            Antrean dan stok telah diperbarui. Unduh tiket kerja PDF dan siapkan pesan WhatsApp bila diperlukan.
                          </p>
                        </div>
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
                        {latestWaHref && (
                          <a
                            href={latestWaHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-success-border)] bg-[var(--color-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--color-success-ink)] transition-colors hover:bg-[var(--color-success-surface-subtle)] lg:min-h-[34px]"
                          >
                            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                            Kirim WA
                          </a>
                        )}
                        {latestWa && (
                          <button
                            type="button"
                            onClick={() => {
                              void handleCopyWa(latestWa.messageBody);
                            }}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--color-secondary)] transition-colors hover:bg-[var(--color-muted)] lg:min-h-[34px]"
                          >
                            {waCopied ? (
                              <>
                                <Check aria-hidden="true" className="h-3.5 w-3.5 text-[var(--color-success)]" />
                                <span>Tersalin</span>
                              </>
                            ) : (
                              <>
                                <Copy aria-hidden="true" className="h-3.5 w-3.5" />
                                <span>Salin pesan</span>
                              </>
                            )}
                          </button>
                        )}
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
                            Pratinjau WA
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-success-border)] pt-2 text-[11px]">
                        <span className="font-semibold">Status WA:</span>
                        <span className="rounded-[var(--radius-sm)] bg-[var(--color-card)] px-2 py-0.5 font-semibold text-[var(--color-secondary)]">
                          {latestWaDigits
                            ? `${latestWaStatusLabel} · Simulasi lokal`
                            : "Draft WA siap, tanpa nomor WhatsApp"}
                        </span>
                        <span role="status" aria-live="polite" className="sr-only">
                          {waCopied ? "Pesan disalin" : ""}
                        </span>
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
                      ? "Memproses..."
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
                      {isCommitting ? "Memproses..." : "Setujui Tiket"}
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
