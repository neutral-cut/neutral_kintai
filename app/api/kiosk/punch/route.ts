import { NextResponse } from "next/server";

import { createKioskPunch } from "@/lib/kiosk/create-punch";
import type { KioskPunchType } from "@/lib/kiosk/types";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      employeeId?: string;
      pin?: string;
      storeId?: string;
      type?: KioskPunchType;
      moveToStoreId?: string;
    };

    const result = await createKioskPunch({
      employeeId: body.employeeId ?? "",
      pin: body.pin ?? "",
      storeId: body.storeId ?? "",
      type: body.type as KioskPunchType,
      moveToStoreId: body.moveToStoreId,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      ok: true,
      displayTime: result.displayTime,
      actionLabel: result.actionLabel,
      recordedAt: result.recordedAt,
      sheetSynced: result.sheetSynced,
      sheetNote: result.sheetNote,
    });
  } catch {
    return NextResponse.json({ error: "打刻に失敗しました" }, { status: 500 });
  }
}
