import {
  requireAdminSession,
  getClosingPeriod,
} from "@/lib/admin/context";
import {
  getAdminStores,
  getGlobalPendingCorrectionCount,
  getMonthlyDailyRecordsByEmployee,
  getMonthlySummaries,
  getPendingCorrectionCount,
} from "@/lib/admin/queries";
import { getUnclosedSessions, getGlobalUnclosedSessionCount } from "@/lib/admin/open-sessions";
import {
  AdminShell,
  SectionBlock,
  StatCard,
} from "@/components/layout/admin-shell";
import { AutoCloseNotice } from "@/components/admin/auto-close-notice";
import { MonthlyCloseAlerts } from "@/components/admin/monthly-close-alerts";
import { getAutoCloseNotice } from "@/lib/monthly/auto-close";
import { MonthlyCloseButton } from "@/components/admin/monthly-close-button";
import { MonthlyGasSyncButton } from "@/components/admin/monthly-gas-sync-button";
import { MonthlySpreadsheetForm } from "@/components/admin/monthly-spreadsheet-form";
import { MonthlySummariesTable } from "@/components/admin/monthly-summaries-table";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getServiceAccountEmail } from "@/lib/sheets/client";
import { getAdminPermissions } from "@/lib/auth/permissions";
import { prisma } from "@/lib/prisma";
import { formatJstDateKey } from "@/lib/time/dates";
import { isPayrollFileAutomationConfigured } from "@/lib/sheets/payroll-registry";

