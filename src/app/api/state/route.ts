import { NextResponse } from "next/server";
import { getDashboardState } from "@/db/queries";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { workspaceId, applyCookie } = resolveWorkspace(request);
    const state = await getDashboardState(workspaceId);
    return applyCookie(NextResponse.json(state));
  } catch (err) {
    console.error("GET /api/state failed:", err);
    return NextResponse.json(
      { error: "Gagal memuat state dashboard." },
      { status: 500 },
    );
  }
}
