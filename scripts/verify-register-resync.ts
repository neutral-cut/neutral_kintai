import assert from "node:assert/strict";
import { google } from "googleapis";

import { formatSalesSheetDateLabel } from "../lib/sales/sheet-date";
import { parseWorkDate } from "../lib/time/dates";

const day = "2026-12-25";
const at = (time: string, date = day) => new Date(`${date}T${time}:00+09:00`);
const sheet = (id: string) => "test-register-resync-" + id;
const session = (employeeId: string, date = day, endedAt: Date | null = at("16:30", date)) => ({
  employeeId, workDate: parseWorkDate(date), startedAt: at("09:00", date), endedAt,
  employee: { salesSpreadsheetId: sheet(employeeId) },
});
const receipt = (id: string, time: string, ...staff: string[]) => ({
  id, registered_at: at(time), store_id: "fujimidai", staff_id: staff[0],
  sale_json: {
    status: "active", payment: "現金", customerCount: staff.length, total: staff.length * 2800,
    customers: staff.map((staffId) => ({ staffId, menuId: "cut" })),
    items: [{ id: "cut", label: "カット", price: 2800, quantity: staff.length }],
    retailItems: [{ id: "retail", label: "店販", price: 1980, quantity: 1 }],
  },
});

type SessionQuery = { where: { workDate: { gte: Date; lte: Date }; endedAt: { not: null; lte: Date } } };
type Audit = { action: string; target: string; detail: string };
type AuditQuery = { where: { target: { in: string[] }; action: { in: string[] } }; orderBy: { createdAt: string } };
type Write = { range: string; values: number[][] };
type Read = { spreadsheetId: string; ranges: string[] };
type Cell = number | string | null;