export default async function MonthlyPage() {
  const session = await requireAdminSession();
  const period = await getClosingPeriod();
  const serviceAccountEmail = getServiceAccountEmail();
  const automaticFiles = isPayrollFileAutomationConfigured();
  const [summaries, dailyByEmployee, stores, pendingCorrections, pendingCorrectionsGlobal, unclosedSessions, unclosedSessionCountGlobal, permissions] =
    await Promise.all([
      getMonthlySummaries(session),
      getMonthlyDailyRecordsByEmployee(session),
      getAdminStores(session),
      getPendingCorrectionCount(session),
      getGlobalPendingCorrectionCount(),
      getUnclosedSessions(session),
      getGlobalUnclosedSessionCount(),
      getAdminPermissions(session),
    ]);
  const hasSpreadsheetUrl = !!period.gasSpreadsheetId;
  const autoCloseNotice = await getAutoCloseNotice(
    period.status === "open" ? period.label : null,
  );
  const lastClosedPeriod = await prisma.monthlyClose.findFirst({
    where: { status: "CLOSED" },
    orderBy: { endDate: "desc" },
    select: {
      id: true,
      periodLabel: true,
      gasSpreadsheetId: true,
      startDate: true,
      endDate: true,
    },
  });

  return (
    <AdminShell
      title="月次勤怠・確定"
      description={`締め期間: ${period.start} 〜 ${period.end}`}
      periodLabel={period.label}
      actions={
        <div className="flex flex-col items-end gap-2 sm:flex-row sm:items-start sm:gap-3">
          <MonthlyCloseButton
            disabled={period.status === "closed" || !period.id}
            canClose={permissions.MONTHLY_CLOSE}
            periodLabel={period.label}
            periodStart={period.start}
            periodEnd={period.end}
            hasSpreadsheetUrl={hasSpreadsheetUrl}
            pendingCorrectionsGlobal={pendingCorrectionsGlobal}
            unclosedSessionCount={unclosedSessionCountGlobal}
            automaticFiles={automaticFiles}
          />
          {lastClosedPeriod && (
            <MonthlyGasSyncButton
              periodLabel={lastClosedPeriod.periodLabel}
              periodStart={formatJstDateKey(lastClosedPeriod.startDate)}
              periodEnd={formatJstDateKey(lastClosedPeriod.endDate)}
              monthlyCloseId={lastClosedPeriod.id}
              canResync={permissions.GAS_RESYNC}
            />
          )}
        </div>
      }
    >
      <div className="space-y-8">
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="締め期間" value={period.label} />
          <StatCard label="対象従業員" value={`${summaries.length}名`} />
          <StatCard
            label="ステータス"
            value={period.status === "open" ? "未確定" : "確定済"}
            sub="確定後のみSheets API書き込み"
          />
        </div>

        <AutoCloseNotice
          notice={
            autoCloseNotice
              ? { ...autoCloseNotice, href: undefined, actionLabel: undefined }
              : null
          }
        />

        <MonthlyCloseAlerts
          pendingCorrections={pendingCorrections}
          pendingCorrectionsGlobal={pendingCorrectionsGlobal}
          unclosedSessions={unclosedSessions}
          canClose={permissions.MONTHLY_CLOSE}
          hasSpreadsheetUrl={hasSpreadsheetUrl}
          periodOpen={period.status === "open"}
          automaticFiles={automaticFiles}
        />

        <Card className="border-primary/20 bg-primary/5 py-4">
          <CardHeader>
            <CardTitle className="text-sm">確定フロー</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>{automaticFiles
              ? "1. 締め期間終了後、給与ファイルを自動作成して連携先を登録します。毎月のコピー・URL登録は不要です"
              : "1. 給与ファイルをコピー → サービスアカウントに編集者共有 → URL を貼り付けて保存"}</p>
            <p>2. 店長が申請漏れ・打刻ミスを確定前に対応</p>
            <p>
              3. 毎朝9時（日本時間）から、終わった期間を自動で確定します。ファイル準備待ちや一時的な連携失敗は毎時再試行します。承認待ちや退勤未入力がある場合は対応後に自動で再確認します
            </p>
            <p>4. Google スプレッドシート（GAS給与）へ自動書き込み</p>
            <p>
              5. アプリの{" "}
              <Link href="/admin/payroll" className="underline">
                給与計算
              </Link>
              にも同じ期間の金額を保存
            </p>
          </CardContent>
        </Card>

        {period.id && period.status === "open" && permissions.GAS_SPREADSHEET && (
          <SectionBlock title="今月の給与シート">
            {automaticFiles && <p className="mb-3 text-sm text-muted-foreground">{hasSpreadsheetUrl ? "この期間の給与ファイルは登録済みです。" : "締め期間終了後に給与ファイルを自動作成・登録します。"} 手当・歩合・交通費・欠勤控除など月ごとの入力欄は0から始まります。</p>}
            <details open={!automaticFiles}>
              <summary className="mb-3 cursor-pointer text-sm">別の給与ファイルを指定する場合</summary>
            <MonthlySpreadsheetForm
              monthlyCloseId={period.id}
              periodLabel={period.label}
              currentSpreadsheetId={period.gasSpreadsheetId}
              canEdit={permissions.GAS_SPREADSHEET}
              serviceAccountEmail={serviceAccountEmail}
            />
            </details>
          </SectionBlock>
        )}

        {lastClosedPeriod &&
          lastClosedPeriod.id !== period.id &&
          !lastClosedPeriod.gasSpreadsheetId &&
          permissions.GAS_SPREADSHEET && (
            <SectionBlock title={`${lastClosedPeriod.periodLabel} の給与シート（再連携用）`}>
              <MonthlySpreadsheetForm
                monthlyCloseId={lastClosedPeriod.id}
                periodLabel={lastClosedPeriod.periodLabel}
                currentSpreadsheetId={lastClosedPeriod.gasSpreadsheetId}
                canEdit={permissions.GAS_SPREADSHEET}
                serviceAccountEmail={serviceAccountEmail}
              />
            </SectionBlock>
          )}

        <SectionBlock title="従業員別月次勤怠">
          <p className="mb-3 text-xs text-muted-foreground">
            従業員名をクリックすると、その人の1ヶ月分の出退勤一覧を表示します。
            {session.role === "OWNER" && period.status === "open" && (
              <> オーナーは一覧から直接修正・追加できます。</>
            )}
          </p>
          <MonthlySummariesTable
            summaries={summaries}
            dailyByEmployee={dailyByEmployee}
            periodLabel={period.label}
            periodStart={period.start}
            periodEnd={period.end}
            stores={stores}
            isOwner={session.role === "OWNER"}
            periodOpen={period.status === "open"}
          />
        </SectionBlock>
      </div>
    </AdminShell>
  );
}
