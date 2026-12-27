import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ensureSchema, getDb } from "@/db";
import { getDashboardState } from "@/db/queries";
import { orders, waNotifications } from "@/db/schema";
import { resolveWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

const waSchema = z.object({
  orderId: z.string().min(1, "orderId wajib diisi."),
  recipientName: z.string().trim().min(1, "Nama penerima wajib diisi."),
  recipientPhone: z.string().trim().min(1, "Nomor WA penerima wajib diisi."),
  messageBody: z.string().trim().min(1, "Isi pesan wajib diisi.").max(2000),
});

export async function GET(req: NextRequest) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    const state = await getDashboardState(workspaceId);
    return applyCookie(NextResponse.json({ notifications: state.waNotifications }));
  } catch (err) {
    console.error("GET /api/webhooks/whatsapp failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal memuat log notifikasi WA." },
        { status: 500 },
      ),
    );
  }
}

export async function POST(req: NextRequest) {
  const { workspaceId, applyCookie } = resolveWorkspace(req);
  try {
    await ensureSchema();
    const db = await getDb();
    const body = await req.json();
    const parsed = waSchema.safeParse(body);
    if (!parsed.success) {
      return applyCookie(
        NextResponse.json(
          {
            error: "Payload notifikasi WA tidak valid.",
            issues: parsed.error.issues.map((i) => ({
              path: i.path.join("."),
              message: i.message,
            })),
          },
          { status: 400 },
        ),
      );
    }

    const [orderRow] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(eq(orders.id, parsed.data.orderId), eq(orders.workspaceId, workspaceId)),
      )
      .limit(1);
    if (!orderRow) {
      return applyCookie(
        NextResponse.json(
          { error: "Order tidak ditemukan." },
          { status: 404 },
        ),
      );
    }

    const id = `wa-${randomUUID().slice(0, 8)}`;
    const sentAt = new Date().toISOString();
    await db.insert(waNotifications).values({
      id,
      workspaceId,
      orderId: parsed.data.orderId,
      recipientName: parsed.data.recipientName,
      recipientPhone: parsed.data.recipientPhone,
      messageBody: parsed.data.messageBody,
      webhookStatus: "SIMULATED_SENT",
      sentAt,
    });

    const state = await getDashboardState(workspaceId);
    const notification = state.waNotifications.find((w) => w.id === id);
    return applyCookie(NextResponse.json({ notification, state }, { status: 201 }));
  } catch (err) {
    console.error("POST /api/webhooks/whatsapp failed:", err);
    return applyCookie(
      NextResponse.json(
        { error: "Gagal menyimpan simulasi notifikasi WA." },
        { status: 500 },
      ),
    );
  }
}
