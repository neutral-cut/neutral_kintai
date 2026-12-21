import type { Prisma } from "@prisma/client";

import {
  buildRegisterSale, parseRegisterSaleDetails, parseRegisterSaleReason, registerSaleDirectory, registerSaleFields,
} from "@/lib/admin/register-sale-edit";
import { registerRetailTotal, registerSaleDateKey, type Choice } from "@/lib/admin/register-sales";
import { formatJstDateKey, parseJstDateTime } from "@/lib/time/dates";

const retail = [
  { id: "henna1980", label: "店販1", price: 1980 },
  { id: "henna2680", label: "店販2", price: 2640 },
];

export function registerSaleBackfillFields(staff: Choice[]) {
  const fields = registerSaleFields(staff);
  const unknown = { id: "不明", label: "不明" };
  return { ...fields, ages: [...fields.ages, unknown], genders: [...fields.genders, unknown], retail };
}

export function parseRegisterSaleBackfill(form: FormData, now = new Date()) {
  const value = (name: string) => String(form.get(name) ?? "").trim();
  const day = registerSaleDateKey(value("day"));
  const time = value("time");
  if (!day || day > formatJstDateKey(now) || (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) return null;
  if (time && parseJstDateTime(day, time) > now) return null;

  const details = parseRegisterSaleDetails(form);
  const reason = parseRegisterSaleReason(form);
  const retailItems = retail.map((item) => {
    const quantity = value(item.id);
    return { ...item, quantity: /^\d*$/.test(quantity) ? Number(quantity) : NaN };
  });
  if (!details || !reason || retailItems.some(({ quantity }) => !Number.isSafeInteger(quantity))) return null;
  const items = retailItems.filter(({ quantity }) => quantity > 0);
  if (!details.customers.length && !items.length) return null;
  return { ...details, day, time, reason, retailItems: items };
}

type BackfillInput = NonNullable<ReturnType<typeof parseRegisterSaleBackfill>>;

export async function recordRegisterSaleBackfill(
  db: Prisma.TransactionClient, id: string, actorId: string, input: BackfillInput, allowedStore?: string,
): Promise<{ error: string } | { day: string; storeId: string }> {
  if (allowedStore && input.storeId !== allowedStore) return { error: "自店舗の会計を指定してください。" };
  const fields = registerSaleBackfillFields(await registerSaleDirectory(db));
  const store = fields.stores.find(({ id }) => id === input.storeId);
  if (!store || !fields.payments.some(({ id }) => id === input.payment)) {
    return { error: "店舗と決済方法を確認してください。" };
  }
  const registeredAt = parseJstDateTime(input.day, input.time || "00:00");
  const staffId = input.customers[0]?.staffId ?? "store-retail";
  const entry = buildRegisterSale({
    storeId: store.id, storeName: store.label, payment: input.payment, status: "active", total: 0,
    ...(input.retailItems.length ? { retailItems: input.retailItems } : {}),
    ...(!input.customers.length ? { staffName: "店販" } : {}),
    backfill: { actorId, reason: input.reason, addedAt: new Date().toISOString(), timeKnown: Boolean(input.time) },
  }, fields, input.customers);
  if (!entry || entry.sale.total + registerRetailTotal(input) > 2_147_483_647) {
    return { error: "担当者・メニューと数量を確認してください。" };
  }

  const signature = JSON.stringify({ source: "admin-backfill", actorId, ...input });
  const sale = JSON.stringify({ id, ...entry.sale, registeredAt: registeredAt.toISOString() });
  // Resolve the same single register account used by the sales views.
  const [account] = await db.$queryRaw<{ account_id: string }[]>`
    SELECT MIN(account_id) AS account_id FROM neutral_register.sales
    HAVING MIN(account_id) = MAX(account_id)
  `;
  if (!account) return { error: "売上登録アプリのアカウントを特定できませんでした。" };
  const inserted = await db.$executeRaw`
    INSERT INTO neutral_register.sales (account_id, id, store_id, staff_id, registered_at, request_json, sale_json)
    VALUES (${account.account_id}, ${id}, ${store.id}, ${staffId}, ${registeredAt}, ${signature}, ${sale}::jsonb)
    ON CONFLICT (account_id, id) DO NOTHING
  `;
  if (!inserted) {
    const [prior] = await db.$queryRaw<{ request_json: string }[]>`
      SELECT request_json FROM neutral_register.sales WHERE account_id = ${account.account_id} AND id = ${id}
    `;
    if (prior?.request_json !== signature) return { error: "この入力画面からは登録済みです。会計一覧を確認してください。" };
  }
  return { day: input.day, storeId: store.id };
}
