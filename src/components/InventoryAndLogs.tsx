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

function statusBadgeClass(status: OrderStatus): string {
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
    if (raw === "" || !Number.isFinite(parsed) || parsed < 0) {
      setPriceErrors((prev) => ({
        ...prev,
        [rule.ruleKey]: "Masukkan nominal Rupiah 0 atau lebih.",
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
    <div className="mx-auto max-w-[1440px] space-y-4 p-3 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] px-4 py-3">
        <div>
          <h1 className="text-base font-bold text-[var(--color-foreground)]">
            Stok, tarif &amp; log WA
          </h1>
          <p className="text-xs text-[var(--color-muted-foreground)]">
            Kelola stok bahan baku, atur tarif cetak deterministik, unduh tiket kerja PDF, dan tinjau simulasi pesan WhatsApp.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.15fr_1fr]">
        <section className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-background)] px-4 py-3">
            <div className="flex items-center gap-2">
              <Package aria-hidden="true" className="h-4 w-4 text-[var(--color-primary)]" />
              <h2 className="text-sm font-bold text-[var(--color-foreground)]">
                Stok bahan baku
              </h2>
            </div>
            <span className="text-xs text-[var(--color-muted-foreground)]">
              Dipotong otomatis hanya setelah persetujuan HITL
            </span>
          </div>

          {inventory.length === 0 ? (
            <div className="space-y-2.5 p-6 text-center text-xs text-[var(--color-muted-foreground)]">
              <p>Belum ada data stok bahan baku.</p>
              <button
                type="button"
                onClick={onOpenAudit}
                className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-muted)] sm:min-h-[32px]"
              >
                Buka Meja Audit
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] bg-[var(--color-background)] text-[var(--color-muted-foreground)]">
                    <th className="px-3 py-2 font-semibold">SKU</th>
                    <th className="px-3 py-2 font-semibold">Nama bahan</th>
                    <th className="px-3 py-2 font-semibold">Kategori</th>
                    <th className="px-3 py-2 text-right font-semibold">Stok</th>
                    <th className="px-3 py-2 text-right font-semibold">Min</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 text-right font-semibold">Restock</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {inventory.map((item) => {
                    const status =
                      item.stockQty <= 0
                        ? {
                            label: "Habis",
                            cls: "bg-[var(--color-destructive-soft)] text-[var(--color-destructive-ink)]",
                          }
                        : item.stockQty <= item.lowStockThreshold
                          ? {
                              label: "Menipis",
                              cls: "bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]",
                            }
                          : {
                              label: "Aman",
                              cls: "bg-[var(--color-success-soft)] text-[var(--color-success-ink)]",
                            };
                    const delta = item.category === "PAPER" ? 50 : 5;
                    return (
                      <tr key={item.id} className="hover:bg-[var(--color-background)]">
                        <td className="px-3 py-2.5 mono font-semibold text-[var(--color-primary)]">
                          {item.sku}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-[var(--color-foreground)]">
                          {item.name}
                        </td>
                        <td className="px-3 py-2.5 text-[var(--color-muted-foreground)]">
                          {item.category === "PAPER" ? "Kertas" : "Cover"}
                        </td>
                        <td className="px-3 py-2.5 text-right mono font-bold text-[var(--color-foreground)]">
                          {item.stockQty}{" "}
                          <span className="font-normal text-[var(--color-muted-foreground)]">
                            {item.unit}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right mono text-[var(--color-muted-foreground)]">
                          {item.lowStockThreshold}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-flex rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-semibold ${status.cls}`}
                          >
                            {status.label}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleRestock(item)}
                            disabled={savingSku === item.sku}
                            aria-label={`Tambah stok ${item.name} sebanyak ${delta} ${item.unit}`}
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-white px-2.5 py-1 mono text-[11px] font-semibold text-[var(--color-primary)] hover:bg-[var(--color-muted)] disabled:opacity-50 sm:min-h-[30px] sm:px-2"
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
          )}
        </section>

        <section className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)]">
          <div className="border-b border-[var(--color-border)] bg-[var(--color-background)] px-4 py-3">
            <h2 className="text-sm font-bold text-[var(--color-foreground)]">
              Tarif cetak &amp; jilid
            </h2>
            <p className="text-xs text-[var(--color-muted-foreground)]">
              Perubahan langsung dipakai pada kalkulasi harga deterministik.
            </p>
          </div>

          {pricingRules.length === 0 ? (
            <div className="space-y-2.5 p-6 text-center text-xs text-[var(--color-muted-foreground)]">
              <p>Belum ada aturan tarif tersimpan.</p>
              <button
                type="button"
                onClick={onOpenAudit}
                className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-muted)] sm:min-h-[32px]"
              >
                Buka Meja Audit
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-border)] bg-[var(--color-background)] text-[var(--color-muted-foreground)]">
                    <th className="px-3 py-2 font-semibold">Aturan</th>
                    <th className="px-3 py-2 text-right font-semibold">Harga satuan (Rp)</th>
                    <th className="px-3 py-2 text-right font-semibold">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {pricingRules.map((rule) => {
                    const val = priceDrafts[rule.ruleKey] ?? String(rule.unitPrice);
                    const err = priceErrors[rule.ruleKey];
                    const errId = `price-error-${rule.ruleKey}`;
                    const dirty = val.trim() !== String(rule.unitPrice);
                    return (
                      <tr key={rule.id} className="hover:bg-[var(--color-background)]">
                        <td className="px-3 py-2">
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
                        <td className="px-3 py-2 text-right align-top">
                          <input
                            id={`price-${rule.ruleKey}`}
                            name={`price_${rule.ruleKey}`}
                            type="number"
                            inputMode="numeric"
                            min={0}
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
                            className={`min-h-[44px] w-28 rounded-[var(--radius-sm)] border bg-white px-2 py-1 text-right mono text-base font-semibold text-[var(--color-foreground)] sm:min-h-[30px] sm:text-xs ${
                              err
                                ? "border-[var(--color-destructive)]"
                                : "border-[var(--color-border)]"
                            }`}
                          />
                          {err && (
                            <p
                              id={errId}
                              role="alert"
                              className="mt-1 text-right text-[11px] font-medium text-[var(--color-destructive-ink)]"
                            >
                              {err}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right align-top">
                          <button
                            type="button"
                            onClick={() => handleSavePrice(rule)}
                            disabled={savingRule === rule.ruleKey || !dirty}
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--color-primary)] hover:bg-[var(--color-muted)] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[30px]"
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
          )}
        </section>
      </div>

      <section className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-background)] px-4 py-3">
          <div>
            <h2 className="text-sm font-bold text-[var(--color-foreground)]">
              Riwayat order, tiket kerja PDF &amp; log WA
            </h2>
            <p className="text-xs text-[var(--color-muted-foreground)]">
              Klik baris untuk membuka order di Meja Audit. Tiket kerja PDF hanya terbuka untuk order berstatus Disetujui.
            </p>
          </div>
          <span className="mono text-xs text-[var(--color-muted-foreground)]">
            {orders.length} order tercatat
          </span>
        </div>

        {orders.length === 0 ? (
          <div className="space-y-2.5 p-6 text-center text-xs text-[var(--color-muted-foreground)]">
            <p>Belum ada order yang diaudit.</p>
            <button
              type="button"
              onClick={onOpenAudit}
              className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-muted)] sm:min-h-[32px]"
            >
              Mulai audit di Meja Audit
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--color-border)] bg-[var(--color-background)] text-[var(--color-muted-foreground)]">
                  <th className="px-3 py-2 font-semibold">Order</th>
                  <th className="px-3 py-2 font-semibold">Pelanggan (sintetis)</th>
                  <th className="px-3 py-2 font-semibold">File &amp; jilid</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Standar → Final</th>
                  <th className="px-3 py-2 text-right font-semibold">Hemat</th>
                  <th className="px-3 py-2 text-right font-semibold">Tiket PDF &amp; WA</th>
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
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectOrder(order.id);
                          }}
                          className="mono font-bold text-[var(--color-primary)] hover:underline"
                        >
                          {order.orderCode}
                        </button>
                        <div className="mono text-[11px] text-[var(--color-muted-foreground)]">
                          {formatDateTimeWib(order.createdAt)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-[var(--color-foreground)]">
                          {order.customerName}
                        </div>
                        <div className="mono text-[11px] text-[var(--color-muted-foreground)]">
                          {order.customerPhone}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div
                          title={order.fileName}
                          className="max-w-[200px] truncate font-medium text-[var(--color-foreground)]"
                        >
                          {order.fileName}
                        </div>
                        <div className="mono text-[11px] text-[var(--color-muted-foreground)]">
                          {order.pageCount} hal · {bindingLabel(order.bindingType)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`inline-flex rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(order.status)}`}
                        >
                          {orderStatusLabel(order.status)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right mono">
                        {order.quoteStandard !== order.quoteFinal && (
                          <span className="mr-1.5 text-[var(--color-muted-foreground)] line-through">
                            {formatRupiah(order.quoteStandard)}
                          </span>
                        )}
                        <strong className="text-[var(--color-foreground)]">
                          {formatRupiah(order.quoteFinal)}
                        </strong>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right mono">
                        {order.savingsAmount > 0 ? (
                          <span className="font-semibold text-[var(--color-success)]">
                            -{formatRupiah(order.savingsAmount)}
                          </span>
                        ) : (
                          <span className="text-[var(--color-muted-foreground)]">-</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {order.status === "APPROVED" ? (
                            <a
                              href={`/api/orders/${order.id}/ticket`}
                              download={`Tiket-${order.orderCode.replace(/^#/, "")}.pdf`}
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--color-primary)] bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--color-primary)] hover:bg-[var(--color-muted)] sm:min-h-[30px] sm:px-2"
                            >
                              <Download aria-hidden="true" className="h-3 w-3 shrink-0" />
                              Tiket PDF
                            </a>
                          ) : (
                            <span
                              title="Terkunci sebelum disetujui operator (HITL)"
                              className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-background)] px-2 py-1 text-[11px] font-medium text-[var(--color-muted-foreground)] sm:min-h-[30px]"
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
                              className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--color-secondary)] hover:bg-[var(--color-muted)] sm:min-h-[30px] sm:px-2"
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
        )}
      </section>

      <section className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-background)] px-4 py-3">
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
              className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-muted)] sm:min-h-[32px]"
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
                className="flex min-h-[44px] w-full items-start justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--color-background)]"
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
                    <span className="mono text-[var(--color-muted-foreground)]">
                      {wa.recipientPhone}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--color-success-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-success-ink)]">
                      <CheckCircle2 aria-hidden="true" className="h-2.5 w-2.5" />
                      {webhookStatusLabel(wa.webhookStatus)}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-[var(--color-muted-foreground)]">
                    {wa.messageBody}
                  </p>
                </div>
                <span className="mono shrink-0 text-[11px] text-[var(--color-muted-foreground)]">
                  {formatDateTimeWib(wa.sentAt)}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
