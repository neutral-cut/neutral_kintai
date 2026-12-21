import Link from "next/link";
import { redirect } from "next/navigation";

import { SheetExportSubmit } from "@/components/admin/sheet-export-submit";
import { AdminShell } from "@/components/layout/admin-shell";
import { requireAdminSession } from "@/lib/admin/context";
import { registerSalesCutover } from "@/lib/sales/register-sales-cutover";
import { buildSheetBackfillPlan, type SheetBackfillPlan } from "@/lib/sales/sheet-backfill";
import { formatJstDateKey } from "@/lib/time/dates";
import { exportSalesToSheets } from "./actions";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export default async function SalesSheetSyncPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireAdminSession();
  if (session.role !== "OWNER") redirect("/admin");
  const params = await searchParams;
  const from = typeof params.from === "string" ? params.from : registerSalesCutover() ?? "";
  const through = typeof params.through === "string" ? params.through : formatJstDateKey(new Date());
  let plan: SheetBackfillPlan | null = null;
  let error = "";
  try { plan = await buildSheetBackfillPlan(from, through); }
  catch (cause) { error = cause instanceof Error ? cause.message : "差分を取得できませんでした。"; }
  const changed = plan?.employees.reduce((sum, employee) => sum + employee.rows.filter((row) => row.changed).length, 0) ?? 0;
  const matched = plan?.employees.reduce((sum, employee) => sum + employee.rows.filter((row) => !row.changed).length, 0) ?? 0;
  const warnings = plan?.employees.flatMap((employee) => employee.errors.map((message) => `${employee.name}: ${message}`)) ?? [];
  const cell = "whitespace-nowrap border-b px-3 py-2 text-left";
  const value = (entry: unknown) => entry === "" || entry == null ? "空欄" : String(entry);
  return <AdminShell title="個人売上シートへ反映" periodLabel={`${from} 〜 ${through}`}
    actions={<Link href="/admin/sales" className="text-sm underline">売上管理へ戻る</Link>}>
    <div className="space-y-5">
      <p className="text-sm">会計から集計した個人売上・客数を、個人売上シートの日別欄へ反映します。本日分は退勤済みの方だけが対象です。変更前の値は監査ログに保存します。</p>
      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="text-sm">開始日<input aria-label="開始日" className="ml-2 rounded border p-2" type="date" name="from" defaultValue={from} required /></label>
        <label className="text-sm">終了日<input aria-label="終了日" className="ml-2 rounded border p-2" type="date" name="through" defaultValue={through} required /></label>
        <button className="rounded border px-4 py-2" type="submit">差分を確認</button>
      </form>
      {typeof params.updated === "string" && <p role="status" className="rounded bg-emerald-50 p-3 text-emerald-950">{params.updated}日分を反映し、書き込み後の値を照合しました。</p>}
      {[error, typeof params.error === "string" ? params.error : "", ...warnings].filter(Boolean).map((message, index) =>
        <p role="alert" className="rounded bg-amber-50 p-3 text-sm text-amber-950" key={index}>{message}</p>)}
      {plan && <>
        <p className="font-medium">差分 {changed}日分 ／ 一致 {matched}日分</p>
        <div className="overflow-x-auto rounded border bg-card"><table className="w-full text-sm">
          <thead><tr>{["氏名", "日付", "現在の売上", "反映する売上", "現在の客数", "反映する客数", "状態"].map((title) => <th key={title} className={cell}>{title}</th>)}</tr></thead>
          <tbody>{plan.employees.flatMap((employee) => employee.rows.map((row) => <tr key={employee.id + row.day}>
            <td className={cell}>{employee.name}</td><td className={cell}>{row.day}</td>
            <td className={cell}>{value(row.previous[0])}</td><td className={cell}>{row.amount.toLocaleString("ja-JP")}</td>
            <td className={cell}>{value(row.previous[1])}</td><td className={cell}>{row.customerCount}</td>
            <td className={cell}>{row.changed ? "反映待ち" : "一致"}</td>
          </tr>))}</tbody>
        </table></div>
        <form action={exportSalesToSheets}>
          <input type="hidden" name="from" value={from} /><input type="hidden" name="through" value={through} />
          <input type="hidden" name="fingerprint" value={plan.fingerprint} />
          <SheetExportSubmit disabled={!changed} />
        </form>
      </>}
    </div>
  </AdminShell>;
}
