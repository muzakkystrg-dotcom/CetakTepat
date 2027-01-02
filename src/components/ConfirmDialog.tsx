"use client";

import { useRef } from "react";
import { AlertTriangle, RefreshCw, RotateCcw, X } from "./Icons";
import { useDialogFocus } from "./useDialogFocus";

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  busyLabel?: string;
  confirmIcon?: "reset" | "none";
  isBusy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({
  isOpen,
  title,
  description,
  confirmLabel,
  cancelLabel = "Batal",
  busyLabel = "Memproses...",
  confirmIcon = "none",
  isBusy = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(isOpen, dialogRef, () => {
    if (!isBusy) onClose();
  });

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--color-overlay-backdrop)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-description"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-[440px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)]"
        style={{ boxShadow: "var(--shadow-hitl)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] bg-[var(--color-destructive-surface-subtle)] px-4 py-3">
          <div className="flex items-center gap-2">
            <AlertTriangle
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[var(--color-destructive)]"
            />
            <h2
              id="confirm-dialog-title"
              className="text-sm font-bold text-[var(--color-destructive-ink-strong)]"
            >
              {title}
            </h2>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Tutup dialog konfirmasi"
            className="grid min-h-[44px] min-w-[44px] place-items-center rounded-[var(--radius-md)] border border-[var(--color-destructive-border)] bg-[var(--color-card)] text-[var(--color-destructive-ink)] transition-colors hover:bg-[var(--color-destructive-soft)] disabled:opacity-50 lg:min-h-[32px] lg:min-w-[32px]"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        <div className="px-5 py-4">
          <p
            id="confirm-dialog-description"
            className="text-sm leading-relaxed text-[var(--color-secondary)]"
          >
            {description}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--color-border)] bg-[var(--color-background)] px-5 py-3">
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-4 py-2 text-xs font-semibold text-[var(--color-secondary)] transition-colors hover:bg-[var(--color-muted)] disabled:opacity-50 lg:min-h-[34px]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onConfirm}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--color-destructive)] px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 lg:min-h-[34px]"
          >
            {confirmIcon === "reset" ? (
              <RotateCcw
                aria-hidden="true"
                className={`h-3.5 w-3.5 ${isBusy ? "animate-spin" : ""}`}
              />
            ) : isBusy ? (
              <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
            ) : null}
            {isBusy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
