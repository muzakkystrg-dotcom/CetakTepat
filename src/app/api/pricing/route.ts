import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { executeAtomicBatch, getDb } from "@/db";
import {
  ensureWorkspaceSeeded,
  getCurrentRevision,
  getDashboardState,
} from "@/db/queries";
import { pricingRules } from "@/db/schema";
import { isSqlConstraintError } from "@/lib/agent/tools";
import { parseJsonBody } from "@/lib/http";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const pricingPatchSchema = z.object({
  ruleKey: z.string().min(1, "ruleKey wajib diisi."),
  unitPrice: z
    .number()
    .finite()
    .int()
    .min(1, "Tarif harus lebih dari Rp0.")
    .max(10_000_000, "Tarif melebihi batas maksimum."),
});

export async function GET(req: NextRequest) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const state = await getDashboardState(workspaceId);
    return applyCookie(NextResponse.json({ pricingRules: state.pricingRules }));
  } catch (err) {
    console.error("GET /api/pricing failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal memuat daftar tarif." },
        { status: 500 },
      ),
    );
  }
}

export async function PATCH(req: NextRequest) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const parsed = await parseJsonBody(
      req,
      pricingPatchSchema,
      "Data pembaruan tarif tidak valid.",
    );
    if (!parsed.ok) {
      return applyCookie(parsed.response);
    }

    await ensureWorkspaceSeeded(workspaceId);
    const db = await getDb();
    const [existing] = await db
      .select()
      .from(pricingRules)
      .where(
        and(
          eq(pricingRules.workspaceId, workspaceId),
          eq(pricingRules.ruleKey, parsed.data.ruleKey),
        ),
      )
      .limit(1);
    if (!existing) {
      return applyCookie(
        NextResponse.json(
          { error: `Aturan tarif '${parsed.data.ruleKey}' tidak ditemukan.` },
          { status: 404 },
        ),
      );
    }

    if (parsed.data.unitPrice === existing.unitPrice) {
      const state = await getDashboardState(workspaceId);
      const rule = state.pricingRules.find((r) => r.ruleKey === parsed.data.ruleKey);
      return applyCookie(NextResponse.json({ rule, state }));
    }

    const nowIso = new Date().toISOString();
    let updated = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const rev = await getCurrentRevision(workspaceId);
      try {
        await executeAtomicBatch([
          {
            sql: `UPDATE pricing_rules SET unit_price = ? WHERE id = ? AND workspace_id = ?`,
            params: [parsed.data.unitPrice, existing.id, workspaceId],
          },
          {
            sql: `INSERT INTO workspace_revisions (workspace_id, revision, updated_at) VALUES (?, ?, ?)`,
            params: [workspaceId, rev + 1, nowIso],
          },
        ]);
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
          { error: "Tarif sedang diperbarui secara bersamaan. Coba lagi." },
          { status: 409 },
        ),
      );
    }

    const state = await getDashboardState(workspaceId);
    const rule = state.pricingRules.find((r) => r.ruleKey === parsed.data.ruleKey);
    return applyCookie(NextResponse.json({ rule, state }));
  } catch (err) {
    console.error("PATCH /api/pricing failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal memperbarui tarif." },
        { status: 500 },
      ),
    );
  }
}
