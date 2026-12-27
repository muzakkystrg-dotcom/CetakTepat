import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ensureSchema, getDb } from "@/db";
import { orders } from "@/db/schema";
import { approveOrder, holdOrder, QueueConflictError } from "@/lib/agent/runner";
import { AgentHttpError } from "@/lib/agent/tools";
import { parseJsonBody } from "@/lib/http";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const approveSchema = z.object({
  decisions: z.object({
    convertAccidentalColorToBw: z.boolean(),
    autoScaleNarrowMargin: z.boolean(),
    splitPaperTrays: z.boolean(),
    rushDecision: z
      .enum(["ACCEPT_AND_PREEMPT", "REJECT_RUSH_TO_REGULAR", "HOLD_AND_WA"])
      .nullable(),
    overrideReason: z.string().max(500).optional(),
  }),
  expectedQueueVersion: z
    .string()
    .min(1)
    .nullish()
    .transform((v) => v ?? undefined),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const { id } = await context.params;
    const parsed = await parseJsonBody(
      req,
      approveSchema,
      "Keputusan approval tidak valid.",
    );
    if (!parsed.ok) {
      return applyCookie(parsed.response);
    }

    const { decisions } = parsed.data;
    const expectedQueueVersion = parsed.data.expectedQueueVersion ?? undefined;
    if (decisions.rushDecision === "HOLD_AND_WA") {
      await ensureSchema();
      const db = await getDb();
      const [orderRow] = await db
        .select({ id: orders.id, isRush: orders.isRush })
        .from(orders)
        .where(and(eq(orders.id, id), eq(orders.workspaceId, workspaceId)))
        .limit(1);

      if (!orderRow) {
        return applyCookie(
          NextResponse.json({ error: "Order tidak ditemukan." }, { status: 404 }),
        );
      }
      if (!orderRow.isRush) {
        return applyCookie(
          NextResponse.json(
            { error: "Gunakan endpoint tahan order (/hold) untuk order non-kilat." },
            { status: 400 },
          ),
        );
      }

      const held = await holdOrder(id, decisions.overrideReason, decisions, workspaceId, {
        expectedQueueVersion,
      });
      return applyCookie(
        NextResponse.json({
          order: held.order,
          waNotification: held.waNotification,
          state: held.state,
        }),
      );
    }

    const result = await approveOrder(id, decisions, {
      workspaceId,
      expectedQueueVersion,
    });
    return applyCookie(NextResponse.json(result));
  } catch (err) {
    if (err instanceof QueueConflictError) {
      return applyCookie(NextResponse.json(err.payload, { status: 409 }));
    }
    if (err instanceof AgentHttpError) {
      return applyCookie(
        NextResponse.json(
          { error: err.message, ...(err.code ? { code: err.code } : {}) },
          { status: err.status },
        ),
      );
    }
    console.error("POST /api/orders/[id]/approve failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal menyetujui order." },
        { status: 500 },
      ),
    );
  }
}
