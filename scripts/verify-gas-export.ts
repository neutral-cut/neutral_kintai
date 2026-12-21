import assert from "node:assert/strict";
import { google } from "googleapis";
import { ensurePeriodSheetTab, exportGasSheets } from "../lib/sheets/gas-export";
import type { GasSheetRow } from "../lib/sheets/types";

async function main() {
  const originalSheets = google.sheets;
  const originalCredentials = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
    client_email: "test@example.invalid", private_key: "test-only",
  });
  let headerMode: "valid" | "missing" | "wrong" = "valid";
  const writes: Array<{ range: string; values?: unknown[][] }> = [];
  const structuralWrites: unknown[] = [];
  const summary = "2026年11-12月";
  const sheets = {
    spreadsheets: {
      get: async () => ({ data: { sheets: [
        { properties: { title: "矢島", sheetId: 1 } },
        { properties: { title: summary, sheetId: 2 } },
      ] } }),
      batchUpdate: async (input: { requestBody: { requests: unknown[] } }) => {
        structuralWrites.push(...input.requestBody.requests);
        return { data: { replies: [{ duplicateSheet: { properties: { sheetId: 3 } } }] } };
      },
      values: {
        get: async ({ range }: { range: string }) => {
          if (range.endsWith("!C2:D2")) {
            if (headerMode === "missing") throw new Error("Unable to parse range");
            return { data: { values: headerMode === "valid"
              ? [["時間内(h)", "時間外(h)"]] : [["基本給与", "交通費"]] } };
          }
          if (range.endsWith("!A1:A200")) return { data: { values: [
            [summary], ["従業員"], [], ["矢島 正美"], ["坂巻 菊世"],
          ] } };
          return { data: { values: [[4900]] } };
        },
        clear: async ({ range }: { range: string }) => { writes.push({ range }); },
        update: async ({ range, requestBody }: { range: string; requestBody: { values: unknown[][] } }) => {
          writes.push({ range, values: requestBody.values });
        },
        batchUpdate: async ({ requestBody }: { requestBody: { data: Array<{ range: string; values: unknown[][] }> } }) => {
          writes.push(...requestBody.data);
        },
      },
    },
  };
  google.sheets = (() => sheets) as unknown as typeof google.sheets;
  const row: GasSheetRow = {
    dateLabel: "11月21日(土)", clockIn: "09:00", breakTime: "1:00",
    clockOut: "18:30", workHours: "8:30", regularHours: "8:00",
    overtimeHours: "0:30", actualDecimal: 8.5, regularDecimal: 8, overtimeDecimal: 0.5,
  };
  const employees = [{ id: "test", name: "矢島", fullName: "矢島 正美", gasSheetName: "矢島", rows: [row] }];
  try {
    for (const mode of ["missing", "wrong"] as const) {
      headerMode = mode;
      await assert.rejects(exportGasSheets(employees, "test-workbook", { periodSheetName: summary }));
      assert.equal(writes.length, 0, "Invalid period tabs must not change employee data");
      assert.equal(structuralWrites.length, 0);
    }
    headerMode = "valid";
    const result = await exportGasSheets([
      ...employees,
      { id: "inactive-month", name: "坂巻", fullName: "坂巻 菊世", gasSheetName: "坂巻", rows: [] },
    ], "test-workbook", { periodSheetName: summary });
    assert.deepEqual(result.syncedEmployees, ["矢島 正美"]);
    assert.deepEqual(writes.find(w => w.range === `'${summary}'!C4:D4`)?.values, [[8, 0.5]]);
    assert.deepEqual(writes.find(w => w.range === `'${summary}'!C5:D5`)?.values, [[0, ""]], "No-work employees must not retain copied hours");
    assert.deepEqual(writes.find(w => w.range === `'${summary}'!J1:J200`)?.values, [[4900]]);
    assert.ok(!writes.some(w => w.range === `'${summary}'!I4:J4`), "Salary formulas must be preserved");
    assert.deepEqual(writes.find(w => w.range === "矢島!I34:J34")?.values, [[8, 0.5]]);
    writes.length = 0;
    await ensurePeriodSheetTab("test-workbook", "2026年12-1月", summary);
    assert.equal(writes[0]?.range, "'2026年12-1月'!C3:D200", "New period preparation must preserve salary and commute columns");
    console.log("PASS: missing/wrong tabs cause no writes; hours, salary formulas, commute, and next-period ranges verified");
  } finally {
    google.sheets = originalSheets;
    if (originalCredentials === undefined) delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    else process.env.GOOGLE_SERVICE_ACCOUNT_JSON = originalCredentials;
  }
}

main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
