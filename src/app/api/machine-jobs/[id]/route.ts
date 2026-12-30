import { and, eq, inArray, ne, notInArray } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ensureSchema, executeAtomicBatch, getDb } from "@/db";
import { getCurrentRevision, getDashboardState } from "@/db/queries";
import { machineJobs } from "@/db/schema";
import { isSqlConstraintError } from "@/lib/agent/tools";
import { machineShortLabel } from "@/lib/format";
import { parseJsonBody } from "@/lib/http";
import type { MachineType } from "@/lib/types";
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

    // R3-P0-05: Enforce 1 active IN_PROGRESS job per machine and BINDING_STATION print dependency.
    if (parsed.data.status === "IN_PROGRESS") {
      const [busyJob] = await db
        .select({ id: machineJobs.id })
        .from(machineJobs)
        .where(
          and(
            eq(machineJobs.workspaceId, workspaceId),
            eq(machineJobs.machineType, existing.machineType),
            eq(machineJobs.status, "IN_PROGRESS"),
            ne(machineJobs.id, existing.id),
          ),
        )
        .limit(1);

      if (busyJob) {
        return applyCookie(
          NextResponse.json(
            {
              error: `Mesin ${machineShortLabel(existing.machineType as MachineType)} sedang mengerjakan order lain. Selesaikan dulu sebelum memulai tugas baru.`,
            },
            { status: 409 },
          ),
        );
      }

      if (existing.machineType === "BINDING_STATION") {
        const [unfinishedPrint] = await db
          .select({ id: machineJobs.id })
          .from(machineJobs)
          .where(
            and(
              eq(machineJobs.workspaceId, workspaceId),
              eq(machineJobs.orderId, existing.orderId),
              inArray(machineJobs.machineType, ["BW_PRINTER", "COLOR_PRINTER"]),
              notInArray(machineJobs.status, ["COMPLETED", "CANCELLED"]),
            ),
          )
          .limit(1);

        if (unfinishedPrint) {
          return applyCookie(
            NextResponse.json(
              {
                error:
                  "Meja Jilid hanya bisa dimulai setelah seluruh tugas Printer BW dan Printer Warna selesai.",
              },
              { status: 409 },
            ),
          );
        }
      }
    }

    const nowIso = new Date().toISOString();
    let updated = false;
    const isStarting = parsed.data.status === "IN_PROGRESS";
    const isBindingStart = isStarting && existing.machineType === "BINDING_STATION";
    const updateSql = isStarting
      ? `UPDATE machine_jobs SET status = ? WHERE id = ? AND workspace_id = ? AND status = ? AND NOT EXISTS (SELECT 1 FROM machine_jobs other WHERE other.workspace_id = ? AND other.machine_type = ? AND other.status = 'IN_PROGRESS' AND other.id != ?)${
          isBindingStart
            ? ` AND NOT EXISTS (SELECT 1 FROM machine_jobs p WHERE p.workspace_id = ? AND p.order_id = ? AND p.machine_type IN ('BW_PRINTER', 'COLOR_PRINTER') AND p.status NOT IN ('COMPLETED', 'CANCELLED'))`
            : ""
        }`
      : `UPDATE machine_jobs SET status = ? WHERE id = ? AND workspace_id = ? AND status = ?`;
    const updateParams = isStarting
      ? [
          parsed.data.status,
          id,
          workspaceId,
          existing.status,
          workspaceId,
          existing.machineType,
          id,
          ...(isBindingStart ? [workspaceId, existing.orderId] : []),
        ]
      : [parsed.data.status, id, workspaceId, existing.status];

    for (let attempt = 0; attempt < 3; attempt++) {
      const rev = await getCurrentRevision(workspaceId);
      try {
        const res = await executeAtomicBatch([
          {
            sql: updateSql,
            params: updateParams,
          },
          {
            sql: `INSERT INTO workspace_revisions (workspace_id, revision, updated_at) SELECT ?, ?, ? WHERE changes() > 0`,
            params: [workspaceId, rev + 1, nowIso],
          },
        ]);
        if ((res[0]?.rowsAffected ?? 0) === 0) {
          return applyCookie(
            NextResponse.json(
              {
                error: isStarting
                  ? "Mesin sedang dipakai atau prasyarat cetak belum selesai. Muat ulang halaman."
                  : "Status tugas mesin berubah secara bersamaan. Muat ulang halaman.",
              },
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
