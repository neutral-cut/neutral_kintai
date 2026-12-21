import type { SessionUser } from "@/lib/auth/types";
import type { ClosingPeriod } from "@/lib/admin/context";
import { getClosingPeriod } from "@/lib/admin/context";
import { hasAdminPermission, permissionDenied } from "@/lib/auth/permissions";
import {
  aggregateEmployeeMonths,
  aggregateStoreSummaries,
} from "@/lib/monthly/aggregate";
import { buildEmployeeGasRows } from "@/lib/monthly/gas-rows";
import {
  evaluateGasExport,
  exportGasSheets,
  formatGasExportDetail,
} from "@/lib/sheets/gas-export";
import { getGlobalUnclosedSessionCount } from "@/lib/admin/open-sessions";
import { hasSheetsCredentials, resolveSpreadsheetId } from "@/lib/sheets/client";
import { nextClosingPeriod } from "@/lib/monthly/period";
import { EMPLOYEE_ORDER_BY } from "@/lib/employee/sort-order";
import { snapshotPayrollForClose } from "@/lib/payroll/service";
import { prisma } from "@/lib/prisma";
import { isPayrollFileAutomationConfigured, registerAutomaticPayrollSheet } from "@/lib/sheets/payroll-registry";

export type GasSyncStatus = "success" | "skipped" | "failed" | "partial";

export type CloseMonthlyResult =
  | {
      ok: true;
      message: string;
      gasSynced: boolean;
      gasStatus: GasSyncStatus;
      gasDetail?: string;
    }
  | {
      ok: false;
      error: string;
      status: number;
    };

async function getOpenPeriod(): Promise<ClosingPeriod & { id: string }> {
  const period = await getClosingPeriod();
  if (!period.id) {
    throw new Error("締め期間が設定されていません");
  }
  if (period.status === "closed") {
    throw new Error("この期間はすでに確定済みです");
  }
  return { ...period, id: period.id };
}

