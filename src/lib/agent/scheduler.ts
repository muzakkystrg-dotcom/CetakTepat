import { BINDING_DURATION_MINUTES, MACHINE_SPEEDS } from "../constants";
import type {
  BindingType,
  DelayedOrderImpact,
  MachineJobRecord,
  MachineSubJobPlan,
  MachineType,
  OrderRecord,
  PdfInspectionResult,
  ScheduleSimulation,
} from "../types";

export interface ExistingQueuedOrder {
  id: string;
  orderCode: string;
  customerName: string;
  deadlineAt: string;
  status?: string;
  isRush?: boolean;
  createdAt?: string;
}

export interface ReplannedMachineJob {
  id: string;
  orderId: string;
  machineType: MachineType;
  startAt: string;
  endAt: string;
  isDelayed: boolean;
}

export interface SimulateScheduleParams {
  inspection: PdfInspectionResult;
  bindingType: BindingType;
  isRush: boolean;
  convertAccidentalColorToBw?: boolean;
  copies?: number;
  splitPaperTrays?: boolean;
  existingJobs: MachineJobRecord[];
  existingOrders: ExistingQueuedOrder[];
  now: Date;
  newOrderDeadlineAt?: string;
}

export interface ScheduleWithReplan {
  simulation: ScheduleSimulation;
  replannedExistingJobs: ReplannedMachineJob[];
  impactedOrderIds: Set<string>;
  newOrderDelayMinutes: number;
}

const MS_PER_MIN = 60_000;

function addMinutes(ms: number, minutes: number): number {
  const safeMs = Number.isFinite(ms) ? ms : 0;
  const safeMin = Number.isFinite(minutes) && minutes >= 0 ? minutes : 0;
  return safeMs + safeMin * MS_PER_MIN;
}

function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

export function compressPageRanges(pages: number[]): string {
  if (pages.length === 0) return "";
  const sorted = Array.from(new Set(pages)).sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i];
    if (curr === prev + 1) {
      prev = curr;
    } else {
      ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = curr;
      prev = curr;
    }
  }
  ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
  return ranges.join(", ");
}

function summarizePaperSizes(sizes: string[]): string {
  const unique = Array.from(new Set(sizes));
  if (unique.length === 0) return "A4";
  const order = ["A4", "F4", "LETTER", "OTHER"];
  unique.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return unique.join("+");
}

