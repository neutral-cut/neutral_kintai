import { getPayrollPeriodContainingDate } from "@/lib/monthly/period";
import { hasSheetsCredentials, getSheetsClient } from "@/lib/sheets/client";
import { parseSpreadsheetIdInput } from "@/lib/sheets/spreadsheet-id";
import {
  findSalesSheetRowNumber,
  SALES_SHEET_DATA_RANGE_SUFFIX,
  SALES_SHEET_MANUAL_ENTRY_NOTE,
  SALES_SHEET_NOT_CONFIGURED_NOTE,
} from "@/lib/sales/sheet-date";
import { buildSalesSheetTabName } from "@/lib/sales/tab-name";
import { formatJstDateKey } from "@/lib/time/dates";
import { prisma } from "@/lib/prisma";

export type SalesSheetWriteResult = {
  synced: boolean;
  sheetNote: string | null;
};

export async function writeDailySalesToSheet(input: {
  employeeId: string;
  workDateKey: string;
  amount: number;
  customerCount: number;
}): Promise<SalesSheetWriteResult> {
  const employee = await prisma.employee.findUnique({
    where: { id: input.employeeId },
    select: {
      fullName: true,
      salesSpreadsheetId: true,
    },
  });

  if (!employee?.salesSpreadsheetId) {
    return { synced: false, sheetNote: SALES_SHEET_NOT_CONFIGURED_NOTE };
  }

  if (!hasSheetsCredentials()) {
    return { synced: false, sheetNote: SALES_SHEET_MANUAL_ENTRY_NOTE };
  }

  const spreadsheetId = parseSpreadsheetIdInput(employee.salesSpreadsheetId);
  if (!spreadsheetId) {
    return { synced: false, sheetNote: SALES_SHEET_MANUAL_ENTRY_NOTE };
  }

  const period = getPayrollPeriodContainingDate(input.workDateKey);
  const tabName = buildSalesSheetTabName(period.startDate);
  const range = `'${tabName}'!${SALES_SHEET_DATA_RANGE_SUFFIX}`;

  try {
    const sheets = getSheetsClient();
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range,
    }, { timeout: 10_000, retry: false });

    const rows = (response.data.values ?? []) as unknown[][];
    const rowNumber = findSalesSheetRowNumber(
      rows,
      input.workDateKey,
      period.startDate,
      period.endDate,
    );

    if (!rowNumber) {
      console.warn("[sales-sheet-sync] row not found", {
        employeeId: input.employeeId,
        workDateKey: input.workDateKey,
        tabName,
        rowsFetched: rows.length,
      });
      return { synced: false, sheetNote: SALES_SHEET_MANUAL_ENTRY_NOTE };
    }

    const updateResponse = await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `'${tabName}'!C${rowNumber}:D${rowNumber}`,
      valueInputOption: "USER_ENTERED",
      requestBody: {
        values: [[input.amount, input.customerCount]],
      },
    }, { timeout: 10_000, retry: false });

    console.log("[sales-sheet-sync] write ok", {
      employeeId: input.employeeId,
      workDateKey: input.workDateKey,
      tabName,
      spreadsheetId,
      rowNumber,
      values: [input.amount, input.customerCount],
      updatedRange: updateResponse.data.updatedRange,
      updatedCells: updateResponse.data.updatedCells,
    });

    return { synced: true, sheetNote: null };
  } catch (error) {
    console.error("[sales-sheet-sync] write failed", {
      employeeId: input.employeeId,
      workDateKey: input.workDateKey,
      tabName,
      spreadsheetId,
      error: error instanceof Error ? error.name : "Unknown",
    });
    return { synced: false, sheetNote: SALES_SHEET_MANUAL_ENTRY_NOTE };
  }
}

export async function writeKioskSalesToSheet(
  employeeId: string,
  amount: number,
  customerCount: number,
  workDateKey = formatJstDateKey(new Date()),
): Promise<SalesSheetWriteResult> {
  return writeDailySalesToSheet({
    employeeId,
    workDateKey,
    amount,
    customerCount,
  });
}
