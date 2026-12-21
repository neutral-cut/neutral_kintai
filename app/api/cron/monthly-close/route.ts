import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";

import { runAutoMonthlyClose } from "@/lib/monthly/auto-close";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function isAuthorizedCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const header = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const received = Buffer.from(header);
  const wanted = Buffer.from(expected);
  if (received.length !== wanted.length) return false;
  return timingSafeEqual(received, wanted);
}

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "権限がありません" }, { status: 401 });
  }

  try {
    const result = await runAutoMonthlyClose();
    return NextResponse.json(result, { status: result.status === "failed" ? 500 : 200 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "自動確定に失敗しました";
    return NextResponse.json({ status: "failed", message }, { status: 500 });
  }
}