function buildNewOrderSubJobs(
  inspection: PdfInspectionResult,
  bindingType: BindingType,
  convertAccidentalColorToBw: boolean,
  bwStartMs: number,
  colorStartMs: number,
  bindTailMs: number,
  nowMs: number,
  copies = 1,
  splitPaperTrays = false,
): { plan: MachineSubJobPlan[]; finishMs: number } {
  const safeCopies = Math.max(1, Math.min(100, Math.round(copies)));
  const bwPages: number[] = [];
  const bwSizes: string[] = [];
  const bwPagesBySize = new Map<string, number[]>();
  const colorPages: number[] = [];
  const colorSizes: string[] = [];
  const colorPagesBySize = new Map<string, number[]>();
  const allPages: number[] = [];
  const allSizes: string[] = [];

  for (const page of inspection.pages) {
    allPages.push(page.pageNumber);
    allSizes.push(page.paperSize);
    const treatAsBw =
      page.colorType === "BW" ||
      (convertAccidentalColorToBw && page.colorType === "ACCIDENTAL_COLOR");
    if (treatAsBw) {
      bwPages.push(page.pageNumber);
      bwSizes.push(page.paperSize);
      const list = bwPagesBySize.get(page.paperSize) ?? [];
      list.push(page.pageNumber);
      bwPagesBySize.set(page.paperSize, list);
    } else {
      colorPages.push(page.pageNumber);
      colorSizes.push(page.paperSize);
      const list = colorPagesBySize.get(page.paperSize) ?? [];
      list.push(page.pageNumber);
      colorPagesBySize.set(page.paperSize, list);
    }
  }

  // Fallback when caller supplied aggregate counts without per-page records.
  const bwCount =
    inspection.pages.length > 0
      ? bwPages.length
      : inspection.bwPages +
        (convertAccidentalColorToBw ? inspection.accidentalColorPages : 0);
  const colorCount =
    inspection.pages.length > 0
      ? colorPages.length
      : inspection.fullColorPages +
        (convertAccidentalColorToBw ? 0 : inspection.accidentalColorPages);

  const plan: MachineSubJobPlan[] = [];
  let bwEndMs = bwStartMs;
  let colorEndMs = colorStartMs;
  const bindDeps: MachineType[] = [];
  const paperOrder = ["A4", "F4", "LETTER", "OTHER"];

  if (bwCount > 0) {
    if (splitPaperTrays && bwPagesBySize.size > 1) {
      const sortedSizes = Array.from(bwPagesBySize.keys()).sort(
        (a, b) => paperOrder.indexOf(a) - paperOrder.indexOf(b),
      );
      for (const size of sortedSizes) {
        const sizePages = bwPagesBySize.get(size) ?? [];
        const duration = Math.max(
          1,
          Math.ceil((sizePages.length * safeCopies) / MACHINE_SPEEDS.BW_PAGES_PER_MIN),
        );
        const startMs = bwEndMs;
        bwEndMs = addMinutes(startMs, duration);
        plan.push({
          machineType: "BW_PRINTER",
          pageRanges: compressPageRanges(sizePages),
          paperSize: size,
          estimatedMinutes: duration,
          startAt: toIso(startMs),
          endAt: toIso(bwEndMs),
          isDelayed: false,
        });
      }
    } else {
      const duration = Math.max(
        1,
        Math.ceil((bwCount * safeCopies) / MACHINE_SPEEDS.BW_PAGES_PER_MIN),
      );
      bwEndMs = addMinutes(bwStartMs, duration);
      plan.push({
        machineType: "BW_PRINTER",
        pageRanges:
          bwPages.length > 0 ? compressPageRanges(bwPages) : `1-${bwCount}`,
        paperSize:
          bwSizes.length > 0
            ? summarizePaperSizes(bwSizes)
            : summarizePaperSizes(inspection.paperSizes),
        estimatedMinutes: duration,
        startAt: toIso(bwStartMs),
        endAt: toIso(bwEndMs),
        isDelayed: false,
      });
    }
    bindDeps.push("BW_PRINTER");
  }

  if (colorCount > 0) {
    if (splitPaperTrays && colorPagesBySize.size > 1) {
      const sortedSizes = Array.from(colorPagesBySize.keys()).sort(
        (a, b) => paperOrder.indexOf(a) - paperOrder.indexOf(b),
      );
      for (const size of sortedSizes) {
        const sizePages = colorPagesBySize.get(size) ?? [];
        const duration = Math.max(
          1,
          Math.ceil((sizePages.length * safeCopies) / MACHINE_SPEEDS.COLOR_PAGES_PER_MIN),
        );
        const startMs = colorEndMs;
        colorEndMs = addMinutes(startMs, duration);
        plan.push({
          machineType: "COLOR_PRINTER",
          pageRanges: compressPageRanges(sizePages),
          paperSize: size,
          estimatedMinutes: duration,
          startAt: toIso(startMs),
          endAt: toIso(colorEndMs),
          isDelayed: false,
        });
      }
    } else {
      const duration = Math.max(
        1,
        Math.ceil((colorCount * safeCopies) / MACHINE_SPEEDS.COLOR_PAGES_PER_MIN),
      );
      colorEndMs = addMinutes(colorStartMs, duration);
      plan.push({
        machineType: "COLOR_PRINTER",
        pageRanges:
          colorPages.length > 0
            ? compressPageRanges(colorPages)
            : `${bwCount + 1}-${bwCount + colorCount}`,
        paperSize:
          colorSizes.length > 0
            ? summarizePaperSizes(colorSizes)
            : summarizePaperSizes(inspection.paperSizes),
        estimatedMinutes: duration,
        startAt: toIso(colorStartMs),
        endAt: toIso(colorEndMs),
        isDelayed: false,
      });
    }
    bindDeps.push("COLOR_PRINTER");
  }

  // R3-P1-04: Batch stapling scales sub-linearly (~0.4 min/copy, min 2 min) instead of 2 min/copy.
  const bindDuration =
    bindingType === "STEPLES"
      ? Math.max(2, Math.ceil(safeCopies * 0.4))
      : (BINDING_DURATION_MINUTES[bindingType] ?? 0) * safeCopies;

  if (bindDuration > 0) {
    // Do not leak bwStartMs when bwCount === 0 (or colorStartMs when colorCount === 0).
    const bindStartMs = Math.max(
      bwCount > 0 ? bwEndMs : nowMs,
      colorCount > 0 ? colorEndMs : nowMs,
      bindTailMs,
    );
    const bindEndMs = addMinutes(bindStartMs, bindDuration);
    plan.push({
      machineType: "BINDING_STATION",
      pageRanges:
        allPages.length > 0
          ? compressPageRanges(allPages)
          : `1-${inspection.pageCount}`,
      paperSize:
        allSizes.length > 0
          ? summarizePaperSizes(allSizes)
          : summarizePaperSizes(inspection.paperSizes),
      estimatedMinutes: bindDuration,
      startAt: toIso(bindStartMs),
      endAt: toIso(bindEndMs),
      isDelayed: false,
      dependsOn: bindDeps.length > 0 ? bindDeps : undefined,
    });
  }

  const finishMs =
    plan.length > 0
      ? Math.max(...plan.map((j) => Date.parse(j.endAt)))
      : nowMs;

  return { plan, finishMs };
}

