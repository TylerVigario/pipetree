import { NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/db";
import { respond } from "@/lib/api/respond";

/** Healthy-probe body. The 503 degraded shape stays a plain error response. */
const healthResponseSchema = z.object({ status: z.literal("ok") });

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return respond(healthResponseSchema, { status: "ok" });
  } catch (err) {
    return NextResponse.json(
      {
        status: "degraded",
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 503 },
    );
  }
}
