import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { holdOrder } from "@/lib/agent/runner";
import { AgentHttpError } from "@/lib/agent/tools";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const holdSchema = z.object({
  reason: z.string().max(500).optional(),
  decisions: z
    .object({
      convertAccidentalColorToBw: z.boolean().optional(),
      autoScaleNarrowMargin: z.boolean().optional(),
      splitPaperTrays: z.boolean().optional(),
      rushDecision: z
        .enum(["ACCEPT_AND_PREEMPT", "REJECT_RUSH_TO_REGULAR", "HOLD_AND_WA"])
        .optional(),
      overrideReason: z.string().max(500).optional(),
    })
    .optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const { id } = await context.params;
    const rawBody = await req.text();
    const body = rawBody ? JSON.parse(rawBody) : {};
    const parsed = holdSchema.safeParse(body);
    if (!parsed.success) {
      return applyCookie(
        NextResponse.json(
          {
            error: "Data penahanan order tidak valid.",
            issues: parsed.error.issues.map((i) => ({
              path: i.path.join("."),
              message: i.message,
            })),
          },
          { status: 400 },
        ),
      );
    }

    const result = await holdOrder(
      id,
      parsed.data.reason,
      parsed.data.decisions,
      workspaceId,
    );
    return applyCookie(NextResponse.json(result));
  } catch (err) {
    if (err instanceof AgentHttpError) {
      return applyCookie(
        NextResponse.json({ error: err.message }, { status: err.status }),
      );
    }
    if (err instanceof SyntaxError) {
      return applyCookie(
        NextResponse.json(
          { error: "Format JSON tidak valid." },
          { status: 400 },
        ),
      );
    }
    console.error("POST /api/orders/[id]/hold failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal menahan order." },
        { status: 500 },
      ),
    );
  }
}
