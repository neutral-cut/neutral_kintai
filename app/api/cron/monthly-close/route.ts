import { NextResponse } from "next/server";

import { isAuthorizedCron } from "@/lib/auth/cron";
import { runAutoMonthlyClose } from "@/lib/monthly/auto-close";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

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
