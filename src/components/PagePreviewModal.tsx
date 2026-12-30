"use client";

import { useEffect, useRef, useState } from "react";
import { MARGIN_THRESHOLD_MM } from "@/lib/constants";
import type { PageInspection } from "@/lib/types";
import { AlertTriangle, CheckCircle2, Ruler, X } from "./Icons";
import { useDialogFocus } from "./useDialogFocus";

interface PagePreviewModalProps {
  page: PageInspection | null;
  pdfBytes: Uint8Array | null;
  fileName: string;
  bindingEnabled: boolean;
  onClose: () => void;
}

export function PagePreviewModal({
  page,
  pdfBytes,
  fileName,
  bindingEnabled,
  onClose,
}: PagePreviewModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [highResUrl, setHighResUrl] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);

  useDialogFocus(page !== null, dialogRef, onClose);

  useEffect(() => {
    if (!page) {
      setHighResUrl(null);
      return;
    }
    if (!pdfBytes) {
      setHighResUrl(page.thumbnailDataUrl ?? null);
      return;
    }

    let cancelled = false;
    setRendering(true);
    setHighResUrl(page.thumbnailDataUrl ?? null);

    (async () => {
      try {
        const mod = await import("@/lib/pdf/inspector");
        if (typeof mod.renderPagePreviewDataUrl !== "function") {
          return;
        }
        const url = await mod.renderPagePreviewDataUrl(
          pdfBytes.slice(),
          page.pageNumber,
          { scale: 1.35, drawMarginLine: false },
        );
        if (!cancelled) setHighResUrl(url);
      } catch {
        // Fallback silently to existing thumbnail data URL
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [page, pdfBytes]);

  if (!page) return null;

  const lineLeftPct = Math.min(
    45,
    Math.max(0, (MARGIN_THRESHOLD_MM / (page.widthMm || 210)) * 100),
  );
  const isMarginAlert = page.marginRisk && bindingEnabled;

  const colorBadge =
    page.colorType === "FULL_COLOR"
      ? {
          label: "Warna penuh",
          cls: "bg-[var(--color-primary-soft)] text-[var(--color-primary)]",
        }
      : page.colorType === "ACCIDENTAL_COLOR"
        ? {
            label: "Link biru / warna tipis",
            cls: "bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]",
          }
        : {
            label: "Hitam putih (BW)",
            cls: "bg-[var(--color-success-soft)] text-[var(--color-success-ink)]",
          };

  const paperAspect = `${Math.max(100, Math.round(page.widthMm || 210))} / ${Math.max(100, Math.round(page.heightMm || 297))}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
      style={{ backgroundColor: "var(--color-overlay-backdrop)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="page-preview-title"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="flex max-h-[92vh] w-full max-w-[780px] flex-col overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)]"
        style={{ boxShadow: "var(--shadow-hitl)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] bg-[var(--color-card)] px-5 py-3.5">
          <div className="min-w-0">
            <h2
              id="page-preview-title"
              title={fileName}
              className="truncate text-sm font-bold text-[var(--color-foreground)] tabular-nums"
            >
              Pratinjau halaman {page.pageNumber}: {fileName}
            </h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-background)] px-2 py-0.5 font-semibold text-[var(--color-foreground)] tabular-nums">
                {page.paperSize} · {page.widthMm.toFixed(0)} x {page.heightMm.toFixed(0)} mm
              </span>
              <span className={`rounded-[var(--radius-sm)] px-2 py-0.5 font-semibold ${colorBadge.cls}`}>
                {colorBadge.label}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2 py-0.5 font-semibold tabular-nums ${
                  isMarginAlert
                    ? "bg-[var(--color-destructive-soft)] text-[var(--color-destructive-ink)]"
                    : "bg-[var(--color-muted)] text-[var(--color-secondary)]"
                }`}
              >
                <Ruler aria-hidden="true" className="h-3 w-3" />
                Margin kiri {page.leftMarginMm.toFixed(1)} mm
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau halaman"
            className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] text-[var(--color-secondary)] transition-colors hover:bg-[var(--color-muted)] lg:min-h-[32px] lg:min-w-[32px]"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-auto bg-[var(--color-muted)] p-4">
          <div className="mx-auto flex w-fit max-w-full flex-col items-center">
            {highResUrl ? (
              <>
                {bindingEnabled && (
                  <div className="relative h-6 w-full">
                    <span
                      style={{ left: `${lineLeftPct}%` }}
                      className={`mono absolute bottom-1 whitespace-nowrap rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-semibold text-white ${
                        isMarginAlert
                          ? "bg-[var(--color-destructive)]"
                          : "bg-[var(--color-primary)]"
                      }`}
                    >
                      Batas 15mm
                    </span>
                  </div>
                )}
                <div className="relative inline-block overflow-hidden border border-[var(--color-border)] bg-[var(--color-card)]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={highResUrl}
                    alt={`Halaman ${page.pageNumber} dari ${fileName}`}
                    width={Math.round(page.widthMm || 210)}
                    height={Math.round(page.heightMm || 297)}
                    className="block h-auto max-h-[58vh] w-auto max-w-full bg-[var(--color-card)]"
                  />
                  {bindingEnabled && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute top-0 bottom-0"
                      style={{
                        left: `${lineLeftPct}%`,
                        borderLeft: isMarginAlert
                          ? "2px dashed var(--color-destructive)"
                          : "1.5px dashed var(--color-margin-guide-safe)",
                      }}
                    />
                  )}
                </div>
              </>
            ) : (
              <div
                className="flex w-[280px] items-center justify-center border border-[var(--color-border)] bg-[var(--color-card)] p-4 text-center text-xs text-[var(--color-muted-foreground)]"
                style={{ aspectRatio: paperAspect, maxHeight: "58vh" }}
              >
                Thumbnail halaman tidak tersedia (unggah ulang PDF untuk merender pratinjau).
              </div>
            )}
            <p className="mt-2 min-h-[18px] text-xs text-[var(--color-muted-foreground)]">
              {rendering ? "Merender pratinjau resolusi lebih tajam..." : ""}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] bg-[var(--color-card)] px-5 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-[var(--color-muted-foreground)]">
            <span>
              Rasio piksel warna:{" "}
              <strong className="font-semibold text-[var(--color-foreground)] tabular-nums">
                {(page.colorRatio * 100).toFixed(2)}%
              </strong>
            </span>
            {isMarginAlert ? (
              <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-destructive-ink)]">
                <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                Di bawah batas aman jilid 15 mm (berisiko terpotong jilid)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-success-ink)]">
                <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                {bindingEnabled ? "Margin aman untuk jilid" : "Tanpa jilid"}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-4 py-2 font-semibold text-[var(--color-secondary)] transition-colors hover:bg-[var(--color-muted)] lg:min-h-[34px]"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
