import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ensureSchema, getDb } from "@/db";
import { getDashboardState } from "@/db/queries";
import { inventoryItems } from "@/db/schema";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const inventoryPatchSchema = z
  .object({
    id: z.string().min(1).optional(),
    sku: z.string().min(1).optional(),
    deltaQty: z.number().finite().int().optional(),
    stockQty: z.number().finite().int().nonnegative("Stok tidak boleh negatif.").optional(),
  })
  .refine((data) => Boolean(data.id || data.sku), {
    message: "Sertakan id atau sku barang.",
  })
  .refine((data) => data.deltaQty !== undefined || data.stockQty !== undefined, {
    message: "Sertakan deltaQty atau stockQty.",
  });

export async function GET(req: NextRequest) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const state = await getDashboardState(workspaceId);
    return applyCookie(NextResponse.json({ inventory: state.inventory }));
  } catch (err) {
    console.error("GET /api/inventory failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal memuat data stok bahan." },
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
    const parsed = inventoryPatchSchema.safeParse(body);
    if (!parsed.success) {
      return applyCookie(
        NextResponse.json(
          {
            error: "Data pembaruan stok tidak valid.",
            issues: parsed.error.issues.map((i) => ({
              path: i.path.join("."),
              message: i.message,
            })),
          },
          { status: 400 },
        ),
      );
    }

    const { id, sku, deltaQty, stockQty } = parsed.data;
    const [existing] = await db
      .select()
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.workspaceId, workspaceId),
          id ? eq(inventoryItems.id, id) : eq(inventoryItems.sku, sku!),
        ),
      )
      .limit(1);

    if (!existing) {
      return applyCookie(
        NextResponse.json(
          { error: "Item inventori tidak ditemukan." },
          { status: 404 },
        ),
      );
    }

    const nextQty =
      stockQty !== undefined ? stockQty : existing.stockQty + (deltaQty ?? 0);
    if (nextQty < 0) {
      return applyCookie(
        NextResponse.json(
          { error: "Pengurangan stok melebihi jumlah tersedia." },
          { status: 400 },
        ),
      );
    }

    await db
      .update(inventoryItems)
      .set({ stockQty: nextQty })
      .where(
        and(
          eq(inventoryItems.id, existing.id),
          eq(inventoryItems.workspaceId, workspaceId),
        ),
      );

    const state = await getDashboardState(workspaceId);
    const item = state.inventory.find((i) => i.id === existing.id);
    return applyCookie(NextResponse.json({ item, state }));
  } catch (err) {
    console.error("PATCH /api/inventory failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal memperbarui stok bahan." },
        { status: 500 },
      ),
    );
  }
}
