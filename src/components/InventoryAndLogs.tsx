"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import {
  bindingLabel,
  formatDateTimeWib,
  formatRupiah,
  normalizeWaMePhone,
  orderStatusLabel,
  paymentStatusLabel,
  printModeLabel,
  webhookStatusLabel,
} from "@/lib/format";
import type {
  DashboardState,
  InventoryItemRecord,
  OrderStatus,
  OrderWithDetails,
  PaymentStatus,
  PricingRuleRecord,
  WaNotificationRecord,
} from "@/lib/types";
import {
  CheckCircle2,
  Download,
  Lock,
  MessageSquare,
  Package,
  Printer,
  Save,
} from "./Icons";

export type InventorySubTab = "stock_pricing" | "history_wa";

interface InventoryAndLogsProps {
  inventory: InventoryItemRecord[];
  pricingRules: PricingRuleRecord[];
  orders: DashboardState["orders"];
  waNotifications: WaNotificationRecord[];
  subTab?: InventorySubTab;
  onSubTabChange?: (next: InventorySubTab) => void;
  onRestock: (item: InventoryItemRecord, deltaQty: number) => Promise<void>;
  onUpdateThreshold: (item: InventoryItemRecord, lowStockThreshold: number) => Promise<boolean>;
  onUpdatePrice: (rule: PricingRuleRecord, unitPrice: number) => Promise<boolean>;
  onUpdatePaymentStatus: (orderId: string, status: PaymentStatus) => Promise<void>;
  onPrintReceipt: (order: OrderWithDetails) => void;
  onOpenWa: (notification: WaNotificationRecord) => void;
  onSelectOrder: (orderId: string) => void;
  onOpenAudit: () => void;
}

function statusBadgeStyle(status: OrderStatus): string {
  switch (status) {
    case "APPROVED":
      return "bg-[var(--color-success-soft)] text-[var(--color-success-ink)]";
    case "AWAITING_APPROVAL":
      return "bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]";
    case "HELD":
      return "bg-[var(--color-muted)] text-[var(--color-secondary)]";
    case "REJECTED":
      return "bg-[var(--color-destructive-soft)] text-[var(--color-destructive-ink)]";
    default:
      return "bg-[var(--color-muted)] text-[var(--color-secondary)]";
  }
}

function stockBadgeMeta(item: InventoryItemRecord) {
  if (item.stockQty <= 0) {
    return {
      label: "Habis",
      dotCls: "bg-[var(--color-destructive)]",
      badgeCls: "bg-[var(--color-destructive-soft)] text-[var(--color-destructive-ink)]",
    };
  }
  if (item.stockQty <= item.lowStockThreshold) {
    return {
      label: "Menipis",
      dotCls: "bg-[var(--color-accent)]",
      badgeCls: "bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]",
    };
  }
  return {
    label: "Aman",
    dotCls: "bg-[var(--color-success)]",
    badgeCls: "bg-[var(--color-success-soft)] text-[var(--color-success-ink)]",
  };
}

function validatePriceDraft(raw: string): string | null {
  const trimmed = raw.trim();
  const parsed = Number(trimmed);
  if (trimmed === "" || !Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 1) {
    return "Masukkan nominal Rupiah bulat lebih dari 0.";
  }
  return null;
}

function validateThresholdDraft(raw: string): string | null {
  const trimmed = raw.trim();
  const parsed = Number(trimmed);
  if (trimmed === "" || !Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0) {
    return "Masukkan bilangan bulat 0 atau lebih.";
  }
  return null;
}

function validateCustomDeltaDraft(raw: string): string | null {
  const trimmed = raw.trim();
  const parsed = Number(trimmed);
  if (trimmed === "" || !Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed === 0) {
    return "Masukkan bilangan bulat selain 0 (contoh: 50 atau -10).";
  }
  return null;
}

function focusVisibleInput(
  desktopEl: HTMLInputElement | null | undefined,
  mobileEl: HTMLInputElement | null | undefined,
) {
  if (desktopEl && desktopEl.offsetParent !== null) {
    desktopEl.focus();
  } else if (mobileEl && mobileEl.offsetParent !== null) {
    mobileEl.focus();
  } else {
    (desktopEl ?? mobileEl)?.focus();
  }
}

