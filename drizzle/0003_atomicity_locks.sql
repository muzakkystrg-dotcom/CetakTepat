CREATE TABLE IF NOT EXISTS order_decisions (
  order_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  decision TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_revisions (
  workspace_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(workspace_id, revision)
);

CREATE INDEX IF NOT EXISTS order_decisions_ws_idx ON order_decisions(workspace_id);

CREATE TRIGGER IF NOT EXISTS trg_inventory_non_negative
BEFORE UPDATE ON inventory_items
WHEN NEW.stock_qty < 0
BEGIN
  SELECT RAISE(ABORT, 'INSUFFICIENT_STOCK');
END;
