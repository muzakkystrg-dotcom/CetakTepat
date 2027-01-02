"use client";

import { useEffect, useRef, useState } from "react";
import {
  formatDateTimeWib,
  formatTimeWib,
  normalizeWaMePhone,
  webhookStatusLabel,
} from "@/lib/format";
import type { WaNotificationRecord } from "@/lib/types";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  MessageSquare,
  Phone,
  User,
  X,
} from "lucide-react";
import { useDialogFocus } from "./useDialogFocus";

interface WaDrawerProps {
  notification: WaNotificationRecord | null;
  onClose: () => void;
}

export function WaDrawer({ notification, onClose }: WaDrawerProps) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const [copied, setCopied] = useState(false);
  useDialogFocus(notification !== null, drawerRef, onClose);

  useEffect(() => {
    setCopied(false);
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [notification?.id]);

  if (!notification) return null;

  const waDigits = normalizeWaMePhone(notification.recipientPhone);
  const waMeHref = waDigits
    ? `https://wa.me/${waDigits}?text=${encodeURIComponent(notification.messageBody)}`
    : null;
  const statusLabel = !waDigits
    ? "Draft WA siap, tanpa nomor WhatsApp"
    : notification.webhookStatus === "INVALID_PHONE"
      ? webhookStatusLabel(notification.webhookStatus)
      : "Siap dibuka lewat wa.me";

  const handleCopy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(notification.messageBody);
      ok = true;
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = notification.messageBody;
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
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex h-dvh justify-end"
      style={{ backgroundColor: "var(--color-overlay-backdrop)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="wa-drawer-title"
      onClick={onClose}
    >
      <div
        ref={drawerRef}
        tabIndex={-1}
        className="flex h-full w-full max-w-[420px] flex-col border-l border-[var(--color-border)] bg-[var(--color-card)]"
        style={{ boxShadow: "var(--shadow-drawer)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] bg-[var(--color-card)] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <MessageSquare
                aria-hidden="true"
                className="h-4 w-4 shrink-0 text-[var(--color-primary)]"
              />
              <h2
                id="wa-drawer-title"
                className="truncate text-base font-bold text-[var(--color-foreground)]"
              >
                Pratinjau pesan WhatsApp
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">
              Simulasi lokal, tidak terhubung ke API WhatsApp berbayar
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel WhatsApp"
            className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] text-[var(--color-secondary)] transition-colors hover:bg-[var(--color-muted)] lg:min-h-[32px] lg:min-w-[32px]"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2 border-b border-[var(--color-border)] bg-[var(--color-card)] px-4 py-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[var(--color-muted-foreground)]">
              <User aria-hidden="true" className="h-3.5 w-3.5" />
              Penerima
            </span>
            <span className="font-semibold text-[var(--color-foreground)]">
              {notification.recipientName}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[var(--color-muted-foreground)]">
              <Phone aria-hidden="true" className="h-3.5 w-3.5" />
              Nomor WA
            </span>
            <span className="font-medium text-[var(--color-foreground)] tabular-nums">
              {notification.recipientPhone}
            </span>
          </div>
          {notification.orderCode && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--color-muted-foreground)]">Kode order</span>
              <span className="mono font-semibold text-[var(--color-primary)]">
                {notification.orderCode}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--color-muted-foreground)]">Status pengiriman</span>
            {waDigits ? (
              <span className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--color-success-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-success-ink)]">
                <CheckCircle2 aria-hidden="true" className="h-3 w-3" />
                {statusLabel}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--color-muted)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-secondary)]">
                Draft WA siap, tanpa nomor WhatsApp
              </span>
            )}
          </div>
          {waDigits && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--color-muted-foreground)]">Mode layanan</span>
              <span className="font-medium text-[var(--color-secondary)]">Simulasi lokal</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--color-muted-foreground)]">Waktu kirim</span>
            <span className="text-[var(--color-foreground)] tabular-nums">
              {formatDateTimeWib(notification.sentAt)}
            </span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto bg-[var(--color-muted)] p-5">
          <div className="mx-auto max-w-[330px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-background)]">
            <div className="flex items-center justify-between bg-[var(--color-primary)] px-3.5 py-2.5 text-white">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[var(--radius-sm)] bg-white/20 text-xs font-bold tracking-tight">
                  CT
                </span>
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold leading-tight">
                    CetakTepat Kampus
                  </div>
                  <div className="text-[11px] leading-tight text-white/80">
                    Pratinjau pesan pelanggan
                  </div>
                </div>
              </div>
              <span className="text-[11px] text-white/85 tabular-nums">
                {formatTimeWib(notification.sentAt)}
              </span>
            </div>

            <div className="space-y-2.5 p-3.5">
              <div className="mx-auto w-fit rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-card)] px-2.5 py-0.5 text-[11px] text-[var(--color-muted-foreground)]">
                Notifikasi otomatis pasca-audit
              </div>
              <div className="whitespace-pre-wrap rounded-[var(--radius-md)] rounded-tl-none border border-[var(--color-success-border)] bg-[var(--color-success-soft)] p-3 text-[13px] leading-relaxed text-[var(--color-foreground)]">
                {notification.messageBody}
                <div className="mt-2 flex items-center justify-end gap-1 text-[11px] text-[var(--color-success-ink)] tabular-nums">
                  <span>{formatTimeWib(notification.sentAt)}</span>
                  <CheckCircle2 aria-hidden="true" className="h-3 w-3" />
                </div>
              </div>
            </div>
          </div>

          <div className="mx-auto mt-3 flex max-w-[330px] flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                void handleCopy();
              }}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-xs font-semibold text-[var(--color-foreground)] transition-colors hover:bg-[var(--color-background)] lg:min-h-[36px]"
            >
              {copied ? (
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
            <span role="status" aria-live="polite" className="sr-only">
              {copied ? "Pesan disalin" : ""}
            </span>
            {waMeHref && (
              <a
                href={waMeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--color-primary)] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--color-primary-hover)] lg:min-h-[36px]"
              >
                <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                Kirim via wa.me
              </a>
            )}
          </div>

          <details className="mt-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] p-4">
            <summary className="flex min-h-[44px] cursor-pointer items-center text-xs font-semibold text-[var(--color-foreground)] lg:min-h-[32px]">
              Detail teknis (JSON)
            </summary>
            <pre className="mt-2 overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] p-3 mono text-[11px] text-[var(--color-secondary)]">
              {JSON.stringify(
                {
                  id: notification.id,
                  orderId: notification.orderId,
                  recipientPhone: notification.recipientPhone,
                  webhookStatus: notification.webhookStatus,
                  sentAt: notification.sentAt,
                },
                null,
                2,
              )}
            </pre>
          </details>
        </div>
      </div>
    </div>
  );
}
