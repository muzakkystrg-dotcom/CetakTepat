"use client";

import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PIPELINE_STEPS } from "@/lib/constants";
import { formatDurationMs } from "@/lib/format";
import type { AgentTraceRecord, OrderWithDetails, TracePhase } from "@/lib/types";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Lock,
  PauseCircle,
  RefreshCw,
  X,
} from "./Icons";
import { useDialogFocus } from "./useDialogFocus";

interface AgentTraceDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  order: OrderWithDetails | null;
  engineLabel: string;
  isAuditing: boolean;
  wallClockMs?: number | null;
}

function getStepDotStyle(phase: TracePhase): {
  nodeCls: string;
  badgeCls: string;
  badgeLabel: string;
} {
  switch (phase) {
    case "HITL_PAUSE":
      return {
        nodeCls:
          "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]",
        badgeCls:
          "bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]",
        badgeLabel: "Berhenti HITL",
      };
    case "HUMAN_DECISION":
      return {
        nodeCls:
          "border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary)]",
        badgeCls:
          "bg-[var(--color-primary-soft)] text-[var(--color-primary)]",
        badgeLabel: "Keputusan Operator",
      };
    case "ACTION_EXECUTED":
      return {
        nodeCls:
          "border-[var(--color-success)] bg-[var(--color-success-soft)] text-[var(--color-success-ink)]",
        badgeCls:
          "bg-[var(--color-success-soft)] text-[var(--color-success-ink)]",
        badgeLabel: "Dieksekusi",
      };
    case "OBSERVATION":
      return {
        nodeCls:
          "border-[var(--color-success)] bg-[var(--color-success-soft)] text-[var(--color-success-ink)]",
        badgeCls: "bg-[var(--color-muted)] text-[var(--color-secondary)]",
        badgeLabel: "Observasi",
      };
    case "TOOL_CALL":
    case "THOUGHT":
    default:
      return {
        nodeCls:
          "border-[var(--color-success)] bg-[var(--color-success-soft)] text-[var(--color-success-ink)]",
        badgeCls: "bg-[var(--color-muted)] text-[var(--color-secondary)]",
        badgeLabel: "Tool",
      };
  }
}

