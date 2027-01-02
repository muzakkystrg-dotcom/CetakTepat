import type { MachineJobRecord, OrderWithDetails } from "./types";

const MS_PER_MINUTE = 60_000;

/**
 * Single source of truth for a machine job that is still part of the active
 * queue. Completed cards and history stay visible in the UI, but they never
 * count toward station counters, the board header, the topbar badge, or the
 * audit launchpad summary/ETA.
 */
export function isActiveMachineJob(
  job: Pick<MachineJobRecord, "status"> | null | undefined,
): boolean {
  return Boolean(job && (job.status === "QUEUED" || job.status === "IN_PROGRESS"));
}

export function isSeedDemoOrder(
  order: Pick<OrderWithDetails, "id" | "orderCode">,
): boolean {
  return /(?:^|[-:])ord-ct-01[2-4]$/.test(order.id) || /^#CT-01[2-4]$/.test(order.orderCode);
}

export function hasSeedDemoActiveJob(
  jobs: readonly MachineJobRecord[],
): boolean {
  return jobs.some(
    (job) =>
      isActiveMachineJob(job) &&
      isSeedDemoOrder({ id: job.orderId, orderCode: job.orderCode ?? "" }),
  );
}

export interface ActiveQueueSummary {
  total: number;
  bwCount: number;
  colorCount: number;
  bindingCount: number;
  etaMinutes: number;
}

function parseTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function safeMinutes(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Summarize only active (QUEUED / IN_PROGRESS) jobs.
 *
 * ETA is derived from the real scheduled completion span: the latest active
 * job end minus the dashboard server time, rounded up to whole minutes. That
 * naturally respects idle gaps, serial printing -> binding chains, and
 * parallel machines. When server time is unavailable (SSR fixtures), the
 * earliest active start is used as the reference. Stale or malformed jobs
 * fall back to their estimated duration so the summary never returns NaN and
 * never claims the queue is empty while active jobs exist.
 */
export function summarizeActiveQueue(
  jobs: readonly MachineJobRecord[],
  referenceTime?: string | null,
): ActiveQueueSummary {
  const active = jobs.filter(isActiveMachineJob);
  let bwCount = 0;
  let colorCount = 0;
  let bindingCount = 0;
  for (const job of active) {
    if (job.machineType === "BW_PRINTER") bwCount++;
    else if (job.machineType === "COLOR_PRINTER") colorCount++;
    else bindingCount++;
  }

  if (active.length === 0) {
    return { total: 0, bwCount: 0, colorCount: 0, bindingCount: 0, etaMinutes: 0 };
  }

  const serverRef = parseTimestamp(referenceTime);
  let earliestStart: number | null = null;
  for (const job of active) {
    const start = parseTimestamp(job.startAt);
    if (start !== null && (earliestStart === null || start < earliestStart)) {
      earliestStart = start;
    }
  }
  const referenceMs = serverRef ?? earliestStart;

  let maxEnd: number | null = null;
  let maxEstimated = 0;
  let totalEstimated = 0;
  for (const job of active) {
    const est = safeMinutes(job.estimatedMinutes);
    maxEstimated = Math.max(maxEstimated, est);
    totalEstimated += est;
    const start = parseTimestamp(job.startAt);
    const end = parseTimestamp(job.endAt);
    let effectiveEnd: number | null = null;
    if (end !== null && start !== null && end >= start) {
      effectiveEnd = end;
    } else if (end !== null && start === null) {
      effectiveEnd = end;
    } else if (start !== null) {
      effectiveEnd = start + est * MS_PER_MINUTE;
    } else if (referenceMs !== null) {
      effectiveEnd = referenceMs + est * MS_PER_MINUTE;
    } else {
      effectiveEnd = est * MS_PER_MINUTE;
    }
    if (effectiveEnd !== null && (maxEnd === null || effectiveEnd > maxEnd)) {
      maxEnd = effectiveEnd;
    }
  }

  let etaMinutes: number;
  if (referenceMs === null || maxEnd === null) {
    // No usable timestamps at all: fall back to the summed estimated work.
    etaMinutes = Math.max(1, Math.ceil(totalEstimated));
  } else if (maxEnd > referenceMs) {
    etaMinutes = Math.max(1, Math.ceil((maxEnd - referenceMs) / MS_PER_MINUTE));
  } else {
    // Active jobs whose schedule has already elapsed relative to the server
    // clock: still report sane remaining work instead of "empty" or 0.
    etaMinutes = Math.max(1, Math.ceil(maxEstimated));
  }

  return {
    total: active.length,
    bwCount,
    colorCount,
    bindingCount,
    etaMinutes,
  };
}