export function InventoryAndLogs({
  inventory,
  pricingRules,
  orders,
  waNotifications,
  subTab: controlledSubTab,
  onSubTabChange,
  onRestock,
  onUpdateThreshold,
  onUpdatePrice,
  onUpdatePaymentStatus,
  onPrintReceipt,
  onOpenWa,
  onSelectOrder,
  onOpenAudit,
}: InventoryAndLogsProps) {
  const [internalSubTab, setInternalSubTab] = useState<InventorySubTab>("stock_pricing");
  const subTab = controlledSubTab ?? internalSubTab;
  const setSubTab = (next: InventorySubTab) => {
    if (onSubTabChange) {
      onSubTabChange(next);
    } else {
      setInternalSubTab(next);
    }
  };
  const stockTabRef = useRef<HTMLButtonElement>(null);
  const historyTabRef = useRef<HTMLButtonElement>(null);
  const desktopPriceRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const mobilePriceRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const desktopMinRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const mobileMinRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const desktopCustomRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const mobileCustomRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [priceErrors, setPriceErrors] = useState<Record<string, string>>({});
  const [customDeltas, setCustomDeltas] = useState<Record<string, string>>({});
  const [customDeltaErrors, setCustomDeltaErrors] = useState<Record<string, string>>({});
  const [thresholdDrafts, setThresholdDrafts] = useState<Record<string, string>>({});
  const [thresholdErrors, setThresholdErrors] = useState<Record<string, string>>({});
  const [savingSku, setSavingSku] = useState<string | null>(null);
  const [savingRule, setSavingRule] = useState<string | null>(null);
  const [savingPaymentOrderId, setSavingPaymentOrderId] = useState<string | null>(null);

  const handleSubTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const order: InventorySubTab[] = ["stock_pricing", "history_wa"];
    const currentIdx = order.indexOf(subTab);
    let nextIdx = -1;
    if (event.key === "ArrowRight") nextIdx = (currentIdx + 1) % order.length;
    else if (event.key === "ArrowLeft") nextIdx = (currentIdx - 1 + order.length) % order.length;
    else if (event.key === "Home") nextIdx = 0;
    else if (event.key === "End") nextIdx = order.length - 1;
    if (nextIdx < 0) return;
    event.preventDefault();
    const nextTab = order[nextIdx];
    setSubTab(nextTab);
    (nextTab === "stock_pricing" ? stockTabRef : historyTabRef).current?.focus();
  };

  const approvedOrders = orders.filter((o) => o.status === "APPROVED");
  const totalRevenue = approvedOrders.reduce((sum, o) => sum + o.quoteFinal, 0);
  const totalSavings = approvedOrders.reduce((sum, o) => sum + o.savingsAmount, 0);

  const handleStockDelta = async (item: InventoryItemRecord, delta: number) => {
    if (!Number.isFinite(delta) || delta === 0) return;
    setSavingSku(item.sku);
    try {
      await onRestock(item, Math.trunc(delta));
      setCustomDeltas((prev) => {
        const next = { ...prev };
        delete next[item.sku];
        return next;
      });
      setCustomDeltaErrors((prev) => {
        const next = { ...prev };
        delete next[item.sku];
        return next;
      });
    } finally {
      setSavingSku(null);
    }
  };

  const handleApplyCustomDelta = async (item: InventoryItemRecord) => {
    const raw = customDeltas[item.sku] ?? "";
    const err = validateCustomDeltaDraft(raw);
    if (err) {
      setCustomDeltaErrors((prev) => ({ ...prev, [item.sku]: err }));
      focusVisibleInput(desktopCustomRefs.current[item.sku], mobileCustomRefs.current[item.sku]);
      return;
    }
    setCustomDeltaErrors((prev) => {
      const next = { ...prev };
      delete next[item.sku];
      return next;
    });
    await handleStockDelta(item, Number(raw.trim()));
  };

  const handleSaveThreshold = async (item: InventoryItemRecord) => {
    const raw = (thresholdDrafts[item.sku] ?? String(item.lowStockThreshold)).trim();
    const err = validateThresholdDraft(raw);
    if (err) {
      setThresholdErrors((prev) => ({ ...prev, [item.sku]: err }));
      focusVisibleInput(desktopMinRefs.current[item.sku], mobileMinRefs.current[item.sku]);
      return;
    }
    setThresholdErrors((prev) => {
      const next = { ...prev };
      delete next[item.sku];
      return next;
    });
    setSavingSku(item.sku);
    try {
      const ok = await onUpdateThreshold(item, Number(raw));
      if (ok) {
        setThresholdDrafts((prev) => {
          const next = { ...prev };
          delete next[item.sku];
          return next;
        });
      }
    } finally {
      setSavingSku(null);
    }
  };

  const handleSavePrice = async (rule: PricingRuleRecord) => {
    const raw = (priceDrafts[rule.ruleKey] ?? String(rule.unitPrice)).trim();
    // SEC-M5: Enforce strict positive integer Rupiah values client-side before sending PATCH.
    const err = validatePriceDraft(raw);
    if (err) {
      setPriceErrors((prev) => ({
        ...prev,
        [rule.ruleKey]: err,
      }));
      focusVisibleInput(desktopPriceRefs.current[rule.ruleKey], mobilePriceRefs.current[rule.ruleKey]);
      return;
    }

    setPriceErrors((prev) => {
      const next = { ...prev };
      delete next[rule.ruleKey];
      return next;
    });
    setSavingRule(rule.ruleKey);
    try {
      const ok = await onUpdatePrice(rule, Number(raw));
      if (ok) {
        setPriceDrafts((prev) => {
          const next = { ...prev };
          delete next[rule.ruleKey];
          return next;
        });
      }
    } finally {
      setSavingRule(null);
    }
  };

  const handlePaymentChange = async (orderId: string, status: PaymentStatus) => {
    setSavingPaymentOrderId(orderId);
    try {
      await onUpdatePaymentStatus(orderId, status);
    } finally {
      setSavingPaymentOrderId(null);
    }
  };

  const priceErrorEntries = Object.entries(priceErrors).map(([ruleKey, msg]) => ({
    label: pricingRules.find((r) => r.ruleKey === ruleKey)?.label ?? ruleKey,
    msg,
  }));

  return (
    <div className="press-width press-stock">
      <div className="press-heading">
        <div>
          <h1>Stok, tarif &amp; WhatsApp</h1>
          <p>Atur bahan dan harga cetak, atau buka riwayat untuk melihat tiket dan pesan.</p>
        </div>

        <div
          role="tablist"
          aria-label="Sub-halaman stok dan riwayat"
          className="grid w-full grid-cols-2 gap-1 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-muted)] p-1 sm:inline-flex sm:w-auto"
        >
          <button
            ref={stockTabRef}
            id="subtab-stock-pricing"
            role="tab"
            type="button"
            tabIndex={subTab === "stock_pricing" ? 0 : -1}
            aria-selected={subTab === "stock_pricing"}
            aria-controls="panel-stock-pricing"
            onClick={() => setSubTab("stock_pricing")}
            onKeyDown={handleSubTabKeyDown}
            className={`min-h-[44px] whitespace-nowrap rounded-[var(--radius-sm)] px-3 py-2 text-xs font-semibold transition-colors lg:min-h-[36px] ${
              subTab === "stock_pricing"
                ? "bg-[var(--color-primary)] text-white"
                : "text-[var(--color-secondary)] hover:text-[var(--color-foreground)]"
            }`}
          >
            Stok &amp; Tarif
          </button>
          <button
            ref={historyTabRef}
            id="subtab-history-wa"
            role="tab"
            type="button"
            tabIndex={subTab === "history_wa" ? 0 : -1}
            aria-selected={subTab === "history_wa"}
            aria-controls="panel-history-wa"
            onClick={() => setSubTab("history_wa")}
            onKeyDown={handleSubTabKeyDown}
            className={`min-h-[44px] whitespace-nowrap rounded-[var(--radius-sm)] px-3 py-2 text-xs font-semibold transition-colors tabular-nums lg:min-h-[36px] ${
              subTab === "history_wa"
                ? "bg-[var(--color-primary)] text-white"
                : "text-[var(--color-secondary)] hover:text-[var(--color-foreground)]"
            }`}
          >
            <span className="sm:hidden">Riwayat &amp; WA ({orders.length})</span>
            <span className="hidden sm:inline">Riwayat Order &amp; Log WA ({orders.length})</span>
          </button>
        </div>
      </div>

      {subTab === "stock_pricing" && (
        <div
          id="panel-stock-pricing"
          role="tabpanel"
          aria-labelledby="subtab-stock-pricing"
          className="grid grid-cols-1 gap-6 lg:grid-cols-12"
        >
          <section className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-card)] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Package aria-hidden="true" className="h-4 w-4 text-[var(--color-primary)]" />
                <h2 className="text-sm font-bold text-[var(--color-foreground)]">
                  Stok bahan baku
                </h2>
              </div>
              <span className="text-xs text-[var(--color-muted-foreground)]">
                Dipotong otomatis setelah Cek Sebelum Cetak
              </span>
            </div>

            {inventory.length === 0 ? (
              <div className="space-y-2.5 p-6 text-center text-xs text-[var(--color-muted-foreground)]">
                <p>Belum ada data stok bahan baku.</p>
                <button
                  type="button"
                  onClick={onOpenAudit}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] lg:min-h-[32px]"
                >
                  Buka Meja Audit
                </button>
              </div>
            ) : (
              <>
                <div className="divide-y divide-[var(--color-border)] lg:hidden">
                  {inventory.map((item) => {
                    const status = stockBadgeMeta(item);
                    const presets = item.category === "PAPER" ? [50, 500, -10] : [5, 20, -1];
                    const customVal = customDeltas[item.sku] ?? "";
                    const thresholdVal =
                      thresholdDrafts[item.sku] ?? String(item.lowStockThreshold);
                    const thresholdDirty =
                      thresholdVal.trim() !== String(item.lowStockThreshold);
                    const minErr = thresholdErrors[item.sku];
                    const minErrId = `min-card-error-${item.sku}`;
                    const customErr = customDeltaErrors[item.sku];
                    const customErrId = `custom-card-error-${item.sku}`;
                    return (
                      <div key={item.id} className="space-y-3 p-4 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-[var(--color-foreground)]">
                              {item.name}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[var(--color-muted-foreground)]">
                              <span className="mono text-[11px]">{item.sku}</span>
                              <span>{item.category === "PAPER" ? "Kertas" : "Cover"}</span>
                            </div>
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] px-2 py-0.5 text-xs font-semibold ${status.badgeCls}`}
                          >
                            <span
                              aria-hidden="true"
                              className={`h-1.5 w-1.5 rounded-full ${status.dotCls}`}
                            />
                            {status.label}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <span className="text-sm font-bold text-[var(--color-foreground)] tabular-nums">
                            {item.stockQty} {item.unit}
                          </span>
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5">
                              <label
                                htmlFor={`min-card-${item.sku}`}
                                className="text-[var(--color-muted-foreground)]"
                              >
                                Min
                              </label>
                              <input
                                ref={(el) => {
                                  mobileMinRefs.current[item.sku] = el;
                                }}
                                id={`min-card-${item.sku}`}
                                type="number"
                                inputMode="numeric"
                                min={0}
                                value={thresholdVal}
                                aria-label={`Batas minimum ${item.name}`}
                                aria-invalid={Boolean(minErr)}
                                aria-describedby={minErr ? minErrId : undefined}
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  setThresholdDrafts((prev) => ({
                                    ...prev,
                                    [item.sku]: nextVal,
                                  }));
                                  if (minErr) {
                                    const nextErr = validateThresholdDraft(nextVal);
                                    setThresholdErrors((prev) => {
                                      const next = { ...prev };
                                      if (nextErr) next[item.sku] = nextErr;
                                      else delete next[item.sku];
                                      return next;
                                    });
                                  }
                                }}
                                onBlur={(e) => {
                                  if (e.target.value.trim() === String(item.lowStockThreshold)) {
                                    setThresholdErrors((prev) => {
                                      const next = { ...prev };
                                      delete next[item.sku];
                                      return next;
                                    });
                                    return;
                                  }
                                  const nextErr = validateThresholdDraft(e.target.value);
                                  setThresholdErrors((prev) => {
                                    const next = { ...prev };
                                    if (nextErr) next[item.sku] = nextErr;
                                    else delete next[item.sku];
                                    return next;
                                  });
                                }}
                                className={`min-h-[44px] w-20 rounded-[var(--radius-md)] border bg-[var(--color-card)] px-2 py-1 text-right text-sm text-[var(--color-foreground)] tabular-nums ${
                                  minErr ? "border-[var(--color-destructive)]" : "border-[var(--color-input-border)]"
                                }`}
                              />
                              {thresholdDirty && (
                                <button
                                  type="button"
                                  disabled={savingSku === item.sku}
                                  aria-label={`Simpan batas minimum ${item.name}`}
                                  onClick={() => {
                                    void handleSaveThreshold(item);
                                  }}
                                  className="min-h-[44px] rounded-[var(--radius-md)] bg-[var(--color-primary)] px-3 text-xs font-semibold text-white disabled:opacity-50"
                                >
                                  Simpan
                                </button>
                              )}
                            </div>
                            {minErr && (
                              <p id={minErrId} role="alert" className="text-right text-[11px] font-medium text-[var(--color-destructive-ink)]">
                                {minErr}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {presets.map((delta) => (
                            <button
                              key={delta}
                              type="button"
                              onClick={() => {
                                void handleStockDelta(item, delta);
                              }}
                              disabled={savingSku === item.sku}
                              className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-md)] border px-3 py-2 text-xs font-semibold tabular-nums transition-colors disabled:opacity-50 ${
                                delta < 0
                                  ? "border-[var(--color-destructive-border)] bg-[var(--color-destructive-surface-subtle)] text-[var(--color-destructive-ink)]"
                                  : "border-[var(--color-input-border)] bg-[var(--color-card)] text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]"
                              }`}
                            >
                              {delta > 0 ? `+${delta}` : `${delta}`}
                              {delta === 500 ? " (1 rim)" : ""}
                            </button>
                          ))}
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <input
                              ref={(el) => {
                                mobileCustomRefs.current[item.sku] = el;
                              }}
                              type="number"
                              inputMode="numeric"
                              placeholder="Jumlah kustom (+/-)"
                              value={customVal}
                              aria-label={`Jumlah kustom stok ${item.name}`}
                              aria-invalid={Boolean(customErr)}
                              aria-describedby={customErr ? customErrId : undefined}
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                setCustomDeltas((prev) => ({
                                  ...prev,
                                  [item.sku]: nextVal,
                                }));
                                if (customErr) {
                                  const nextErr = nextVal.trim() ? validateCustomDeltaDraft(nextVal) : null;
                                  setCustomDeltaErrors((prev) => {
                                    const next = { ...prev };
                                    if (nextErr) next[item.sku] = nextErr;
                                    else delete next[item.sku];
                                    return next;
                                  });
                                }
                              }}
                              onBlur={(e) => {
                                const val = e.target.value;
                                if (!val.trim()) {
                                  setCustomDeltaErrors((prev) => {
                                    const next = { ...prev };
                                    delete next[item.sku];
                                    return next;
                                  });
                                  return;
                                }
                                const nextErr = validateCustomDeltaDraft(val);
                                setCustomDeltaErrors((prev) => {
                                  const next = { ...prev };
                                  if (nextErr) next[item.sku] = nextErr;
                                  else delete next[item.sku];
                                  return next;
                                });
                              }}
                              className={`min-h-[44px] min-w-0 flex-1 rounded-[var(--radius-md)] border bg-[var(--color-card)] px-3 py-2 text-sm text-[var(--color-foreground)] tabular-nums ${
                                customErr ? "border-[var(--color-destructive)]" : "border-[var(--color-input-border)]"
                              }`}
                            />
                            <button
                              type="button"
                              disabled={savingSku === item.sku || !customVal.trim()}
                              aria-label={`Terapkan perubahan stok ${item.name}`}
                              onClick={() => {
                                void handleApplyCustomDelta(item);
                              }}
                              className="min-h-[44px] shrink-0 rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-muted)] px-3.5 text-xs font-semibold text-[var(--color-foreground)] disabled:opacity-45"
                            >
                              Terapkan
                            </button>
                          </div>
                          {customErr && (
                            <p id={customErrId} role="alert" className="text-[11px] font-medium text-[var(--color-destructive-ink)]">
                              {customErr}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden overflow-x-auto lg:block">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] bg-[var(--color-background)] text-[var(--color-muted-foreground)]">
                        <th className="px-4 py-2.5 font-semibold">Bahan</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Stok</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Min</th>
                        <th className="px-3 py-2.5 font-semibold">Status</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Ubah stok</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {inventory.map((item) => {
                        const status = stockBadgeMeta(item);
                        const presets = item.category === "PAPER" ? [50, 500, -10] : [5, 20, -1];
                        const customVal = customDeltas[item.sku] ?? "";
                        const thresholdVal =
                          thresholdDrafts[item.sku] ?? String(item.lowStockThreshold);
                        const thresholdDirty =
                          thresholdVal.trim() !== String(item.lowStockThreshold);
                        const minErr = thresholdErrors[item.sku];
                        const minErrId = `min-desk-error-${item.sku}`;
                        const customErr = customDeltaErrors[item.sku];
                        const customErrId = `custom-desk-error-${item.sku}`;
                        return (
                          <tr key={item.id} className="transition-colors hover:bg-[var(--color-background)]">
                            <td className="px-4 py-3">
                              <div className="font-medium text-[var(--color-foreground)]">
                                {item.name}
                              </div>
                              <div className="mono text-[11px] text-[var(--color-muted-foreground)]">
                                {item.sku} · {item.category === "PAPER" ? "Kertas" : "Cover"}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-right font-bold text-[var(--color-foreground)] tabular-nums">
                              {item.stockQty}{" "}
                              <span className="font-normal text-[var(--color-muted-foreground)]">
                                {item.unit}
                              </span>
                            </td>
                            <td className="px-3 py-3 text-right align-top">
                              <div className="inline-flex items-center gap-1">
                                <input
                                  ref={(el) => {
                                    desktopMinRefs.current[item.sku] = el;
                                  }}
                                  id={`min-desk-${item.sku}`}
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  value={thresholdVal}
                                  aria-label={`Batas minimum ${item.name}`}
                                  aria-invalid={Boolean(minErr)}
                                  aria-describedby={minErr ? minErrId : undefined}
                                  onChange={(e) => {
                                    const nextVal = e.target.value;
                                    setThresholdDrafts((prev) => ({
                                      ...prev,
                                      [item.sku]: nextVal,
                                    }));
                                    if (minErr) {
                                      const nextErr = validateThresholdDraft(nextVal);
                                      setThresholdErrors((prev) => {
                                        const next = { ...prev };
                                        if (nextErr) next[item.sku] = nextErr;
                                        else delete next[item.sku];
                                        return next;
                                      });
                                    }
                                  }}
                                  onBlur={(e) => {
                                    if (e.target.value.trim() === String(item.lowStockThreshold)) {
                                      setThresholdErrors((prev) => {
                                        const next = { ...prev };
                                        delete next[item.sku];
                                        return next;
                                      });
                                      return;
                                    }
                                    const nextErr = validateThresholdDraft(e.target.value);
                                    setThresholdErrors((prev) => {
                                      const next = { ...prev };
                                      if (nextErr) next[item.sku] = nextErr;
                                      else delete next[item.sku];
                                      return next;
                                    });
                                  }}
                                  className={`min-h-[30px] w-16 rounded-[var(--radius-sm)] border bg-[var(--color-card)] px-2 text-right text-xs text-[var(--color-foreground)] tabular-nums ${
                                    minErr ? "border-[var(--color-destructive)]" : "border-[var(--color-input-border)]"
                                  }`}
                                />
                                {thresholdDirty && (
                                  <button
                                    type="button"
                                    disabled={savingSku === item.sku}
                                    onClick={() => {
                                      void handleSaveThreshold(item);
                                    }}
                                    aria-label={`Simpan batas minimum ${item.name}`}
                                    className="inline-flex min-h-[30px] items-center rounded-[var(--radius-sm)] bg-[var(--color-primary)] px-2 text-[11px] font-semibold text-white"
                                  >
                                    <Save aria-hidden="true" className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                              {minErr && (
                                <p id={minErrId} role="alert" className="mt-1 text-right text-[11px] font-medium text-[var(--color-destructive-ink)]">
                                  {minErr}
                                </p>
                              )}
                            </td>
                            <td className="px-3 py-3">
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2 py-0.5 text-xs font-semibold ${status.badgeCls}`}
                              >
                                <span
                                  aria-hidden="true"
                                  className={`h-1.5 w-1.5 rounded-full ${status.dotCls}`}
                                />
                                {status.label}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <div className="flex flex-wrap items-center justify-end gap-1.5">
                                {presets.map((delta) => (
                                  <button
                                    key={delta}
                                    type="button"
                                    onClick={() => {
                                      void handleStockDelta(item, delta);
                                    }}
                                    disabled={savingSku === item.sku}
                                    className={`inline-flex min-h-[30px] shrink-0 whitespace-nowrap items-center rounded-[var(--radius-sm)] border px-2 text-[11px] font-semibold tabular-nums transition-colors disabled:opacity-50 ${
                                      delta < 0
                                        ? "border-[var(--color-destructive-border)] bg-[var(--color-destructive-surface-subtle)] text-[var(--color-destructive-ink)]"
                                        : "border-[var(--color-input-border)] bg-[var(--color-card)] text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]"
                                    }`}
                                  >
                                    {delta > 0 ? `+${delta}` : `${delta}`}
                                  </button>
                                ))}
                                <span className="inline-flex shrink-0 flex-col items-end gap-1">
                                  <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                    <input
                                      ref={(el) => {
                                        desktopCustomRefs.current[item.sku] = el;
                                      }}
                                      type="number"
                                      inputMode="numeric"
                                      placeholder="+/-"
                                      value={customVal}
                                      aria-label={`Jumlah kustom stok ${item.name}`}
                                      aria-invalid={Boolean(customErr)}
                                      aria-describedby={customErr ? customErrId : undefined}
                                      onChange={(e) => {
                                        const nextVal = e.target.value;
                                        setCustomDeltas((prev) => ({
                                          ...prev,
                                          [item.sku]: nextVal,
                                        }));
                                        if (customErr) {
                                          const nextErr = nextVal.trim() ? validateCustomDeltaDraft(nextVal) : null;
                                          setCustomDeltaErrors((prev) => {
                                            const next = { ...prev };
                                            if (nextErr) next[item.sku] = nextErr;
                                            else delete next[item.sku];
                                            return next;
                                          });
                                        }
                                      }}
                                      onBlur={(e) => {
                                        const val = e.target.value;
                                        if (!val.trim()) {
                                          setCustomDeltaErrors((prev) => {
                                            const next = { ...prev };
                                            delete next[item.sku];
                                            return next;
                                          });
                                          return;
                                        }
                                        const nextErr = validateCustomDeltaDraft(val);
                                        setCustomDeltaErrors((prev) => {
                                          const next = { ...prev };
                                          if (nextErr) next[item.sku] = nextErr;
                                          else delete next[item.sku];
                                          return next;
                                        });
                                      }}
                                      className={`min-h-[30px] w-16 rounded-[var(--radius-sm)] border bg-[var(--color-card)] px-2 text-right text-xs text-[var(--color-foreground)] tabular-nums ${
                                        customErr ? "border-[var(--color-destructive)]" : "border-[var(--color-input-border)]"
                                      }`}
                                    />
                                    <button
                                      type="button"
                                      disabled={savingSku === item.sku || !customVal.trim()}
                                      aria-label={`Terapkan perubahan stok ${item.name}`}
                                      onClick={() => {
                                        void handleApplyCustomDelta(item);
                                      }}
                                      className="min-h-[30px] shrink-0 whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--color-input-border)] bg-[var(--color-muted)] px-2.5 text-[11px] font-semibold text-[var(--color-foreground)] disabled:opacity-45"
                                    >
                                      Terapkan
                                    </button>
                                  </span>
                                  {customErr && (
                                    <p id={customErrId} role="alert" className="max-w-[200px] whitespace-normal text-right text-[11px] font-medium text-[var(--color-destructive-ink)]">
                                      {customErr}
                                    </p>
                                  )}
                                </span>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          <section className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] lg:col-span-5">
            <div className="border-b border-[var(--color-border)] bg-[var(--color-card)] px-5 py-3.5">
              <h2 className="text-sm font-bold text-[var(--color-foreground)]">
                Tarif cetak aktif
              </h2>
              <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">
                Perubahan langsung dipakai pada kalkulasi harga otomatis.
              </p>
            </div>

            {priceErrorEntries.length > 0 && (
              <div
                role="alert"
                className="border-b border-[var(--color-destructive-border)] bg-[var(--color-destructive-soft)] px-4 py-2 text-xs font-medium text-[var(--color-destructive-ink)]"
              >
                {priceErrorEntries.length === 1
                  ? `${priceErrorEntries[0].label}: ${priceErrorEntries[0].msg}`
                  : `${priceErrorEntries.length} tarif perlu diperbaiki (${priceErrorEntries.map((e) => e.label).join(", ")}). Masukkan nominal Rupiah bulat lebih dari 0.`}
              </div>
            )}

            {pricingRules.length === 0 ? (
              <div className="space-y-2.5 p-6 text-center text-xs text-[var(--color-muted-foreground)]">
                <p>Belum ada aturan tarif tersimpan.</p>
                <button
                  type="button"
                  onClick={onOpenAudit}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] lg:min-h-[32px]"
                >
                  Buka Meja Audit
                </button>
              </div>
            ) : (
              <>
                <div className="divide-y divide-[var(--color-border)] lg:hidden">
                  {pricingRules.map((rule) => {
                    const val = priceDrafts[rule.ruleKey] ?? String(rule.unitPrice);
                    const err = priceErrors[rule.ruleKey];
                    const errId = `price-mobile-error-${rule.ruleKey}`;
                    const dirty = val.trim() !== String(rule.unitPrice);
                    return (
                      <div
                        key={rule.id}
                        className={`space-y-2.5 p-4 text-xs ${
                          dirty ? "bg-[var(--color-primary-soft)]/50" : ""
                        }`}
                      >
                        <div>
                          <label
                            htmlFor={`price-mobile-${rule.ruleKey}`}
                            className="block font-semibold text-[var(--color-foreground)]"
                          >
                            {rule.label}
                          </label>
                          <div className="mono text-[11px] text-[var(--color-muted-foreground)]">
                            {rule.ruleKey}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            ref={(el) => {
                              mobilePriceRefs.current[rule.ruleKey] = el;
                            }}
                            id={`price-mobile-${rule.ruleKey}`}
                            name={`price_mobile_${rule.ruleKey}`}
                            type="number"
                            inputMode="numeric"
                            min={1}
                            step={1}
                            value={val}
                            aria-label={`Tarif ${rule.label}`}
                            aria-invalid={Boolean(err)}
                            aria-describedby={err ? errId : undefined}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setPriceDrafts((prev) => ({
                                ...prev,
                                [rule.ruleKey]: nextVal,
                              }));
                              if (err) {
                                const nextErr = validatePriceDraft(nextVal);
                                setPriceErrors((prev) => {
                                  const next = { ...prev };
                                  if (nextErr) next[rule.ruleKey] = nextErr;
                                  else delete next[rule.ruleKey];
                                  return next;
                                });
                              }
                            }}
                            onBlur={(e) => {
                              const nextErr = validatePriceDraft(e.target.value);
                              setPriceErrors((prev) => {
                                const next = { ...prev };
                                if (nextErr) next[rule.ruleKey] = nextErr;
                                else delete next[rule.ruleKey];
                                return next;
                              });
                            }}
                            className={`min-h-[44px] min-w-0 flex-1 rounded-[var(--radius-md)] border bg-[var(--color-card)] px-3 py-2 text-right text-base font-semibold text-[var(--color-foreground)] tabular-nums ${
                              err
                                ? "border-[var(--color-destructive)]"
                                : dirty
                                  ? "border-[var(--color-primary)]"
                                  : "border-[var(--color-input-border)]"
                            }`}
                          />
                          <button
                            type="button"
                            aria-label={`Simpan tarif ${rule.label}`}
                            onClick={() => {
                              void handleSavePrice(rule);
                            }}
                            disabled={savingRule === rule.ruleKey || !dirty}
                            className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[var(--radius-md)] border px-4 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                              dirty
                                ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-white hover:bg-[var(--color-primary-hover)]"
                                : "border-[var(--color-input-border)] bg-[var(--color-card)] text-[var(--color-secondary)]"
                            }`}
                          >
                            <Save aria-hidden="true" className="h-3.5 w-3.5" />
                            {savingRule === rule.ruleKey ? "Menyimpan..." : "Simpan"}
                          </button>
                          {(dirty || err) && (
                            <button
                              type="button"
                              aria-label={`Batal ubah tarif ${rule.label}`}
                              onClick={() => {
                                setPriceDrafts((prev) => ({
                                  ...prev,
                                  [rule.ruleKey]: String(rule.unitPrice),
                                }));
                                setPriceErrors((prev) => {
                                  const next = { ...prev };
                                  delete next[rule.ruleKey];
                                  return next;
                                });
                              }}
                              className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-xs font-semibold text-[var(--color-secondary)] hover:bg-[var(--color-muted)]"
                            >
                              Batal
                            </button>
                          )}
                        </div>
                        {err && (
                          <p
                            id={errId}
                            className="text-xs font-medium text-[var(--color-destructive-ink)]"
                          >
                            {err}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="hidden overflow-x-auto lg:block">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] bg-[var(--color-background)] text-[var(--color-muted-foreground)]">
                        <th className="px-4 py-2.5 font-semibold">Aturan</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Harga satuan (Rp)</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {pricingRules.map((rule) => {
                        const val = priceDrafts[rule.ruleKey] ?? String(rule.unitPrice);
                        const err = priceErrors[rule.ruleKey];
                        const errId = `price-error-${rule.ruleKey}`;
                        const dirty = val.trim() !== String(rule.unitPrice);
                        return (
                          <tr
                            key={rule.id}
                            className={`transition-colors ${
                              dirty
                                ? "bg-[var(--color-primary-soft)]/50"
                                : "hover:bg-[var(--color-background)]"
                            }`}
                          >
                            <td className="px-4 py-2.5">
                              <label
                                htmlFor={`price-${rule.ruleKey}`}
                                className="block font-medium text-[var(--color-foreground)]"
                              >
                                {rule.label}
                              </label>
                              <div className="mono text-[11px] text-[var(--color-muted-foreground)]">
                                {rule.ruleKey}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-right align-top">
                              <input
                                ref={(el) => {
                                  desktopPriceRefs.current[rule.ruleKey] = el;
                                }}
                                id={`price-${rule.ruleKey}`}
                                name={`price_${rule.ruleKey}`}
                                type="number"
                                inputMode="numeric"
                                min={1}
                                step={1}
                                value={val}
                                aria-label={`Tarif ${rule.label}`}
                                aria-invalid={Boolean(err)}
                                aria-describedby={err ? errId : undefined}
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  setPriceDrafts((prev) => ({
                                    ...prev,
                                    [rule.ruleKey]: nextVal,
                                  }));
                                  if (err) {
                                    const nextErr = validatePriceDraft(nextVal);
                                    setPriceErrors((prev) => {
                                      const next = { ...prev };
                                      if (nextErr) next[rule.ruleKey] = nextErr;
                                      else delete next[rule.ruleKey];
                                      return next;
                                    });
                                  }
                                }}
                                onBlur={(e) => {
                                  const nextErr = validatePriceDraft(e.target.value);
                                  setPriceErrors((prev) => {
                                    const next = { ...prev };
                                    if (nextErr) next[rule.ruleKey] = nextErr;
                                    else delete next[rule.ruleKey];
                                    return next;
                                  });
                                }}
                                className={`min-h-[32px] w-28 rounded-[var(--radius-md)] border bg-[var(--color-card)] px-3 py-1 text-right text-xs font-semibold text-[var(--color-foreground)] tabular-nums ${
                                  err
                                    ? "border-[var(--color-destructive)]"
                                    : dirty
                                      ? "border-[var(--color-primary)]"
                                      : "border-[var(--color-input-border)]"
                                }`}
                              />
                              {err && (
                                <p
                                  id={errId}
                                  className="mt-1 text-right text-xs font-medium text-[var(--color-destructive-ink)]"
                                >
                                  {err}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-2 text-right align-top">
                              <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                                {(dirty || err) && (
                                  <button
                                    type="button"
                                    aria-label={`Batal ubah tarif ${rule.label}`}
                                    onClick={() => {
                                      setPriceDrafts((prev) => ({
                                        ...prev,
                                        [rule.ruleKey]: String(rule.unitPrice),
                                      }));
                                      setPriceErrors((prev) => {
                                        const next = { ...prev };
                                        delete next[rule.ruleKey];
                                        return next;
                                      });
                                    }}
                                    className="inline-flex min-h-[32px] items-center rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-2.5 py-1 text-xs font-semibold text-[var(--color-secondary)] hover:bg-[var(--color-muted)]"
                                  >
                                    Batal
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-label={`Simpan tarif ${rule.label}`}
                                  onClick={() => {
                                    void handleSavePrice(rule);
                                  }}
                                  disabled={savingRule === rule.ruleKey || !dirty}
                                  className={`inline-flex min-h-[32px] items-center gap-1 rounded-[var(--radius-md)] border px-3 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                                    dirty
                                      ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-white hover:bg-[var(--color-primary-hover)]"
                                      : "border-[var(--color-input-border)] bg-[var(--color-card)] text-[var(--color-secondary)] hover:bg-[var(--color-muted)]"
                                  }`}
                                >
                                  <Save aria-hidden="true" className="h-3 w-3" />
                                  {savingRule === rule.ruleKey ? "Menyimpan..." : "Simpan"}
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {subTab === "history_wa" && (
        <div
          id="panel-history-wa"
          role="tabpanel"
          aria-labelledby="subtab-history-wa"
          className="space-y-6"
        >
          {/* F-5: Daily revenue summary strip */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] px-4 py-3.5">
              <div className="text-xs font-medium text-[var(--color-muted-foreground)]">
                Order Disetujui
              </div>
              <div className="mt-1 text-xl font-bold text-[var(--color-foreground)] tabular-nums">
                {approvedOrders.length}
              </div>
            </div>
            <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] px-4 py-3.5">
              <div className="text-xs font-medium text-[var(--color-muted-foreground)]">
                Estimasi Omzet
              </div>
              <div className="mt-1 text-xl font-bold text-[var(--color-primary)] tabular-nums">
                {formatRupiah(totalRevenue)}
              </div>
            </div>
            <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] px-4 py-3.5">
              <div className="text-xs font-medium text-[var(--color-muted-foreground)]">
                Total Penghematan
              </div>
              <div className="mt-1 text-xl font-bold text-[var(--color-success)] tabular-nums">
                {formatRupiah(totalSavings)}
              </div>
            </div>
          </div>

          <section className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-card)] px-5 py-3.5">
              <div>
                <h2 className="text-sm font-bold text-[var(--color-foreground)]">
                  Riwayat order &amp; tiket kerja PDF
                </h2>
                <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">
                  Klik order untuk membuka di Meja Audit. Tiket kerja PDF tersedia untuk order Disetujui.
                </p>
              </div>
              <span className="text-xs text-[var(--color-muted-foreground)] tabular-nums">
                {orders.length} order tercatat
              </span>
            </div>

            {orders.length === 0 ? (
              <div className="space-y-2.5 p-6 text-center text-xs text-[var(--color-muted-foreground)]">
                <p>Belum ada order yang diperiksa.</p>
                <button
                  type="button"
                  onClick={onOpenAudit}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] lg:min-h-[32px]"
                >
                  Mulai di Meja Audit
                </button>
              </div>
            ) : (
              <>
                <div className="divide-y divide-[var(--color-border)] lg:hidden">
                  {orders.map((order) => {
                    const latestWa = order.waNotifications[0];
                    const payment: PaymentStatus = order.paymentStatus ?? "UNPAID";
                    return (
                      <div key={order.id} className="space-y-2.5 p-4 text-xs">
                        <button
                          type="button"
                          onClick={() => onSelectOrder(order.id)}
                          className="block min-h-[44px] w-full space-y-1.5 rounded-[var(--radius-sm)] text-left"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="mono font-bold text-[var(--color-primary)]">
                                {order.orderCode}
                              </div>
                              <div className="mt-0.5 font-semibold text-[var(--color-foreground)]">
                                {order.customerName}
                              </div>
                              <div className="text-[var(--color-muted-foreground)] tabular-nums">
                                {formatDateTimeWib(order.createdAt)}
                              </div>
                            </div>
                            <span
                              className={`inline-flex shrink-0 rounded-[var(--radius-sm)] px-2 py-0.5 text-xs font-semibold ${statusBadgeStyle(order.status)}`}
                            >
                              {orderStatusLabel(order.status)}
                            </span>
                          </div>
                          <div className="truncate text-[var(--color-secondary)]">
                            {order.fileName} · {order.pageCount} hal. x {order.copies ?? 1} ·{" "}
                            {printModeLabel(order.printMode)} · {bindingLabel(order.bindingType)}
                          </div>
                        </button>
                        <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                          <div>
                            {order.quoteStandard !== order.quoteFinal && (
                              <span className="mr-1.5 text-[var(--color-muted-foreground)] line-through">
                                {formatRupiah(order.quoteStandard)}
                              </span>
                            )}
                            <strong className="text-sm font-bold text-[var(--color-foreground)]">
                              {formatRupiah(order.quoteFinal)}
                            </strong>
                            {order.savingsAmount > 0 && (
                              <span className="ml-2 font-semibold text-[var(--color-success)]">
                                Hemat {formatRupiah(order.savingsAmount)}
                              </span>
                            )}
                          </div>
                          <select
                            aria-label={`Status bayar ${order.orderCode}`}
                            value={payment}
                            disabled={savingPaymentOrderId === order.id}
                            onChange={(e) => {
                              void handlePaymentChange(
                                order.id,
                                e.target.value as PaymentStatus,
                              );
                            }}
                            className="min-h-[44px] rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-2.5 text-xs font-semibold text-[var(--color-foreground)]"
                          >
                            <option value="UNPAID">{paymentStatusLabel("UNPAID")}</option>
                            <option value="DP">{paymentStatusLabel("DP")}</option>
                            <option value="PAID">{paymentStatusLabel("PAID")}</option>
                          </select>
                        </div>
                        <div className="flex flex-wrap gap-2 pt-1">
                          {order.status === "APPROVED" ? (
                            <>
                              <a
                                href={`/api/orders/${order.id}/ticket`}
                                download={`Tiket-${order.orderCode.replace(/^#/, "")}.pdf`}
                                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--color-primary)] bg-[var(--color-card)] px-3 py-2 text-xs font-semibold text-[var(--color-primary)]"
                              >
                                <Download aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                                Tiket PDF
                              </a>
                              <button
                                type="button"
                                onClick={() => onPrintReceipt(order)}
                                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-xs font-semibold text-[var(--color-secondary)]"
                              >
                                <Printer aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                                Cetak Struk
                              </button>
                            </>
                          ) : (
                            <span className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-2 text-xs font-medium text-[var(--color-muted-foreground)]">
                              <Lock aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                              Terkunci
                            </span>
                          )}
                          {latestWa && (
                            <button
                              type="button"
                              onClick={() => onOpenWa(latestWa)}
                              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-xs font-semibold text-[var(--color-secondary)]"
                            >
                              <MessageSquare aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                              Lihat WA
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden overflow-x-auto lg:block">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] bg-[var(--color-background)] text-[var(--color-muted-foreground)]">
                        <th className="px-4 py-2.5 font-semibold">Order</th>
                        <th className="px-4 py-2.5 font-semibold">Pelanggan</th>
                        <th className="px-4 py-2.5 font-semibold">File &amp; jilid</th>
                        <th className="px-3 py-2.5 font-semibold">Status</th>
                        <th className="px-3 py-2.5 font-semibold">Bayar</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Total</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {orders.map((order) => {
                        const latestWa = order.waNotifications[0];
                        const payment: PaymentStatus = order.paymentStatus ?? "UNPAID";
                        return (
                          <tr
                            key={order.id}
                            onClick={() => onSelectOrder(order.id)}
                            className="cursor-pointer transition-colors hover:bg-[var(--color-background)]"
                          >
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectOrder(order.id);
                                }}
                                className="inline-flex min-h-[28px] items-center mono font-bold text-[var(--color-primary)] hover:underline"
                              >
                                {order.orderCode}
                              </button>
                              <div className="mt-0.5 text-xs text-[var(--color-muted-foreground)] tabular-nums">
                                {formatDateTimeWib(order.createdAt)}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="font-semibold text-[var(--color-foreground)]">
                                {order.customerName}
                              </div>
                              <div className="text-xs text-[var(--color-muted-foreground)] tabular-nums">
                                {order.customerPhone}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div
                                title={order.fileName}
                                className="max-w-[200px] truncate font-medium text-[var(--color-foreground)]"
                              >
                                {order.fileName}
                              </div>
                              <div className="text-xs text-[var(--color-muted-foreground)] tabular-nums">
                                {order.pageCount} hal. x {order.copies ?? 1} ·{" "}
                                {printModeLabel(order.printMode)} · {bindingLabel(order.bindingType)}
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <span
                                className={`inline-flex rounded-[var(--radius-sm)] px-2 py-0.5 text-xs font-semibold ${statusBadgeStyle(order.status)}`}
                              >
                                {orderStatusLabel(order.status)}
                              </span>
                            </td>
                            <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                              <select
                                aria-label={`Status bayar ${order.orderCode}`}
                                value={payment}
                                disabled={savingPaymentOrderId === order.id}
                                onChange={(e) => {
                                  void handlePaymentChange(
                                    order.id,
                                    e.target.value as PaymentStatus,
                                  );
                                }}
                                className="min-h-[30px] rounded-[var(--radius-sm)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-2 text-xs font-medium text-[var(--color-foreground)]"
                              >
                                <option value="UNPAID">{paymentStatusLabel("UNPAID")}</option>
                                <option value="DP">{paymentStatusLabel("DP")}</option>
                                <option value="PAID">{paymentStatusLabel("PAID")}</option>
                              </select>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                              {order.quoteStandard !== order.quoteFinal && (
                                <span className="mr-1.5 text-[var(--color-muted-foreground)] line-through">
                                  {formatRupiah(order.quoteStandard)}
                                </span>
                              )}
                              <strong className="font-semibold text-[var(--color-foreground)]">
                                {formatRupiah(order.quoteFinal)}
                              </strong>
                              {order.savingsAmount > 0 && (
                                <div className="text-[11px] font-semibold text-[var(--color-success)]">
                                  Hemat {formatRupiah(order.savingsAmount)}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {order.status === "APPROVED" ? (
                                  <>
                                    <a
                                      href={`/api/orders/${order.id}/ticket`}
                                      download={`Tiket-${order.orderCode.replace(/^#/, "")}.pdf`}
                                      onClick={(e) => e.stopPropagation()}
                                      className="inline-flex min-h-[30px] items-center gap-1 whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--color-primary)] bg-[var(--color-card)] px-2.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]"
                                    >
                                      <Download aria-hidden="true" className="h-3 w-3 shrink-0" />
                                      Tiket PDF
                                    </a>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onPrintReceipt(order);
                                      }}
                                      className="inline-flex min-h-[30px] items-center gap-1 whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-2.5 text-xs font-semibold text-[var(--color-secondary)] hover:bg-[var(--color-muted)]"
                                    >
                                      <Printer aria-hidden="true" className="h-3 w-3 shrink-0" />
                                      Struk
                                    </button>
                                  </>
                                ) : (
                                  <span
                                    title="Terkunci sebelum disetujui operator"
                                    className="inline-flex min-h-[30px] items-center gap-1 whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-background)] px-2.5 text-xs font-medium text-[var(--color-muted-foreground)]"
                                  >
                                    <Lock aria-hidden="true" className="h-3 w-3 shrink-0" />
                                    Terkunci
                                  </span>
                                )}

                                {latestWa && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onOpenWa(latestWa);
                                    }}
                                    className="inline-flex min-h-[30px] items-center gap-1 whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-2.5 text-xs font-semibold text-[var(--color-secondary)] hover:bg-[var(--color-muted)]"
                                  >
                                    <MessageSquare aria-hidden="true" className="h-3 w-3 shrink-0" />
                                    Lihat WA
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          <section className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-card)] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <MessageSquare aria-hidden="true" className="h-4 w-4 text-[var(--color-primary)]" />
                <h2 className="text-sm font-bold text-[var(--color-foreground)]">
                  Riwayat pratinjau pesan WhatsApp
                </h2>
              </div>
              <span className="text-xs text-[var(--color-muted-foreground)]">
                Klik pesan untuk membuka pratinjau chat
              </span>
            </div>

            {waNotifications.length === 0 ? (
              <div className="space-y-2.5 p-6 text-center text-xs text-[var(--color-muted-foreground)]">
                <p>Belum ada pesan WhatsApp tercatat.</p>
                <button
                  type="button"
                  onClick={onOpenAudit}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] lg:min-h-[32px]"
                >
                  Proses order di Meja Audit
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[var(--color-border)]">
                {waNotifications.map((wa) => (
                  <button
                    key={wa.id}
                    type="button"
                    onClick={() => onOpenWa(wa)}
                    className="flex min-h-[44px] w-full items-start justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-[var(--color-background)]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {wa.orderCode && (
                          <span className="mono font-bold text-[var(--color-primary)]">
                            {wa.orderCode}
                          </span>
                        )}
                        <span className="font-semibold text-[var(--color-foreground)]">
                          {wa.recipientName}
                        </span>
                        <span className="text-[var(--color-muted-foreground)] tabular-nums">
                          {wa.recipientPhone}
                        </span>
                        {normalizeWaMePhone(wa.recipientPhone) ? (
                          <span className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--color-success-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--color-success-ink)]">
                            <CheckCircle2 aria-hidden="true" className="h-3 w-3" />
                            {webhookStatusLabel(wa.webhookStatus)}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--color-muted)] px-2 py-0.5 text-xs font-semibold text-[var(--color-secondary)]">
                            Draft lokal (tanpa nomor WA)
                          </span>
                        )}
                      </div>
                      <p className="mt-1 line-clamp-2 max-w-[65ch] text-xs leading-relaxed text-[var(--color-muted-foreground)]">
                        {wa.messageBody}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs text-[var(--color-muted-foreground)] tabular-nums">
                      {formatDateTimeWib(wa.sentAt)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
