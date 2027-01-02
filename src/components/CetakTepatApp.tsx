"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  bindingLabel,
  formatDateTimeWib,
  formatRupiah,
  formatTimeWib,
  paymentStatusLabel,
  printModeLabel,
  stripThumbnails,
} from "@/lib/format";
import { isActiveMachineJob } from "@/lib/queue";
import type {
  DashboardState,
  DemoScenarioMeta,
  HitlDecisions,
  InventoryItemRecord,
  OrderWithDetails,
  PageInspection,
  PaymentStatus,
  PdfInspectionResult,
  PricingRuleRecord,
  QueueConflictPayload,
  RiskItem,
  ScheduleSimulation,
  StockCheckItem,
  WaNotificationRecord,
} from "@/lib/types";
import {
  AuditWorkspace,
  extractScheduleFromOrder,
  type AuditFormState,
  type AuditRuntimeMeta,
} from "./AuditWorkspace";
import { ConfirmDialog } from "./ConfirmDialog";
import { AlertTriangle, CheckCircle2, Info, X } from "./Icons";
import { InventoryAndLogs, type InventorySubTab } from "./InventoryAndLogs";
import { PagePreviewModal } from "./PagePreviewModal";
import { QueueBoard } from "./QueueBoard";
import { Topbar, type ActiveTab } from "./Topbar";
import { WaDrawer } from "./WaDrawer";

interface ToastMessage {
  kind: "success" | "error" | "info";
  text: string;
  retry?: () => void;
  action?: { label: string; onClick: () => void };
}

const DEFAULT_FORM: AuditFormState = {
  customerName: "",
  customerPhone: "",
  bindingType: "NONE",
  coverColor: "NONE",
  copies: 1,
  printMode: "SINGLE_SIDED",
  isRush: false,
  deadlineMinutesFromNow: 60,
  customerNote: "",
};

const BLANK_UPLOAD_FORM: AuditFormState = {
  customerName: "",
  customerPhone: "",
  bindingType: "NONE",
  coverColor: "NONE",
  copies: 1,
  printMode: "SINGLE_SIDED",
  isRush: false,
  deadlineMinutesFromNow: 60,
  customerNote: "",
};

const DEFAULT_DECISIONS: HitlDecisions = {
  convertAccidentalColorToBw: true,
  autoScaleNarrowMargin: true,
  splitPaperTrays: true,
  rushDecision: null,
  overrideReason: "",
};

interface AuditApiResponse {
  order: OrderWithDetails;
  inspection: PdfInspectionResult;
  stockChecks?: StockCheckItem[];
  risks?: RiskItem[];
  schedule?: ScheduleSimulation;
  engineUsed?: "gemini" | "deterministic";
  fallbackReason?: string;
  queueVersion?: string;
  state: DashboardState;
  error?: string;
}

function arePricingAndJobsUnchanged(prev: DashboardState, next: DashboardState): boolean {
  if (prev.pricingRules.length !== next.pricingRules.length) return false;
  const prevPrice = new Map(prev.pricingRules.map((r) => [r.ruleKey, r.unitPrice]));
  for (const r of next.pricingRules) {
    if (prevPrice.get(r.ruleKey) !== r.unitPrice) return false;
  }
  if (prev.machineJobs.length !== next.machineJobs.length) return false;
  const prevJobs = new Map(
    prev.machineJobs.map((j) => [j.id, `${j.status}|${j.startAt}|${j.endAt}`]),
  );
  for (const j of next.machineJobs) {
    if (prevJobs.get(j.id) !== `${j.status}|${j.startAt}|${j.endAt}`) return false;
  }
  return true;
}

function sanitizeDecisionsForOrder(
  raw: HitlDecisions,
  order: OrderWithDetails,
  inspection: PdfInspectionResult | null,
): HitlDecisions {
  const matchesInspection =
    inspection !== null &&
    inspection.fileName === order.fileName &&
    inspection.pageCount === order.pageCount;

  const accidentalCount = matchesInspection
    ? inspection.accidentalColorPages
    : order.pages.filter((p) => p.colorType === "ACCIDENTAL_COLOR").length;
  const marginRiskCount = matchesInspection
    ? inspection.marginRiskPages.length
    : order.pages.filter((p) => p.marginRisk).length;
  const hasMixedSizes = matchesInspection
    ? inspection.hasMixedPaperSizes
    : new Set(order.pages.map((p) => p.paperSize)).size > 1;

  return {
    ...raw,
    convertAccidentalColorToBw: accidentalCount > 0 && raw.convertAccidentalColorToBw,
    autoScaleNarrowMargin:
      marginRiskCount > 0 && order.bindingType !== "NONE" && raw.autoScaleNarrowMargin,
    splitPaperTrays: hasMixedSizes && raw.splitPaperTrays,
  };
}

function parseTabParam(raw: string | null): ActiveTab {
  if (raw === "queue" || raw === "inventory" || raw === "audit") return raw;
  return "audit";
}

function parseInventoryViewParam(raw: string | null): InventorySubTab {
  return raw === "history" ? "history_wa" : "stock_pricing";
}

function buildUrlSearch(
  tab: ActiveTab,
  orderId: string | null,
  inventorySubTab: InventorySubTab = "stock_pricing",
): string {
  const params = new URLSearchParams();
  if (tab !== "audit") params.set("tab", tab);
  if (tab === "audit" && orderId) params.set("order", orderId);
  if (tab === "inventory" && inventorySubTab === "history_wa") {
    params.set("view", "history");
  }
  const query = params.toString();
  return query ? `?${query}` : window.location.pathname;
}

function humanizeRequestError(action: string, serverMessage?: string): string {
  if (serverMessage && !/^HTTP\s+\d+$/i.test(serverMessage.trim())) {
    return `${serverMessage} Data Anda tetap aman.`;
  }
  return `${action} belum berhasil diproses. Data Anda tetap aman, silakan coba lagi.`;
}

const TECHNICAL_ERROR_PATTERN =
  /failed to fetch|load failed|networkerror|network request failed|fetch failed|err_network|err_internet|aborted|the operation was aborted|unexpected token|unexpected end of json|is not valid json|http\s+\d+/i;

function humanizeCaughtError(
  action: string,
  err: unknown,
  fallbackMessage?: string,
): string {
  const defaultMsg =
    fallbackMessage ??
    `Tidak dapat terhubung ke server saat ${action.toLowerCase()}. Data Anda tetap aman, periksa koneksi lalu klik Coba lagi.`;

  if (!(err instanceof Error)) return defaultMsg;
  const raw = err.message.trim();
  if (!raw || TECHNICAL_ERROR_PATTERN.test(raw)) {
    return defaultMsg;
  }
  return raw;
}

