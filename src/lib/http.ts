import { NextResponse } from "next/server";
import type { z } from "zod";

export async function parseJsonBody<T>(
  req: Request,
  schema: z.ZodType<T>,
  errorMessage = "Payload tidak valid.",
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Format body JSON tidak valid." },
        { status: 400 },
      ),
    };
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: errorMessage, issues: parsed.error.flatten() },
        { status: 400 },
      ),
    };
  }

  return { ok: true, data: parsed.data };
}
