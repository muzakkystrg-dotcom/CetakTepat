import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { approveOrder, holdOrder, QueueConflictError } from "@/lib/agent/runner";
import { AgentHttpError } from "@/lib/agent/tools";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const approveSchema = z.object({
  decisions: z.object({
    convertAccidentalColorToBw: z.boolean(),
    autoScaleNarrowMargin: z.boolean(),
    splitPaperTrays: z.boolean(),
    rushDecision: z.enum([
      "ACCEPT_AND_PREEMPT",
      "REJECT_RUSH_TO_REGULAR",
      "HOLD_AND_WA",
    ]),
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
    const body = await req.json();
    const parsed = approveSchema.safeParse(body);
    if (!parsed.success) {
      return applyCookie(
        NextResponse.json(
          {
            error: "Keputusan approval tidak valid.",
            issues: parsed.error.issues.map((i) => ({
              path: i.path.join("."),
              message: i.message,
            })),
          },
          { status: 400 },
        ),
      );
    }

    const { decisions, expectedQueueVersion } = parsed.data;
    if (decisions.rushDecision === "HOLD_AND_WA") {
      const held = await holdOrder(id, decisions.overrideReason, decisions, workspaceId);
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
        NextResponse.json({ error: err.message }, { status: err.status }),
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
