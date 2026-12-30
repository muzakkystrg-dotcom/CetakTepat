import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ensureSchema, executeAtomicBatch, getDb } from "@/db";
import { getDashboardState } from "@/db/queries";
import { orders } from "@/db/schema";
import { parseJsonBody } from "@/lib/http";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const paymentSchema = z.object({
  paymentStatus: z.enum(["UNPAID", "DP", "PAID"]),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const { id } = await context.params;
    const parsed = await parseJsonBody(
      req,
      paymentSchema,
      "Status pembayaran tidak valid.",
    );
    if (!parsed.ok) {
      return applyCookie(parsed.response);
    }

    await ensureSchema();
    const db = await getDb();
    const [existing] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.id, id), eq(orders.workspaceId, workspaceId)))
      .limit(1);

    if (!existing) {
      return applyCookie(
        NextResponse.json({ error: "Order tidak ditemukan." }, { status: 404 }),
      );
    }

    // Do not bump workspace_revisions: payment tracking is orthogonal to stock/queue locks.
    await executeAtomicBatch([
      {
        sql: `UPDATE orders SET payment_status = ? WHERE id = ? AND workspace_id = ?`,
        params: [parsed.data.paymentStatus, id, workspaceId],
      },
    ]);

    const state = await getDashboardState(workspaceId);
    const order = state.orders.find((o) => o.id === id);
    return applyCookie(NextResponse.json({ order, state }));
  } catch (err) {
    console.error("PATCH /api/orders/[id]/payment failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal memperbarui status pembayaran." },
        { status: 500 },
      ),
    );
  }
}
