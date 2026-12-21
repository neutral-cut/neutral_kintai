"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { AdminShell, SectionBlock } from "@/components/layout/admin-shell";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { PersonalSalesShareHint } from "@/components/admin/personal-sales-share-hint";
import { SalesSyncButton } from "@/components/admin/sales-sync-button";
import { StoreSalesOverview } from "@/components/admin/store-sales-overview";
import type { AdminSalesManagementRow } from "@/lib/admin/types";
import { formatSalesYen } from "@/lib/sales/format";
import type { StoreDailySalesOverview } from "@/lib/sales/store-daily";
import { cn } from "@/lib/utils";

export function SalesClient({
  periodLabel,
  periodStart,
  periodEnd,
  periodParam,
  tabName,
  rows,
  storeSales,
  serviceAccountEmail,
  isOwner,
  canEdit,
  prevHref,
  nextHref,
}: {
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  periodParam: string;
  tabName: string;
  rows: AdminSalesManagementRow[];
  storeSales: StoreDailySalesOverview;
  serviceAccountEmail: string | null;
  isOwner: boolean;
  canEdit: boolean;
  prevHref: string;
  nextHref: string | null;
}) {
  const router = useRouter();

  function openEmployeeSales(employeeId: string) {
    router.push(`/admin/sales/${employeeId}?period=${periodParam}`);
  }

  return (
    <AdminShell
      title="売上管理"
      description="店舗の本日・昨日売上と、従業員の個人売上を確認します。店舗を押すと月の日別売上が見られます。"
      periodLabel={periodLabel}
      actions={
        <>
          {isOwner && <Link href="/admin/sales/sheet-sync" className="rounded-md border px-3 py-2 text-sm">個人シートへ反映</Link>}
          {canEdit && <SalesSyncButton isOwner={isOwner} periodLabel={periodLabel} tabName={tabName} />}
        </>
      }
    >
      <div className="space-y-6">
        <StoreSalesOverview
          data={storeSales}
          serviceAccountEmail={serviceAccountEmail}
        />

        <SectionBlock title="従業員の個人売上">
          <p className="text-xs text-muted-foreground">
            締め期間 {periodStart} 〜 {periodEnd} の個人売上です。レジ売上は自動で反映されます。行をクリックすると日別の内訳を確認できます。
          </p>
          <PersonalSalesShareHint serviceAccountEmail={serviceAccountEmail} />

          <div className="flex items-center gap-2">
            <Link
              href={prevHref}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              ← 前の期間
            </Link>
            <span className="text-sm font-medium tabular-nums">
              {periodLabel}
            </span>
            {nextHref ? (
              <Link
                href={nextHref}
                className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
              >
                次の期間 →
              </Link>
            ) : (
              <span
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "pointer-events-none opacity-40",
                )}
              >
                次の期間 →
              </span>
            )}
          </div>

          <div className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40">
                    {["氏名", "店舗", "締め期間累計", "売上シート"].map(
                      (header) => (
                        <th
                          key={header}
                          className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground"
                        >
                          {header}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.length > 0 ? (
                    rows.map((row) => (
                      <tr
                        key={row.id}
                        tabIndex={0}
                        role="link"
                        aria-label={`${row.fullName}の売上を見る`}
                        className={cn(
                          "group cursor-pointer border-b border-border/60 last:border-0",
                          "hover:bg-muted/30 focus-visible:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                        )}
                        onClick={() => openEmployeeSales(row.id)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            openEmployeeSales(row.id);
                          }
                        }}
                      >
                        <td className="px-4 py-2.5">
                          <span className="font-medium group-hover:underline">
                            {row.fullName}
                          </span>
                        </td>
                        <td className="px-4 py-2.5">{row.homeStoreName}</td>
                        <td className="px-4 py-2.5 tabular-nums">
                          {row.periodAmount > 0 || row.periodCustomers > 0
                            ? `${formatSalesYen(row.periodAmount)}（${row.periodCustomers}客）`
                            : "—"}
                        </td>
                        <td className="px-4 py-2.5">
                          {row.hasSalesSheet ? (
                            <Badge variant="secondary">設定済</Badge>
                          ) : (
                            <Badge variant="outline">未設定</Badge>
                          )}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td
                        colSpan={4}
                        className="px-4 py-2.5 text-muted-foreground"
                      >
                        （従業員なし）
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </SectionBlock>
      </div>
    </AdminShell>
  );
}
