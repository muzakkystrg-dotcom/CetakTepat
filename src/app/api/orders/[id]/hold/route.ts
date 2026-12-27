import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { holdOrder, QueueConflictError } from "@/lib/agent/runner";
import { AgentHttpError } from "@/lib/agent/tools";
import { parseJsonBody } from "@/lib/http";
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
        .nullable()
        .optional(),
      overrideReason: z.string().max(500).optional(),
    })
    .optional(),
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
    const rawText = await req.text();
    const requestToParse = rawText.trim()
      ? new Request(req.url, { method: req.method, headers: req.headers, body: rawText })
      : new Request(req.url, { method: req.method, headers: req.headers, body: "{}" });

    const parsed = await parseJsonBody(
      requestToParse,
      holdSchema,
      "Data penahanan order tidak valid.",
    );
    if (!parsed.ok) {
      return applyCookie(parsed.response);
    }

    const result = await holdOrder(
      id,
      parsed.data.reason,
      parsed.data.decisions,
      workspaceId,
      { expectedQueueVersion: parsed.data.expectedQueueVersion ?? undefined },
    );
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
    console.error("POST /api/orders/[id]/hold failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal menahan order." },
        { status: 500 },
      ),
    );
  }
}
