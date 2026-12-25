import { createHash } from "node:crypto";

import type { SessionUser } from "@/lib/auth/types";
import { getPayrollPeriodContainingDate } from "@/lib/monthly/period";
import { prisma } from "@/lib/prisma";
import { rememberVerifiedBackfill } from "@/lib/sales/register-sheet-resync";
import { parseSheetNumber } from "@/lib/sales/parse-rows";
import { readEmployeeDailySalesForRange } from "@/lib/sales/queries";
import { isSalesDate, isSakuradaiStoreName, registerSalesCutover, sakuradaiRegisterStore, usesRegisterSales } from "@/lib/sales/register-sales-cutover";
import { DATA_START_ROW, findSalesSheetRowNumber } from "@/lib/sales/sheet-date";
import { buildSalesSheetTabName } from "@/lib/sales/tab-name";
import { getSheetsClient } from "@/lib/sheets/client";
import { parseSpreadsheetIdInput } from "@/lib/sheets/spreadsheet-id";
import { formatJstDateKey, getJstDayBounds } from "@/lib/time/dates";

type ExportRow = {
  day: string; amount: number; customerCount: number; range: string;
  previous: unknown[]; changed: boolean;
};
type EmployeePlan = { id: string; name: string; spreadsheetId: string; rows: ExportRow[]; errors: string[] };
export type SheetBackfillPlan = {
  from: string; through: string; employees: EmployeePlan[]; fingerprint: string;
};

function assertRange(from: string, through: string) {
  const cutover = registerSalesCutover();
  if (!cutover || !isSalesDate(from) || !isSalesDate(through) || from < cutover || from > through
    || through > formatJstDateKey(new Date())
    || getJstDayBounds(through).end.getTime() - getJstDayBounds(from).start.getTime() > 93 * 86_400_000) {
    throw new Error("会計連携開始日以降、今日までの93日以内を指定してください。");
  }
}

/** Only exports daily data, never payroll, summary rows, or sheet-to-database imports. */
export async function buildSheetBackfillPlan(from: string, through: string): Promise<SheetBackfillPlan> {
  assertRange(from, through);
  const employees = await prisma.employee.findMany({
    select: { id: true, fullName: true, salesSpreadsheetId: true }, orderBy: { id: "asc" },
  });
  const [sales, punches] = await Promise.all([
    readEmployeeDailySalesForRange(employees.map(({ id }) => id), from, through),
    prisma.timeEntry.findMany({
      where: { type: "CLOCK_OUT", recordedAt: { gte: getJstDayBounds(from).start, lt: getJstDayBounds(through).end } },
      select: { employeeId: true, recordedAt: true, store: { select: { name: true } } },
    }),
  ]);
  const completed = new Set(punches.map((punch) => punch.employeeId + ":" + formatJstDateKey(punch.recordedAt)));
  const today = formatJstDateKey(new Date());
  const totals = new Map(sales.filter((row) => {
    const day = formatJstDateKey(row.workDate);
    return day < today || completed.has(row.employeeId + ":" + day);
  }).map((row) => [row.employeeId + ":" + formatJstDateKey(row.workDate), {
    employeeId: row.employeeId, day: formatJstDateKey(row.workDate), amount: row.amount, customerCount: row.customerCount,
  }]));
  // A completed day with no active receipts still needs an explicit zero (e.g. all receipts cancelled).
  for (const punch of punches) {
    const day = formatJstDateKey(punch.recordedAt);
    const store = isSakuradaiStoreName(punch.store.name) ? sakuradaiRegisterStore : undefined;
    const key = punch.employeeId + ":" + day;
    if (usesRegisterSales(day, store) && !totals.has(key)) {
      totals.set(key, { employeeId: punch.employeeId, day, amount: 0, customerCount: 0 });
    }
  }
  const sheets = getSheetsClient();
  const result: EmployeePlan[] = [];
  for (const employee of employees) {
    const daily = [...totals.values()].filter((row) => row.employeeId === employee.id).sort((a, b) => a.day.localeCompare(b.day));
    if (!daily.length) continue;
    const spreadsheetId = parseSpreadsheetIdInput(employee.salesSpreadsheetId ?? "");
    const plan: EmployeePlan = { id: employee.id, name: employee.fullName, spreadsheetId: spreadsheetId ?? "", rows: [], errors: [] };
    result.push(plan);
    if (!spreadsheetId) { plan.errors.push("個人売上シートが未設定です。"); continue; }
    const tabs = new Map<string, unknown[][]>();
    for (const row of daily) {
      const period = getPayrollPeriodContainingDate(row.day);
      const tab = buildSalesSheetTabName(period.startDate);
      if (!tabs.has(tab)) {
        try {
          const response = await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${tab}'!B4:D50` }, { timeout: 10_000 });
          tabs.set(tab, response.data.values ?? []);
        } catch {
          plan.errors.push(`${tab} を読み取れません。シートの存在と編集者共有を確認してください。`);
          tabs.set(tab, []);
        }
      }
      const values = tabs.get(tab)!;
      if (!values.length) continue;
      const rowNumber = findSalesSheetRowNumber(values, row.day, period.startDate, period.endDate);
      if (!rowNumber) { plan.errors.push(`${row.day} の日付行がありません。`); continue; }
      const previous = [values[rowNumber - DATA_START_ROW]?.[1] ?? "", values[rowNumber - DATA_START_ROW]?.[2] ?? ""];
      plan.rows.push({ ...row, previous, range: `'${tab}'!C${rowNumber}:D${rowNumber}`,
        changed: parseSheetNumber(previous[0]) !== row.amount || parseSheetNumber(previous[1]) !== row.customerCount });
    }
  }
  const fingerprint = createHash("sha256").update(JSON.stringify({ from, through, employees: result })).digest("hex");
  return { from, through, employees: result, fingerprint };
}

