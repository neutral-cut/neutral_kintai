"use client";

import Link from "next/link";
import { useState } from "react";

import { SectionBlock } from "@/components/layout/admin-shell";
import { formatSalesYen } from "@/lib/sales/format";
import type { StoreDailySalesOverview } from "@/lib/sales/store-daily";
import { cn } from "@/lib/utils";

export function StoreSalesOverview({
  data,
  serviceAccountEmail,
}: {
  data: StoreDailySalesOverview;
  serviceAccountEmail: string | null;
}) {
  const [day, setDay] = useState<"today" | "yesterday">("today");
  const dayLabel = day === "today" ? "本日" : "昨日";

  return (
    <SectionBlock title="店舗売上">
      <p className="text-xs text-muted-foreground">
        各店舗の日別売上シート（暦月・1日〜本日）から読み込みます。店舗を押すと、その月の日別売上が見られます。個人売上とは別の数字です。
      </p>

      {data.sourceError ? (
        <p className="rounded-xl bg-muted/30 px-4 py-3 text-sm text-muted-foreground ring-1 ring-foreground/10">
          {data.sourceError}
        </p>
      ) : (
        <>
          <div className="flex overflow-hidden rounded-lg ring-1 ring-foreground/10">
            <button
              type="button"
              onClick={() => setDay("today")}
              className={cn(
                "px-3 py-1.5 text-sm transition-colors",
                day === "today"
                  ? "bg-primary text-primary-foreground"
                  : "bg-card hover:bg-muted/40",
              )}
            >
              本日
            </button>
            <button
              type="button"
              onClick={() => setDay("yesterday")}
              className={cn(
                "px-3 py-1.5 text-sm transition-colors",
                day === "yesterday"
                  ? "bg-primary text-primary-foreground"
                  : "bg-card hover:bg-muted/40",
              )}
            >
              昨日
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
            {data.stores.map((store) => {
              const selected = day === "today" ? store.today : store.yesterday;
              return (
                <Link
                  key={store.storeId}
                  href={`/admin/sales/stores/${store.storeId}`}
                  className="rounded-xl bg-card p-4 ring-1 ring-foreground/10 transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold">{store.storeName}</p>
                    <span className="text-xs text-muted-foreground">
                      月の詳細 →
                    </span>
                  </div>
                  {store.notice ? (
                    <p className="mt-3 text-sm text-muted-foreground">{store.notice}</p>
                  ) : store.error ? (
                    <p className="mt-3 text-sm text-muted-foreground">
                      {store.error}
                      {serviceAccountEmail && (
                        <span className="mt-1 block text-xs">
                          閲覧者として共有: {serviceAccountEmail}
                        </span>
                      )}
                    </p>
                  ) : (
                    <>
                      <div className="mt-3 grid grid-cols-2 gap-3">
                        <div>
                          <p className="text-xs text-muted-foreground">
                            {dayLabel}の売上
                          </p>
                          <p className="mt-0.5 text-xl font-semibold tabular-nums text-red-600">
                            {formatSalesYen(selected.amount)}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground">
                            {dayLabel}の客数
                          </p>
                          <p className="mt-0.5 text-xl font-semibold tabular-nums text-emerald-700">
                            {selected.customerCount.toLocaleString("ja-JP")} 名
                          </p>
                        </div>
                      </div>
                      <div className="mt-3 border-t border-border pt-3">
                        <p className="text-xs text-muted-foreground">
                          {store.monthLabel}の合計売上（1日〜本日）
                        </p>
                        <p className="mt-0.5 text-lg font-semibold tabular-nums">
                          {formatSalesYen(store.monthAmount)}
                        </p>
                      </div>
                    </>
                  )}
                </Link>
              );
            })}
          </div>
        </>
      )}
    </SectionBlock>
  );
}