function WorkspaceSkeleton() {
  return (
    <div
      className="mx-auto max-w-[1440px] space-y-4 p-3 sm:p-6"
      aria-busy="true"
    >
      <p
        role="status"
        className="text-xs font-medium text-[var(--color-muted-foreground)]"
      >
        Memuat meja audit &amp; antrean 3 mesin...
      </p>
      <div className="grid min-h-[480px] grid-cols-1 items-start gap-6 lg:grid-cols-12">
        <div className="min-h-[420px] space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] p-6 lg:col-span-8">
          <div className="h-7 w-72 max-w-full rounded-[var(--radius-sm)] bg-[var(--color-muted)]" />
          <div className="h-4 w-full max-w-lg rounded-[var(--radius-sm)] bg-[var(--color-background)]" />
          <div className="h-56 rounded-[var(--radius-lg)] border-2 border-dashed border-[var(--color-border)] bg-[var(--color-background)]" />
          <div className="flex flex-wrap gap-2">
            <div className="h-8 w-28 rounded-[var(--radius-sm)] bg-[var(--color-muted)]" />
            <div className="h-8 w-28 rounded-[var(--radius-sm)] bg-[var(--color-muted)]" />
            <div className="h-8 w-28 rounded-[var(--radius-sm)] bg-[var(--color-muted)]" />
          </div>
        </div>
        <div className="min-h-[420px] space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] p-5 lg:col-span-4">
          <div className="h-5 w-44 rounded-[var(--radius-sm)] bg-[var(--color-muted)]" />
          <div className="h-10 rounded-[var(--radius-md)] bg-[var(--color-background)]" />
          <div className="h-10 rounded-[var(--radius-md)] bg-[var(--color-background)]" />
          <div className="h-10 rounded-[var(--radius-md)] bg-[var(--color-background)]" />
          <div className="h-16 rounded-[var(--radius-md)] bg-[var(--color-muted)]" />
          <div className="h-11 rounded-[var(--radius-md)] bg-[var(--color-muted)]" />
        </div>
      </div>
    </div>
  );
}

