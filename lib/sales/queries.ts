import type { SalesRecordSource } from "@prisma/client";

import { getCurrentPayrollPeriod, type PayrollPeriod } from "@/lib/monthly/period";
import { readRegisterStaffReceipts } from "@/lib/sales/kiosk-register-sales";
import { registerSalesCutover, sakuradaiRegisterStore, usesRegisterSales } from "@/lib/sales/register-sales-cutover";
import { formatJstDateKey, parseWorkDate } from "@/lib/time/dates";
import { prisma } from "@/lib/prisma";

/** 「直近の売上」を探索する遡り日数。長期休業を考慮して30日分見る */
const LATEST_SALES_LOOKBACK_DAYS = 30;

export type EmployeeSalesSnapshot = {
  todayAmount: number | null;
  todayCustomerCount: number | null;
  latestAmount: number | null;
  latestCustomerCount: number | null;
  /** 直近の売上が「今日」より前の場合の日付キー（今日分なら null） */
  latestDateKey: string | null;
  periodAmount: number;
  periodCustomerCount: number;
  periodWorkingDays: number;
};

type EmployeeDailySale = {
  employeeId: string;
  workDate: Date;
  amount: number;
  customerCount: number;
  source: SalesRecordSource | "REGISTER" | "REGISTER_AND_MANUAL";
};

export async function readEmployeeDailySales(
  employeeIds: string[],
  todayKey: string,
  period: PayrollPeriod,
): Promise<EmployeeDailySale[]> {
  if (employeeIds.length === 0) return [];
  const todayDate = parseWorkDate(todayKey);
  const lookbackDate = new Date(
    todayDate.getTime() - LATEST_SALES_LOOKBACK_DAYS * 24 * 60 * 60 * 1000,
  );
  const cutover = registerSalesCutover();
  const firstDate = formatJstDateKey(period.startDate < lookbackDate ? period.startDate : lookbackDate);

  const [manual, receipts] = await Promise.all([prisma.dailySales.findMany({
    where: {
      employeeId: { in: employeeIds },
      OR: [
        {
          workDate: {
            gte: period.startDate,
            lte: period.endDate,
          },
        },
        { workDate: { gte: lookbackDate, lte: todayDate } },
      ],
    },
    select: {
      employeeId: true,
      workDate: true,
      amount: true,
      customerCount: true,
      source: true,
      manualStoreCode: true,
    },
  }), cutover && cutover <= todayKey
    ? readRegisterStaffReceipts(employeeIds, cutover > firstDate ? cutover : firstDate, todayKey)
    : []]);

  return mergeEmployeeDailySales(manual, receipts);
}

/** Display, checkout export and recovery must use the same attribution and cutover rules. */
export async function readEmployeeDailySalesForRange(
  employeeIds: string[], from: string, through: string,
): Promise<EmployeeDailySale[]> {
  if (!employeeIds.length || from > through) return [];
  const cutover = registerSalesCutover();
  const [manual, receipts] = await Promise.all([
    prisma.dailySales.findMany({
      where: { employeeId: { in: employeeIds }, workDate: { gte: parseWorkDate(from), lte: parseWorkDate(through) } },
      select: { employeeId: true, workDate: true, amount: true, customerCount: true, source: true, manualStoreCode: true },
    }),
    cutover && cutover <= through
      ? readRegisterStaffReceipts(employeeIds, cutover > from ? cutover : from, through)
      : [],
  ]);
  return mergeEmployeeDailySales(manual, receipts);
}

function mergeEmployeeDailySales(
  manual: (EmployeeDailySale & { manualStoreCode: string | null })[],
  receipts: Awaited<ReturnType<typeof readRegisterStaffReceipts>>,
): EmployeeDailySale[] {
  const byEmployeeDay = new Map<string, EmployeeDailySale>();
  const key = (employeeId: string, day: string) => employeeId + ":" + day;
  for (const record of manual) {
    const day = formatJstDateKey(record.workDate);
    if (usesRegisterSales(day) && !(record.manualStoreCode === sakuradaiRegisterStore
      && !usesRegisterSales(day, sakuradaiRegisterStore))) continue;
    byEmployeeDay.set(key(record.employeeId, day), record);
  }
  for (const receipt of receipts) {
    const receiptKey = key(receipt.employeeId, receipt.day);
    const daily = byEmployeeDay.get(receiptKey) ?? {
      employeeId: receipt.employeeId,
      workDate: parseWorkDate(receipt.day),
      amount: 0,
      customerCount: 0,
      source: "REGISTER" as const,
    };
    byEmployeeDay.set(receiptKey, {
      ...daily,
      amount: daily.amount + receipt.amount,
      customerCount: daily.customerCount + receipt.customerCount,
      source: daily.source === "REGISTER" ? "REGISTER" : "REGISTER_AND_MANUAL",
    });
  }
  return [...byEmployeeDay.values()];
}

export async function getEmployeeSalesSnapshots(
  employeeIds: string[],
  todayKey = formatJstDateKey(new Date()),
  period = getCurrentPayrollPeriod(todayKey),
): Promise<Map<string, EmployeeSalesSnapshot>> {
  const records = await readEmployeeDailySales(employeeIds, todayKey, period);
  return summarizeEmployeeSales(employeeIds, records, todayKey, period);
}

export function summarizeEmployeeSales(
  employeeIds: string[],
  records: EmployeeDailySale[],
  todayKey: string,
  period: PayrollPeriod,
): Map<string, EmployeeSalesSnapshot> {
  const map = new Map<string, EmployeeSalesSnapshot>();
  const todayDate = parseWorkDate(todayKey);

  for (const employeeId of employeeIds) {
    map.set(employeeId, {
      todayAmount: null,
      todayCustomerCount: null,
      latestAmount: null,
      latestCustomerCount: null,
      latestDateKey: null,
      periodAmount: 0,
      periodCustomerCount: 0,
      periodWorkingDays: 0,
    });
  }

  const latestDateKeyByEmployee = new Map<string, string>();

  for (const record of records) {
    const snapshot = map.get(record.employeeId);
    if (!snapshot) continue;

    const inPeriod =
      record.workDate >= period.startDate && record.workDate <= period.endDate;

    if (inPeriod) {
      snapshot.periodAmount += record.amount;
      snapshot.periodCustomerCount += record.customerCount;
      snapshot.periodWorkingDays += 1;
    }

    const recordDateKey = formatJstDateKey(record.workDate);

    if (recordDateKey === todayKey) {
      snapshot.todayAmount = record.amount;
      snapshot.todayCustomerCount = record.customerCount;
    }

    if (record.workDate <= todayDate) {
      const currentLatest = latestDateKeyByEmployee.get(record.employeeId);
      if (!currentLatest || recordDateKey > currentLatest) {
        latestDateKeyByEmployee.set(record.employeeId, recordDateKey);
        snapshot.latestAmount = record.amount;
        snapshot.latestCustomerCount = record.customerCount;
        snapshot.latestDateKey =
          recordDateKey === todayKey ? null : recordDateKey;
      }
    }
  }

  return map;
}
