import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runAuditAgent } from "@/lib/agent/runner";
import { AgentHttpError } from "@/lib/agent/tools";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const pageSchema = z.object({
  pageNumber: z.number().int().positive(),
  paperSize: z.enum(["A4", "F4", "LETTER", "OTHER"]),
  widthMm: z.number().nonnegative(),
  heightMm: z.number().nonnegative(),
  colorType: z.enum(["BW", "ACCIDENTAL_COLOR", "FULL_COLOR"]),
  colorRatio: z.number().min(0).max(1),
  leftMarginMm: z.number(),
  marginRisk: z.boolean(),
  thumbnailDataUrl: z.string().optional(),
});

const auditSchema = z.object({
  inspection: z.object({
    fileName: z.string().min(1),
    fileSizeBytes: z.number().nonnegative(),
    pageCount: z.number().int().positive(),
    paperSizes: z.array(z.enum(["A4", "F4", "LETTER", "OTHER"])),
    hasMixedPaperSizes: z.boolean(),
    bwPages: z.number().int().nonnegative(),
    accidentalColorPages: z.number().int().nonnegative(),
    fullColorPages: z.number().int().nonnegative(),
    marginRiskPages: z.array(z.number().int().positive()),
    pages: z.array(pageSchema),
    inspectionMs: z.number().nonnegative().default(0),
  }),
  customerName: z.string().trim().min(1, "Nama pelanggan wajib diisi."),
  customerPhone: z.string().trim().min(1, "Nomor WA wajib diisi."),
  bindingType: z.enum(["NONE", "LAKBAN", "SOFT_COVER", "HARD_COVER"]),
  coverColor: z.enum(["NONE", "BIRU", "MERAH", "HIJAU", "KUNING"]),
  isRush: z.boolean(),
  deadlineMinutesFromNow: z.number().int().min(5).max(1440).optional(),
  deadlineAt: z.string().datetime().optional(),
  customerNote: z.string().max(1000).optional(),
  scenarioId: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const body = await req.json();
    const parsed = auditSchema.safeParse(body);
    if (!parsed.success) {
      return applyCookie(
        NextResponse.json(
          {
            error: "Data audit tidak valid.",
            issues: parsed.error.issues.map((i) => ({
              path: i.path.join("."),
              message: i.message,
            })),
          },
          { status: 400 },
        ),
      );
    }

    const result = await runAuditAgent(parsed.data, workspaceId);
    return applyCookie(NextResponse.json(result));
  } catch (err) {
    if (err instanceof AgentHttpError) {
      return applyCookie(
        NextResponse.json({ error: err.message }, { status: err.status }),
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