async function main() {
  const sessions = [
    session("one"), session("two", day, null), session("open", day, null),
    session("before", "2026-12-24"),
  ];
  const sales = [receipt("first", "10:00", "one"), receipt("in-progress", "14:00", "open")];
  const logs: (Audit & { id: string; createdAt: Date })[] = [];
  let accounts = 1;
  const db = {
    workSession: { findMany: async ({ where }: SessionQuery) => {
      assert.equal(where.endedAt.not, null);
      return sessions.filter((s) => s.workDate >= where.workDate.gte && s.workDate <= where.workDate.lte
        && s.endedAt && s.endedAt <= where.endedAt.lte);
    } },
    dailySales: { findMany: async () => [] },
    $queryRaw: async (query: TemplateStringsArray, ...values: unknown[]) => {
      if (/COUNT\(DISTINCT account_id\)/i.test(query.join(""))) return [{ accounts }];
      const [from, end] = values.filter((value): value is Date => value instanceof Date);
      return sales.filter((row) => row.registered_at >= from && row.registered_at < end && row.sale_json.status === "active");
    },
    auditLog: {
      findMany: async ({ where, orderBy }: AuditQuery) => {
        assert.equal(orderBy.createdAt, "desc");
        return logs.filter((row) => where.target.in.includes(row.target) && where.action.in.includes(row.action)).reverse();
      },
      createMany: async ({ data }: { data: Audit[] }) => {
        for (const row of data) await db.auditLog.create({ data: row });
      },
      create: async ({ data }: { data: Audit }) => {
        const entry = { ...data, id: "audit-" + logs.length, createdAt: new Date(at("22:00").getTime() + logs.length) };
        logs.push(entry);
        return entry;
      },
    },
  };
  const one: Cell[] = [null, null];
  const two: Cell[] = [null, null];
  const grids = new Map([[sheet("one"), one], [sheet("two"), two]]);
  let failure: "before" | "after" | null = null;
  const writes: Write[] = [];
  const entered = (value: Cell) => value === null ? {} : {
    userEnteredValue: typeof value === "string" ? { formulaValue: value } : { numberValue: value },
  };
  const sheets = { spreadsheets: {
    get: async ({ spreadsheetId, ranges }: Read) => {
      assert.deepEqual(ranges, ["'R8.12月度'!B4:D50"]);
      const cells = grids.get(spreadsheetId);
      assert(cells, "Ignore active shifts and dates before rollout");
      const rowData = [
        { values: [{ formattedValue: "日付" }, { formattedValue: "日次売上" }, { formattedValue: "客数" }] },
        { values: [{ formattedValue: formatSalesSheetDateLabel(day) }, ...cells.map(entered)] },
      ];
      return { data: { sheets: [{ data: [{ startRow: 3, startColumn: 1, rowData }] }] } };
    },
    values: { batchUpdate: async ({ spreadsheetId, requestBody }: {
      spreadsheetId: string; requestBody: { data: Write[] };
    }) => {
      if (failure === "before") throw new Error("Simulated Sheets outage");
      const cells = grids.get(spreadsheetId)!;
      for (const change of requestBody.data) {
        assert.match(change.range, /^'R8\.12月度'![CD]5$/);
        const [[value]] = change.values;
        assert(Number.isSafeInteger(value));
        cells[change.range.endsWith("C5") ? 0 : 1] = value;
        writes.push(change);
      }
      if (failure === "after") throw new Error("Write accepted but acknowledgement lost");
      return { data: { totalUpdatedCells: requestBody.data.length } };
    } },
  } };

  // Inject an isolated client before the Prisma singleton is imported. No real database is used.
  const globals = globalThis as typeof globalThis & { prisma?: unknown };
  const oldDb = globals.prisma;
  const oldSheets = google.sheets;
  const env = { ...process.env };
  try {
    globals.prisma = db;
    google.sheets = (() => sheets) as unknown as typeof google.sheets;
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: "test@example.invalid", private_key: "test-only" });
    process.env.REGISTER_SALES_CUTOVER_DATE = "2026-12-08";
    const { reconcileClosedRegisterSales: sync, rememberVerifiedBackfill } = await import("../lib/sales/register-sheet-resync");
    const now = at("22:00");
    const initial = await sync(now);
    assert.deepEqual(initial, { checked: 1, updated: 1, blocked: 0, failed: 0 });
    assert.deepEqual([...one], [2800, 1], "Recover a missing checkout export without counting retail");
    assert.deepEqual([...two], [null, null]);
    assert.deepEqual(logs.map((row) => row.action), ["REGISTER_SHEET_PENDING", "REGISTER_SHEET_VERIFIED"]);
    const before = writes.length;
    assert.equal((await sync(now)).updated, 0);
    assert.equal(writes.length, before, "Do not write unchanged values");

    sales.push(receipt("late", "21:14", "one"));
    failure = "before";
    assert.equal((await sync(now)).failed, 1);
    assert.deepEqual([...one], [2800, 1]);
    failure = null;
    assert.equal((await sync(now)).updated, 1);
    assert.deepEqual([...one], [5600, 2], "Retry after a failed write without adding the late sale twice");

    sessions[1] = session("two");
    sales[1] = receipt("shared", "14:00", "two", "open");
    sales[2] = receipt("late", "21:14", "two");
    assert.equal((await sync(now)).updated, 2);
    assert.deepEqual([...one], [2800, 1]);
    assert.deepEqual([...two], [5600, 2], "Only the assigned share of a multi-staff receipt is personal revenue");
    sales[0].sale_json.status = "cancelled";
    assert.equal((await sync(now)).updated, 1);
    assert.deepEqual([...one], [0, 0], "Cancelling the last treatment clears both totals");

    one[0] = "=SUM(F5:G5)";
    two[1] = 99;
    sales.push(receipt("extra", "21:45", "one", "two"));
    const protectedCount = writes.length;
    const protectedResult = await sync(now);
    assert.equal(protectedResult.blocked, 2);
    assert.equal(writes.length, protectedCount, "Do not overwrite formulas or a manual correction");
    assert.equal(one[0], "=SUM(F5:G5)");
    assert.equal(two[1], 99);

    one[0] = 0;
    two[1] = 2;
    assert.equal((await sync(at("00:05", "2026-12-26"))).updated, 2);
    assert.deepEqual(one, [2800, 1]);
    assert.deepEqual(two, [8400, 3], "The first run after midnight JST still picks up the previous day");

    const amended = sales[2].sale_json;
    amended.items[0] = { id: "long", label: "ロング", price: 3100, quantity: 1 };
    amended.customers[0].menuId = "long";
    amended.total = 3100;
    const beforeAmendment = writes.length;
    assert.equal((await sync(at("00:10", "2026-12-26"))).updated, 1);
    assert.deepEqual(writes.slice(beforeAmendment), [{ range: "'R8.12月度'!C5", values: [[8700]] }],
      "A price-only adjustment must preserve the unchanged customer count");

    // A missing account must never look like a day with zero customers.
    sales[2].sale_json.status = "cancelled";
    accounts = 0;
    const retryAt = at("00:15", "2026-12-26");
    assert.equal((await sync(retryAt)).blocked, 2);
    assert.equal(writes.length, beforeAmendment + 1);
    accounts = 1;
    failure = "after";
    assert.equal((await sync(retryAt)).failed, 1);
    const acknowledged = writes.length;
    assert.deepEqual(two, [5600, 2]);
    failure = null;
    assert.deepEqual(await sync(retryAt), { checked: 2, updated: 0, blocked: 0, failed: 0 });
    assert.equal(writes.length, acknowledged, "Recover a pending but successful write without sending it again");
    assert.equal(logs.at(-1)?.action, "REGISTER_SHEET_VERIFIED");
    // The owner re-exports the day and a subsequent cancellation returns the
    // register to the totals seen by the last automatic run.
    two[0] = 8400; two[1] = 3;
    await rememberVerifiedBackfill("two", sheet("two"), [{ day, amount: 8400, customerCount: 3 }], "backup");
    assert.equal((await sync(now)).updated, 1);
    assert.deepEqual(two, [5600, 2]);
    failure = "before";
    sales.push(receipt("pending", "21:50", "two"));
    assert.equal((await sync(now)).failed, 1);
    failure = null;
    two[0] = 8400; // manual change of only one cell, not an atomic write
    sales.pop();
    assert.equal((await sync(now)).blocked, 1);
    assert.deepEqual(two, [8400, 2]);
    assert.equal((await sync(at("00:05", "2026-12-27"))).checked, 0);
    console.log("PASS: closed shifts, late receipts, retry, reassignment, retail exclusion, cancellation, manual/formula protection and JST rollover");
  } finally {
    if (oldDb === undefined) delete globals.prisma;
    else globals.prisma = oldDb;
    google.sheets = oldSheets;
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
