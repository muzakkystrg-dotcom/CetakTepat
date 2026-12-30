export type PaperSize = "A4" | "F4" | "LETTER" | "OTHER";
export type ColorType = "BW" | "ACCIDENTAL_COLOR" | "FULL_COLOR";
export type BindingType =
  | "NONE"
  | "STEPLES"
  | "LAKBAN"
  | "SPIRAL"
  | "SOFT_COVER"
  | "HARD_COVER";
export type PrintMode = "SINGLE_SIDED" | "DUPLEX";
export type PaymentStatus = "UNPAID" | "DP" | "PAID";
export type CoverColor = "NONE" | "BIRU" | "MERAH" | "HIJAU" | "KUNING";
export type MachineType = "BW_PRINTER" | "COLOR_PRINTER" | "BINDING_STATION";
export type OrderStatus =
  | "UPLOADED"
  | "AUDITING"
  | "AWAITING_APPROVAL"
  | "APPROVED"
  | "HELD"
  | "REJECTED";
export type TracePhase =
  | "THOUGHT"
  | "TOOL_CALL"
  | "OBSERVATION"
  | "HITL_PAUSE"
  | "HUMAN_DECISION"
  | "ACTION_EXECUTED";
export type RushDecision =
  | "ACCEPT_AND_PREEMPT"
  | "REJECT_RUSH_TO_REGULAR"
  | "HOLD_AND_WA";
export type RiskSeverity = "CRITICAL" | "WARNING" | "INFO" | "OK";

export interface PageInspection {
  pageNumber: number;
  paperSize: PaperSize;
  widthMm: number;
  heightMm: number;
  colorType: ColorType;
  colorRatio: number;
  leftMarginMm: number;
  marginRisk: boolean;
  thumbnailDataUrl?: string;
}

export interface PdfInspectionResult {
  fileName: string;
  fileSizeBytes: number;
  pageCount: number;
  paperSizes: PaperSize[];
  hasMixedPaperSizes: boolean;
  bwPages: number;
  accidentalColorPages: number;
  fullColorPages: number;
  marginRiskPages: number[];
  pages: PageInspection[];
  inspectionMs: number;
}

export interface RiskItem {
  id: string;
  severity: RiskSeverity;
  code: string;
  title: string;
  detail: string;
  pages?: number[];
}

export interface QuoteLine {
  label: string;
  qty: number;
  unitPrice: number;
  subtotal: number;
}

export interface QuoteBreakdown {
  standardTotal: number;
  ecoTotal: number;
  savingsAmount: number;
  bindingFee: number;
  rushFee: number;
  bwCount: number;
  colorCount: number;
  accidentalColorCount: number;
  lines: QuoteLine[];
}

export interface StockCheckItem {
  sku: string;
  name: string;
  required: number;
  available: number;
  unit: string;
  sufficient: boolean;
  lowStockAfter: boolean;
}

export interface MachineSubJobPlan {
  machineType: MachineType;
  pageRanges: string;
  paperSize: string;
  estimatedMinutes: number;
  startAt: string;
  endAt: string;
  isDelayed: boolean;
  dependsOn?: MachineType[];
}

export interface DelayedOrderImpact {
  orderId: string;
  orderCode: string;
  customerName: string;
  deadlineAt: string;
  oldEndAt: string;
  newEndAt: string;
  delayMinutes: number;
}

export interface ScheduleSimulation {
  regularPlan: MachineSubJobPlan[];
  rushPlan?: MachineSubJobPlan[];
  impactedOrders: DelayedOrderImpact[];
  hasConflict: boolean;
  estimatedFinishRegular: string;
  estimatedFinishRush?: string;
  regularSelfDelayMinutes?: number;
}

export interface HitlDecisions {
  convertAccidentalColorToBw: boolean;
  autoScaleNarrowMargin: boolean;
  splitPaperTrays: boolean;
  rushDecision: RushDecision | null;
  overrideReason?: string;
}

