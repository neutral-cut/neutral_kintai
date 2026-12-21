import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";

import { runAutoMonthlyClose } from "@/lib/monthly/auto-close";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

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
    const jstHour = Number(new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Tokyo", hour: "2-digit", hourCycle: "h23",
    }).format(new Date()));
    if (jstHour < 9) {
      return NextResponse.json({ status: "idle", message: "自動確定は日本時間9時以降に行います" });
    }
    const result = await runAutoMonthlyClose();
    return NextResponse.json(result, { status: result.status === "failed" ? 500 : 200 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "自動確定に失敗しました";
    return NextResponse.json({ status: "failed", message }, { status: 500 });
  }
}
