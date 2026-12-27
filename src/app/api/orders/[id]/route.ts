import { NextRequest, NextResponse } from "next/server";
import { getDashboardState } from "@/db/queries";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const { id } = await context.params;
    const state = await getDashboardState(workspaceId);
    const order = state.orders.find((o) => o.id === id);
    if (!order) {
      return applyCookie(
        NextResponse.json(
          { error: "Order tidak ditemukan." },
          { status: 404 },
        ),
      );
    }
    return applyCookie(NextResponse.json({ order }));
  } catch (err) {
    console.error("GET /api/orders/[id] failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal memuat detail order." },
        { status: 500 },
      ),
    );
  }
}
