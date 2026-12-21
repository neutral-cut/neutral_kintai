import type { TimeEntryType } from "@prisma/client";

import { verifyPin } from "@/lib/auth/password";
import type { KioskPunchType } from "@/lib/kiosk/types";
import { formatPunchTime, punchActionLabels } from "@/lib/kiosk/labels";
import { loadTodayTimeEntries } from "@/lib/kiosk/load-today-entries";
import {
  buildPunchContext,
  validatePunch,
} from "@/lib/kiosk/punch-rules";
import { prisma } from "@/lib/prisma";
import { syncWorkSessionAfterPunch } from "@/lib/time/sync-session";

import { syncRegisterSalesAtClockOut } from "@/lib/sales/register-sheet-sync";

const VALID_PUNCH_TYPES = new Set<KioskPunchType>([
  "CLOCK_IN",
  "CLOCK_OUT",
  "BREAK_START",
  "BREAK_END",
  "STORE_MOVE",
]);

export type CreatePunchInput = {
  employeeId: string;
  pin: string;
  storeId: string;
  type: KioskPunchType;
  moveToStoreId?: string;
};

export type CreatePunchResult =
  | {
      ok: true;
      displayTime: string;
      actionLabel: string;
      recordedAt: string;
      sheetSynced?: boolean;
      sheetNote?: string | null;
    }
  | {
      ok: false;
      error: string;
      status: number;
    };

function buildDeviceLabel(
  tabletLabel: string | null,
  type: KioskPunchType,
  moveToStoreId?: string,
): string | null {
  if (type === "STORE_MOVE" && moveToStoreId) {
    const base = tabletLabel ?? "キオスク";
    return `${base}|to:${moveToStoreId}`;
  }
  return tabletLabel;
}

export async function createKioskPunch(
  input: CreatePunchInput,
): Promise<CreatePunchResult> {
  const { employeeId, pin, storeId, type, moveToStoreId } = input;

  if (!employeeId || !pin || !storeId || !type) {
    return { ok: false, error: "入力が不足しています", status: 400 };
  }

  if (!VALID_PUNCH_TYPES.has(type)) {
    return { ok: false, error: "不正な打刻種別です", status: 400 };
  }

  if (!/^\d{4}$/.test(pin)) {
    return { ok: false, error: "PINが正しくありません", status: 401 };
  }

  if (type === "STORE_MOVE") {
    if (!moveToStoreId) {
      return { ok: false, error: "移動先店舗を指定してください", status: 400 };
    }
    if (moveToStoreId === storeId) {
      return { ok: false, error: "同じ店舗へは移動できません", status: 400 };
    }
  }

  const [employee, store] = await Promise.all([
    prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        name: true,
        pinHash: true,
        isActive: true,
        role: true,
      },
    }),
    prisma.store.findUnique({
      where: { id: storeId },
      select: { id: true, tabletLabel: true },
    }),
  ]);

  if (!employee || !employee.isActive) {
    return { ok: false, error: "従業員が見つかりません", status: 401 };
  }

  const pinValid = await verifyPin(pin, employee.pinHash);
  if (!pinValid) {
    return { ok: false, error: "PINが正しくありません", status: 401 };
  }

  if (!store) {
    return { ok: false, error: "店舗が見つかりません", status: 404 };
  }

  if (type === "STORE_MOVE" && moveToStoreId) {
    const destination = await prisma.store.findUnique({
      where: { id: moveToStoreId },
      select: { id: true },
    });
    if (!destination) {
      return { ok: false, error: "移動先店舗が見つかりません", status: 404 };
    }
  }

  const todayEntries = await loadTodayTimeEntries(employeeId);
  const punchContext = buildPunchContext(todayEntries);
  const punchValidation = validatePunch(punchContext, type, {
    storeId,
    moveToStoreId,
  });

  if (!punchValidation.ok) {
    return { ok: false, error: punchValidation.error, status: 409 };
  }

  const recordedAt = new Date();
  const deviceLabel = buildDeviceLabel(store.tabletLabel, type, moveToStoreId);

  await prisma.timeEntry.create({
    data: {
      employeeId,
      storeId,
      type: type as TimeEntryType,
      recordedAt,
      deviceLabel,
    },
  });

  await syncWorkSessionAfterPunch(employeeId, recordedAt);

  // The punch is already saved. A Sheets failure must never report the clock-out as failed.
  const sheetWrite = type === "CLOCK_OUT"
    ? await syncRegisterSalesAtClockOut(employeeId, recordedAt)
    : null;

  return {
    ...(sheetWrite ? { sheetSynced: sheetWrite.synced, sheetNote: sheetWrite.sheetNote } : {}),
    ok: true,
    displayTime: formatPunchTime(recordedAt),
    actionLabel: punchActionLabels[type],
    recordedAt: recordedAt.toISOString(),
  };
}
