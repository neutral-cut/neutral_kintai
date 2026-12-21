import Link from "next/link";

import type { UnclosedSessionRow } from "@/lib/admin/types";
import { Button } from "@/components/ui/button";

export function MonthlyCloseAlerts({
  pendingCorrections,
  pendingCorrectionsGlobal,
  unclosedSessions,
  canClose,
  hasSpreadsheetUrl,
  periodOpen,
  automaticFiles = false,
}: {
  pendingCorrections: number;
  pendingCorrectionsGlobal: number;
  unclosedSessions: UnclosedSessionRow[];
  canClose: boolean;
  hasSpreadsheetUrl: boolean;
  periodOpen: boolean;
  automaticFiles?: boolean;
}) {
  if (!periodOpen) return null;

  const alerts: Array<{
    key: string;
    tone: "destructive" | "warning";
    title: string;
    body: string;
    href?: string;
    actionLabel?: string;
  }> = [];

  if (canClose && pendingCorrectionsGlobal > 0) {
    alerts.push({
      key: "pending-global",
      tone: "destructive",
      title: `承認待ちの修正申請が ${pendingCorrectionsGlobal} 件あります`,
      body: "月次確定の前に、すべての修正申請を承認または却下してください。",
      href: "/admin/corrections",
    });
  } else if (!canClose && pendingCorrections > 0) {
    alerts.push({
      key: "pending-store",
      tone: "warning",
      title: `承認待ちの修正申請が ${pendingCorrections} 件あります`,
      body: "確定前に対応してください。",
      href: "/admin/corrections",
    });
  }

  if (unclosedSessions.length > 0) {
    alerts.push({
      key: "unclosed-sessions",
      tone: "warning",
      title: `退勤未入力の勤務日が ${unclosedSessions.length} 件あります`,
      body: `確定前に対応してください。例: ${unclosedSessions
        .slice(0, 3)
        .map((session) => `${session.workDateLabel} ${session.employeeName}`)
        .join("、")}${unclosedSessions.length > 3 ? " ほか" : ""}。勤務一覧の「退社を入力」から修正できます。`,
      href: "/admin/monthly",
      actionLabel: "月次勤怠を開く",
    });
  }

  if (canClose && !hasSpreadsheetUrl && !automaticFiles) {
    alerts.push({
      key: "no-sheet",
      tone: "warning",
      title: "給与シート URL が未登録です",
      body: "確定時に Google スプレッドシートへ書き込めません。下の「今月の給与シート」に URL を登録してください。",
    });
  }

  if (alerts.length === 0) return null;

  return (
    <div className="space-y-3">
      {alerts.map((alert) => (
        <div
          key={alert.key}
          className={
            alert.tone === "destructive"
              ? "rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3"
              : "rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3"
          }
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p
                className={
                  alert.tone === "destructive"
                    ? "text-sm font-medium text-destructive"
                    : "text-sm font-medium text-amber-900 dark:text-amber-200"
                }
              >
                {alert.title}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">{alert.body}</p>
            </div>
            {alert.href && (
              <Link href={alert.href}>
                <Button size="sm" variant="outline">
                  {alert.actionLabel ?? "修正申請を開く"}
                </Button>
              </Link>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