export function AgentTraceDrawer({
  isOpen,
  onClose,
  order,
  engineLabel,
  isAuditing,
  wallClockMs,
}: AgentTraceDrawerProps) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  useDialogFocus(isOpen, drawerRef, onClose);

  const traces: AgentTraceRecord[] = useMemo(() => order?.traces ?? [], [order?.traces]);

  const auditSteps = useMemo(
    () =>
      traces.filter(
        (t) => t.phase !== "HUMAN_DECISION" && t.phase !== "ACTION_EXECUTED",
      ).length,
    [traces],
  );
  const postHitlSteps = traces.length - auditSteps;

  const totalMs = useMemo(
    () => traces.reduce((acc, t) => acc + (Number.isFinite(t.durationMs) ? t.durationMs : 0), 0),
    [traces],
  );
  const inspectTraceMs = useMemo(() => {
    const row = traces.find((t) => t.toolName === "inspect_pdf_document");
    return row && Number.isFinite(row.durationMs) ? row.durationMs : 0;
  }, [traces]);
  const displayTotalMs =
    wallClockMs && wallClockMs > totalMs ? wallClockMs : totalMs;
  const pipelineMs = Math.max(0, displayTotalMs - inspectTraceMs);

  if (!isOpen) return null;

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const drawerContent = (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      style={{ backgroundColor: "var(--color-overlay-backdrop)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="trace-drawer-title"
      onClick={onClose}
    >
      <div
        ref={drawerRef}
        tabIndex={-1}
        className="flex h-full w-[420px] max-w-full flex-col border-l border-[var(--color-border)] bg-[var(--color-card)]"
        style={{ boxShadow: "var(--shadow-drawer)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-[var(--color-border)] bg-[var(--color-card)] px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2
                id="trace-drawer-title"
                className="text-base font-bold text-[var(--color-foreground)]"
              >
                Jejak Eksekusi Agen
              </h2>
              {order ? (
                <div className="mt-1 space-y-0.5 text-xs text-[var(--color-muted-foreground)] tabular-nums">
                  {traces.length === 0 && isAuditing ? (
                    <p>Menjalankan pemeriksaan dokumen...</p>
                  ) : (
                    <>
                      <p>
                        Order{" "}
                        <span className="mono font-medium text-[var(--color-foreground)]">
                          {order.orderCode}
                        </span>{" "}
                        · {traces.length} langkah tercatat
                        {postHitlSteps > 0
                          ? ` (${auditSteps} audit + ${postHitlSteps} pasca-keputusan)`
                          : ""}{" "}
                        · {formatDurationMs(displayTotalMs)}
                      </p>
                      <p className="text-[11px]">
                        Inspeksi PDF {formatDurationMs(inspectTraceMs)} + Pipeline{" "}
                        {formatDurationMs(pipelineMs)}
                      </p>
                    </>
                  )}
                </div>
              ) : (
                <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">
                  Pipeline pemeriksaan 7 langkah dengan gerbang Cek Sebelum Cetak.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup jejak eksekusi agen"
              className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] text-[var(--color-secondary)] transition-colors hover:bg-[var(--color-muted)] lg:min-h-[32px] lg:min-w-[32px]"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-2.5 inline-flex items-center rounded-full bg-[var(--color-primary-soft)] px-2.5 py-1 text-xs font-medium text-[var(--color-primary)]">
            Mode: {engineLabel}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {isAuditing && (
            <div className="mb-4 flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--color-info-border)] bg-[var(--color-primary-soft)] p-3 text-xs text-[var(--color-primary)]">
              <RefreshCw
                aria-hidden="true"
                className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin"
              />
              <div>
                <div className="font-semibold">Sedang memeriksa dokumen</div>
                <p className="mt-0.5 text-[var(--color-secondary)]">
                  Menjalankan 6 langkah audit dan simulasi jadwal 3 mesin.
                </p>
              </div>
            </div>
          )}

          {traces.length === 0 ? (
            !isAuditing && (
              <div className="space-y-3 rounded-[var(--radius-lg)] border border-dashed border-[var(--color-border)] bg-[var(--color-background)] p-4 text-xs text-[var(--color-muted-foreground)]">
                <p className="font-semibold text-[var(--color-foreground)]">
                  {order && order.status !== "AWAITING_APPROVAL"
                    ? "Jejak eksekusi belum tercatat untuk order ini."
                    : "Urutan 7 langkah pemeriksaan:"}
                </p>
                {(!order || order.status === "AWAITING_APPROVAL") && (
                  <ol className="list-decimal space-y-1.5 pl-4">
                    {PIPELINE_STEPS.map((step) => (
                      <li key={step.toolName}>
                        <span className="mono text-[11px] font-medium text-[var(--color-foreground)]">
                          {step.toolName}
                        </span>
                        <span className="block text-xs text-[var(--color-muted-foreground)]">
                          {step.label}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )
          ) : (
            <div className="relative space-y-0">
              {traces.map((trace, idx) => {
                const style = getStepDotStyle(trace.phase);
                const isLast =
                  idx === traces.length - 1 &&
                  order?.status !== "AWAITING_APPROVAL";
                const isExpanded = Boolean(expandedIds[trace.id]);
                let prettyPayload = trace.payloadJson;
                let parsedPayload: {
                  engineUsed?: string;
                  stepEngine?: string;
                  fallbackReason?: string | null;
                  stepFallbackReason?: string | null;
                } | null = null;
                try {
                  parsedPayload = JSON.parse(trace.payloadJson) as {
                    engineUsed?: string;
                    stepEngine?: string;
                    fallbackReason?: string | null;
                    stepFallbackReason?: string | null;
                  };
                  prettyPayload = JSON.stringify(parsedPayload, null, 2);
                } catch {
                  // Keep raw payload text
                }
                const isGeminiStep =
                  trace.toolName === "parse_customer_note" ||
                  trace.toolName === "hitl_approval_gate";
                const stepEngine = parsedPayload?.stepEngine ?? parsedPayload?.engineUsed;
                const stepFallback =
                  parsedPayload?.stepFallbackReason ??
                  (stepEngine !== "gemini" ? parsedPayload?.fallbackReason : null);
                const stepEngineBadge = isGeminiStep
                  ? stepFallback
                    ? {
                        label: "Fallback deterministik",
                        cls: "bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]",
                      }
                    : stepEngine === "gemini"
                      ? {
                          label: `Gemini ${formatDurationMs(trace.durationMs)}`,
                          cls: "bg-[var(--color-primary-soft)] text-[var(--color-primary)]",
                        }
                      : {
                          label: "Deterministik",
                          cls: "bg-[var(--color-muted)] text-[var(--color-secondary)]",
                        }
                  : null;

                return (
                  <div key={trace.id} className="relative flex gap-3 pb-4">
                    {!isLast && (
                      <span
                        aria-hidden="true"
                        className="absolute top-6 bottom-0 left-[11px] w-px bg-[var(--color-border)]"
                      />
                    )}

                    <span
                      aria-hidden="true"
                      className={`relative z-10 mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border ${style.nodeCls}`}
                    >
                      {trace.phase === "HITL_PAUSE" ? (
                        <PauseCircle className="h-3.5 w-3.5" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                    </span>

                    <div className="min-w-0 flex-1 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-card)] p-3 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-block rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-semibold ${style.badgeCls}`}
                            >
                              {style.badgeLabel}
                            </span>
                            {stepEngineBadge && (
                              <span
                                className={`inline-block rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-semibold tabular-nums ${stepEngineBadge.cls}`}
                              >
                                {stepEngineBadge.label}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 break-all mono text-[12px] font-semibold text-[var(--color-foreground)]">
                            {trace.stepIndex}. {trace.toolName}
                          </div>
                        </div>
                        <span className="mono shrink-0 text-[11px] font-medium text-[var(--color-muted-foreground)]">
                          {formatDurationMs(trace.durationMs)}
                        </span>
                      </div>

                      <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--color-secondary)]">
                        {trace.summary}
                      </p>

                      <button
                        type="button"
                        onClick={() => toggleExpand(trace.id)}
                        className="mt-2 inline-flex min-h-[44px] items-center gap-1 rounded-[var(--radius-sm)] text-xs font-semibold text-[var(--color-primary)] transition-colors hover:text-[var(--color-primary-hover)] lg:min-h-[28px]"
                      >
                        {isExpanded ? (
                          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
                        )}
                        {isExpanded ? "Sembunyikan JSON" : "Lihat payload JSON"}
                      </button>

                      {isExpanded && (
                        <pre className="mt-2 max-h-56 overflow-auto rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-background)] p-3 mono text-[11px] leading-relaxed text-[var(--color-foreground)]">
                          {prettyPayload}
                        </pre>
                      )}
                    </div>
                  </div>
                );
              })}

              {order?.status === "AWAITING_APPROVAL" && (
                <div className="relative flex gap-3 pt-1">
                  <span
                    aria-hidden="true"
                    className="relative z-10 mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]"
                  >
                    <Lock className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1 rounded-[var(--radius-md)] border border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] p-3 text-xs text-[var(--color-accent-ink)]">
                    <div className="font-semibold">
                      Tahap berikutnya: <span className="mono">commit_order_and_dispatch</span> (Terkunci)
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed">
                      Menunggu persetujuan operator di Cek Sebelum Cetak. Tidak ada stok atau antrean yang diubah.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(drawerContent, document.body)
    : drawerContent;
}
