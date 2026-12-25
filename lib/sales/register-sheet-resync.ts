import { getPayrollPeriodContainingDate } from "@/lib/monthly/period";
import { prisma } from "@/lib/prisma";
import { parseJapaneseWorkDateInPeriod } from "@/lib/sales/parse-rows";
import { readEmployeeDailySalesForRange } from "@/lib/sales/queries";
import { usesRegisterSales } from "@/lib/sales/register-sales-cutover";
import { DATA_START_ROW, SALES_SHEET_DATA_RANGE_SUFFIX } from "@/lib/sales/sheet-date";
import { buildSalesSheetTabName } from "@/lib/sales/tab-name";
import { getSheetsClient } from "@/lib/sheets/client";
import { parseSpreadsheetIdInput } from "@/lib/sheets/spreadsheet-id";
import { formatJstDateKey, parseWorkDate, shiftWorkDateKey } from "@/lib/time/dates";

// Never turn this job into a historical backfill. Older discrepancies require
// approval via /admin/sales/sheet-sync.
const rollout = "2026-12-25";
const PENDING = "REGISTER_SHEET_PENDING";
const VERIFIED = "REGISTER_SHEET_VERIFIED";
type Pair = [number | null, number | null];
type Baseline = { spreadsheetId: string; before: Pair; after: Pair; verified: boolean };
type Shift = { employeeId: string; day: string; spreadsheetId: string | null };
const key = (employee: string, day: string) => employee + ":" + day;
const same = (a: Pair, b: Pair) => a[0] === b[0] && a[1] === b[1];
const options = { timeout: 8_000, retry: false } as const;

async function previousExports(shifts: Shift[]) {
  const records = await prisma.auditLog.findMany({
    where: { target: { in: shifts.map(s => key(s.employeeId, s.day)) }, action: { in: [PENDING, VERIFIED] } },
    orderBy: { createdAt: "desc" }, select: { target: true, detail: true, action: true },
  });
  const map = new Map<string, Baseline>();
  for (const record of records) {
    if (!map.has(record.target) && record.detail) {
      map.set(record.target, { ...JSON.parse(record.detail), verified: record.action === VERIFIED });
    }
  }
  return map;
}

// The owner's verified recovery action is also a trusted starting point.
// Never let an old automated snapshot hide later edits after a manual export.
export async function rememberVerifiedBackfill(
  employeeId: string, spreadsheetId: string,
  rows: { day: string; amount: number; customerCount: number }[], backupAuditId: string,
) {
  const recent = rows.filter(row => row.day >= rollout);
  if (!recent.length) return;
  await prisma.auditLog.createMany({ data: recent.map(({ day, amount, customerCount }) => ({
    actorName: "個人売上再反映", action: VERIFIED, target: key(employeeId, day),
    detail: JSON.stringify({ spreadsheetId, day, after: [amount, customerCount], backupAuditId }),
  })) });
}

async function syncRow(shift: Shift, after: Pair, previous: Baseline | undefined, forceCheck: boolean) {
  const { spreadsheetId, day, employeeId } = shift;
  if (!spreadsheetId) return "blocked";
  const prior = previous?.spreadsheetId === spreadsheetId ? previous : undefined;
  // Unchanged register totals should not keep touching the employee's workbook.
  if (!forceCheck && prior?.verified && same(prior.after, after)) return "unchanged";
  const workbook = spreadsheetId;
  const period = getPayrollPeriodContainingDate(day);
  const tab = "'" + buildSalesSheetTabName(period.startDate) + "'!";
  const sheets = getSheetsClient();
  async function read() {
    // Formatted dates (B) may themselves be formulas. C/D must be plain numbers or blank.
    const response = await sheets.spreadsheets.get({
      spreadsheetId: workbook, ranges: [tab + SALES_SHEET_DATA_RANGE_SUFFIX],
      fields: "sheets(data(startRow,startColumn,rowData(values(formattedValue,userEnteredValue,effectiveValue))))",
    }, options);
    const grid = response.data.sheets?.[0]?.data?.[0];
    if (grid?.startRow !== DATA_START_ROW - 1 || grid.startColumn !== 1) return null;
    const matches = (grid.rowData ?? []).map((row, index) => ({ row: index + DATA_START_ROW, cells: row.values ?? [] }))
      .filter(({ cells }) => parseJapaneseWorkDateInPeriod(cells[0]?.formattedValue, period.startDate, period.endDate) === day);
    if (matches.length !== 1) return null;
    const { row, cells } = matches[0];
    const values: Pair = [null, null];
    for (const i of [0, 1]) {
      const cell = cells[i + 1];
      if (!cell?.userEnteredValue && !cell?.effectiveValue && !cell?.formattedValue) continue;
      const number = cell.userEnteredValue?.numberValue;
      if (typeof number !== "number" || !Number.isSafeInteger(number)) return null;
      values[i] = number;
    }
    return { row, values };
  }

  const current = await read();
  if (!current) return "blocked";
  const { row, values: before } = current;
  // A write that timed out may already have succeeded. In that case either
  // side of the pending snapshot is a valid starting point on the next run.
  const safe = same(before, after) || (prior
    ? same(before, prior.after) || (!prior.verified && same(before, prior.before))
    : before.every((value, i) => value === null || value === after[i]));
  if (!safe) return "blocked";

  const snapshot = (action: string) => prisma.auditLog.create({ data: {
    actorName: "個人売上自動反映", action, target: key(employeeId, day),
    detail: JSON.stringify({ spreadsheetId, day, row, before, after }),
  } });
  const data = after.flatMap((value, i) => value === before[i] ? []
    : [{ range: tab + (i ? "D" : "C") + row, values: [[value]] }]);
  if (data.length) {
    // Recheck before recording a potentially committed write. A manual edit
    // detected here must never establish a new automated baseline.
    const fresh = await read();
    if (!fresh || fresh.row !== row || !same(fresh.values, before)) return "blocked";
    await snapshot(PENDING);
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId, requestBody: { valueInputOption: "RAW", data },
    }, options);
    const written = await read();
    if (!written || written.row !== row || !same(written.values, after)) return "failed";
  }
  if (!prior?.verified || !same(prior.after, after) || data.length) await snapshot(VERIFIED);
  return data.length ? "updated" : "unchanged";
}

