import type { SessionUser } from "@/lib/auth/types";
import type { ClosingPeriod } from "@/lib/admin/context";
import { hasAdminPermission, permissionDenied } from "@/lib/auth/permissions";
import { buildEmployeeGasRows } from "@/lib/monthly/gas-rows";
import {
  evaluateGasExport,
  exportGasSheets,
  formatGasExportDetail,
} from "@/lib/sheets/gas-export";
import { hasSheetsCredentials, resolveSpreadsheetId } from "@/lib/sheets/client";
import { EMPLOYEE_ORDER_BY } from "@/lib/employee/sort-order";
import { prisma } from "@/lib/prisma";
import type { MonthlyClose } from "@prisma/client";

export type GasSyncResult =
  | {
      ok: true;
      message: string;
      gasDetail: string;
    }
  | {
      ok: false;
      error: string;
      status: number;
    };

async function findClosedPeriodForGasSync(
  monthlyCloseId?: string,
): Promise<MonthlyClose | null> {
  if (monthlyCloseId) {
    return prisma.monthlyClose.findUnique({ where: { id: monthlyCloseId } });
  }

  const withData = {
    monthlySummaries: { some: { workingDays: { gt: 0 } } },
  };

  return (
    (await prisma.monthlyClose.findFirst({
      where: { status: "CLOSED", gasSyncedAt: null, ...withData },
      orderBy: { endDate: "desc" },
    })) ??
    (await prisma.monthlyClose.findFirst({
      where: { status: "CLOSED", ...withData },
      orderBy: { endDate: "desc" },
    })) ??
    (await prisma.monthlyClose.findFirst({
      where: { status: "CLOSED" },
      orderBy: { endDate: "desc" },
    }))
  );
}

export async function resyncGasForClosedPeriod(
  reviewer: SessionUser | { system: true },
  monthlyCloseId?: string,
): Promise<GasSyncResult> {
  if (!("system" in reviewer) && !(await hasAdminPermission(reviewer, "GAS_RESYNC"))) {
    return permissionDenied("GAS連携");
  }
  if ("system" in reviewer && !monthlyCloseId) {
    return { ok: false, error: "自動再連携には対象期間の指定が必要です", status: 400 };
  }

  if (!hasSheetsCredentials()) {
    return {
      ok: false,
      error:
        "Sheets 認証が未設定です。Vercel の GOOGLE_SERVICE_ACCOUNT_JSON を確認してください。",
      status: 503,
    };
  }

  const period = await findClosedPeriodForGasSync(monthlyCloseId);

  if (!period || period.status !== "CLOSED") {
    return { ok: false, error: "確定済みの締め期間が見つかりません", status: 404 };
  }

  let spreadsheetId: string;
  try {
    if (!period.gasSpreadsheetId?.trim()) {
      throw new Error("この締め期間の給与シート URL を登録してください。");
    }
    spreadsheetId = resolveSpreadsheetId(period.gasSpreadsheetId);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "給与シートが未設定です",
      status: 409,
    };
  }

  const closingPeriod: ClosingPeriod = {
    id: period.id,
    label: period.periodLabel,
    start: "",
    end: "",
    status: "closed",
    startDate: period.startDate,
    endDate: period.endDate,
    gasSpreadsheetId: period.gasSpreadsheetId,
  };

  const employees = await prisma.employee.findMany({
    where: { isActive: true },
    select: { id: true, name: true, fullName: true, gasSheetName: true },
    orderBy: EMPLOYEE_ORDER_BY,
  });

  const gasRowsByEmployee = await Promise.all(
    employees.map(async (employee) => ({
      ...employee,
      rows: await buildEmployeeGasRows(employee.id, closingPeriod),
    })),
  );

  try {
    const exportResult = await exportGasSheets(
      gasRowsByEmployee,
      spreadsheetId,
      { periodSheetName: period.periodLabel },
    );

    const outcome = evaluateGasExport(gasRowsByEmployee, exportResult);
    const gasDetail = formatGasExportDetail(exportResult);

    const emptyPeriod = gasRowsByEmployee.every(employee => employee.rows.length === 0);
    if (outcome === "no_targets" && !emptyPeriod) {
      return {
        ok: false,
        error: `${period.periodLabel}: 書き込める従業員がいません。${gasDetail}`,
        status: 409,
      };
    }

    if (outcome !== "success" && !emptyPeriod) {
      return {
        ok: false,
        error: `${period.periodLabel}: 一部の従業員のみ書き込みました。${gasDetail}`,
        status: 409,
      };
    }

    await prisma.monthlyClose.update({
      where: { id: period.id },
      data: { gasSyncedAt: new Date() },
    });

    await prisma.auditLog.create({
      data: {
        userId: "system" in reviewer ? null : reviewer.userId,
        actorName: "system" in reviewer ? "自動確定" : reviewer.displayName,
        action: "GAS_SYNCED",
        target: period.periodLabel,
        detail: gasDetail,
      },
    });

    return {
      ok: true,
      message: `${period.periodLabel} の GAS シートを更新しました`,
      gasDetail,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? `GAS連携失敗: ${error.message}`
          : "GAS連携に失敗しました",
      status: 500,
    };
  }
}
