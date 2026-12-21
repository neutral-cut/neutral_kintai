import { getClosingPeriod } from "@/lib/admin/context";
import { getGlobalUnclosedSessionCount } from "@/lib/admin/open-sessions";
import { closeMonthlyPeriod } from "@/lib/monthly/close";
import { isClosingPeriodEnded } from "@/lib/monthly/period";
import { prisma } from "@/lib/prisma";
import { registerAutomaticPayrollSheet } from "@/lib/sheets/payroll-registry";
import { resyncGasForClosedPeriod } from "@/lib/monthly/gas-sync";
import { runAutoClose, type AutoCloseRunResult } from "@/lib/monthly/auto-close-runner";
export type { AutoCloseRunResult } from "@/lib/monthly/auto-close-runner";
import { formatJstDateKey } from "@/lib/time/dates";

const BLOCKED_ACTION = "AUTO_MONTHLY_CLOSE_BLOCKED";
const DONE_ACTION = "AUTO_MONTHLY_CLOSE_DONE";
const FAILED_ACTION = "AUTO_MONTHLY_CLOSE_FAILED";

const NOTICE_ACTIONS = [BLOCKED_ACTION, DONE_ACTION, FAILED_ACTION] as const;

export type AutoCloseNotice = {
  tone: "warning" | "success" | "destructive";
  title: string;
  body: string;
  href?: string;
  actionLabel?: string;
};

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
  return runAutoClose({
    latestUnsynced: async () => {
      // Retry only the latest closed period. Old, intentionally unexported history
      // must never overwrite an archived workbook.
      const period = await prisma.monthlyClose.findFirst({
        where: { status: "CLOSED" }, orderBy: { endDate: "desc" },
      });
      return period && !period.gasSyncedAt && isClosingPeriodEnded(period.endDate, todayKey)
        ? { id: period.id, label: period.periodLabel } : null;
    },
    retry: async id => {
      const result = await resyncGasForClosedPeriod({ system: true }, id);
      return { ok: result.ok, message: result.ok ? `${result.message}。${result.gasDetail}` : result.error };
    },
    current: async () => {
      const period = await getClosingPeriod();
      return { id: period.id, label: period.label, open: period.status === "open", ended: isClosingPeriodEnded(period.endDate, todayKey) };
    },
    blockers: async () => {
      const [pending, unclosed] = await Promise.all([
        prisma.correction.count({ where: { status: "PENDING" } }),
        getGlobalUnclosedSessionCount(),
      ]);
      return [pending ? `承認待ちの修正申請が${pending}件` : null, unclosed ? `退勤未入力の勤務日が${unclosed}件` : null]
        .filter((reason): reason is string => reason != null);
    },
    prepare: async id => {
      const period = await prisma.monthlyClose.findUniqueOrThrow({ where: { id } });
      await registerAutomaticPayrollSheet({ ...period, label: period.periodLabel });
    },
    close: async () => {
      const result = await closeMonthlyPeriod({ system: true });
      return result.ok
        ? { ok: true, synced: result.gasSynced, message: [result.message, result.gasDetail].filter(Boolean).join("。") }
        : { ok: false, synced: false, message: result.error };
    },
    record: async (status, label, message) => recordAutoClose({
      action: status === "closed" ? DONE_ACTION : status === "blocked" ? BLOCKED_ACTION : FAILED_ACTION,
      target: label, detail: message,
    }),
  });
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