export async function closeMonthlyPeriod(
  reviewer: SessionUser | { system: true },
): Promise<CloseMonthlyResult> {
  if (!("system" in reviewer)) {
    if (!(await hasAdminPermission(reviewer, "MONTHLY_CLOSE"))) {
      return permissionDenied("月次確定");
    }
  }

  const actor = "system" in reviewer
    ? { userId: null, displayName: "自動確定" }
    : { userId: reviewer.userId, displayName: reviewer.displayName };

  let period: ClosingPeriod & { id: string };
  try {
    period = await getOpenPeriod();
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "締め期間が不正です",
      status: 409,
    };
  }

  const pendingCorrections = await prisma.correction.count({
    where: { status: "PENDING" },
  });

  if (pendingCorrections > 0) {
    return {
      ok: false,
      error: `承認待ちの修正申請が${pendingCorrections}件あります。確定前に処理してください。`,
      status: 409,
    };
  }

  const unclosedSessions = await getGlobalUnclosedSessionCount();
  if (unclosedSessions > 0) {
    return {
      ok: false,
      error: `退勤未入力の勤務日が${unclosedSessions}件あります。確定前に対応してください。`,
      status: 409,
    };
  }

  if (isPayrollFileAutomationConfigured()) {
    try {
      period.gasSpreadsheetId = await registerAutomaticPayrollSheet(period);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "給与ファイルの準備が未完了です", status: 409 };
    }
  }

  const employees = await prisma.employee.findMany({
    where: { isActive: true },
    select: {
      id: true,
      name: true,
      fullName: true,
      gasSheetName: true,
    },
    orderBy: EMPLOYEE_ORDER_BY,
  });

  const employeeIds = employees.map((employee) => employee.id);
  const [monthlyAggregateMap, storeAggregates] = await Promise.all([
    aggregateEmployeeMonths(employeeIds, period),
    aggregateStoreSummaries(employeeIds, period),
  ]);
  const monthlyAggregates = employees.map(
    (employee) =>
      monthlyAggregateMap.get(employee.id) ?? {
        employeeId: employee.id,
        workingDays: 0,
        totalMinutes: 0,
        regularMinutes: 0,
        overtimeMinutes: 0,
        paidLeaveDays: 0,
      },
  );

  const gasRowsByEmployee = await Promise.all(
    employees.map(async (employee) => ({
      ...employee,
      rows: await buildEmployeeGasRows(employee.id, period),
    })),
  );

  try {
    await prisma.$transaction(async (tx) => {
    const closed = await tx.monthlyClose.updateMany({
      where: { id: period.id, status: "OPEN" },
      data: {
        status: "CLOSED",
        closedAt: new Date(),
        closedById: actor.userId,
      },
    });

    if (closed.count === 0) {
      throw new Error("この期間はすでに確定済みです");
    }

    await tx.monthlySummary.deleteMany({
      where: { monthlyCloseId: period.id },
    });
    await tx.storeSummary.deleteMany({
      where: { monthlyCloseId: period.id },
    });

    await tx.monthlySummary.createMany({
      data: monthlyAggregates
        .filter((item) => item.workingDays > 0 || item.paidLeaveDays > 0)
        .map((item) => ({
          monthlyCloseId: period.id,
          employeeId: item.employeeId,
          workingDays: item.workingDays,
          totalMinutes: item.totalMinutes,
          regularMinutes: item.regularMinutes,
          overtimeMinutes: item.overtimeMinutes,
          paidLeaveDays: item.paidLeaveDays,
        })),
    });

    if (storeAggregates.length > 0) {
      await tx.storeSummary.createMany({
        data: storeAggregates.map((item) => ({
          monthlyCloseId: period.id,
          employeeId: item.employeeId,
          storeId: item.storeId,
          workMinutes: item.workMinutes,
          overtimeMinutes: item.overtimeMinutes,
          moveMinutes: item.moveMinutes,
        })),
      });
    }

    await snapshotPayrollForClose(tx, period.id, period, employeeIds);

    await tx.auditLog.create({
      data: {
        userId: actor.userId,
        actorName: actor.displayName,
        action: "MONTHLY_CLOSED",
        target: period.label,
        detail: `${employees.length}名分を確定`,
      },
    });

    const next = nextClosingPeriod(period.endDate);
    await tx.monthlyClose.upsert({
      where: {
        startDate_endDate: {
          startDate: next.startDate,
          endDate: next.endDate,
        },
      },
      create: {
        periodLabel: next.label,
        startDate: next.startDate,
        endDate: next.endDate,
        status: "OPEN",
      },
      update: {
        periodLabel: next.label,
        status: "OPEN",
      },
    });
    });
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "月次確定に失敗しました",
      status: 409,
    };
  }

  let gasSynced = false;
  let gasStatus: GasSyncStatus = "skipped";
  let gasDetail = "Sheets 認証未設定のためスキップしました";

  if (!hasSheetsCredentials()) {
    // gasDetail already set
  } else if (!period.gasSpreadsheetId?.trim()) {
    gasDetail = "この締め期間の給与シート URL 未登録のためスキップしました";
  } else {
    try {
      const spreadsheetId = resolveSpreadsheetId(period.gasSpreadsheetId);
      const exportResult = await exportGasSheets(gasRowsByEmployee, spreadsheetId, {
        periodSheetName: period.label,
      });
      const outcome = evaluateGasExport(gasRowsByEmployee, exportResult);
      gasDetail = formatGasExportDetail(exportResult);

      if (outcome === "success" || gasRowsByEmployee.every(employee => employee.rows.length === 0)) {
        await prisma.monthlyClose.update({
          where: { id: period.id },
          data: { gasSyncedAt: new Date() },
        });
        gasSynced = true;
        gasStatus = "success";

        await prisma.auditLog.create({
          data: {
            userId: actor.userId,
            actorName: actor.displayName,
            action: "GAS_SYNCED",
            target: period.label,
            detail: gasDetail,
          },
        });
      } else if (outcome === "no_targets") {
        gasStatus = "skipped";
        gasDetail = `${gasDetail}（書き込み対象の勤務データがありません）`;
      } else {
        gasStatus = "partial";
        gasDetail = `${gasDetail}（一部のみ書き込み — GAS再連携が必要です）`;
      }
    } catch (error) {
      gasStatus = "failed";
      gasDetail =
        error instanceof Error
          ? `GAS連携失敗: ${error.message}`
          : "GAS連携に失敗しました";
    }
  }

  return {
    ok: true,
    message: `${period.label} を確定しました`,
    gasSynced,
    gasStatus,
    gasDetail,
  };
}
