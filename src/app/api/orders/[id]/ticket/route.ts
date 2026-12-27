import { NextRequest, NextResponse } from "next/server";
import { getDashboardState } from "@/db/queries";
import { generateWorkTicketPdf } from "@/lib/pdf/ticket";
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
    // Enforce HITL gate: work ticket PDF may only be generated after operator approval.
    if (order.status !== "APPROVED") {
      return applyCookie(
        NextResponse.json(
          {
            error: `Tiket kerja hanya dapat diterbitkan setelah order disetujui operator (status saat ini: ${order.status}).`,
          },
          { status: 409 },
        ),
      );
    }

    const pdfBytes = await generateWorkTicketPdf(order);
    const safeCode = order.orderCode.replace(/[^A-Za-z0-9_-]/g, "");
    return applyCookie(
      new NextResponse(Buffer.from(pdfBytes), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="Tiket-${safeCode}.pdf"`,
          "Cache-Control": "no-store",
        },
      }),
    );
  } catch (err) {
    console.error("GET /api/orders/[id]/ticket failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal membuat tiket kerja PDF." },
        { status: 500 },
      ),
    );
  }
}