export function CetakTepatApp() {
  const [dashboard, setDashboard] = useState<DashboardState | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>("audit");
  const [inventorySubTab, setInventorySubTab] = useState<InventorySubTab>("stock_pricing");
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [activeInspection, setActiveInspection] = useState<PdfInspectionResult | null>(null);
  const [activePdfBytes, setActivePdfBytes] = useState<Uint8Array | null>(null);
  const [orderMetas, setOrderMetas] = useState<Record<string, AuditRuntimeMeta>>({});
  const [orderQueueVersions, setOrderQueueVersions] = useState<Record<string, string>>({});
  const [orderConflictMessages, setOrderConflictMessages] = useState<Record<string, string>>({});
  const [activeScenarioId, setActiveScenarioId] = useState<string | null>(null);
  const [loadingScenarioId, setLoadingScenarioId] = useState<string | null>(null);

  const [form, setForm] = useState<AuditFormState>(DEFAULT_FORM);
  const [decisions, setDecisions] = useState<HitlDecisions>(DEFAULT_DECISIONS);

  const [isInspecting, setIsInspecting] = useState(false);
  const [inspectProgress, setInspectProgress] = useState<{ done: number; total: number } | null>(null);
  const [isAuditing, setIsAuditing] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [confirmHoldOpen, setConfirmHoldOpen] = useState(false);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [printingOrder, setPrintingOrder] = useState<OrderWithDetails | null>(null);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [waPreview, setWaPreview] = useState<WaNotificationRecord | null>(null);
  const [previewPage, setPreviewPage] = useState<PageInspection | null>(null);
  const [traceDrawerOpen, setTraceDrawerOpen] = useState(false);

  const activeTabRef = useRef<ActiveTab>(activeTab);
  activeTabRef.current = activeTab;

  const showToast = useCallback(
    (
      kind: ToastMessage["kind"],
      text: string,
      retry?: () => void,
      action?: ToastMessage["action"],
    ) => {
      setToast({ kind, text, retry, action });
    },
    [],
  );

  useEffect(() => {
    if (!toast || toast.retry) return;
    const timer = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const navigate = useCallback(
    (
      tab: ActiveTab,
      orderId: string | null,
      replace = false,
      nextInventorySubTab: InventorySubTab = inventorySubTab,
    ) => {
      setActiveTab(tab);
      setActiveOrderId(orderId);
      if (tab === "inventory") {
        setInventorySubTab(nextInventorySubTab);
      }
      setToast((curr) => (curr && curr.kind !== "error" ? null : curr));
      if (typeof window === "undefined") return;
      const nextUrl = buildUrlSearch(tab, orderId, nextInventorySubTab);
      const currentUrl = `${window.location.search || window.location.pathname}`;
      if (nextUrl === currentUrl) return;
      if (replace) {
        window.history.replaceState({ tab, orderId, view: nextInventorySubTab }, "", nextUrl);
      } else {
        window.history.pushState({ tab, orderId, view: nextInventorySubTab }, "", nextUrl);
      }
    },
    [inventorySubTab],
  );

  // Read initial URL state and keep browser Back/Forward synced
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setActiveTab(parseTabParam(params.get("tab")));
    setInventorySubTab(parseInventoryViewParam(params.get("view")));
    setActiveOrderId(params.get("order"));

    const handlePopState = () => {
      const next = new URLSearchParams(window.location.search);
      const nextTab = parseTabParam(next.get("tab"));
      setActiveTab(nextTab);
      setInventorySubTab(parseInventoryViewParam(next.get("view")));
      if (nextTab === "audit" || next.has("order")) {
        setActiveOrderId(next.get("order"));
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const fetchState = useCallback(async () => {
    setLoadingInitial(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      if (!res.ok) {
        throw new Error(
          "Tidak dapat memuat data dari server. Periksa koneksi lalu coba muat ulang.",
        );
      }
      const data = (await res.json()) as DashboardState;
      setDashboard(data);
    } catch (err) {
      setLoadError(
        humanizeCaughtError(
          "memuat data awal",
          err,
          "Tidak dapat terhubung ke server saat memuat data awal. Pastikan server aplikasi berjalan lalu klik Coba muat ulang.",
        ),
      );
    } finally {
      setLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    fetchState();
  }, [fetchState]);

  const activeOrder =
    dashboard?.orders.find((o) => o.id === activeOrderId) ?? null;
  const activeMeta = activeOrderId ? (orderMetas[activeOrderId] ?? null) : null;
  const queueConflictMessage = activeOrderId
    ? (orderConflictMessages[activeOrderId] ?? null)
    : null;

  // Dynamic document title reflecting current screen
  useEffect(() => {
    if (activeTab === "queue") {
      document.title = "Antrean Mesin · CetakTepat";
    } else if (activeTab === "inventory") {
      document.title = "Stok, Tarif & Log WA · CetakTepat";
    } else if (activeOrder) {
      document.title = `Order ${activeOrder.orderCode} · CetakTepat`;
    } else {
      document.title = "Meja Audit · CetakTepat";
    }
  }, [activeTab, activeOrder]);

  const inspectBytes = useCallback(
    async (bytes: Uint8Array, fileName: string, fileSizeBytes: number): Promise<PdfInspectionResult> => {
      setIsInspecting(true);
      setInspectProgress({ done: 0, total: 1 });
      try {
        const mod = await import("@/lib/pdf/inspector");
        const result = await mod.inspectPdfInBrowser(bytes.slice(), fileName, {
          fileSizeBytes,
          renderThumbnails: true,
          onProgress: (done, total) => setInspectProgress({ done, total }),
        });
        setActivePdfBytes(bytes);
        setActiveInspection(result);
        return result;
      } finally {
        setIsInspecting(false);
        setInspectProgress(null);
      }
    },
    [],
  );

  const executeAudit = useCallback(
    async (
      inspection: PdfInspectionResult,
      formInput: AuditFormState,
      scenarioId?: string,
      startedAtMs?: number,
    ) => {
      const auditStartMs = startedAtMs ?? performance.now();
      setIsAuditing(true);
      try {
        const res = await fetch("/api/agent/audit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            inspection: stripThumbnails(inspection),
            customerName: formInput.customerName.trim() || "Pelanggan Walk-in",
            customerPhone: formInput.customerPhone.trim() || "-",
            bindingType: formInput.bindingType,
            coverColor: formInput.coverColor,
            copies: Math.min(100, Math.max(1, Math.round(formInput.copies || 1))),
            printMode: formInput.printMode,
            isRush: formInput.isRush,
            deadlineMinutesFromNow: Math.min(
              10080,
              Math.max(5, Math.round(formInput.deadlineMinutesFromNow || 60)),
            ),
            customerNote: formInput.customerNote,
            scenarioId,
          }),
        });
        const data = (await res.json()) as AuditApiResponse;
        if (!res.ok) {
          throw new Error(humanizeRequestError("Audit agen", data.error));
        }

        const newVersion =
          data.queueVersion ??
          data.order.auditQueueVersion ??
          data.state.queueVersion ??
          null;
        setDashboard(data.state);
        if (newVersion) {
          setOrderQueueVersions((prev) => ({ ...prev, [data.order.id]: newVersion }));
        }
        setOrderConflictMessages((prev) => {
          const next = { ...prev };
          delete next[data.order.id];
          return next;
        });
        const wallClockMs = Math.max(0, Math.round(performance.now() - auditStartMs));
        setOrderMetas((prev) => ({
          ...prev,
          [data.order.id]: {
            quoteStandard: data.order.quoteStandard,
            stockChecks: data.stockChecks,
            schedule: data.schedule,
            engineUsed: data.engineUsed,
            fallbackReason: data.fallbackReason,
            wallClockMs,
          },
        }));
        const nextDecisions: HitlDecisions = {
          convertAccidentalColorToBw: inspection.accidentalColorPages > 0,
          autoScaleNarrowMargin:
            inspection.marginRiskPages.length > 0 && formInput.bindingType !== "NONE",
          splitPaperTrays: inspection.hasMixedPaperSizes,
          // SEC-C1: Initialize rushDecision from authoritative server order.isRush.
          rushDecision:
            data.order.isRush || data.schedule?.hasConflict
              ? data.schedule?.hasConflict
                ? "HOLD_AND_WA"
                : "ACCEPT_AND_PREEMPT"
              : null,
          overrideReason: "",
        };
        if (activeTabRef.current === "audit") {
          navigate("audit", data.order.id);
          setDecisions(nextDecisions);
          showToast(
            "info",
            `Pemeriksaan selesai untuk ${data.order.orderCode}. Menunggu Cek Sebelum Cetak.`,
          );
        } else {
          showToast(
            "info",
            `Audit selesai untuk ${data.order.orderCode}.`,
            undefined,
            {
              label: "Lihat hasil",
              onClick: () => {
                setDecisions(nextDecisions);
                navigate("audit", data.order.id);
              },
            },
          );
        }
      } catch (err) {
        showToast(
          "error",
          humanizeCaughtError("menjalankan pemeriksaan dokumen", err),
          () => {
            void executeAudit(inspection, formInput, scenarioId, auditStartMs);
          },
        );
      } finally {
        setIsAuditing(false);
      }
    },
    [navigate, showToast],
  );

  const handleRunScenario = useCallback(
    async (scenario: DemoScenarioMeta) => {
      setLoadingScenarioId(scenario.id);
      navigate("audit", null);
      setActiveScenarioId(scenario.id);
      const nextForm: AuditFormState = {
        customerName: scenario.customerName,
        customerPhone: scenario.customerPhone,
        bindingType: scenario.bindingType,
        coverColor: scenario.coverColor,
        copies: 1,
        printMode: "SINGLE_SIDED",
        isRush: scenario.isRush,
        deadlineMinutesFromNow: scenario.deadlineMinutesFromNow,
        customerNote: scenario.customerNote,
        scenarioId: scenario.id,
      };
      setForm(nextForm);

      try {
        const res = await fetch(scenario.fileUrl);
        if (!res.ok) {
          throw new Error(`Sampel PDF ${scenario.fileName} gagal dimuat. Periksa server lalu coba lagi.`);
        }
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const startMs = performance.now();
        const inspection = await inspectBytes(bytes, scenario.fileName, bytes.byteLength);
        await executeAudit(inspection, nextForm, scenario.id, startMs);
      } catch (err) {
        showToast(
          "error",
          humanizeCaughtError("memuat sampel PDF", err),
          () => {
            void handleRunScenario(scenario);
          },
        );
      } finally {
        setLoadingScenarioId(null);
      }
    },
    [inspectBytes, executeAudit, navigate, showToast],
  );

  const handleUploadPdf = useCallback(
    async (file: File) => {
      const shouldResetForm = activeOrderId !== null || activeScenarioId !== null;
      setActiveScenarioId(null);
      navigate("audit", null);
      if (shouldResetForm) {
        setForm(BLANK_UPLOAD_FORM);
      }
      setDecisions(DEFAULT_DECISIONS);
      try {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const inspection = await inspectBytes(bytes, file.name, file.size);
        showToast(
          "success",
          `PDF ${file.name} berhasil dipindai (${inspection.pageCount} hal.). Klik "Jalankan pemeriksaan agen".`,
        );
      } catch (err) {
        showToast(
          "error",
          humanizeCaughtError(
            "membaca file PDF",
            err,
            "File PDF gagal dibaca. Pastikan file tidak rusak atau terkunci sandi, lalu coba lagi.",
          ),
        );
      }
    },
    [activeOrderId, activeScenarioId, inspectBytes, navigate, showToast],
  );

  const handleRunAudit = useCallback(async () => {
    if (!activeInspection) return;
    await executeAudit(activeInspection, form, activeScenarioId ?? undefined);
  }, [activeInspection, executeAudit, form, activeScenarioId]);

  const handleNewOrder = useCallback(() => {
    setTraceDrawerOpen(false);
    setActiveScenarioId(null);
    setActiveInspection(null);
    setActivePdfBytes(null);
    setForm(BLANK_UPLOAD_FORM);
    setDecisions(DEFAULT_DECISIONS);
    navigate("audit", null);
    showToast("info", "Form siap untuk order baru. Data order sebelumnya tetap tersimpan.");
  }, [navigate, showToast]);

  const applyQueueConflict = useCallback(
    (
      order: OrderWithDetails,
      sanitizedDecisions: HitlDecisions,
      data: Partial<QueueConflictPayload> & { error?: string },
      actionLabel: "Setujui" | "Tahan",
    ) => {
      if (!data.refreshed) return;
      const prevMeta = orderMetas[order.id];
      const prevSchedule = prevMeta?.schedule ?? extractScheduleFromOrder(order);
      const isRushAccept =
        order.isRush && sanitizedDecisions.rushDecision === "ACCEPT_AND_PREEMPT";
      const previousFinishAt =
        (isRushAccept
          ? prevSchedule?.estimatedFinishRush
          : prevSchedule?.estimatedFinishRegular) ??
        prevSchedule?.estimatedFinishRegular ??
        undefined;
      const newFinishAt =
        (isRushAccept
          ? data.refreshed.schedule.estimatedFinishRush
          : data.refreshed.schedule.estimatedFinishRegular) ??
        data.refreshed.schedule.estimatedFinishRegular;

      const nextVersion =
        data.currentQueueVersion ?? data.refreshed.state.queueVersion ?? null;
      setDashboard(data.refreshed.state);
      if (nextVersion) {
        setOrderQueueVersions((prev) => ({ ...prev, [order.id]: nextVersion }));
      }
      setOrderMetas((prev) => ({
        ...prev,
        [order.id]: {
          ...prev[order.id],
          refreshedQuote: data.refreshed?.quote,
          stockChecks: data.refreshed?.stockChecks,
          schedule: data.refreshed?.schedule,
          refreshedRisks: data.refreshed?.risks,
          previousFinishAt,
        },
      }));

      const etaShiftNote =
        previousFinishAt &&
        newFinishAt &&
        formatTimeWib(previousFinishAt) !== formatTimeWib(newFinishAt)
          ? ` Estimasi selesai diperbarui dari ${formatTimeWib(previousFinishAt)} WIB menjadi ${formatTimeWib(newFinishAt)} WIB.`
          : newFinishAt
            ? ` Estimasi selesai terbaru: ${formatTimeWib(newFinishAt)} WIB.`
            : "";
      const msg = `${
        data.error ||
        "Antrean mesin atau stok bahan telah berubah sejak audit dijalankan."
      }${etaShiftNote} Tinjau ulang lalu klik ${actionLabel} lagi.`;
      setOrderConflictMessages((prev) => ({ ...prev, [order.id]: msg }));
      showToast("error", msg);
    },
    [orderMetas, showToast],
  );

  const handleApprove = useCallback(async () => {
    if (!activeOrder) return;
    setIsCommitting(true);
    try {
      const sanitizedDecisions = sanitizeDecisionsForOrder(
        decisions,
        activeOrder,
        activeInspection,
      );
      // Use per-order version snapshot (never global dashboard.queueVersion)
      const expectedVersion =
        orderQueueVersions[activeOrder.id] ??
        activeOrder.auditQueueVersion ??
        undefined;
      const bodyPayload: {
        decisions: HitlDecisions;
        expectedQueueVersion?: string;
      } = { decisions: sanitizedDecisions };
      if (typeof expectedVersion === "string" && expectedVersion.length > 0) {
        bodyPayload.expectedQueueVersion = expectedVersion;
      }

      const res = await fetch(`/api/orders/${activeOrder.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json()) as Partial<QueueConflictPayload> & {
        order?: OrderWithDetails;
        waNotification?: WaNotificationRecord;
        state?: DashboardState;
        error?: string;
      };
      if (res.status === 409 && data.code === "QUEUE_VERSION_CONFLICT" && data.refreshed) {
        applyQueueConflict(activeOrder, sanitizedDecisions, data, "Setujui");
        return;
      }
      if (res.status === 409 && (data.code as string) === "INSUFFICIENT_STOCK") {
        void fetch("/api/state", { cache: "no-store" })
          .then((r) => (r.ok ? (r.json() as Promise<DashboardState>) : null))
          .then((fresh) => {
            if (fresh) setDashboard(fresh);
          })
          .catch(() => undefined);
        const msg =
          data.error ||
          "Stok bahan baku tidak mencukupi. Restok bahan di tab Stok & Tarif atau tahan order via WA.";
        showToast("error", msg);
        return;
      }
      if (!res.ok || !data.order || !data.state) {
        throw new Error(humanizeRequestError("Persetujuan order", data.error));
      }
      setDashboard(data.state);
      const committedId = data.order.id;
      setOrderQueueVersions((prev) => {
        const next = { ...prev };
        delete next[committedId];
        return next;
      });
      setOrderConflictMessages((prev) => {
        const next = { ...prev };
        delete next[committedId];
        return next;
      });
      navigate("audit", data.order.id, true);
      if (data.order.status === "HELD") {
        showToast("info", `Order ${data.order.orderCode} ditahan & pesan WA simulasi tercatat.`);
      } else {
        showToast(
          "success",
          `Order ${data.order.orderCode} disetujui. Tiket kerja PDF siap diunduh & stok terpotong.`,
        );
      }
    } catch (err) {
      showToast(
        "error",
        humanizeCaughtError("menyetujui order", err),
        () => {
          void handleApprove();
        },
      );
    } finally {
      setIsCommitting(false);
    }
  }, [activeInspection, activeOrder, applyQueueConflict, decisions, navigate, orderQueueVersions, showToast]);

  const handleHold = useCallback(async () => {
    if (!activeOrder) return;
    setConfirmHoldOpen(false);
    setIsCommitting(true);
    try {
      const sanitizedDecisions = sanitizeDecisionsForOrder(
        decisions,
        activeOrder,
        activeInspection,
      );
      const expectedVersion =
        orderQueueVersions[activeOrder.id] ??
        activeOrder.auditQueueVersion ??
        undefined;
      const bodyPayload: {
        reason: string;
        decisions: HitlDecisions;
        expectedQueueVersion?: string;
      } = {
        reason: sanitizedDecisions.overrideReason || "",
        decisions: sanitizedDecisions,
      };
      if (typeof expectedVersion === "string" && expectedVersion.length > 0) {
        bodyPayload.expectedQueueVersion = expectedVersion;
      }
      const res = await fetch(`/api/orders/${activeOrder.id}/hold`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json()) as Partial<QueueConflictPayload> & {
        order?: OrderWithDetails;
        waNotification?: WaNotificationRecord;
        state?: DashboardState;
        error?: string;
      };
      if (res.status === 409 && data.code === "QUEUE_VERSION_CONFLICT" && data.refreshed) {
        applyQueueConflict(activeOrder, sanitizedDecisions, data, "Tahan");
        return;
      }
      if (!res.ok || !data.order || !data.state) {
        throw new Error(humanizeRequestError("Penahanan order", data.error));
      }
      setDashboard(data.state);
      const heldId = data.order.id;
      setOrderQueueVersions((prev) => {
        const next = { ...prev };
        delete next[heldId];
        return next;
      });
      setOrderConflictMessages((prev) => {
        const next = { ...prev };
        delete next[heldId];
        return next;
      });
      navigate("audit", data.order.id, true);
      showToast("info", `Order ${data.order.orderCode} ditahan. Draf pesan WA siap dibuka.`);
    } catch (err) {
      showToast(
        "error",
        humanizeCaughtError("menahan order", err),
        () => {
          void handleHold();
        },
      );
    } finally {
      setIsCommitting(false);
    }
  }, [activeInspection, activeOrder, applyQueueConflict, decisions, navigate, orderQueueVersions, showToast]);

  const handleCancelOrder = useCallback(async () => {
    if (!activeOrder) return;
    setConfirmCancelOpen(false);
    setIsCommitting(true);
    try {
      const res = await fetch(`/api/orders/${activeOrder.id}/cancel`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        order?: OrderWithDetails;
        state?: DashboardState;
        error?: string;
      };
      if (!res.ok || !data.order || !data.state) {
        throw new Error(humanizeRequestError("Pembatalan order", data.error));
      }
      setDashboard(data.state);
      showToast("info", `Order ${data.order.orderCode} dibatalkan.`);
    } catch (err) {
      showToast("error", humanizeCaughtError("membatalkan order", err));
    } finally {
      setIsCommitting(false);
    }
  }, [activeOrder, showToast]);

  const handleConfirmResetDemo = useCallback(async () => {
    setIsResetting(true);
    try {
      const res = await fetch("/api/demo/reset", { method: "POST" });
      if (!res.ok) {
        const errData = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(humanizeRequestError("Reset data demo", errData?.error));
      }
      const fresh = (await res.json()) as DashboardState;
      setDashboard(fresh);
      setActiveInspection(null);
      setActivePdfBytes(null);
      setOrderMetas({});
      setOrderQueueVersions({});
      setOrderConflictMessages({});
      setActiveScenarioId(null);
      setTraceDrawerOpen(false);
      setWaPreview(null);
      setPreviewPage(null);
      setForm(DEFAULT_FORM);
      setDecisions(DEFAULT_DECISIONS);
      setConfirmResetOpen(false);
      navigate("audit", null);
      showToast("success", "Data demo berhasil dikembalikan ke kondisi awal.");
    } catch (err) {
      setConfirmResetOpen(false);
      showToast(
        "error",
        humanizeCaughtError("mereset data demo", err),
        () => {
          void handleConfirmResetDemo();
        },
      );
    } finally {
      setIsResetting(false);
    }
  }, [navigate, showToast]);

  const handleRestock = useCallback(
    async (item: InventoryItemRecord, deltaQty: number) => {
      const prevDashboard = dashboard;
      setDashboard((curr) => {
        if (!curr) return curr;
        return {
          ...curr,
          inventory: curr.inventory.map((row) =>
            row.sku === item.sku
              ? { ...row, stockQty: row.stockQty + deltaQty }
              : row,
          ),
        };
      });

      try {
        const res = await fetch("/api/inventory", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sku: item.sku, deltaQty }),
        });
        const data = (await res.json()) as { state: DashboardState; error?: string };
        if (!res.ok) throw new Error(humanizeRequestError("Penambahan stok", data.error));
        setDashboard(data.state);
        // R3-P0-03: Advance orderQueueVersions only on self-restock when pricingRules & machineJobs are unchanged.
        if (
          prevDashboard &&
          data.state.queueVersion &&
          prevDashboard.queueVersion &&
          arePricingAndJobsUnchanged(prevDashboard, data.state)
        ) {
          const prevQv = prevDashboard.queueVersion;
          const nextQv = data.state.queueVersion;
          setOrderQueueVersions((curr) => {
            let changed = false;
            const updated = { ...curr };
            for (const o of data.state.orders) {
              if (o.status !== "AWAITING_APPROVAL") continue;
              const tracked = curr[o.id] ?? o.auditQueueVersion ?? null;
              if (tracked === prevQv) {
                updated[o.id] = nextQv;
                changed = true;
              }
            }
            return changed ? updated : curr;
          });
        }
        showToast(
          "success",
          deltaQty >= 0
            ? `Stok ${item.name} ditambah +${deltaQty} ${item.unit}.`
            : `Stok ${item.name} dikurangi ${Math.abs(deltaQty)} ${item.unit}.`,
        );
      } catch (err) {
        if (prevDashboard) setDashboard(prevDashboard);
        showToast(
          "error",
          humanizeCaughtError(
            `memperbarui stok ${item.name}`,
            err,
            `Tidak dapat terhubung ke server saat memperbarui stok ${item.name}. Perubahan dibatalkan dan data Anda tetap aman, silakan klik Coba lagi.`,
          ),
          () => {
            void handleRestock(item, deltaQty);
          },
        );
      }
    },
    [dashboard, showToast],
  );

  const handleUpdateThreshold = useCallback(
    async (item: InventoryItemRecord, lowStockThreshold: number): Promise<boolean> => {
      try {
        const res = await fetch("/api/inventory", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sku: item.sku, lowStockThreshold }),
        });
        const data = (await res.json()) as { state: DashboardState; error?: string };
        if (!res.ok) throw new Error(humanizeRequestError("Pembaruan batas stok", data.error));
        setDashboard(data.state);
        showToast("success", `Batas minimum ${item.name} diatur ke ${lowStockThreshold}.`);
        return true;
      } catch (err) {
        showToast("error", humanizeCaughtError(`memperbarui batas ${item.name}`, err));
        return false;
      }
    },
    [showToast],
  );

  const handleUpdatePrice = useCallback(
    async (rule: PricingRuleRecord, unitPrice: number): Promise<boolean> => {
      try {
        const res = await fetch("/api/pricing", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ruleKey: rule.ruleKey, unitPrice }),
        });
        const data = (await res.json()) as { state: DashboardState; error?: string };
        if (!res.ok) throw new Error(humanizeRequestError("Pembaruan tarif", data.error));
        setDashboard(data.state);
        showToast("success", `Tarif ${rule.label} diperbarui.`);
        return true;
      } catch (err) {
        showToast(
          "error",
          humanizeCaughtError(`memperbarui tarif ${rule.label}`, err),
          () => {
            void handleUpdatePrice(rule, unitPrice);
          },
        );
        return false;
      }
    },
    [showToast],
  );

  const handleUpdateJobStatus = useCallback(
    async (jobId: string, status: "IN_PROGRESS" | "COMPLETED") => {
      try {
        const res = await fetch(`/api/machine-jobs/${jobId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        });
        const data = (await res.json()) as { state?: DashboardState; error?: string };
        if (!res.ok || !data.state) {
          throw new Error(humanizeRequestError("Pembaruan status tugas", data.error));
        }
        setDashboard(data.state);
        showToast(
          "success",
          status === "IN_PROGRESS" ? "Tugas cetak dimulai." : "Tugas cetak ditandai selesai.",
        );
      } catch (err) {
        showToast("error", humanizeCaughtError("memperbarui status tugas cetak", err));
      }
    },
    [showToast],
  );

  const handleUpdatePaymentStatus = useCallback(
    async (orderId: string, paymentStatus: PaymentStatus) => {
      try {
        const res = await fetch(`/api/orders/${orderId}/payment`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paymentStatus }),
        });
        const data = (await res.json()) as { state?: DashboardState; error?: string };
        if (!res.ok || !data.state) {
          throw new Error(humanizeRequestError("Pembaruan status bayar", data.error));
        }
        setDashboard(data.state);
        showToast("success", `Status pembayaran: ${paymentStatusLabel(paymentStatus)}.`);
      } catch (err) {
        showToast("error", humanizeCaughtError("memperbarui status pembayaran", err));
      }
    },
    [showToast],
  );

  const handlePrintReceipt = useCallback((order: OrderWithDetails) => {
    setPrintingOrder(order);
    window.setTimeout(() => {
      window.print();
    }, 80);
  }, []);

  useEffect(() => {
    if (!printingOrder) return;
    const clear = () => setPrintingOrder(null);
    window.addEventListener("afterprint", clear, { once: true });
    return () => window.removeEventListener("afterprint", clear);
  }, [printingOrder]);

  const handleSelectOrder = useCallback(
    (orderId: string) => {
      const target = dashboard?.orders.find((o) => o.id === orderId);
      if (target?.hitlDecisions) {
        setDecisions(target.hitlDecisions);
      } else if (target) {
        const metaSchedule = orderMetas[target.id]?.schedule;
        const traceSchedule = extractScheduleFromOrder(target);
        const hasRushConflict = Boolean(
          metaSchedule?.hasConflict ||
            traceSchedule?.hasConflict ||
            target.risks.some((r) => r.code === "RUSH_DEADLINE_CONFLICT"),
        );
        const hasMixedPaper = new Set(target.pages.map((p) => p.paperSize)).size > 1;
        setDecisions({
          convertAccidentalColorToBw: target.pages.some(
            (p) => p.colorType === "ACCIDENTAL_COLOR",
          ),
          autoScaleNarrowMargin:
            target.bindingType !== "NONE" &&
            target.pages.some((p) => p.marginRisk),
          splitPaperTrays: hasMixedPaper,
          rushDecision: target.isRush
            ? hasRushConflict
              ? "HOLD_AND_WA"
              : "ACCEPT_AND_PREEMPT"
            : null,
          overrideReason: "",
        });
      }
      navigate("audit", orderId);
    },
    [dashboard?.orders, navigate, orderMetas],
  );

  const handleReviseOrder = useCallback(
    (order: OrderWithDetails) => {
      setTraceDrawerOpen(false);
      setActiveScenarioId(null);
      const keepInspection =
        activeInspection !== null &&
        activeInspection.fileName === order.fileName &&
        activeInspection.pageCount === order.pageCount;
      if (!keepInspection) {
        setActiveInspection(null);
        setActivePdfBytes(null);
      }
      setForm({
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        bindingType: order.bindingType,
        coverColor: order.coverColor,
        copies: order.copies ?? 1,
        printMode: order.printMode ?? "SINGLE_SIDED",
        isRush: order.isRush,
        deadlineMinutesFromNow: 60,
        customerNote: order.customerNote,
      });
      setDecisions(DEFAULT_DECISIONS);
      navigate("audit", null);
      showToast(
        "info",
        keepInspection
          ? `Data ${order.orderCode} disalin untuk order revisi baru.`
          : `Data ${order.orderCode} disalin. Unggah ulang PDF untuk membuat order revisi baru.`,
      );
    },
    [activeInspection, navigate, showToast],
  );

  const handleTabChange = useCallback(
    (tab: ActiveTab) => {
      setTraceDrawerOpen(false);
      navigate(tab, activeOrderId);
      window.scrollTo({ top: 0, behavior: "instant" });
    },
    [activeOrderId, navigate],
  );

  // Global keyboard shortcuts: 1/2/3 tabs, Ctrl/Cmd+Enter run audit
  const backgroundShellRef = useRef<HTMLDivElement>(null);
  const isDialogOpenRef = useRef(false);
  const anyOverlayOpen = Boolean(
    waPreview ||
      previewPage ||
      confirmResetOpen ||
      confirmHoldOpen ||
      confirmCancelOpen ||
      traceDrawerOpen,
  );
  isDialogOpenRef.current = anyOverlayOpen;

  useEffect(() => {
    const el = backgroundShellRef.current;
    if (!el) return;
    el.inert = anyOverlayOpen;
  }, [anyOverlayOpen]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isDialogOpenRef.current) return;

      const target = event.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      const isEditable =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        Boolean(target?.isContentEditable);

      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        if (
          activeTab === "audit" &&
          !activeOrder &&
          activeInspection &&
          !isInspecting &&
          !isAuditing &&
          !loadingScenarioId
        ) {
          event.preventDefault();
          void handleRunAudit();
        }
        return;
      }

      if (isEditable || event.ctrlKey || event.metaKey || event.altKey) return;

      if (event.key === "1") {
        event.preventDefault();
        handleTabChange("audit");
      } else if (event.key === "2") {
        event.preventDefault();
        handleTabChange("queue");
      } else if (event.key === "3") {
        event.preventDefault();
        handleTabChange("inventory");
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    activeInspection,
    activeOrder,
    activeTab,
    handleRunAudit,
    handleTabChange,
    isAuditing,
    isInspecting,
    loadingScenarioId,
  ]);

  const activeJobCount =
    dashboard?.machineJobs.filter(isActiveMachineJob).length ?? 0;

  const politeToast =
    !anyOverlayOpen && toast && toast.kind !== "error" ? toast : null;
  const errorToast = toast && toast.kind === "error" ? toast : null;
  const hasMobileActionDock =
    activeTab === "audit" && activeOrder?.status === "AWAITING_APPROVAL";

  return (
    <div
      className={`min-h-screen bg-[var(--color-background)] text-[var(--color-foreground)] ${
        hasMobileActionDock
          ? "pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] lg:pb-0"
          : ""
      }${printingOrder ? " print-receipt-active" : ""}`}
    >
      <div ref={backgroundShellRef}>
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[70] focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-[var(--radius-md)] focus:bg-[var(--color-foreground)] focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
        >
          Lewati ke konten utama
        </a>
        <Topbar
          activeTab={activeTab}
          onTabChange={handleTabChange}
          activeJobCount={activeJobCount}
          isResetting={isResetting}
          onResetDemo={() => setConfirmResetOpen(true)}
        />

      <main id="main-content" tabIndex={-1} className="focus:outline-none">
        {loadingInitial && !dashboard ? (
          <WorkspaceSkeleton />
        ) : loadError && !dashboard ? (
          <div className="mx-auto max-w-[1440px] p-5">
            <div className="space-y-2 rounded-[var(--radius-lg)] border border-[var(--color-destructive-border)] bg-[var(--color-destructive-soft)] p-5 text-sm text-[var(--color-destructive-ink-strong)]">
              <h1 className="font-bold">{loadError}</h1>
              <button
                type="button"
                onClick={fetchState}
                className="min-h-[44px] rounded-[var(--radius-md)] border border-[var(--color-destructive-border)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--color-destructive-ink)] lg:min-h-[34px]"
              >
                Coba muat ulang
              </button>
            </div>
          </div>
        ) : dashboard ? (
          <>
            {activeTab === "audit" && (
              <AuditWorkspace
                activeOrder={activeOrder}
                activeInspection={activeInspection}
                activeMeta={activeMeta}
                inventory={dashboard.inventory}
                machineJobs={dashboard.machineJobs}
                serverTime={dashboard.serverTime}
                pricingRules={dashboard.pricingRules}
                engineMode={dashboard.engineMode}
                form={form}
                onFormChange={setForm}
                decisions={decisions}
                onDecisionsChange={setDecisions}
                isInspecting={isInspecting}
                inspectProgress={inspectProgress}
                isAuditing={isAuditing}
                isCommitting={isCommitting}
                activeScenarioId={activeScenarioId}
                loadingScenarioId={loadingScenarioId}
                queueConflictMessage={queueConflictMessage}
                isTraceDrawerOpen={traceDrawerOpen}
                onTraceDrawerOpenChange={setTraceDrawerOpen}
                onRunScenario={handleRunScenario}
                onUploadPdf={handleUploadPdf}
                onRunAudit={handleRunAudit}
                onNewOrder={handleNewOrder}
                onReviseOrder={handleReviseOrder}
                onApprove={handleApprove}
                onHold={() => setConfirmHoldOpen(true)}
                onCancelOrder={() => setConfirmCancelOpen(true)}
                onUpdatePaymentStatus={handleUpdatePaymentStatus}
                onPrintReceipt={handlePrintReceipt}
                onOpenPagePreview={setPreviewPage}
                onOpenWa={setWaPreview}
                onJumpToQueue={() => handleTabChange("queue")}
                onJumpToInventory={() => handleTabChange("inventory")}
              />
            )}

            {activeTab === "queue" && (
              <QueueBoard
                machineJobs={dashboard.machineJobs}
                orders={dashboard.orders}
                serverTime={dashboard.serverTime}
                onSelectOrder={handleSelectOrder}
                onUpdateJobStatus={handleUpdateJobStatus}
                onOpenAudit={() => handleTabChange("audit")}
              />
            )}

            {activeTab === "inventory" && (
              <InventoryAndLogs
                inventory={dashboard.inventory}
                pricingRules={dashboard.pricingRules}
                orders={dashboard.orders}
                waNotifications={dashboard.waNotifications}
                subTab={inventorySubTab}
                onSubTabChange={(next) => navigate("inventory", activeOrderId, false, next)}
                onRestock={handleRestock}
                onUpdateThreshold={handleUpdateThreshold}
                onUpdatePrice={handleUpdatePrice}
                onUpdatePaymentStatus={handleUpdatePaymentStatus}
                onPrintReceipt={handlePrintReceipt}
                onOpenWa={setWaPreview}
                onSelectOrder={handleSelectOrder}
                onOpenAudit={() => handleTabChange("audit")}
              />
            )}
          </>
        ) : null}
      </main>

      <footer className="press-width press-footer">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-muted-foreground)]">
          <span>
            <strong className="font-semibold text-[var(--color-foreground)]">CetakTepat</strong> · Inspeksi PDF lokal
          </span>
          <span>Data skenario demo bersifat sintetis</span>
        </div>
      </footer>
      </div>

      {/* R3-P0-01: Bottom-left on desktop, bottom above dock on mobile so header tabs & stepper stay unobstructed */}
      <div
        className={`pointer-events-none fixed inset-x-3 z-[60] mx-auto w-auto max-w-md space-y-2 sm:inset-x-auto sm:top-auto sm:left-5 sm:bottom-5 sm:mx-0 sm:w-full ${
          hasMobileActionDock
            ? "bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))]"
            : "bottom-4"
        }`}
      >
        <div role="status" aria-live="polite" aria-atomic="true">
          {politeToast && (
            <div
              className={`pointer-events-auto flex items-start justify-between gap-3 rounded-[var(--radius-md)] border px-4 py-3 text-xs font-medium ${
                politeToast.kind === "success"
                  ? "border-[var(--color-success-border)] bg-[var(--color-success-soft)] text-[var(--color-success-ink-strong)]"
                  : "border-[var(--color-info-border)] bg-[var(--color-info-soft)] text-[var(--color-info-ink)]"
              }`}
              style={{ boxShadow: "var(--shadow-drawer)" }}
            >
              <div className="flex items-start gap-2">
                {politeToast.kind === "success" ? (
                  <CheckCircle2 aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Info aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                <span>{politeToast.text}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {politeToast.action && (
                  <button
                    type="button"
                    onClick={() => {
                      const actionFn = politeToast.action?.onClick;
                      setToast(null);
                      actionFn?.();
                    }}
                    className="min-h-[44px] whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--color-primary)] bg-[var(--color-card)] px-2.5 py-1 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] lg:min-h-[28px]"
                  >
                    {politeToast.action.label}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setToast(null)}
                  aria-label="Tutup notifikasi"
                  className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-[var(--radius-sm)] p-1 hover:bg-black/5 lg:min-h-[28px] lg:min-w-[28px]"
                >
                  <X aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        <div role="alert" aria-live="assertive" aria-atomic="true">
          {errorToast && (
            <div
              className="pointer-events-auto flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-destructive-border)] bg-[var(--color-destructive-soft)] px-4 py-3 text-xs font-medium text-[var(--color-destructive-ink-strong)]"
              style={{ boxShadow: "var(--shadow-drawer)" }}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{errorToast.text}</span>
              </div>
              <div className="flex items-center gap-2">
                {errorToast.retry && (
                  <button
                    type="button"
                    onClick={() => {
                      const retryFn = errorToast.retry;
                      setToast(null);
                      retryFn?.();
                    }}
                    className="min-h-[44px] rounded-[var(--radius-sm)] border border-[var(--color-destructive-border)] bg-white px-3 py-1 text-xs font-semibold text-[var(--color-destructive-ink)] hover:bg-[var(--color-destructive-surface-subtle)] lg:min-h-[28px]"
                  >
                    Coba lagi
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setToast(null)}
                  aria-label="Tutup pesan galat"
                  className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-[var(--radius-sm)] p-1 hover:bg-black/5 lg:min-h-[28px] lg:min-w-[28px]"
                >
                  <X aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <WaDrawer notification={waPreview} onClose={() => setWaPreview(null)} />

      <PagePreviewModal
        page={previewPage}
        pdfBytes={
          activeOrder &&
          activeInspection &&
          (activeOrder.fileName !== activeInspection.fileName ||
            activeOrder.pageCount !== activeInspection.pageCount)
            ? null
            : activePdfBytes
        }
        fileName={
          activeOrder ? activeOrder.fileName : (activeInspection?.fileName ?? "dokumen.pdf")
        }
        bindingEnabled={(activeOrder ? activeOrder.bindingType : form.bindingType) !== "NONE"}
        onClose={() => setPreviewPage(null)}
      />

      <ConfirmDialog
        isOpen={confirmHoldOpen}
        title={`Tahan order ${activeOrder?.orderCode ?? ""}?`}
        description="Stok dan antrean mesin tidak diubah, dan draf pesan WhatsApp untuk konfirmasi pelanggan akan disiapkan."
        confirmLabel="Tahan & Siapkan WA"
        cancelLabel="Kembali"
        busyLabel="Menahan..."
        isBusy={isCommitting}
        onConfirm={() => {
          void handleHold();
        }}
        onClose={() => setConfirmHoldOpen(false)}
      />

      <ConfirmDialog
        isOpen={confirmCancelOpen}
        title={`Batalkan order ${activeOrder?.orderCode ?? ""}?`}
        description="Status order akan diubah menjadi Ditolak/Dibatalkan. Stok bahan dan antrean mesin tetap tidak berubah."
        confirmLabel="Batalkan Order"
        cancelLabel="Kembali"
        busyLabel="Membatalkan..."
        isBusy={isCommitting}
        onConfirm={() => {
          void handleCancelOrder();
        }}
        onClose={() => setConfirmCancelOpen(false)}
      />

      <ConfirmDialog
        isOpen={confirmResetOpen}
        title="Reset semua data demo?"
        description="Seluruh order, antrean 3 mesin, stok bahan, tarif cetak, dan log simulasi WhatsApp akan dikembalikan ke data awal demo. Tindakan ini tidak dapat dibatalkan."
        confirmLabel="Reset Data Demo"
        cancelLabel="Batal"
        busyLabel="Mereset..."
        confirmIcon="reset"
        isBusy={isResetting}
        onConfirm={() => {
          void handleConfirmResetDemo();
        }}
        onClose={() => setConfirmResetOpen(false)}
      />

      {/* F-4: Print-only receipt summary */}
      {printingOrder && (
        <div className="print-receipt-only hidden font-sans text-xs">
          <div className="border-b border-black pb-2 text-center">
            <div className="text-base font-bold">CetakTepat</div>
            <div>Struk Ringkasan Pesanan</div>
          </div>
          <div className="mt-2 space-y-1">
            <div>
              Kode: <strong className="mono">{printingOrder.orderCode}</strong>
            </div>
            <div>Pelanggan: {printingOrder.customerName}</div>
            <div>File: {printingOrder.fileName}</div>
            <div>
              Rincian: {printingOrder.pageCount} hal. x {printingOrder.copies ?? 1} (
              {printModeLabel(printingOrder.printMode)}) · {bindingLabel(printingOrder.bindingType)}
            </div>
            <div>Target Ambil: {formatDateTimeWib(printingOrder.deadlineAt)}</div>
            <div>Status Bayar: {paymentStatusLabel(printingOrder.paymentStatus)}</div>
          </div>
          <div className="mt-3 border-t border-black pt-2 space-y-1">
            {printingOrder.savingsAmount > 0 && (
              <div className="flex justify-between">
                <span>Harga Standar</span>
                <span>{formatRupiah(printingOrder.quoteStandard)}</span>
              </div>
            )}
            {printingOrder.savingsAmount > 0 && (
              <div className="flex justify-between">
                <span>Penghematan</span>
                <span>-{formatRupiah(printingOrder.savingsAmount)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm font-bold">
              <span>Total Final</span>
              <span>{formatRupiah(printingOrder.quoteFinal)}</span>
            </div>
          </div>
          <div className="mt-3 border-t border-dashed border-black pt-2 text-center">
            Terima kasih telah mencetak di CetakTepat.
          </div>
        </div>
      )}
    </div>
  );
}