export interface OrderPageRecord {
  id: number;
  orderId: string;
  pageNumber: number;
  paperSize: PaperSize;
  widthMm: number;
  heightMm: number;
  colorType: ColorType;
  colorRatio: number;
  leftMarginMm: number;
  marginRisk: boolean;
}

export interface MachineJobRecord {
  id: string;
  orderId: string;
  orderCode?: string;
  customerName?: string;
  machineType: MachineType;
  pageRanges: string;
  paperSize: string;
  estimatedMinutes: number;
  startAt: string;
  endAt: string;
  status: string;
  isDelayed: boolean;
}

export interface InventoryItemRecord {
  id: string;
  sku: string;
  name: string;
  category: "PAPER" | "COVER";
  stockQty: number;
  unit: string;
  lowStockThreshold: number;
}

export interface PricingRuleRecord {
  id: string;
  ruleKey: string;
  label: string;
  unitPrice: number;
}

export interface AgentTraceRecord {
  id: string;
  orderId: string;
  stepIndex: number;
  phase: TracePhase;
  toolName: string;
  summary: string;
  payloadJson: string;
  durationMs: number;
  createdAt: string;
}

export interface WaNotificationRecord {
  id: string;
  orderId: string;
  orderCode?: string;
  recipientName: string;
  recipientPhone: string;
  messageBody: string;
  webhookStatus: string;
  sentAt: string;
}

export interface OrderRecord {
  id: string;
  orderCode: string;
  customerName: string;
  customerPhone: string;
  fileName: string;
  pageCount: number;
  bindingType: BindingType;
  coverColor: CoverColor;
  copies?: number;
  printMode?: PrintMode;
  paymentStatus?: PaymentStatus;
  isRush: boolean;
  deadlineAt: string;
  customerNote: string;
  status: OrderStatus;
  quoteStandard: number;
  quoteFinal: number;
  savingsAmount: number;
  riskSummaryJson: string;
  hitlDecisionsJson: string | null;
  auditQueueVersion: string | null;
  createdAt: string;
}

export interface OrderWithDetails extends OrderRecord {
  pages: OrderPageRecord[];
  machineJobs: MachineJobRecord[];
  traces: AgentTraceRecord[];
  waNotifications: WaNotificationRecord[];
  risks: RiskItem[];
  hitlDecisions: HitlDecisions | null;
}

export interface DashboardState {
  orders: OrderWithDetails[];
  machineJobs: MachineJobRecord[];
  inventory: InventoryItemRecord[];
  pricingRules: PricingRuleRecord[];
  waNotifications: WaNotificationRecord[];
  engineMode: "gemini" | "deterministic";
  queueVersion: string;
  serverTime: string;
}

export interface QueueConflictPayload {
  error: string;
  code: "QUEUE_VERSION_CONFLICT";
  currentQueueVersion: string;
  expectedQueueVersion: string;
  refreshed: {
    quote: QuoteBreakdown;
    stockChecks: StockCheckItem[];
    risks: RiskItem[];
    schedule: ScheduleSimulation;
    state: DashboardState;
  };
}

export interface DemoScenarioMeta {
  id: string;
  title: string;
  shortTitle: string;
  description: string;
  fileUrl: string;
  fileName: string;
  customerName: string;
  customerPhone: string;
  bindingType: BindingType;
  coverColor: CoverColor;
  isRush: boolean;
  deadlineMinutesFromNow: number;
  customerNote: string;
}

export interface ParsedCustomerNote {
  bindingType: BindingType;
  coverColor: CoverColor;
  isRush: boolean;
  deadlineMinutesFromNow: number;
  preferEcoBw: boolean;
  mentionsMixedPaper: boolean;
  extractedHints: string[];
  unsupportedDirectives?: string[];
  suggestedBindingType?: BindingType;
  suggestedCoverColor?: CoverColor;
  suggestedIsRush?: boolean;
  suggestedCopies?: number;
  suggestedPrintMode?: PrintMode;
}
