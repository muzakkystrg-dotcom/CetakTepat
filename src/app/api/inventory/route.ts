import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { executeAtomicBatch, getDb } from "@/db";
import {
  ensureWorkspaceSeeded,
  getCurrentRevision,
  getDashboardState,
} from "@/db/queries";
import { inventoryItems } from "@/db/schema";
import { isSqlConstraintError } from "@/lib/agent/tools";
import { parseJsonBody } from "@/lib/http";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const inventoryPatchSchema = z
  .object({
    id: z.string().min(1).optional(),
    sku: z.string().min(1).optional(),
    deltaQty: z.number().finite().int().min(-100_000).max(100_000).optional(),
    stockQty: z
      .number()
      .finite()
      .int()
      .min(0, "Stok tidak boleh negatif.")
      .max(1_000_000, "Stok melebihi batas maksimum.")
      .optional(),
    lowStockThreshold: z
      .number()
      .finite()
      .int()
      .min(0, "Batas minimum tidak boleh negatif.")
      .max(100_000, "Batas minimum melebihi batas maksimum.")
      .optional(),
  })
  .refine((data) => Boolean(data.id || data.sku), {
    message: "Sertakan id atau sku barang.",
  })
  .refine(
    (data) =>
      data.deltaQty !== undefined ||
      data.stockQty !== undefined ||
      data.lowStockThreshold !== undefined,
    {
      message: "Sertakan deltaQty, stockQty, atau lowStockThreshold.",
    },
  );

export async function GET(req: NextRequest) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const state = await getDashboardState(workspaceId);
    return applyCookie(NextResponse.json({ inventory: state.inventory }));
  } catch (err) {
    console.error("GET /api/inventory failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal memuat data stok bahan." },
        { status: 500 },
      ),
    );
  }
}

export async function PATCH(req: NextRequest) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const parsed = await parseJsonBody(
      req,
      inventoryPatchSchema,
      "Data pembaruan stok tidak valid.",
    );
    if (!parsed.ok) {
      return applyCookie(parsed.response);
    }

    await ensureWorkspaceSeeded(workspaceId);
    const db = await getDb();
    const { id, sku, deltaQty, stockQty, lowStockThreshold } = parsed.data;
    const whereClause = and(
      eq(inventoryItems.workspaceId, workspaceId),
      id ? eq(inventoryItems.id, id) : eq(inventoryItems.sku, sku!),
    );
    const [existing] = await db
      .select()
      .from(inventoryItems)
      .where(whereClause)
      .limit(1);

    if (!existing) {
      return applyCookie(
        NextResponse.json(
          { error: "Item inventori tidak ditemukan." },
          { status: 404 },
        ),
      );
    }

    const nowIso = new Date().toISOString();
    let updated = false;

    for (let attempt = 0; attempt < 3; attempt++) {
      const rev = await getCurrentRevision(workspaceId);
      const nextRev = rev + 1;

      const setClauses: string[] = [];
      const setParams: Array<string | number | null> = [];
      if (stockQty !== undefined) {
        setClauses.push("stock_qty = ?");
        setParams.push(stockQty);
      } else if (deltaQty !== undefined) {
        // Rely on trg_inventory_non_negative to abort and roll back the entire batch on negative stock.
        setClauses.push("stock_qty = stock_qty + ?");
        setParams.push(deltaQty);
      }
      if (lowStockThreshold !== undefined) {
        setClauses.push("low_stock_threshold = ?");
        setParams.push(lowStockThreshold);
      }
      const updateStmt = {
        sql: `UPDATE inventory_items SET ${setClauses.join(", ")} WHERE id = ? AND workspace_id = ?`,
        params: [...setParams, existing.id, workspaceId],
      };

      try {
        const results = await executeAtomicBatch([
          updateStmt,
          {
            // Bump revision only if the immediately preceding UPDATE actually modified a row.
            sql: `INSERT INTO workspace_revisions (workspace_id, revision, updated_at) SELECT ?, ?, ? WHERE changes() > 0`,
            params: [workspaceId, nextRev, nowIso],
          },
        ]);
        if ((results[0]?.rowsAffected ?? 0) === 0) {
          return applyCookie(
            NextResponse.json(
              { error: "Item inventori tidak ditemukan." },
              { status: 404 },
            ),
          );
        }
        updated = true;
        break;
      } catch (err) {
        if (isSqlConstraintError(err, "workspace_revisions")) {
          continue;
        }
        if (isSqlConstraintError(err, "INSUFFICIENT_STOCK")) {
          return applyCookie(
            NextResponse.json(
              { error: "Stok tidak mencukupi untuk pengurangan tersebut." },
              { status: 409 },
            ),
          );
        }
        throw err;
      }
    }

    if (!updated) {
      return applyCookie(
        NextResponse.json(
          { error: "Stok sedang diperbarui secara bersamaan. Coba lagi." },
          { status: 409 },
        ),
      );
    }

    const state = await getDashboardState(workspaceId);
    const item = state.inventory.find((i) => i.id === existing.id);
    return applyCookie(NextResponse.json({ item, state }));
  } catch (err) {
    console.error("PATCH /api/inventory failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal memperbarui stok bahan." },
        { status: 500 },
      ),
    );
  }
}
