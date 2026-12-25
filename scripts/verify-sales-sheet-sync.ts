import assert from "node:assert/strict";
import { google } from "googleapis";

import { prisma } from "../lib/prisma";
import { readEmployeeDailySalesForRange } from "../lib/sales/queries";
import { syncRegisterSalesAtClockOut } from "../lib/sales/register-sheet-sync";
import { applySheetBackfill, buildSheetBackfillPlan } from "../lib/sales/sheet-backfill";
import { formatSalesSheetDateLabel } from "../lib/sales/sheet-date";
import { parseWorkDate } from "../lib/time/dates";

async function main() {
  const env = { ...process.env };
  const originalSheets = google.sheets;
  process.env.REGISTER_SALES_CUTOVER_DATE = "2026-12-08";
  process.env.REGISTER_SALES_SAKURADAI_CUTOVER_DATE = "2026-12-11";
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: "test@example.invalid", private_key: "test-only" });
  const receipt = (id: string, day: string, store: string, cancelled = false) => ({
    id, registered_at: new Date(day + "T10:00:00+09:00"), store_id: store, staff_id: "one",
    sale_json: { status: cancelled ? "cancelled" : "active", total: 3000, payment: "現金",
      customers: [{ staffId: "one", menuId: "cut" }, { staffId: "two", menuId: "cut" }],
      customerCount: 2, items: [{ id: "cut", label: "カット", price: 1500, quantity: 2 }] },
  });
  const receipts = [receipt("a", "2026-12-10", "fujimidai"), receipt("b", "2026-12-10", "sakuradai"),
    receipt("c", "2026-12-11", "sakuradai"), receipt("void", "2026-12-12", "fujimidai", true)];
  const manual = [{ employeeId: "one", workDate: parseWorkDate("2026-12-10"), amount: 4000,
    customerCount: 2, source: "KIOSK" as const, manualStoreCode: "sakuradai" },
  { employeeId: "one", workDate: parseWorkDate("2026-12-11"), amount: 99999,
    customerCount: 99, source: "SHEET" as const, manualStoreCode: null }];
  const sheets = new Map<string, unknown[][]>([["R8.11月度", ["2026-12-10", "2026-12-11", "2026-12-12"].map((day) => [formatSalesSheetDateLabel(day), "", ""] )]]);
  const exports: Array<{ range: string; values: unknown[][] }> = [];
  const audits: Array<Record<string, unknown>> = [];
  let failSheets = false;
  let formula = false;
  const locate = (range: string) => {
    const match = range.match(/^'(.+)'!C(\d+):D\d+$/)!;
    return { grid: sheets.get(match[1])!, index: Number(match[2]) - 4 };
  };
  const write = (range: string, values: unknown[][]) => {
    exports.push({ range, values });
    const { grid, index } = locate(range);
    grid[index][1] = values[0][0]; grid[index][2] = values[0][1];
  };
  const client = { spreadsheets: { get: async ({ ranges }: { ranges: string[] }) => {
    if (failSheets) throw new Error("offline");
    const grid = sheets.get(ranges[0].match(/^'(.+)'!/)![1])!;
    const rowData = grid.map(([day, ...numbers]) => ({ values: [{ formattedValue: day },
      ...numbers.map(n => n === "" ? {} : { userEnteredValue: { numberValue: n } })] }));
    return { data: { sheets: [{ data: [{ startRow: 3, startColumn: 1, rowData }] }] } };
  }, values: {
    get: async ({ range }: { range: string }) => {
      if (failSheets) throw new Error("offline");
      return { data: { values: sheets.get(range.match(/^'(.+)'!/)![1]) } };
    },
    update: async ({ range, requestBody }: { range: string; requestBody: { values: unknown[][] } }) => {
      write(range, requestBody.values); return { data: { updatedCells: 2 } };
    },
    batchGet: async ({ ranges, valueRenderOption }: { ranges: string[]; valueRenderOption: string }) => ({ data: {
      valueRanges: ranges.map((range) => {
        const { grid, index } = locate(range);
        return { range, values: [[formula && valueRenderOption === "FORMULA" ? "=1000+500" : grid[index][1], grid[index][2]]] };
      }),
    } }),
    batchUpdate: async ({ requestBody }: { requestBody: { data: typeof exports } }) => {
      for (const entry of requestBody.data) {
        const single = entry.range.match(/^'(.+)'!([CD])(\d+)$/);
        if (!single) write(entry.range, entry.values);
        else {
          exports.push(entry);
          sheets.get(single[1])![Number(single[3]) - 4][single[2] === "C" ? 1 : 2] = entry.values[0][0];
        }
      }
    },
  } } };
  google.sheets = (() => client) as unknown as typeof google.sheets;
  const restore: Array<() => void> = [];
  function mock<T extends object, K extends keyof T>(obj: T, key: K, fn: unknown) {
    const old = obj[key]; obj[key] = fn as T[K]; restore.push(() => { obj[key] = old; });
  }
  mock(prisma.employee, "findUnique", async () => ({ fullName: "テスト", salesSpreadsheetId: "test-workbook-sales-sheet" }));
  mock(prisma.employee, "findMany", async () => [{ id: "one", fullName: "テスト", salesSpreadsheetId: "test-workbook-sales-sheet" }]);
  mock(prisma.dailySales, "findMany", async (query: { where: { employeeId: { in: string[] }; workDate: { gte: Date; lte: Date } } }) =>
    manual.filter((row) => query.where.employeeId.in.includes(row.employeeId)
      && row.workDate >= query.where.workDate.gte && row.workDate <= query.where.workDate.lte));
  mock(prisma, "$queryRaw", async (_query: TemplateStringsArray, ...values: unknown[]) => {
    if (_query.join("").includes("COUNT(DISTINCT account_id)")) return [{ accounts: 1 }];
    const dates = values.filter((value): value is Date => value instanceof Date);
    return receipts.filter((row) => row.registered_at >= dates[0] && row.registered_at < dates[1] && row.sale_json.status === "active");
  });
  mock(prisma.timeEntry, "findMany", async () => [{ employeeId: "one", recordedAt: new Date("2026-12-12T19:00:00+09:00"), store: { name: "富士見台店" } }]);
  mock(prisma.auditLog, "findMany", async () => [...audits].reverse());
  mock(prisma.auditLog, "create", async ({ data }: { data: Record<string, unknown> }) => { audits.push(data); return { id: "backup" }; });
  const owner = { role: "OWNER" as const, userId: "owner", displayName: "オーナー", storeId: null, email: "test@example.invalid" };
  try {
    const totals = await readEmployeeDailySalesForRange(["one", "two"], "2026-12-10", "2026-12-11");
    assert.equal(totals.find((row) => row.employeeId === "one" && row.workDate.getTime() === parseWorkDate("2026-12-10").getTime())?.amount, 5500, "Combine transitional manual store with attributed receipts");
    assert.equal(totals.find((row) => row.employeeId === "two")?.amount, 1500, "Split multi-staff receipts");
    assert.equal(totals.find((row) => row.employeeId === "one" && row.workDate.getTime() === parseWorkDate("2026-12-11").getTime())?.amount, 1500, "Ignore stale SHEET totals after cutover");
    assert.equal(await syncRegisterSalesAtClockOut("one", new Date("2026-12-07T19:00:00+09:00")), null);
    assert.equal((await syncRegisterSalesAtClockOut("one", new Date("2026-12-11T19:00:00+09:00")))?.synced, true);
    assert.deepEqual(exports.map(e => e.values[0][0]), [1500, 1]);
    assert.deepEqual(audits.map(a => a.action), ["REGISTER_SHEET_PENDING", "REGISTER_SHEET_VERIFIED"]);
    audits.length = 0;
    failSheets = true;
    assert.equal((await syncRegisterSalesAtClockOut("one", new Date("2026-12-11T19:00:00+09:00")))?.synced, false, "Export failures return a warning");
    failSheets = false;
    const plan = await buildSheetBackfillPlan("2026-12-10", "2026-12-12");
    assert.deepEqual(plan.employees[0].rows.map((row) => [row.amount, row.customerCount]), [[5500, 3], [1500, 1], [0, 0]]);
    const before = exports.length;
    await assert.rejects(applySheetBackfill({ ...owner, role: "MANAGER" }, plan.from, plan.through, plan.fingerprint));
    await assert.rejects(applySheetBackfill(owner, plan.from, plan.through, "stale"));
    assert.equal(exports.length, before, "Unauthorized and stale previews never write");
    formula = true;
    assert.equal((await applySheetBackfill(owner, plan.from, plan.through, plan.fingerprint)).errors.length, 1);
    assert.equal(exports.length, before, "Protect formulas");
    formula = false;
    const applied = await applySheetBackfill(owner, plan.from, plan.through, plan.fingerprint);
    assert.equal(applied.updated, 2); assert.equal(applied.errors.length, 0);
    assert.equal(audits[0].action, "SALES_SHEET_BACKFILL_STARTED");
    assert.equal(audits[1].action, "SALES_SHEET_BACKFILL_VERIFIED");
    const repeated = await buildSheetBackfillPlan(plan.from, plan.through);
    assert.equal((await applySheetBackfill(owner, plan.from, plan.through, repeated.fingerprint)).updated, 0, "Re-running must not add or duplicate totals");
    assert(exports.every((entry) => /![CD]\d+(?::D\d+)?$/.test(entry.range)), "Only daily C/D cells change");
    console.log("PASS: staff attribution, store cutovers, zero-sales days, failure warnings, permissions, stale preview, formula protection, backups, read-back and idempotency");
  } finally {
    restore.reverse().forEach((fn) => fn()); google.sheets = originalSheets;
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env); await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
