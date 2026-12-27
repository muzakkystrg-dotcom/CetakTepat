-- Upgrade legacy single-tenant schema to workspace-isolated schema.
DROP TABLE IF EXISTS wa_notifications;
DROP TABLE IF EXISTS agent_traces;
DROP TABLE IF EXISTS machine_jobs;
DROP TABLE IF EXISTS order_pages;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS inventory_items;
DROP TABLE IF EXISTS pricing_rules;

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  order_code TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  file_name TEXT NOT NULL,
  page_count INTEGER NOT NULL,
  binding_type TEXT NOT NULL,
  cover_color TEXT NOT NULL,
  is_rush INTEGER NOT NULL DEFAULT 0,
  deadline_at TEXT NOT NULL,
  customer_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  quote_standard INTEGER NOT NULL DEFAULT 0,
  quote_final INTEGER NOT NULL DEFAULT 0,
  savings_amount INTEGER NOT NULL DEFAULT 0,
  risk_summary_json TEXT NOT NULL DEFAULT '[]',
  hitl_decisions_json TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(workspace_id, order_code)
);

CREATE TABLE order_pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL,
  paper_size TEXT NOT NULL,
  width_mm REAL NOT NULL,
  height_mm REAL NOT NULL,
  color_type TEXT NOT NULL,
  color_ratio REAL NOT NULL,
  left_margin_mm REAL NOT NULL,
  margin_risk INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE machine_jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  machine_type TEXT NOT NULL,
  page_ranges TEXT NOT NULL,
  paper_size TEXT NOT NULL,
  estimated_minutes INTEGER NOT NULL,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  status TEXT NOT NULL,
  is_delayed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE inventory_items (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  stock_qty INTEGER NOT NULL,
  unit TEXT NOT NULL,
  low_stock_threshold INTEGER NOT NULL,
  UNIQUE(workspace_id, sku)
);

CREATE TABLE pricing_rules (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  rule_key TEXT NOT NULL,
  label TEXT NOT NULL,
  unit_price INTEGER NOT NULL,
  UNIQUE(workspace_id, rule_key)
);

CREATE TABLE agent_traces (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL,
  phase TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE wa_notifications (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  recipient_name TEXT NOT NULL,
  recipient_phone TEXT NOT NULL,
  message_body TEXT NOT NULL,
  webhook_status TEXT NOT NULL,
  sent_at TEXT NOT NULL
);

CREATE INDEX orders_ws_idx ON orders(workspace_id);
CREATE INDEX order_pages_ws_idx ON order_pages(workspace_id);
CREATE INDEX machine_jobs_ws_idx ON machine_jobs(workspace_id);
CREATE INDEX inventory_items_ws_idx ON inventory_items(workspace_id);
CREATE INDEX pricing_rules_ws_idx ON pricing_rules(workspace_id);
CREATE INDEX agent_traces_ws_idx ON agent_traces(workspace_id);
CREATE INDEX wa_notifications_ws_idx ON wa_notifications(workspace_id);
