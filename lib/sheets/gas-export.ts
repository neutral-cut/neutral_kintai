import type { GasSheetRow } from "@/lib/sheets/types";
import {
  gasSheetPayrollDecimalValues,
  gasSheetRowToValues,
} from "@/lib/sheets/types";
import { getSheetsClient } from "@/lib/sheets/client";
import {
  gasSheetCommutePreserveRange,
  gasSheetDataClearRange,
  gasSheetPeriodCommutePreserveRange,
  gasSheetPeriodSummaryHoursRange,
  gasSheetPeriodSummaryNameColumnRange,
  gasSheetPayrollDecimalTailClearRange,
  gasSheetPayrollDecimalTotalsRange,
  gasSheetDataEndRow,
  GAS_SHEET_DATA_START_ROW,
  quoteSheetName,
} from "@/lib/sheets/layout";

async function ensureSheetTab(
  sheetName: string,
  spreadsheetId: string,
): Promise<void> {
  const sheets = getSheetsClient();

  const spreadsheet = await sheets.spreadsheets.get({ spreadsheetId });
  const exists = spreadsheet.data.sheets?.some(
    (sheet) => sheet.properties?.title === sheetName,
  );

  if (exists) return;

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          addSheet: {
            properties: { title: sheetName },
          },
        },
      ],
    },
  });
}

async function readSheetValues(
  spreadsheetId: string,
  range: string,
): Promise<(string | number)[][] | null> {
  const sheets = getSheetsClient();
  const response = await sheets.spreadsheets.values.get({ spreadsheetId, range });
  return response.data.values ?? null;
}

async function writeSheetValues(
  spreadsheetId: string,
  range: string,
  values: (string | number)[][],
  valueInputOption: "RAW" | "USER_ENTERED",
): Promise<void> {
  const sheets = getSheetsClient();
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range,
    valueInputOption,
    requestBody: { values },
  });
}

export async function deleteGasSheetTab(
  spreadsheetId: string,
  tabName: string,
): Promise<boolean> {
  const sheets = getSheetsClient();
  const spreadsheet = await sheets.spreadsheets.get({ spreadsheetId });
  const sheet = spreadsheet.data.sheets?.find(
    (item) => item.properties?.title === tabName,
  );
  const sheetId = sheet?.properties?.sheetId;
  if (sheetId == null) return false;

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [{ deleteSheet: { sheetId } }],
    },
  });
  return true;
}

export async function writeEmployeeGasSheet(
  sheetName: string,
  rows: GasSheetRow[],
  spreadsheetId: string,
): Promise<void> {
  await ensureSheetTab(sheetName, spreadsheetId);

  const sheets = getSheetsClient();
  const commuteRange = gasSheetCommutePreserveRange(sheetName);
  const preservedCommute = await readSheetValues(spreadsheetId, commuteRange);

  await sheets.spreadsheets.values.clear({
    spreadsheetId,
    range: gasSheetDataClearRange(sheetName),
  });

  if (rows.length === 0) {
    if (preservedCommute && preservedCommute.length > 0) {
      await writeSheetValues(
        spreadsheetId,
        commuteRange,
        preservedCommute,
        "USER_ENTERED",
      );
    }
    return;
  }

  const values = rows.map((row) => gasSheetRowToValues(row));
  const payrollDecimals = rows.map((row) => gasSheetPayrollDecimalValues(row));

  await writeSheetValues(
    spreadsheetId,
    `${sheetName}!A${GAS_SHEET_DATA_START_ROW}`,
    values,
    "USER_ENTERED",
  );

  await writeSheetValues(
    spreadsheetId,
    `${sheetName}!I${GAS_SHEET_DATA_START_ROW}`,
    payrollDecimals,
    "RAW",
  );

  const lastDataRow = GAS_SHEET_DATA_START_ROW + rows.length - 1;
  const tailStartRow = lastDataRow + 1;
  if (tailStartRow <= gasSheetDataEndRow()) {
    await sheets.spreadsheets.values.clear({
      spreadsheetId,
      range: gasSheetPayrollDecimalTailClearRange(sheetName, tailStartRow),
    });
  }

  const regularTotal = rows.reduce((sum, row) => sum + row.regularDecimal, 0);
  const overtimeTotal = rows.reduce((sum, row) => sum + row.overtimeDecimal, 0);

  await writeSheetValues(
    spreadsheetId,
    gasSheetPayrollDecimalTotalsRange(sheetName),
    [[regularTotal, overtimeTotal]],
    "RAW",
  );

  if (preservedCommute && preservedCommute.length > 0) {
    await writeSheetValues(
      spreadsheetId,
      commuteRange,
      preservedCommute,
      "USER_ENTERED",
    );
  }
}

