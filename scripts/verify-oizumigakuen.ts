import assert from "node:assert/strict";
import { google } from "googleapis";

import { prisma } from "../lib/prisma";
import { getStoreDailySalesOverview, getStoreMonthSales } from "../lib/sales/store-daily";
import { parseWorkDate } from "../lib/time/dates";

const target = "oizumigakuen";
const today = new Date("2027-01-01T00:01:00+09:00");
const stores = ["sakuradai", "fujimidai", "nakamurabashi", target].map((id) =>
  ({ id, name: id === target ? "大泉学園店" : id }));
const sheetRow = (day: number | string, customers: number, total: number) =>
  [day, "", "", "", customers, ...Array(8).fill(""), total];

async function main() {
  const env = { ...process.env };
  const restore: Array<() => void> = [];
  function mock<T extends object, K extends keyof T>(obj: T, key: K, fn: unknown) {
    const old = obj[key];
    obj[key] = fn as T[K];
    restore.push(() => { obj[key] = old; });
  }

  let denyOizumi = false;
  const oizumiReads: string[] = [];
  mock(prisma.store, "findMany", async () => stores);
  mock(prisma.store, "findUnique", async ({ where }: { where: { id: string } }) =>
    stores.find((store) => store.id === where.id));
  mock(prisma.storeClosedDay, "findMany", async ({ where }: { where: { storeId: string } }) =>
    where.storeId === target ? [{ workDate: parseWorkDate("2027-01-02"), isClosed: true }] : []);
  mock(google, "sheets", () => ({ spreadsheets: { values: {
    get: async ({ range, spreadsheetId }: { range: string; spreadsheetId: string }) => {
      assert.match(range, /^'(1|12)月'!A4:N35$/);
      const index = stores.findIndex(({ id }) => spreadsheetId === "test-" + id);
      assert(index >= 0, "Expected a fixture sheet ID from STORE_SALES_*_ID");
      if (spreadsheetId === "test-" + target) oizumiReads.push(range);
      if (denyOizumi && spreadsheetId === "test-" + target) throw new Error("403 Forbidden");
      const amount = 1000 * (index + 1);
      const values = range === "'1月'!A4:N35"
        ? [sheetRow(1, 2, amount), sheetRow(3, 1, 500), sheetRow("合計", 3, amount + 500)]
        : [sheetRow(31, 5, 7500), sheetRow("合計", 5, 7500)];
      return { data: { values } };
    },
  } } }));

  try {
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: "test@example.invalid", private_key: "test-only" });
    for (const { id } of stores) process.env[`STORE_SALES_${id.toUpperCase()}_ID`] = "test-" + id;
    delete process.env.STORE_SALES_OIZUMIGAKUEN_2028_ID;
    const before = await getStoreDailySalesOverview(new Date("2026-12-23T10:00:00+09:00"));
    assert.match(before.stores.find((item) => item.storeId === target)?.notice ?? "", /2027年1月/);
    assert.match((await getStoreMonthSales(target, "2026-12", today))?.sourceError ?? "", /2027年1月/);
    assert.match((await getStoreMonthSales(target, "2028-01", today))?.sourceError ?? "", /2028年/);
    assert.equal(oizumiReads.length, 0, "Never reuse a 2027 tab for another year");
    const overview = await getStoreDailySalesOverview(today);
    assert.equal(overview.sourceError, null);
    assert.equal(overview.stores.length, 4);
    assert.deepEqual(oizumiReads, ["'1月'!A4:N35"]);
    for (const [index, { id }] of stores.entries()) {
      const card = overview.stores.find((item) => item.storeId === id);
      assert(card);
      assert.equal(card.error, null);
      const amount = 1000 * (index + 1);
      assert.deepEqual(card.today, { dateKey: "2027-01-01", amount, customerCount: 2 });
      assert.deepEqual(card.yesterday, {
        dateKey: "2026-12-31", amount: id === target ? 0 : 7500, customerCount: id === target ? 0 : 5,
      });
      assert.equal(card.monthAmount, amount + 500);
    }

    const detail = await getStoreMonthSales(target, "2027-01", today);
    assert(detail);
    assert.equal(detail.storeName, "大泉学園店");
    assert.equal(detail.rows.length, 31);
    assert.equal(detail.monthAmount, 4500);
    assert.equal(detail.monthCustomers, 3);
    assert.equal(detail.rows[1].runningAmount, 4000);
    assert(detail.rows[1].isClosed && detail.rows[1].isOverride);
    assert.equal(detail.rows[2].runningAmount, 4500);

    denyOizumi = true;
    const partial = await getStoreDailySalesOverview(today);
    assert.equal(partial.sourceError, null);
    assert.match(partial.stores.find((item) => item.storeId === target)?.error ?? "", /共有/);
    assert.equal(partial.stores.filter((item) => !item.error && item.today.amount > 0).length, 3);
    console.log("PASS: four store sheets, JST rollover, monthly totals, closure override and isolated 403");
  } finally {
    restore.reverse().forEach((fn) => fn());
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
