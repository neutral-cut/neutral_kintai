import { getClosingPeriod } from "@/lib/admin/context";
import { getGlobalUnclosedSessionCount } from "@/lib/admin/open-sessions";
import { closeMonthlyPeriod } from "@/lib/monthly/close";
import { isClosingPeriodEnded, nextClosingPeriod } from "@/lib/monthly/period";
import { prisma } from "@/lib/prisma";
import { ensurePeriodSheetTab } from "@/lib/sheets/gas-export";
import {
  hasSheetsCredentials,
  resolveSpreadsheetId,
} from "@/lib/sheets/client";
import { formatJstDateKey } from "@/lib/time/dates";

const BLOCKED_ACTION = "AUTO_MONTHLY_CLOSE_BLOCKED";
const DONE_ACTION = "AUTO_MONTHLY_CLOSE_DONE";
const FAILED_ACTION = "AUTO_MONTHLY_CLOSE_FAILED";

const NOTICE_ACTIONS = [BLOCKED_ACTION, DONE_ACTION, FAILED_ACTION] as const;

export type AutoCloseRunResult = {
  status: "idle" | "blocked" | "closed" | "failed";
  message: string;
};

export type AutoCloseNotice = {
  tone: "warning" | "success" | "destructive";
  title: string;
  body: string;
  href?: string;
  actionLabel?: string;
};

async function prepareNextPeriodTab(input: {
  endDate: Date;
  label: string;
  gasSpreadsheetId: string | null;
}): Promise<string> {
  if (!hasSheetsCredentials()) {
    return "Sheets 認証未設定のため、次の期間のタブは作っていません";
  }
  if (!input.gasSpreadsheetId?.trim()) {
    return "給与シート URL 未登録のため、次の期間のタブは作っていません";
  }

  try {
    const spreadsheetId = resolveSpreadsheetId(input.gasSpreadsheetId);
    const next = nextClosingPeriod(input.endDate);
    return await ensurePeriodSheetTab(spreadsheetId, next.label, input.label);
  } catch (error) {
    return error instanceof Error
      ? `次の期間のタブは作れませんでした: ${error.message}`
      : "次の期間のタブは作れませんでした";
  }
}

async function recordAutoClose(input: {
  action: string;
  target: string;
  detail: string;
}): Promise<void> {
  const todayKey = formatJstDateKey(new Date());
  const latest = await prisma.auditLog.findFirst({
    where: {
      action: input.action,
      target: input.target,
      detail: input.detail,
    },
    orderBy: { createdAt: "desc" },
  });

  if (latest && formatJstDateKey(latest.createdAt) === todayKey) return;

  await prisma.auditLog.create({
    data: {
      actorName: "自動確定",
      action: input.action,
      target: input.target,
      detail: input.detail,
    },
  });
}

export async function runAutoMonthlyClose(
  todayKey = formatJstDateKey(new Date()),
): Promise<AutoCloseRunResult> {
  const period = await getClosingPeriod();
  if (!period.id || period.status !== "open") {
    return { status: "idle", message: "未確定の期間はありません" };
  }
  if (!isClosingPeriodEnded(period.endDate, todayKey)) {
    return { status: "idle", message: "期間の途中のため確定しません" };
  }

  const sheetDetail = await prepareNextPeriodTab(period);
  const [pendingCorrections, unclosedSessions] = await Promise.all([
    prisma.correction.count({ where: { status: "PENDING" } }),
    getGlobalUnclosedSessionCount(),
  ]);

  if (pendingCorrections > 0 || unclosedSessions > 0) {
    const reasons = [
      pendingCorrections > 0
        ? `承認待ちの修正申請が${pendingCorrections}件`
        : null,
      unclosedSessions > 0
        ? `退勤未入力の勤務日が${unclosedSessions}件`
        : null,
    ].filter((reason): reason is string => reason != null);
    const message = `${reasons.join("、")}あるため確定しませんでした。${sheetDetail}`;

    await recordAutoClose({
      action: BLOCKED_ACTION,
      target: period.label,
      detail: message,
    });

    return { status: "blocked", message };
  }

  const result = await closeMonthlyPeriod({ system: true });
  if (!result.ok) {
    const blocked =
      result.error.includes("承認待ち") || result.error.includes("退勤未入力");
    const message = `${result.error} ${sheetDetail}`;
    await recordAutoClose({
      action: blocked ? BLOCKED_ACTION : FAILED_ACTION,
      target: period.label,
      detail: message,
    });
    return { status: blocked ? "blocked" : "failed", message };
  }

  const message = [
    result.message,
    result.gasDetail,
    sheetDetail,
    "手当・歩合・交通費・欠勤は確定時点の金額で固定しました",
  ]
    .filter((part) => part && part.trim().length > 0)
    .join("。");

  await recordAutoClose({
    action: result.gasSynced ? DONE_ACTION : FAILED_ACTION,
    target: period.label,
    detail: message,
  });

  return { status: result.gasSynced ? "closed" : "failed", message };
}

export async function getAutoCloseNotice(
  openPeriodLabel: string | null,
): Promise<AutoCloseNotice | null> {
  const log = await prisma.auditLog.findFirst({
    where: { action: { in: [...NOTICE_ACTIONS] } },
    orderBy: { createdAt: "desc" },
  });
  if (!log) return null;

  if (log.action === BLOCKED_ACTION) {
    if (!openPeriodLabel || log.target !== openPeriodLabel) return null;
    return {
      tone: "warning",
      title: `${log.target} の自動確定は止まっています`,
      body: log.detail ?? "",
      href: "/admin/monthly",
      actionLabel: "月次勤怠を開く",
    };
  }

  const ageMs = Date.now() - log.createdAt.getTime();
  if (ageMs > 7 * 24 * 60 * 60 * 1000) return null;

  if (log.action === DONE_ACTION) {
    return {
      tone: "success",
      title: `${log.target} を自動で確定しました`,
      body: log.detail ?? "",
    };
  }

  return {
    tone: "destructive",
    title: `${log.target} の自動確定に失敗しました`,
    body: log.detail ?? "",
    href: "/admin/monthly",
    actionLabel: "月次勤怠を開く",
  };
}
