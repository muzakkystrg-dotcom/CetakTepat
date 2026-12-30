import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ensureSchema, executeAtomicBatch, getDb } from "@/db";
import { getCurrentRevision, getDashboardState } from "@/db/queries";
import { machineJobs } from "@/db/schema";
import { isSqlConstraintError } from "@/lib/agent/tools";
import { parseJsonBody } from "@/lib/http";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const jobPatchSchema = z.object({
  status: z.enum(["IN_PROGRESS", "COMPLETED"]),
});

const ALLOWED_TRANSITIONS: Record<string, Set<string>> = {
  QUEUED: new Set(["IN_PROGRESS", "COMPLETED"]),
  IN_PROGRESS: new Set(["COMPLETED"]),
};

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const { id } = await context.params;
    const parsed = await parseJsonBody(
      req,
      jobPatchSchema,
      "Status tugas mesin tidak valid.",
    );
    if (!parsed.ok) {
      return applyCookie(parsed.response);
    }

    await ensureSchema();
    const db = await getDb();
    const [existing] = await db
      .select()
      .from(machineJobs)
      .where(and(eq(machineJobs.id, id), eq(machineJobs.workspaceId, workspaceId)))
      .limit(1);

    if (!existing) {
      return applyCookie(
        NextResponse.json({ error: "Tugas mesin tidak ditemukan." }, { status: 404 }),
      );
    }

    if (existing.status === parsed.data.status) {
      const state = await getDashboardState(workspaceId);
      const job = state.machineJobs.find((j) => j.id === id);
      return applyCookie(NextResponse.json({ job, state }));
    }

    if (!ALLOWED_TRANSITIONS[existing.status]?.has(parsed.data.status)) {
      return applyCookie(
        NextResponse.json(
          {
            error: `Transisi status dari ${existing.status} ke ${parsed.data.status} tidak diizinkan.`,
          },
          { status: 409 },
        ),
      );
    }

    const nowIso = new Date().toISOString();
    let updated = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const rev = await getCurrentRevision(workspaceId);
      try {
        const res = await executeAtomicBatch([
          {
            sql: `UPDATE machine_jobs SET status = ? WHERE id = ? AND workspace_id = ? AND status = ?`,
            params: [parsed.data.status, id, workspaceId, existing.status],
          },
          {
            sql: `INSERT INTO workspace_revisions (workspace_id, revision, updated_at) SELECT ?, ?, ? WHERE changes() > 0`,
            params: [workspaceId, rev + 1, nowIso],
          },
        ]);
        if ((res[0]?.rowsAffected ?? 0) === 0) {
          return applyCookie(
            NextResponse.json(
              { error: "Status tugas mesin berubah secara bersamaan. Muat ulang halaman." },
              { status: 409 },
            ),
          );
        }
        updated = true;
        break;
      } catch (err) {
        if (isSqlConstraintError(err, "workspace_revisions")) {
          continue;
        }
        throw err;
      }
    }

    if (!updated) {
      return applyCookie(
        NextResponse.json(
          { error: "Antrean sedang diperbarui secara bersamaan. Coba lagi." },
          { status: 409 },
        ),
      );
    }

    const state = await getDashboardState(workspaceId);
    const job = state.machineJobs.find((j) => j.id === id);
    return applyCookie(NextResponse.json({ job, state }));
  } catch (err) {
    console.error("PATCH /api/machine-jobs/[id] failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal memperbarui status tugas mesin." },
        { status: 500 },
      ),
    );
  }
}
