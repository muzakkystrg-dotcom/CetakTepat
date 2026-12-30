"use client";

import { useMemo } from "react";
import { formatTimeWib, machineLabel, orderStatusLabel } from "@/lib/format";
import type { MachineJobRecord, MachineType, OrderWithDetails } from "@/lib/types";
import { AlertTriangle, Clock, Layers, Printer, Scissors } from "./Icons";

interface QueueBoardProps {
  machineJobs: MachineJobRecord[];
  orders: OrderWithDetails[];
  serverTime: string;
  onSelectOrder: (orderId: string) => void;
  onOpenAudit: () => void;
}

const MACHINE_COLUMNS: Array<{
  type: MachineType;
  title: string;
  speedNote: string;
  accentClass: string;
  barColor: string;
  Icon: typeof Printer;
}> = [
  {
    type: "BW_PRINTER",
    title: "Printer BW Cepat",
    speedNote: "40 hal/mnt",
    accentClass: "text-[var(--color-primary)]",
    barColor: "var(--color-primary)",
    Icon: Printer,
  },
  {
    type: "COLOR_PRINTER",
    title: "Printer Warna",
    speedNote: "8 hal/mnt",
    accentClass: "text-[var(--color-info)]",
    barColor: "var(--color-info)",
    Icon: Layers,
  },
  {
    type: "BINDING_STATION",
    title: "Meja Jilid & Finishing",
    speedNote: "Lakban 4 mnt · Soft 12 mnt · Hard 25 mnt",
    accentClass: "text-[var(--color-accent)]",
    barColor: "var(--color-accent)",
    Icon: Scissors,
  },
];