export type GasExportResult = {
  syncedEmployees: string[];
  skippedNoSheetName: string[];
  skippedNoRows: string[];
};

export type GasExportOutcome = "success" | "partial" | "no_targets";

export function evaluateGasExport(
  employees: Array<{
    fullName: string;
    gasSheetName: string | null;
    rows: GasSheetRow[];
  }>,
  result: GasExportResult,
): GasExportOutcome {
  const targets = employees.filter(
    (employee) => employee.gasSheetName && employee.rows.length > 0,
  );
  if (targets.length === 0) return "no_targets";

  const allSynced = targets.every((employee) =>
    result.syncedEmployees.includes(employee.fullName),
  );
  return allSynced ? "success" : "partial";
}

function formatGasExportDetail(result: GasExportResult): string {
  let detail = `GAS連携: ${result.syncedEmployees.length}名`;
  if (result.skippedNoSheetName.length > 0) {
    detail += `（GASシート名未設定: ${result.skippedNoSheetName.join("、")}）`;
  }
  if (result.skippedNoRows.length > 0) {
    detail += `（勤務データなし: ${result.skippedNoRows.join("、")}）`;
  }
  return detail;
}

export { formatGasExportDetail };

type PeriodSummaryEntry = {
  identifiers: string[];
  regularTotal: number;
  overtimeTotal: number;
};

function normalizeSheetLabel(value: string): string {
  return value.replace(/\s/g, "").trim();
}

function findRowByIdentifiers(
  nameColumn: (string | number)[][],
  identifiers: string[],
): number | null {
  const normalizedIds = identifiers
    .map((id) => normalizeSheetLabel(id))
    .filter(Boolean);

  for (let index = 0; index < nameColumn.length; index += 1) {
    const raw = String(nameColumn[index]?.[0] ?? "").trim();
    if (!raw) continue;

    const normalized = normalizeSheetLabel(raw);
    if (
      normalizedIds.some(
        (id) => normalized.includes(id) || id.includes(normalized),
      )
    ) {
      return index + 1;
    }
  }

  return null;
}

async function syncPeriodSummarySheet(
  spreadsheetId: string,
  periodSheetName: string,
  entries: PeriodSummaryEntry[],
): Promise<void> {
  const nameColumn = await readSheetValues(
    spreadsheetId,
    gasSheetPeriodSummaryNameColumnRange(periodSheetName),
  );
  if (!nameColumn) return;

  const sheets = getSheetsClient();
  const batchData: Array<{ range: string; values: (string | number)[][] }> =
    [];

  for (const entry of entries) {
    const row = findRowByIdentifiers(nameColumn, entry.identifiers);
    if (!row) continue;

    batchData.push({
      range: gasSheetPeriodSummaryHoursRange(periodSheetName, row),
      values: [
        [
          entry.regularTotal,
          entry.overtimeTotal > 0 ? entry.overtimeTotal : "",
        ],
      ],
    });
  }

  if (batchData.length === 0) return;

  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: {
      valueInputOption: "RAW",
      data: batchData,
    },
  });
}

