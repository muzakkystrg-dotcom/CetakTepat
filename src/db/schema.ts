import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const orders = sqliteTable(
  "orders",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default("default"),
    orderCode: text("order_code").notNull(),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone").notNull(),
    fileName: text("file_name").notNull(),
    pageCount: integer("page_count").notNull(),
    bindingType: text("binding_type").notNull(),
    coverColor: text("cover_color").notNull(),
    copies: integer("copies").notNull().default(1),
    printMode: text("print_mode").notNull().default("SINGLE_SIDED"),
    paymentStatus: text("payment_status").notNull().default("UNPAID"),
    isRush: integer("is_rush", { mode: "boolean" }).notNull().default(false),
    deadlineAt: text("deadline_at").notNull(),
    customerNote: text("customer_note").notNull().default(""),
    status: text("status").notNull(),
    quoteStandard: integer("quote_standard").notNull().default(0),
    quoteFinal: integer("quote_final").notNull().default(0),
    savingsAmount: integer("savings_amount").notNull().default(0),
    riskSummaryJson: text("risk_summary_json").notNull().default("[]"),
    hitlDecisionsJson: text("hitl_decisions_json"),
    auditQueueVersion: text("audit_queue_version"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("orders_ws_code_idx").on(table.workspaceId, table.orderCode),
    index("orders_ws_idx").on(table.workspaceId),
  ],
);

export const orderPages = sqliteTable(
  "order_pages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    workspaceId: text("workspace_id").notNull().default("default"),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    pageNumber: integer("page_number").notNull(),
    paperSize: text("paper_size").notNull(),
    widthMm: real("width_mm").notNull(),
    heightMm: real("height_mm").notNull(),
    colorType: text("color_type").notNull(),
    colorRatio: real("color_ratio").notNull(),
    leftMarginMm: real("left_margin_mm").notNull(),
    marginRisk: integer("margin_risk", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [index("order_pages_ws_idx").on(table.workspaceId)],
);

export const machineJobs = sqliteTable(
  "machine_jobs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default("default"),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    machineType: text("machine_type").notNull(),
    pageRanges: text("page_ranges").notNull(),
    paperSize: text("paper_size").notNull(),
    estimatedMinutes: integer("estimated_minutes").notNull(),
    startAt: text("start_at").notNull(),
    endAt: text("end_at").notNull(),
    status: text("status").notNull(),
    isDelayed: integer("is_delayed", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [index("machine_jobs_ws_idx").on(table.workspaceId)],
);

export const inventoryItems = sqliteTable(
  "inventory_items",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default("default"),
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    category: text("category").notNull(),
    stockQty: integer("stock_qty").notNull(),
    unit: text("unit").notNull(),
    lowStockThreshold: integer("low_stock_threshold").notNull(),
  },
  (table) => [
    uniqueIndex("inventory_items_ws_sku_idx").on(table.workspaceId, table.sku),
    index("inventory_items_ws_idx").on(table.workspaceId),
  ],
);

export const pricingRules = sqliteTable(
  "pricing_rules",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default("default"),
    ruleKey: text("rule_key").notNull(),
    label: text("label").notNull(),
    unitPrice: integer("unit_price").notNull(),
  },
  (table) => [
    uniqueIndex("pricing_rules_ws_key_idx").on(table.workspaceId, table.ruleKey),
    index("pricing_rules_ws_idx").on(table.workspaceId),
  ],
);

export const agentTraces = sqliteTable(
  "agent_traces",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default("default"),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    stepIndex: integer("step_index").notNull(),
    phase: text("phase").notNull(),
    toolName: text("tool_name").notNull(),
    summary: text("summary").notNull(),
    payloadJson: text("payload_json").notNull().default("{}"),
    durationMs: integer("duration_ms").notNull().default(0),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("agent_traces_ws_idx").on(table.workspaceId)],
);

export const waNotifications = sqliteTable(
  "wa_notifications",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default("default"),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    recipientName: text("recipient_name").notNull(),
    recipientPhone: text("recipient_phone").notNull(),
    messageBody: text("message_body").notNull(),
    webhookStatus: text("webhook_status").notNull(),
    sentAt: text("sent_at").notNull(),
  },
  (table) => [index("wa_notifications_ws_idx").on(table.workspaceId)],
);

export const orderDecisions = sqliteTable(
  "order_decisions",
  {
    orderId: text("order_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    decision: text("decision").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("order_decisions_ws_idx").on(table.workspaceId)],
);

export const workspaceRevisions = sqliteTable(
  "workspace_revisions",
  {
    workspaceId: text("workspace_id").notNull(),
    revision: integer("revision").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.revision] })],
);