async function exportShifts(shifts: Shift[], from: string, through: string, forceCheck: boolean) {
  const result = { checked: shifts.length, updated: 0, blocked: 0, failed: 0 };
  if (!shifts.length) return result;
  // The shared receipt reader intentionally returns no rows for ambiguous
  // accounts. Do not mistake an ambiguous source for a zero-sales day.
  const [source] = await prisma.$queryRaw<{accounts: number}[]>`
    SELECT COUNT(DISTINCT account_id)::int AS accounts FROM neutral_register.sales
  `;
  if (source?.accounts !== 1) return { ...result, blocked: shifts.length };
  const ids = [...new Set(shifts.map(s => s.employeeId))];
  const [sales, previous] = await Promise.all([readEmployeeDailySalesForRange(ids, from, through), previousExports(shifts)]);
  const totals = new Map(sales.map(s => [key(s.employeeId, formatJstDateKey(s.workDate)), s]));
  for (const shift of shifts) {
    const id = key(shift.employeeId, shift.day);
    // Start from shifts, not current receipts. A transfer or cancellation
    // may leave the original staff member with no remaining receipts.
    const sale = totals.get(id);
    try {
      const status = await syncRow(shift, [sale?.amount ?? 0, sale?.customerCount ?? 0], previous.get(id), forceCheck);
      if (status !== "unchanged") result[status]++;
    } catch {
      // A failing spreadsheet must not prevent the next employee's sync.
      result.failed++;
    }
  }
  return result;
}

export async function exportRegisterClockOut(employeeId: string, day: string) {
  const employee = await prisma.employee.findUnique({ where: { id: employeeId }, select: { salesSpreadsheetId: true } });
  const spreadsheetId = parseSpreadsheetIdInput(employee?.salesSpreadsheetId ?? "");
  const result = await exportShifts([{ employeeId, day, spreadsheetId }], day, day, true);
  return !result.blocked && !result.failed;
}

export async function reconcileClosedRegisterSales(now = new Date()) {
  const today = formatJstDateKey(now);
  const yesterday = shiftWorkDateKey(today, -1);
  const from = yesterday < rollout ? rollout : yesterday;
  if (from > today || !usesRegisterSales(today)) return { checked: 0, updated: 0, blocked: 0, failed: 0 };
  const sessions = await prisma.workSession.findMany({
    where: { workDate: { gte: parseWorkDate(from), lte: parseWorkDate(today) },
      startedAt: { not: null }, endedAt: { not: null, lte: now } },
    select: { employeeId: true, workDate: true, startedAt: true, endedAt: true,
      employee: { select: { salesSpreadsheetId: true } } },
  });
  const shifts = sessions.flatMap(s => {
    const day = formatJstDateKey(s.workDate);
    if (day < from || day > today || !usesRegisterSales(day) || !s.startedAt || !s.endedAt
      || s.endedAt < s.startedAt || s.endedAt > now) return [];
    return [{ employeeId: s.employeeId, day, spreadsheetId: parseSpreadsheetIdInput(s.employee.salesSpreadsheetId ?? "") }];
  });
  return exportShifts(shifts, from, today, false);
}