export async function exportGasSheets(
  employees: Array<{
    id: string;
    name: string;
    fullName: string;
    gasSheetName: string | null;
    rows: GasSheetRow[];
  }>,
  spreadsheetId: string,
  options?: { periodSheetName?: string },
): Promise<GasExportResult> {
  const syncedEmployees: string[] = [];
  const skippedNoSheetName: string[] = [];
  const skippedNoRows: string[] = [];
  const periodSheetName = options?.periodSheetName?.trim();
  const periodSummaryEntries: PeriodSummaryEntry[] = [];

  // Validate the period tab before touching any employee's attendance data.
  // A copied workbook may still have last month's tab name and layout.
  if (periodSheetName) {
    const headers = await readSheetValues(
      spreadsheetId,
      `${quoteSheetName(periodSheetName)}!C2:D2`,
    );
    if (headers?.[0]?.[0] !== "時間内(h)" || headers?.[0]?.[1] !== "時間外(h)") {
      throw new Error(`給与サマリー「${periodSheetName}」のC2:D2に時間内(h)・時間外(h)の見出しが必要です。個人別勤怠は更新していません。`);
    }
  }

  let preservedPeriodCommute: (string | number)[][] | null = null;
  if (periodSheetName) {
    try {
      preservedPeriodCommute = await readSheetValues(
        spreadsheetId,
        gasSheetPeriodCommutePreserveRange(periodSheetName),
      );
    } catch {
      // 期間サマリーシートが無い場合はスキップ
    }
  }

  for (const employee of employees) {
    if (!employee.gasSheetName) {
      skippedNoSheetName.push(employee.fullName);
      continue;
    }

    if (employee.rows.length === 0) {
      skippedNoRows.push(employee.fullName);
      continue;
    }

    await writeEmployeeGasSheet(employee.gasSheetName, employee.rows, spreadsheetId);
    syncedEmployees.push(employee.fullName);

    periodSummaryEntries.push({
      identifiers: [
        employee.gasSheetName,
        employee.name,
        employee.fullName,
        employee.fullName.split(/\s+/)[0] ?? "",
      ],
      regularTotal: employee.rows.reduce(
        (sum, row) => sum + row.regularDecimal,
        0,
      ),
      overtimeTotal: employee.rows.reduce(
        (sum, row) => sum + row.overtimeDecimal,
        0,
      ),
    });
  }

  if (periodSheetName && periodSummaryEntries.length > 0) {
    await syncPeriodSummarySheet(
      spreadsheetId,
      periodSheetName,
      periodSummaryEntries,
    );
  }

  if (
    periodSheetName &&
    preservedPeriodCommute &&
    preservedPeriodCommute.length > 0
  ) {
    await writeSheetValues(
      spreadsheetId,
      gasSheetPeriodCommutePreserveRange(periodSheetName),
      preservedPeriodCommute,
      "USER_ENTERED",
    );
  }

  return { syncedEmployees, skippedNoSheetName, skippedNoRows };
}

/** 次の期間の給与シートタブを用意する。既にあれば何もしない。 */
export async function ensurePeriodSheetTab(
  spreadsheetId: string,
  tabName: string,
  sourceTabName?: string,
): Promise<string> {
  const sheets = getSheetsClient();
  const spreadsheet = await sheets.spreadsheets.get({ spreadsheetId });
  const existing = spreadsheet.data.sheets ?? [];

  if (existing.some((sheet) => sheet.properties?.title === tabName)) {
    return `タブ「${tabName}」は既にあります`;
  }

  const source = sourceTabName
    ? existing.find((sheet) => sheet.properties?.title === sourceTabName)
    : undefined;
  const sourceSheetId = source?.properties?.sheetId;

  if (sourceSheetId != null) {
    const duplicated = await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            duplicateSheet: {
              sourceSheetId,
              newSheetName: tabName,
            },
          },
        ],
      },
    });

    const duplicatedId =
      duplicated.data.replies?.[0]?.duplicateSheet?.properties?.sheetId;
    if (duplicatedId == null) {
      throw new Error(`タブ「${tabName}」を複製できませんでした`);
    }

    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            updateSheetProperties: {
              properties: { sheetId: duplicatedId, title: tabName },
              fields: "title",
            },
          },
        ],
      },
    });

    await sheets.spreadsheets.values.clear({
      spreadsheetId,
      range: `${quoteSheetName(tabName)}!C3:D200`,
    });

    return `次の期間のタブ「${tabName}」を、「${sourceTabName}」から作りました`;
  }

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          addSheet: {
            properties: { title: tabName },
          },
        },
      ],
    },
  });

  return `次の期間のタブ「${tabName}」を空で作りました。元の期間タブが無かったためです`;
}
