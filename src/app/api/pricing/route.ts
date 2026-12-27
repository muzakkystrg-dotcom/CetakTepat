import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ensureSchema, getDb } from "@/db";
import { getDashboardState } from "@/db/queries";
import { pricingRules } from "@/db/schema";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const pricingPatchSchema = z.object({
  ruleKey: z.string().min(1, "ruleKey wajib diisi."),
  unitPrice: z.number().finite().int().nonnegative("Tarif tidak boleh negatif."),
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
    await ensureSchema();
    const db = await getDb();
    const body = await req.json();
    const parsed = pricingPatchSchema.safeParse(body);
    if (!parsed.success) {
      return applyCookie(
        NextResponse.json(
          {
            error: "Data pembaruan tarif tidak valid.",
            issues: parsed.error.issues.map((i) => ({
              path: i.path.join("."),
              message: i.message,
            })),
          },
          { status: 400 },
        ),
      );
    }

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

    await db
      .update(pricingRules)
      .set({ unitPrice: parsed.data.unitPrice })
      .where(
        and(
          eq(pricingRules.id, existing.id),
          eq(pricingRules.workspaceId, workspaceId),
        ),
      );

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
