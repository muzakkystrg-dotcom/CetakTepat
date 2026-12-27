import { NextResponse } from "next/server";
import { getDashboardState } from "@/db/queries";
import { resetDemoDatabase } from "@/db/seed";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const { workspaceId, applyCookie } = resolveWorkspace(request);
    await resetDemoDatabase(workspaceId);
    const state = await getDashboardState(workspaceId);
    return applyCookie(NextResponse.json(state));
  } catch (err) {
    console.error("POST /api/demo/reset failed:", err);
    return NextResponse.json(
      { error: "Gagal mereset data demo." },
      { status: 500 },
    );
  }
}