export function QueueBoard({
  machineJobs,
  orders,
  serverTime,
  onSelectOrder,
  onOpenAudit,
}: QueueBoardProps) {
  const orderById = useMemo(() => {
    const map = new Map<string, OrderWithDetails>();
    for (const o of orders) map.set(o.id, o);
    return map;
  }, [orders]);

  const activeJobs = useMemo(
    () =>
      machineJobs
        .filter((j) => j.status !== "CANCELLED")
        .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime()),
    [machineJobs],
  );

  const grouped = useMemo(() => {
    const map: Record<MachineType, MachineJobRecord[]> = {
      BW_PRINTER: [],
      COLOR_PRINTER: [],
      BINDING_STATION: [],
    };
    for (const job of activeJobs) {
      map[job.machineType]?.push(job);
    }
    return map;
  }, [activeJobs]);

  const delayedOrderCount = new Set(
    activeJobs.filter((j) => j.isDelayed).map((j) => j.orderId),
  ).size;

  const timelineWindow = useMemo(() => {
    const baseMs = new Date(serverTime).getTime();
    const minJobMs = activeJobs.reduce((acc, j) => {
      const t = new Date(j.startAt).getTime();
      return Number.isFinite(t) && t < acc ? t : acc;
    }, baseMs);
    const startMs = Math.min(baseMs, minJobMs);
    const spanMinutes = 120;
    const endMs = startMs + spanMinutes * 60_000;
    const maxJobMs = activeJobs.reduce((acc, j) => {
      const t = new Date(j.endAt).getTime();
      return Number.isFinite(t) && t > acc ? t : acc;
    }, endMs);
    const effectiveEndMs = Math.max(endMs, maxJobMs + 5 * 60_000);
    const totalMs = Math.max(60_000, effectiveEndMs - startMs);
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) =>
      formatTimeWib(new Date(startMs + totalMs * ratio).toISOString()),
    );
    return { startMs, totalMs, ticks };
  }, [activeJobs, serverTime]);

  const awaitingOrders = orders.filter((o) => o.status === "AWAITING_APPROVAL");

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-3 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] px-5 py-4">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-[var(--color-foreground)]">
            Antrean 3 mesin
          </h1>
          <p className="mt-1 max-w-[65ch] text-xs text-[var(--color-muted-foreground)]">
            Penjadwalan berbasis dependensi: Meja Jilid mulai setelah sub-job Printer BW dan Printer Warna selesai.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {MACHINE_COLUMNS.map((col) => (
            <span
              key={col.type}
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-background)] px-2.5 py-1 font-medium text-[var(--color-secondary)] tabular-nums"
            >
              {col.type === "BW_PRINTER"
                ? "BW"
                : col.type === "COLOR_PRINTER"
                  ? "Warna"
                  : "Jilid"}
              : <strong className="font-semibold text-[var(--color-foreground)]">{grouped[col.type].length}</strong>
            </span>
          ))}

          {delayedOrderCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--color-destructive-soft)] px-2.5 py-1 font-semibold text-[var(--color-destructive-ink)] tabular-nums">
              <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />
              {delayedOrderCount} order terlambat
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--color-success-soft)] px-2.5 py-1 font-semibold text-[var(--color-success-ink)]">
              Semua sesuai deadline
            </span>
          )}
        </div>
      </div>

      {awaitingOrders.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-lg)] border border-[var(--color-accent-border)] bg-[var(--color-accent-soft)] px-4 py-3 text-xs text-[var(--color-accent-ink)]">
          <span className="font-medium tabular-nums">
            Ada <strong className="font-semibold">{awaitingOrders.length}</strong> order berstatus{" "}
            <strong className="font-semibold">{orderStatusLabel("AWAITING_APPROVAL")}</strong>{" "}
            (belum masuk antrean mesin karena tertahan di gerbang Stop-Before-Print):{" "}
            <strong className="mono font-semibold">
              {awaitingOrders.map((o) => o.orderCode).join(", ")}
            </strong>
          </span>
          <button
            type="button"
            onClick={() => onSelectOrder(awaitingOrders[0].id)}
            className="min-h-[44px] rounded-[var(--radius-md)] border border-[var(--color-accent)] bg-[var(--color-card)] px-3 py-1.5 font-semibold text-[var(--color-accent-ink)] transition-colors hover:bg-[var(--color-background)] lg:min-h-[32px]"
          >
            Buka di Meja Audit
          </button>
        </div>
      )}

      <section className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--color-foreground)]">
              <Clock aria-hidden="true" className="h-4 w-4 text-[var(--color-primary)]" />
              Timeline antrean 2 jam mendatang (WIB)
            </h2>
            <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--color-muted-foreground)]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-[3px] bg-[var(--color-primary)]"
                />
                Printer BW
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-[3px] bg-[var(--color-info)]"
                />
                Printer Warna
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-[3px] bg-[var(--color-accent)]"
                />
                Meja Jilid
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-[3px] bg-[var(--color-destructive)]"
                />
                Terlambat
              </span>
            </div>
          </div>

          <span className="text-xs text-[var(--color-muted-foreground)] tabular-nums">
            Acuan server: {formatTimeWib(serverTime)} WIB
          </span>
        </div>

        <div className="overflow-x-auto">
          <div className="min-w-[660px] space-y-3">
            <div className="grid grid-cols-[164px_1fr] items-center gap-3">
              <div />
              <div className="flex justify-between border-b border-[var(--color-border)] pb-1.5 text-[11px] font-medium text-[var(--color-muted-foreground)] tabular-nums">
                {timelineWindow.ticks.map((label, idx) => (
                  <span key={`${label}-${idx}`}>{label}</span>
                ))}
              </div>
            </div>

            {MACHINE_COLUMNS.map((col) => (
              <div key={col.type} className="grid grid-cols-[164px_1fr] items-center gap-3">
                <div className="truncate text-xs font-semibold text-[var(--color-secondary)]">
                  {col.title}
                </div>
                <div className="relative h-11 overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-muted)]">
                  {[25, 50, 75].map((pct) => (
                    <span
                      key={pct}
                      aria-hidden="true"
                      style={{ left: `${pct}%` }}
                      className="pointer-events-none absolute top-0 bottom-0 border-l border-dashed border-[var(--color-border)]"
                    />
                  ))}

                  {grouped[col.type].map((job) => {
                    const startMs = new Date(job.startAt).getTime();
                    const endMs = new Date(job.endAt).getTime();
                    const leftPct = Math.max(
                      0,
                      ((startMs - timelineWindow.startMs) / timelineWindow.totalMs) * 100,
                    );
                    const rawWidthPct = ((endMs - startMs) / timelineWindow.totalMs) * 100;
                    const widthPct = Math.min(100 - leftPct, Math.max(1.4, rawWidthPct));
                    const showCode = rawWidthPct >= 5.5;
                    const showDuration = rawWidthPct >= 11.5;
                    const parentOrder = orderById.get(job.orderId);
                    const bg = job.isDelayed ? "var(--color-destructive)" : col.barColor;

                    return (
                      <button
                        key={job.id}
                        type="button"
                        onClick={() => onSelectOrder(job.orderId)}
                        title={`${job.orderCode ?? job.orderId} · ${job.customerName ?? ""} · ${formatTimeWib(job.startAt)} - ${formatTimeWib(job.endAt)} WIB (${job.estimatedMinutes} mnt)${job.isDelayed ? " [TELAT]" : ""}`}
                        aria-label={`${job.orderCode ?? parentOrder?.orderCode ?? "Job"} ${formatTimeWib(job.startAt)} - ${formatTimeWib(job.endAt)} WIB`}
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          backgroundColor: bg,
                        }}
                        className="absolute top-0 flex h-11 items-center justify-center gap-1.5 overflow-hidden rounded-[var(--radius-sm)] border-r border-white/60 px-1.5 text-[11px] font-semibold text-white transition-opacity hover:opacity-90 lg:top-1.5 lg:h-8"
                      >
                        {showCode && (
                          <span className="mono truncate">
                            {job.orderCode ?? parentOrder?.orderCode ?? "Job"}
                          </span>
                        )}
                        {showDuration && (
                          <span className="shrink-0 text-[11px] font-medium text-white/90 tabular-nums">
                            {job.estimatedMinutes}m
                          </span>
                        )}
                      </button>
                    );
                  })}

                  {grouped[col.type].length === 0 && (
                    <span className="absolute inset-0 flex items-center px-3 text-xs text-[var(--color-muted-foreground)]">
                      Tidak ada job terjadwal
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {MACHINE_COLUMNS.map((col) => {
          const jobs = grouped[col.type];
          const Icon = col.Icon;
          return (
            <section
              key={col.type}
              className="flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-card)]"
            >
              <div className="flex items-start justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-card)] px-4 py-3.5">
                <div className="min-w-0">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--color-foreground)]">
                    <Icon aria-hidden="true" className={`h-4 w-4 shrink-0 ${col.accentClass}`} />
                    <span className="truncate">{col.title}</span>
                  </h2>
                  <div className="mt-0.5 text-xs text-[var(--color-muted-foreground)] tabular-nums">
                    {col.speedNote}
                  </div>
                </div>
                <span className="shrink-0 rounded-[var(--radius-sm)] bg-[var(--color-muted)] px-2 py-0.5 text-xs font-semibold text-[var(--color-foreground)] tabular-nums">
                  {jobs.length} job
                </span>
              </div>

              <div className="flex-1 space-y-3 p-4">
                {jobs.length === 0 ? (
                  <div className="space-y-3 rounded-[var(--radius-md)] border border-dashed border-[var(--color-border)] bg-[var(--color-background)] px-3 py-8 text-center text-xs text-[var(--color-muted-foreground)]">
                    <p>Antrean {machineLabel(col.type)} sedang kosong.</p>
                    <button
                      type="button"
                      onClick={onOpenAudit}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-input-border)] bg-[var(--color-card)] px-3 py-2 text-xs font-semibold text-[var(--color-primary)] transition-colors hover:bg-[var(--color-primary-soft)] lg:min-h-[32px]"
                    >
                      Buka Meja Audit
                    </button>
                  </div>
                ) : (
                  jobs.map((job) => {
                    const order = orderById.get(job.orderId);
                    return (
                      <button
                        key={job.id}
                        type="button"
                        onClick={() => onSelectOrder(job.orderId)}
                        className={`min-h-[44px] w-full rounded-[var(--radius-md)] border p-4 text-left transition-colors lg:min-h-0 ${
                          job.isDelayed
                            ? "border-[var(--color-destructive-border)] bg-[var(--color-destructive-surface-subtle)] hover:bg-[var(--color-destructive-soft)]/50"
                            : "border-[var(--color-border)] bg-[var(--color-background)] hover:bg-[var(--color-muted)]/70"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="mono text-xs font-bold text-[var(--color-primary)]">
                              {job.orderCode ?? order?.orderCode ?? "-"}
                            </span>
                            {order?.isRush && (
                              <span className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--color-destructive-soft)] px-2 py-0.5 text-xs font-bold text-[var(--color-destructive-ink)]">
                                <Clock aria-hidden="true" className="h-3 w-3" />
                                Kilat
                              </span>
                            )}
                            {job.isDelayed && (
                              <span className="inline-flex items-center rounded-[var(--radius-sm)] bg-[var(--color-destructive)] px-2 py-0.5 text-xs font-bold text-white">
                                Telat
                              </span>
                            )}
                          </div>
                          <span className="text-xs font-semibold text-[var(--color-secondary)] tabular-nums">
                            {job.estimatedMinutes} menit
                          </span>
                        </div>

                        <div className="mt-1 truncate text-[13px] font-semibold text-[var(--color-foreground)]">
                          {job.customerName ?? order?.customerName ?? "Pelanggan sintetis"}
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                          <span className="rounded-[var(--radius-sm)] bg-[var(--color-card)] px-2 py-0.5 text-[var(--color-secondary)] border border-[var(--color-border)]">
                            Hal. <span className="mono font-medium">{job.pageRanges}</span>
                          </span>
                          <span className="rounded-[var(--radius-sm)] bg-[var(--color-card)] px-2 py-0.5 text-[var(--color-secondary)] border border-[var(--color-border)]">
                            {job.paperSize}
                          </span>
                        </div>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2 text-xs">
                          <span className="font-medium text-[var(--color-foreground)] tabular-nums">
                            {formatTimeWib(job.startAt)} - {formatTimeWib(job.endAt)} WIB
                          </span>
                          {col.type === "BINDING_STATION" && (
                            <span className="rounded-[var(--radius-sm)] bg-[var(--color-accent-soft)] px-2 py-0.5 font-semibold text-[var(--color-accent-ink)]">
                              Menunggu BW &amp; Warna
                            </span>
                          )}
                        </div>

                        {order?.deadlineAt && (
                          <div className="mt-1 text-xs text-[var(--color-muted-foreground)] tabular-nums">
                            Deadline: {formatTimeWib(order.deadlineAt)} WIB
                          </div>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
