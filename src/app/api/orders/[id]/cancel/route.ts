import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { ensureSchema, executeAtomicBatch, getDb } from "@/db";
import { getCurrentRevision, getDashboardState } from "@/db/queries";
import { agentTraces, orders } from "@/db/schema";
import { isSqlConstraintError } from "@/lib/agent/tools";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const { id } = await context.params;
    await ensureSchema();
    const db = await getDb();
    const [orderRow] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, id), eq(orders.workspaceId, workspaceId)))
      .limit(1);

    if (!orderRow) {
      return applyCookie(
        NextResponse.json({ error: "Order tidak ditemukan." }, { status: 404 }),
      );
    }

    if (orderRow.status === "APPROVED") {
      return applyCookie(
        NextResponse.json(
          { error: `Order ${orderRow.orderCode} sudah disetujui dan tidak dapat dibatalkan.` },
          { status: 409 },
        ),
      );
    }

    if (orderRow.status !== "HELD" && orderRow.status !== "AWAITING_APPROVAL") {
      return applyCookie(
        NextResponse.json(
          { error: `Order ${orderRow.orderCode} tidak dapat dibatalkan (status: ${orderRow.status}).` },
          { status: 409 },
        ),
      );
    }

    const traceRows = await db
      .select({ stepIndex: agentTraces.stepIndex })
      .from(agentTraces)
      .where(and(eq(agentTraces.orderId, id), eq(agentTraces.workspaceId, workspaceId)));
    const maxStep = traceRows.reduce((acc, t) => Math.max(acc, t.stepIndex), 0);
    const nowIso = new Date().toISOString();

    let cancelled = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const currentRev = await getCurrentRevision(workspaceId);
      const statements = [
        // Preserve immutable order_decisions PK when order was already HELD.
        ...(orderRow.status === "AWAITING_APPROVAL"
          ? [
              {
                sql: `INSERT INTO order_decisions (order_id, workspace_id, decision, created_at) VALUES (?, ?, 'CANCEL', ?)`,
                params: [id, workspaceId, nowIso],
              },
            ]
          : []),
        {
          sql: `INSERT INTO workspace_revisions (workspace_id, revision, updated_at) VALUES (?, ?, ?)`,
          params: [workspaceId, currentRev + 1, nowIso],
        },
        {
          sql: `UPDATE orders SET status = 'REJECTED' WHERE id = ? AND workspace_id = ? AND status IN ('HELD', 'AWAITING_APPROVAL')`,
          params: [id, workspaceId],
        },
        {
          sql: `INSERT INTO agent_traces (id, workspace_id, order_id, step_index, phase, tool_name, summary, payload_json, duration_ms, created_at) VALUES (?, ?, ?, ?, 'HUMAN_DECISION', 'cancel_order', ?, ?, 0, ?)`,
          params: [
            `tr-${randomUUID().slice(0, 8)}`,
            workspaceId,
            id,
            maxStep + 1,
            `Order ${orderRow.orderCode} dibatalkan oleh operator.`,
            JSON.stringify({ status: "REJECTED", previousStatus: orderRow.status }),
            nowIso,
          ],
        },
      ];

      try {
        const res = await executeAtomicBatch(statements);
        const updateIdx = orderRow.status === "AWAITING_APPROVAL" ? 2 : 1;
        if ((res[updateIdx]?.rowsAffected ?? 0) === 0) {
          return applyCookie(
            NextResponse.json(
              { error: "Status order berubah secara bersamaan. Muat ulang halaman." },
              { status: 409 },
            ),
          );
        }
        cancelled = true;
        break;
      } catch (err) {
        if (isSqlConstraintError(err, "order_decisions")) {
          return applyCookie(
            NextResponse.json(
              { error: "Order ini sudah diproses oleh keputusan operator sebelumnya." },
              { status: 409 },
            ),
          );
        }
        if (isSqlConstraintError(err, "workspace_revisions")) {
          continue;
        }
        throw err;
      }
    }

    if (!cancelled) {
      return applyCookie(
        NextResponse.json(
          { error: "Antrean sedang diperbarui secara bersamaan. Coba lagi." },
          { status: 409 },
        ),
      );
    }

    const state = await getDashboardState(workspaceId);
    const order = state.orders.find((o) => o.id === id);
    return applyCookie(NextResponse.json({ order, state }));
  } catch (err) {
    console.error("POST /api/orders/[id]/cancel failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal membatalkan order." },
        { status: 500 },
      ),
    );
  }
}
