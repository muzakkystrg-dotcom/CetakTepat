import { NextRequest, NextResponse } from "next/server";
import { getDashboardState } from "@/db/queries";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const state = await getDashboardState(workspaceId);
    return applyCookie(NextResponse.json({ orders: state.orders }));
  } catch (err) {
    console.error("GET /api/orders failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal memuat daftar order." },
        { status: 500 },
      ),
    );
  }
}
