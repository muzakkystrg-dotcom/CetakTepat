import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ensureWorkspaceSeeded } from "@/db/queries";
import { runAuditAgent } from "@/lib/agent/runner";
import { AgentHttpError } from "@/lib/agent/tools";
import { parseJsonBody } from "@/lib/http";
import { pdfInspectionSchema } from "@/lib/pdf/inspector";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const auditSchema = z.object({
  inspection: pdfInspectionSchema,
  customerName: z.string().trim().min(1, "Nama pelanggan wajib diisi.").max(120),
  customerPhone: z.string().trim().min(1, "Nomor WA wajib diisi.").max(40),
  bindingType: z.enum([
    "NONE",
    "STEPLES",
    "LAKBAN",
    "SPIRAL",
    "SOFT_COVER",
    "HARD_COVER",
  ]),
  coverColor: z.enum(["NONE", "BIRU", "MERAH", "HIJAU", "KUNING"]),
  copies: z.number().finite().int().min(1).max(100).default(1),
  printMode: z.enum(["SINGLE_SIDED", "DUPLEX"]).default("SINGLE_SIDED"),
  isRush: z.boolean(),
  deadlineMinutesFromNow: z.number().finite().int().min(5).max(10080).optional(),
  deadlineAt: z.string().datetime({ offset: true }).optional(),
  customerNote: z.string().max(1000).optional(),
  scenarioId: z.string().max(100).optional(),
});

export async function POST(req: NextRequest) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const parsed = await parseJsonBody(req, auditSchema, "Data audit tidak valid.");
    if (!parsed.ok) {
      return applyCookie(parsed.response);
    }

    if (
      parsed.data.deadlineAt &&
      Date.parse(parsed.data.deadlineAt) < Date.now() - 5 * 60_000
    ) {
      return applyCookie(
        NextResponse.json(
          { error: "Target waktu ambil tidak boleh di masa lampau." },
          { status: 400 },
        ),
      );
    }

    await ensureWorkspaceSeeded(workspaceId);
    const result = await runAuditAgent(parsed.data, workspaceId);
    return applyCookie(NextResponse.json(result));
  } catch (err) {
    if (err instanceof AgentHttpError) {
      return applyCookie(
        NextResponse.json(
          { error: err.message, ...(err.code ? { code: err.code } : {}) },
          { status: err.status },
        ),
      );
    }
    console.error("POST /api/agent/audit failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal menjalankan audit agen." },
        { status: 500 },
      ),
    );
  }
}
