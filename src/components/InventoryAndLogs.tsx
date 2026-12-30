"use client";

import { useState } from "react";
import {
  bindingLabel,
  formatDateTimeWib,
  formatRupiah,
  orderStatusLabel,
  webhookStatusLabel,
} from "@/lib/format";
import type {
  DashboardState,
  InventoryItemRecord,
  OrderStatus,
  PricingRuleRecord,
  WaNotificationRecord,
} from "@/lib/types";
import {
  CheckCircle2,
  Download,
  Lock,
  MessageSquare,
  Package,
  Plus,
  Save,
} from "./Icons";

type InventorySubTab = "stock_pricing" | "history_wa";

interface InventoryAndLogsProps {
  inventory: InventoryItemRecord[];
  pricingRules: PricingRuleRecord[];
  orders: DashboardState["orders"];
  waNotifications: WaNotificationRecord[];
  onRestock: (item: InventoryItemRecord, deltaQty: number) => Promise<void>;
  onUpdatePrice: (rule: PricingRuleRecord, unitPrice: number) => Promise<void>;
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

export function InventoryAndLogs({
  inventory,
  pricingRules,
  orders,
  waNotifications,
  onRestock,
  onUpdatePrice,
  onOpenWa,
  onSelectOrder,
  onOpenAudit,
}: InventoryAndLogsProps) {
  const [subTab, setSubTab] = useState<InventorySubTab>("stock_pricing");
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [priceErrors, setPriceErrors] = useState<Record<string, string>>({});
  const [savingSku, setSavingSku] = useState<string | null>(null);
  const [savingRule, setSavingRule] = useState<string | null>(null);

  const handleRestock = async (item: InventoryItemRecord) => {
    const delta = item.category === "PAPER" ? 50 : 5;
    setSavingSku(item.sku);
    try {
      await onRestock(item, delta);
    } finally {
      setSavingSku(null);
    }
  };

  const handleSavePrice = async (rule: PricingRuleRecord) => {
    const raw = (priceDrafts[rule.ruleKey] ?? String(rule.unitPrice)).trim();
    const parsed = Number(raw);
    if (raw === "" || !Number.isFinite(parsed) || parsed <= 0) {
      setPriceErrors((prev) => ({
        ...prev,
        [rule.ruleKey]: "Masukkan nominal Rupiah lebih dari 0.",
      }));
      return;
    }

    setPriceErrors((prev) => {
      const next = { ...prev };
      delete next[rule.ruleKey];
      return next;
    });
    setSavingRule(rule.ruleKey);
    try {
      await onUpdatePrice(rule, Math.round(parsed));
      setPriceDrafts((prev) => {
        const next = { ...prev };
        delete next[rule.ruleKey];
        return next;
      });
    } finally {
      setSavingRule(null);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-3 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-3 sm:px-5 sm:py-4">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-[var(--color-foreground)]">
            Stok, tarif &amp; log WA
          </h1>
          <p className="mt-1 max-w-[65ch] text-xs text-[var(--color-muted-foreground)]">
            Kelola stok bahan baku, tarif cetak deterministik, tiket kerja PDF, dan log simulasi WhatsApp.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Sub-halaman stok dan riwayat"
          className="grid w-full grid-cols-2 gap-1 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-muted)] p-1 sm:inline-flex sm:w-auto"
        >
          <button
            id="subtab-stock-pricing"
            role="tab"
            type="button"
            aria-selected={subTab === "stock_pricing"}
            aria-controls="panel-stock-pricing"
            onClick={() => setSubTab("stock_pricing")}
            className={`min-h-[44px] whitespace-nowrap rounded-[var(--radius-sm)] px-3 py-2 text-xs font-semibold transition-colors lg:min-h-[36px] ${
              subTab === "stock_pricing"
                ? "bg-[var(--color-primary)] text-white"
                : "text-[var(--color-secondary)] hover:text-[var(--color-foreground)]"
            }`}
          >
            Stok &amp; Tarif
          </button>
          <button
            id="subtab-history-wa"
            role="tab"
            type="button"
            aria-selected={subTab === "history_wa"}
            aria-controls="panel-history-wa"
            onClick={() => setSubTab("history_wa")}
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
                Dipotong otomatis setelah Cek Sebelum Cetak (HITL)
              </span>
            </div>

            {inventory.length === 0 ? (
              <div className="space-y-2.5 p-6 text-center text-xs text-[var(--color-muted-foreground)]">
                <p>Belum ada data stok bahan baku.</p>
                <button
                  type="button"
                  onClick={onOpenAudit}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] sm:min-h-[32px]"
                >
                  Buka Meja Audit
                </button>
              </div>
            ) : (
              <>
                <div className="divide-y divide-[var(--color-border)] sm:hidden">
                  {inventory.map((item) => {
                    const status =
                      item.stockQty <= 0
                        ? {
                            label: "Habis",
                            dotCls: "bg-[var(--color-destructive)]",
                            badgeCls:
                              "bg-[var(--color-destructive-soft)] text-[var(--color-destructive-ink)]",
                          }
                        : item.stockQty <= item.lowStockThreshold
                          ? {
                              label: "Menipis",
                              dotCls: "bg-[var(--color-accent)]",
                              badgeCls:
                                "bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]",
                            }
                          : {
                              label: "Aman",
                              dotCls: "bg-[var(--color-success)]",
                              badgeCls:
                                "bg-[var(--color-success-soft)] text-[var(--color-success-ink)]",
                            };
                    const delta = item.category === "PAPER" ? 50 : 5;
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
                        <div className="flex items-center justify-between gap-3">
                          <div className="tabular-nums">
                            <span className="text-sm font-bold text-[var(--color-foreground)]">
                              {item.stockQty} {item.unit}
                            </span>
                            <span className="ml-2 text-[var(--color-muted-foreground)]">
                              Min {item.lowStockThreshold}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRestock(item)}
                            disabled={savingSku === item.sku}
                            aria-label={`Tambah stok ${item.name} sebanyak ${delta} ${item.unit}`}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3.5 py-2 text-xs font-semibold text-[var(--color-primary)] transition-colors hover:bg-[var(--color-primary-soft)] disabled:opacity-50 tabular-nums"
                          >
                            <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                            {savingSku === item.sku ? "Menyimpan..." : `Restock +${delta}`}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden overflow-x-auto sm:block">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--color-border)] bg-[var(--color-background)] text-[var(--color-muted-foreground)]">
                      <th className="px-4 py-2.5 font-semibold">SKU</th>
                      <th className="px-4 py-2.5 font-semibold">Nama bahan</th>
                      <th className="px-4 py-2.5 font-semibold">Kategori</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Stok</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Min</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Restock</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {inventory.map((item) => {
                      const status =
                        item.stockQty <= 0
                          ? {
                              label: "Habis",
                              dotCls: "bg-[var(--color-destructive)]",
                              badgeCls:
                                "bg-[var(--color-destructive-soft)] text-[var(--color-destructive-ink)]",
                            }
                          : item.stockQty <= item.lowStockThreshold
                            ? {
                                label: "Menipis",
                                dotCls: "bg-[var(--color-accent)]",
                                badgeCls:
                                  "bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]",
                              }
                            : {
                                label: "Aman",
                                dotCls: "bg-[var(--color-success)]",
                                badgeCls:
                                  "bg-[var(--color-success-soft)] text-[var(--color-success-ink)]",
                              };
                      const delta = item.category === "PAPER" ? 50 : 5;
                      return (
                        <tr key={item.id} className="transition-colors hover:bg-[var(--color-background)]">
                          <td className="px-4 py-3 mono text-[11px] font-semibold text-[var(--color-secondary)]">
                            {item.sku}
                          </td>
                          <td className="px-4 py-3 font-medium text-[var(--color-foreground)]">
                            {item.name}
                          </td>
                          <td className="px-4 py-3 text-[var(--color-muted-foreground)]">
                            {item.category === "PAPER" ? "Kertas" : "Cover"}
                          </td>
                          <td className="px-4 py-3 text-right font-bold text-[var(--color-foreground)] tabular-nums">
                            {item.stockQty}{" "}
                            <span className="font-normal text-[var(--color-muted-foreground)]">
                              {item.unit}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right text-[var(--color-muted-foreground)] tabular-nums">
                            {item.lowStockThreshold}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center gap-2 rounded-[var(--radius-sm)] px-2 py-0.5 text-xs font-semibold ${status.badgeCls}`}
                            >
                              <span
                                aria-hidden="true"
                                className={`h-1.5 w-1.5 rounded-full ${status.dotCls}`}
                              />
                              {status.label}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleRestock(item)}
                              disabled={savingSku === item.sku}
                              aria-label={`Tambah stok ${item.name} sebanyak ${delta} ${item.unit}`}
                              className="inline-flex min-h-[44px] items-center gap-1 rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-1 text-xs font-semibold text-[var(--color-primary)] transition-colors hover:bg-[var(--color-primary-soft)] disabled:opacity-50 tabular-nums lg:min-h-[32px]"
                            >
                              <Plus aria-hidden="true" className="h-3 w-3" />
                              {savingSku === item.sku ? "..." : `${delta}`}
                            </button>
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
                Perubahan langsung dipakai pada kalkulasi harga deterministik.
              </p>
            </div>

            {pricingRules.length === 0 ? (
              <div className="space-y-2.5 p-6 text-center text-xs text-[var(--color-muted-foreground)]">
                <p>Belum ada aturan tarif tersimpan.</p>
                <button
                  type="button"
                  onClick={onOpenAudit}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] sm:min-h-[32px]"
                >
                  Buka Meja Audit
                </button>
              </div>
            ) : (
              <>
                <div className="divide-y divide-[var(--color-border)] sm:hidden">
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
                            id={`price-mobile-${rule.ruleKey}`}
                            name={`price_mobile_${rule.ruleKey}`}
                            type="number"
                            inputMode="numeric"
                            min={1}
                            step={50}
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
                                setPriceErrors((prev) => {
                                  const next = { ...prev };
                                  delete next[rule.ruleKey];
                                  return next;
                                });
                              }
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
                            onClick={() => handleSavePrice(rule)}
                            disabled={savingRule === rule.ruleKey || !dirty}
                            className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[var(--radius-md)] border px-4 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                              dirty
                                ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-white hover:bg-[var(--color-primary-hover)]"
                                : "border-[var(--color-input-border)] bg-[var(--color-card)] text-[var(--color-secondary)]"
                            }`}
                          >
                            <Save aria-hidden="true" className="h-3.5 w-3.5" />
                            {savingRule === rule.ruleKey ? "..." : "Simpan"}
                          </button>
                        </div>
                        {err && (
                          <p
                            id={errId}
                            role="alert"
                            className="text-xs font-medium text-[var(--color-destructive-ink)]"
                          >
                            {err}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="hidden overflow-x-auto sm:block">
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
                              id={`price-${rule.ruleKey}`}
                              name={`price_${rule.ruleKey}`}
                              type="number"
                              inputMode="numeric"
                              min={1}
                              step={50}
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
                                  setPriceErrors((prev) => {
                                    const next = { ...prev };
                                    delete next[rule.ruleKey];
                                    return next;
                                  });
                                }
                              }}
                              className={`min-h-[44px] w-28 rounded-[var(--radius-md)] border bg-[var(--color-card)] px-3 py-1 text-right text-base font-semibold text-[var(--color-foreground)] tabular-nums lg:min-h-[32px] lg:text-xs ${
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
                                role="alert"
                                className="mt-1 text-right text-xs font-medium text-[var(--color-destructive-ink)]"
                              >
                                {err}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-2 text-right align-top">
                            <button
                              type="button"
                              onClick={() => handleSavePrice(rule)}
                              disabled={savingRule === rule.ruleKey || !dirty}
                              className={`inline-flex min-h-[44px] items-center gap-1 rounded-[var(--radius-md)] border px-3 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 lg:min-h-[32px] ${
                                dirty
                                  ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-white hover:bg-[var(--color-primary-hover)]"
                                  : "border-[var(--color-input-border)] bg-[var(--color-card)] text-[var(--color-secondary)] hover:bg-[var(--color-muted)]"
                              }`}
                            >
                              <Save aria-hidden="true" className="h-3 w-3" />
                              {savingRule === rule.ruleKey ? "..." : "Simpan"}
                            </button>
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
          <section className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-card)] px-5 py-3.5">
              <div>
                <h2 className="text-sm font-bold text-[var(--color-foreground)]">
                  Riwayat order &amp; tiket kerja PDF
                </h2>
                <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">
                  Klik baris untuk membuka order di Meja Audit. Tiket kerja PDF hanya terbuka untuk order berstatus Disetujui.
                </p>
              </div>
              <span className="text-xs text-[var(--color-muted-foreground)] tabular-nums">
                {orders.length} order tercatat
              </span>
            </div>

            {orders.length === 0 ? (
              <div className="space-y-2.5 p-6 text-center text-xs text-[var(--color-muted-foreground)]">
                <p>Belum ada order yang diaudit.</p>
                <button
                  type="button"
                  onClick={onOpenAudit}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] sm:min-h-[32px]"
                >
                  Mulai audit di Meja Audit
                </button>
              </div>
            ) : (
              <>
                <div className="divide-y divide-[var(--color-border)] sm:hidden">
                  {orders.map((order) => {
                    const latestWa = order.waNotifications[0];
                    return (
                      <div key={order.id} className="space-y-2.5 p-4 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectOrder(order.id)}
                            className="min-h-[44px] text-left"
                          >
                            <div className="mono font-bold text-[var(--color-primary)]">
                              {order.orderCode}
                            </div>
                            <div className="mt-0.5 font-semibold text-[var(--color-foreground)]">
                              {order.customerName}
                            </div>
                            <div className="text-[var(--color-muted-foreground)] tabular-nums">
                              {formatDateTimeWib(order.createdAt)}
                            </div>
                          </button>
                          <span
                            className={`inline-flex shrink-0 rounded-[var(--radius-sm)] px-2 py-0.5 text-xs font-semibold ${statusBadgeStyle(order.status)}`}
                          >
                            {orderStatusLabel(order.status)}
                          </span>
                        </div>
                        <div className="truncate text-[var(--color-secondary)]">
                          {order.fileName} · {order.pageCount} hal. · {bindingLabel(order.bindingType)}
                        </div>
                        <div className="flex items-center justify-between gap-2 tabular-nums">
                          <div>
                            {order.quoteStandard !== order.quoteFinal && (
                              <span className="mr-1.5 text-[var(--color-muted-foreground)] line-through">
                                {formatRupiah(order.quoteStandard)}
                              </span>
                            )}
                            <strong className="text-sm font-bold text-[var(--color-foreground)]">
                              {formatRupiah(order.quoteFinal)}
                            </strong>
                          </div>
                          {order.savingsAmount > 0 && (
                            <span className="font-semibold text-[var(--color-success)]">
                              Hemat {formatRupiah(order.savingsAmount)}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2 pt-1">
                          {order.status === "APPROVED" ? (
                            <a
                              href={`/api/orders/${order.id}/ticket`}
                              download={`Tiket-${order.orderCode.replace(/^#/, "")}.pdf`}
                              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--color-primary)] bg-[var(--color-card)] px-3 py-2 text-xs font-semibold text-[var(--color-primary)]"
                            >
                              <Download aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                              Tiket PDF
                            </a>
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

                <div className="hidden overflow-x-auto sm:block">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--color-border)] bg-[var(--color-background)] text-[var(--color-muted-foreground)]">
                      <th className="px-4 py-2.5 font-semibold">Order</th>
                      <th className="px-4 py-2.5 font-semibold">Pelanggan (sintetis)</th>
                      <th className="px-4 py-2.5 font-semibold">File &amp; jilid</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Standar / Final</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Hemat</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Tiket PDF &amp; WA</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {orders.map((order) => {
                      const latestWa = order.waNotifications[0];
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
                              className="max-w-[220px] truncate font-medium text-[var(--color-foreground)]"
                            >
                              {order.fileName}
                            </div>
                            <div className="text-xs text-[var(--color-muted-foreground)] tabular-nums">
                              {order.pageCount} hal. · {bindingLabel(order.bindingType)}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-[var(--radius-sm)] px-2 py-0.5 text-xs font-semibold ${statusBadgeStyle(order.status)}`}
                            >
                              {orderStatusLabel(order.status)}
                            </span>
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
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                            {order.savingsAmount > 0 ? (
                              <span className="font-semibold text-[var(--color-success)]">
                                -{formatRupiah(order.savingsAmount)}
                              </span>
                            ) : (
                              <span className="text-[var(--color-muted-foreground)]">-</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-2">
                              {order.status === "APPROVED" ? (
                                <a
                                  href={`/api/orders/${order.id}/ticket`}
                                  download={`Tiket-${order.orderCode.replace(/^#/, "")}.pdf`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--color-primary)] bg-[var(--color-card)] px-3 py-1 text-xs font-semibold text-[var(--color-primary)] transition-colors hover:bg-[var(--color-primary-soft)] lg:min-h-[32px]"
                                >
                                  <Download aria-hidden="true" className="h-3 w-3 shrink-0" />
                                  Tiket PDF
                                </a>
                              ) : (
                                <span
                                  title="Terkunci sebelum disetujui operator (HITL)"
                                  className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-1 text-xs font-medium text-[var(--color-muted-foreground)] lg:min-h-[32px]"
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
                                  className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-1 text-xs font-semibold text-[var(--color-secondary)] transition-colors hover:bg-[var(--color-muted)] lg:min-h-[32px]"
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
                  Riwayat simulasi webhook WhatsApp
                </h2>
              </div>
              <span className="text-xs text-[var(--color-muted-foreground)]">
                Klik pesan untuk membuka pratinjau chat
              </span>
            </div>

            {waNotifications.length === 0 ? (
              <div className="space-y-2.5 p-6 text-center text-xs text-[var(--color-muted-foreground)]">
                <p>Belum ada notifikasi WhatsApp terkirim.</p>
                <button
                  type="button"
                  onClick={onOpenAudit}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-primary-soft)] sm:min-h-[32px]"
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
                        <span className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--color-success-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--color-success-ink)]">
                          <CheckCircle2 aria-hidden="true" className="h-3 w-3" />
                          {webhookStatusLabel(wa.webhookStatus)}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs text-[var(--color-muted-foreground)]">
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