export async function applySheetBackfill(
  reviewer: SessionUser, from: string, through: string, fingerprint: string,
): Promise<{ updated: number; errors: string[] }> {
  if (reviewer.role !== "OWNER") throw new Error("オーナーのみ実行できます。");
  // Re-read both sources. Never trust totals, sheet IDs or ranges supplied by the browser.
  const plan = await buildSheetBackfillPlan(from, through);
  if (plan.fingerprint !== fingerprint) throw new Error("会計またはシートが更新されました。差分を再確認してください。");
  const sheets = getSheetsClient();
  const result = { updated: 0, errors: [] as string[] };
  for (const employee of plan.employees) {
    result.errors.push(...employee.errors.map((error) => `${employee.name}: ${error}`));
    const rows = employee.rows.filter(({ changed }) => changed);
    if (!rows.length || employee.errors.length) continue;
    const ranges = rows.map(({ range }) => range);
    try {
      const before = await sheets.spreadsheets.values.batchGet({ spreadsheetId: employee.spreadsheetId, ranges, valueRenderOption: "FORMULA" }, { timeout: 10_000 });
      const previous = before.data.valueRanges ?? [];
      if (previous.length !== rows.length) throw new Error("変更前の値を取得できませんでした。");
      if (previous.some((entry) => entry.values?.flat().some((value) => typeof value === "string" && value.startsWith("=")))) {
        throw new Error("日別売上・客数に数式があるため反映を停止しました。");
      }
      if (previous.some((entry, index) => [0, 1].some((column) =>
        parseSheetNumber(entry.values?.[0]?.[column]) !== parseSheetNumber(rows[index].previous[column])))) {
        throw new Error("シートが更新されました。差分を再確認してください。");
      }
      // Save a durable, recoverable snapshot before making any external change.
      const audit = await prisma.auditLog.create({ data: {
        userId: reviewer.userId, actorName: reviewer.displayName, action: "SALES_SHEET_BACKFILL_STARTED", target: employee.id,
        detail: JSON.stringify({ spreadsheetId: employee.spreadsheetId, from, through,
          rows: rows.map((row, index) => ({ day: row.day, range: row.range, before: previous[index].values ?? [], after: [[row.amount, row.customerCount]] })) }),
      } });
      await sheets.spreadsheets.values.batchUpdate({ spreadsheetId: employee.spreadsheetId, requestBody: {
        valueInputOption: "RAW", data: rows.map((row) => ({ range: row.range, values: [[row.amount, row.customerCount]] })),
      } }, { timeout: 15_000 });
      const after = await sheets.spreadsheets.values.batchGet({ spreadsheetId: employee.spreadsheetId, ranges, valueRenderOption: "UNFORMATTED_VALUE" }, { timeout: 10_000 });
      if (after.data.valueRanges?.length !== rows.length || after.data.valueRanges.some((entry, index) =>
        entry.values?.[0]?.[0] !== rows[index].amount || entry.values?.[0]?.[1] !== rows[index].customerCount)) {
        throw new Error("反映後の値を照合できませんでした。再確認してください。");
      }
      await prisma.auditLog.create({ data: {
        userId: reviewer.userId, actorName: reviewer.displayName, action: "SALES_SHEET_BACKFILL_VERIFIED", target: employee.id,
        detail: JSON.stringify({ backupAuditId: audit.id, rows: rows.length, from, through }),
      } });
      await rememberVerifiedBackfill(employee.id, employee.spreadsheetId, rows, audit.id);
      result.updated += rows.length;
    } catch (error) {
      // Do not serialize Google API errors, which can include request credentials.
      const message = error instanceof Error && !('response' in error) ? error.message : "シートへの反映に失敗しました。再実行してください。";
      result.errors.push(`${employee.name}: ${message}`);
    }
  }
  return result;
}
