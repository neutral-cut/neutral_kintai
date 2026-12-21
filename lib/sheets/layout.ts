/** 既存GAS給与シートのレイアウト（1行目=サマリー、2行目=見出し、3行目〜=日次） */
export const GAS_SHEET_SUMMARY_ROW = 1;
export const GAS_SHEET_HEADER_ROW = 2;
export const GAS_SHEET_DATA_START_ROW = 3;

/** 21日〜翌20日締めの最大日数 */
export const GAS_SHEET_MAX_DATA_ROWS = 31;
/** 合計行（I/J列の時間内・時間外合計） */
export const GAS_SHEET_TOTALS_ROW = 34;
/** 交通費（手入力）— GAS連携では上書きせず保持する */
export const GAS_SHEET_COMMUTE_COLUMN = "K";

export function quoteSheetName(sheetName: string): string {
  return `'${sheetName.replace(/'/g, "''")}'`;
}

export function gasSheetDataEndRow(): number {
  return GAS_SHEET_DATA_START_ROW + GAS_SHEET_MAX_DATA_ROWS - 1;
}

export function gasSheetDataClearRange(sheetName: string): string {
  return `${sheetName}!A${GAS_SHEET_DATA_START_ROW}:H${gasSheetDataEndRow()}`;
}

export function gasSheetPayrollDecimalTotalsRange(sheetName: string): string {
  return `${sheetName}!I${GAS_SHEET_TOTALS_ROW}:J${GAS_SHEET_TOTALS_ROW}`;
}

export function gasSheetCommutePreserveRange(sheetName: string): string {
  return `${quoteSheetName(sheetName)}!${GAS_SHEET_COMMUTE_COLUMN}${GAS_SHEET_DATA_START_ROW}:${GAS_SHEET_COMMUTE_COLUMN}${GAS_SHEET_TOTALS_ROW}`;
}

/** 期間サマリーシート（例: 2026年6-7月）の交通費列 — 従業員別1行形式 */
export function gasSheetPeriodCommutePreserveRange(periodSheetName: string): string {
  return `${quoteSheetName(periodSheetName)}!J1:J200`;
}

export function gasSheetPeriodSummaryNameColumnRange(
  periodSheetName: string,
): string {
  return `${quoteSheetName(periodSheetName)}!A1:A200`;
}

export function gasSheetPeriodSummaryHoursRange(
  periodSheetName: string,
  row: number,
): string {
  return `${quoteSheetName(periodSheetName)}!C${row}:D${row}`;
}

export function gasSheetPayrollDecimalTailClearRange(
  sheetName: string,
  firstRowToClear: number,
): string {
  return `${sheetName}!I${firstRowToClear}:J${gasSheetDataEndRow()}`;
}