function getTail(jobs: MachineJobRecord[], machine: MachineType, baseMs: number): number {
  let maxEnd = baseMs;
  for (const job of jobs) {
    if (job.machineType !== machine) continue;
    const endMs = Date.parse(job.endAt);
    if (Number.isFinite(endMs) && endMs > maxEnd) {
      maxEnd = endMs;
    }
  }
  return maxEnd;
}

export function computeScheduleWithReplan(
  params: SimulateScheduleParams,
): ScheduleWithReplan {
  const {
    inspection,
    bindingType,
    isRush,
    convertAccidentalColorToBw = false,
    copies = 1,
    splitPaperTrays = false,
    existingJobs,
    existingOrders,
    now,
  } = params;

  const nowMs = now.getTime();
  const orderMap = new Map<string, ExistingQueuedOrder>();
  for (const ord of existingOrders) {
    if (ord.status && ord.status !== "APPROVED") continue;
    orderMap.set(ord.id, ord);
  }

  const activeJobs = existingJobs.filter(
    (j) =>
      j.status !== "DONE" &&
      j.status !== "COMPLETED" &&
      j.status !== "CANCELLED" &&
      (existingOrders.length === 0 || orderMap.has(j.orderId)),
  );
  const inProgressJobs = activeJobs.filter((j) => j.status === "IN_PROGRESS");
  const queuedJobs = activeJobs.filter((j) => j.status !== "IN_PROGRESS");

  // Regular schedule appends after all active jobs per machine.
  const regularBwTail = getTail(activeJobs, "BW_PRINTER", nowMs);
  const regularColorTail = getTail(activeJobs, "COLOR_PRINTER", nowMs);
  const regularBindTail = getTail(activeJobs, "BINDING_STATION", nowMs);

  const regularResult = buildNewOrderSubJobs(
    inspection,
    bindingType,
    convertAccidentalColorToBw,
    regularBwTail,
    regularColorTail,
    regularBindTail,
    nowMs,
    copies,
    splitPaperTrays,
  );

  const newDeadlineMs = params.newOrderDeadlineAt
    ? Date.parse(params.newOrderDeadlineAt)
    : Number.NaN;
  const markSelfDelayed = (plan: MachineSubJobPlan[]) => {
    if (!Number.isFinite(newDeadlineMs)) return;
    for (const sub of plan) {
      sub.isDelayed = Date.parse(sub.endAt) > newDeadlineMs;
    }
  };
  markSelfDelayed(regularResult.plan);

  const regularSelfDelay =
    Number.isFinite(newDeadlineMs) && regularResult.finishMs > newDeadlineMs
      ? Math.max(1, Math.ceil((regularResult.finishMs - newDeadlineMs) / MS_PER_MIN))
      : 0;

  if (!isRush) {
    return {
      simulation: {
        regularPlan: regularResult.plan,
        impactedOrders: [],
        hasConflict: false,
        estimatedFinishRegular: toIso(regularResult.finishMs),
        ...(regularSelfDelay > 0 ? { regularSelfDelayMinutes: regularSelfDelay } : {}),
      },
      replannedExistingJobs: [],
      impactedOrderIds: new Set(),
      newOrderDelayMinutes: regularSelfDelay,
    };
  }

  // Rush schedule inserts new order right after any currently running job.
  let rushBwTail = getTail(inProgressJobs, "BW_PRINTER", nowMs);
  let rushColorTail = getTail(inProgressJobs, "COLOR_PRINTER", nowMs);
  let rushBindTail = getTail(inProgressJobs, "BINDING_STATION", nowMs);

  const rushNew = buildNewOrderSubJobs(
    inspection,
    bindingType,
    convertAccidentalColorToBw,
    rushBwTail,
    rushColorTail,
    rushBindTail,
    nowMs,
    copies,
    splitPaperTrays,
  );
  markSelfDelayed(rushNew.plan);

  for (const sub of rushNew.plan) {
    const endMs = Date.parse(sub.endAt);
    if (sub.machineType === "BW_PRINTER") rushBwTail = Math.max(rushBwTail, endMs);
    if (sub.machineType === "COLOR_PRINTER") rushColorTail = Math.max(rushColorTail, endMs);
    if (sub.machineType === "BINDING_STATION") rushBindTail = Math.max(rushBindTail, endMs);
  }

  const jobsByOrder = new Map<string, MachineJobRecord[]>();
  const orderOldBounds = new Map<string, { firstStartMs: number; lastEndMs: number }>();

  // H-4 / SEC-M4: Guard non-finite timestamps so sort comparator stays strictly transitive.
  for (const job of activeJobs) {
    const rawStartMs = Date.parse(job.startAt);
    const rawEndMs = Date.parse(job.endAt);
    const safeStartMs = Number.isFinite(rawStartMs) ? rawStartMs : Number.POSITIVE_INFINITY;
    const safeEndMs = Number.isFinite(rawEndMs) ? rawEndMs : 0;
    const prev = orderOldBounds.get(job.orderId);
    if (!prev) {
      orderOldBounds.set(job.orderId, { firstStartMs: safeStartMs, lastEndMs: safeEndMs });
    } else {
      prev.firstStartMs = Math.min(prev.firstStartMs, safeStartMs);
      prev.lastEndMs = Math.max(prev.lastEndMs, safeEndMs);
    }
  }

  for (const job of queuedJobs) {
    const list = jobsByOrder.get(job.orderId) ?? [];
    list.push(job);
    jobsByOrder.set(job.orderId, list);
  }

  // H-2: Pure transitive total order (isRush DESC, firstStartMs ASC, createdAt ASC, orderId ASC).
  const queuedOrderIds = Array.from(jobsByOrder.keys()).sort((a, b) => {
    const metaA = orderMap.get(a);
    const metaB = orderMap.get(b);
    const rushDiff = (metaB?.isRush ? 1 : 0) - (metaA?.isRush ? 1 : 0);
    if (rushDiff !== 0) return rushDiff;

    const startA = orderOldBounds.get(a)?.firstStartMs ?? Number.POSITIVE_INFINITY;
    const startB = orderOldBounds.get(b)?.firstStartMs ?? Number.POSITIVE_INFINITY;
    if (startA !== startB) {
      return startA - startB;
    }

    const parsedCreatedA = metaA?.createdAt ? Date.parse(metaA.createdAt) : Number.NaN;
    const parsedCreatedB = metaB?.createdAt ? Date.parse(metaB.createdAt) : Number.NaN;
    const createdA = Number.isFinite(parsedCreatedA) ? parsedCreatedA : Number.POSITIVE_INFINITY;
    const createdB = Number.isFinite(parsedCreatedB) ? parsedCreatedB : Number.POSITIVE_INFINITY;
    if (createdA !== createdB) {
      return createdA - createdB;
    }

    return a.localeCompare(b);
  });

  const replannedExistingJobs: ReplannedMachineJob[] = [];
  const impactedOrders: DelayedOrderImpact[] = [];
  const impactedOrderIds = new Set<string>();

  // Seed own printer completion times from IN_PROGRESS jobs so binding never overtakes running prints.
  const inProgressBwEnd = new Map<string, number>();
  const inProgressColorEnd = new Map<string, number>();
  for (const job of inProgressJobs) {
    const endMs = Date.parse(job.endAt);
    if (!Number.isFinite(endMs)) continue;
    if (job.machineType === "BW_PRINTER") {
      inProgressBwEnd.set(
        job.orderId,
        Math.max(inProgressBwEnd.get(job.orderId) ?? 0, endMs),
      );
    } else if (job.machineType === "COLOR_PRINTER") {
      inProgressColorEnd.set(
        job.orderId,
        Math.max(inProgressColorEnd.get(job.orderId) ?? 0, endMs),
      );
    }
  }

  for (const orderId of queuedOrderIds) {
    const orderJobs = (jobsByOrder.get(orderId) ?? []).sort((a, b) => {
      const sa = Date.parse(a.startAt);
      const sb = Date.parse(b.startAt);
      return (Number.isFinite(sa) ? sa : 0) - (Number.isFinite(sb) ? sb : 0);
    });
    const bwJobs = orderJobs.filter((j) => j.machineType === "BW_PRINTER");
    const colorJobs = orderJobs.filter((j) => j.machineType === "COLOR_PRINTER");
    const bindJobs = orderJobs.filter((j) => j.machineType === "BINDING_STATION");

    const updatesForOrder: ReplannedMachineJob[] = [];
    let ownBwEndMs = inProgressBwEnd.get(orderId) ?? 0;
    let ownColorEndMs = inProgressColorEnd.get(orderId) ?? 0;
    let newOrderEndMs = Math.max(ownBwEndMs, ownColorEndMs);

    for (const bwJob of bwJobs) {
      const startMs = rushBwTail;
      const endMs = addMinutes(startMs, bwJob.estimatedMinutes);
      rushBwTail = endMs;
      ownBwEndMs = Math.max(ownBwEndMs, endMs);
      newOrderEndMs = Math.max(newOrderEndMs, endMs);
      updatesForOrder.push({
        id: bwJob.id,
        orderId,
        machineType: "BW_PRINTER",
        startAt: toIso(startMs),
        endAt: toIso(endMs),
        isDelayed: false,
      });
    }

    for (const colorJob of colorJobs) {
      const startMs = rushColorTail;
      const endMs = addMinutes(startMs, colorJob.estimatedMinutes);
      rushColorTail = endMs;
      ownColorEndMs = Math.max(ownColorEndMs, endMs);
      newOrderEndMs = Math.max(newOrderEndMs, endMs);
      updatesForOrder.push({
        id: colorJob.id,
        orderId,
        machineType: "COLOR_PRINTER",
        startAt: toIso(startMs),
        endAt: toIso(endMs),
        isDelayed: false,
      });
    }

    for (const bindJob of bindJobs) {
      const startMs = Math.max(ownBwEndMs, ownColorEndMs, rushBindTail);
      const endMs = addMinutes(startMs, bindJob.estimatedMinutes);
      rushBindTail = endMs;
      newOrderEndMs = Math.max(newOrderEndMs, endMs);
      updatesForOrder.push({
        id: bindJob.id,
        orderId,
        machineType: "BINDING_STATION",
        startAt: toIso(startMs),
        endAt: toIso(endMs),
        isDelayed: false,
      });
    }

    const orderMeta = orderMap.get(orderId);
    const oldEndMs = orderOldBounds.get(orderId)?.lastEndMs ?? newOrderEndMs;
    if (orderMeta) {
      const deadlineMs = Date.parse(orderMeta.deadlineAt);
      const stillLate = Number.isFinite(deadlineMs) && newOrderEndMs > deadlineMs;
      // SEC-M4: Compute isDelayed per individual sub-job instead of flagging timely BW/Color jobs late.
      for (const u of updatesForOrder) {
        u.isDelayed = Number.isFinite(deadlineMs) && Date.parse(u.endAt) > deadlineMs;
      }
      if (stillLate && newOrderEndMs > oldEndMs) {
        const delayMinutes = Math.max(
          1,
          Math.ceil((newOrderEndMs - deadlineMs) / MS_PER_MIN),
        );
        impactedOrderIds.add(orderId);
        impactedOrders.push({
          orderId,
          orderCode: orderMeta.orderCode,
          customerName: orderMeta.customerName,
          deadlineAt: orderMeta.deadlineAt,
          oldEndAt: toIso(oldEndMs),
          newEndAt: toIso(newOrderEndMs),
          delayMinutes,
        });
      }
    }

    replannedExistingJobs.push(...updatesForOrder);
  }

  const rushSelfDelay =
    Number.isFinite(newDeadlineMs) && rushNew.finishMs > newDeadlineMs
      ? Math.max(1, Math.ceil((rushNew.finishMs - newDeadlineMs) / MS_PER_MIN))
      : 0;

  return {
    simulation: {
      regularPlan: regularResult.plan,
      rushPlan: rushNew.plan,
      impactedOrders,
      hasConflict: impactedOrders.length > 0 || rushSelfDelay > 0,
      estimatedFinishRegular: toIso(regularResult.finishMs),
      estimatedFinishRush: toIso(rushNew.finishMs),
      ...(regularSelfDelay > 0 ? { regularSelfDelayMinutes: regularSelfDelay } : {}),
    },
    replannedExistingJobs,
    impactedOrderIds,
    newOrderDelayMinutes: rushSelfDelay,
  };
}

export function simulateMachineSchedule(
  params: SimulateScheduleParams,
): ScheduleSimulation {
  return computeScheduleWithReplan(params).simulation;
}

export function mapOrdersToQueuedMeta(orders: OrderRecord[]): ExistingQueuedOrder[] {
  return orders
    .filter((o) => o.status === "APPROVED")
    .map((o) => ({
      id: o.id,
      orderCode: o.orderCode,
      customerName: o.customerName,
      deadlineAt: o.deadlineAt,
      status: o.status,
      isRush: o.isRush,
      createdAt: o.createdAt,
    }));
}
