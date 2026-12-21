import { prisma } from "@/lib/prisma";
import { getSheetsClient } from "@/lib/sheets/client";
import { formatJstDateKey } from "@/lib/time/dates";

export const PAYROLL_REGISTRY_TAB = "勤怠連携台帳";

export function isPayrollFileAutomationConfigured(): boolean {
  return Boolean(process.env.GOOGLE_PAYROLL_REGISTRY_SPREADSHEET_ID?.trim());
}

type Period = {
  id: string;
  label: string;
  startDate: Date;
  endDate: Date;
  gasSpreadsheetId: string | null;
};

export function findRegistrySpreadsheet(
  rows: unknown[][],
  startKey: string,
  endKey: string,
): string | null {
  const matches = rows.slice(1).filter(row => row[0] === startKey && row[1] === endKey);
  if (matches.length > 1) throw new Error("同じ締め期間の給与ファイルが複数登録されています。連携を止めました。");
  const row = matches[0];
  if (!row || row[5] !== "READY") return null;
  const id = String(row[3] ?? "");
  if (!/^[A-Za-z0-9_-]{20,}$/.test(id)) throw new Error("自動作成台帳の給与ファイルIDが不正です。");
  return id;
}

export async function registerAutomaticPayrollSheet(period: Period): Promise<string> {
  const registryId = process.env.GOOGLE_PAYROLL_REGISTRY_SPREADSHEET_ID?.trim();
  const sheets = getSheetsClient();
  let id = period.gasSpreadsheetId?.trim() || null;
  if (!id) {
    if (!registryId) throw new Error("給与ファイル自動作成の初期設定が未完了です。");
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: registryId,
      range: `'${PAYROLL_REGISTRY_TAB}'!A1:I500`,
      valueRenderOption: "UNFORMATTED_VALUE",
    });
    id = findRegistrySpreadsheet(response.data.values ?? [], formatJstDateKey(period.startDate), formatJstDateKey(period.endDate));
  }
  if (!id) throw new Error(`${period.label} の給与ファイル自動作成待ちです。次の定期実行で再確認します。`);

  // Reading both the tab and expected headers also verifies service-account sharing.
  const header = await sheets.spreadsheets.values.get({
    spreadsheetId: id,
    range: `'${period.label.replace(/'/g, "''")}'!C2:D2`,
  });
  if (header.data.values?.[0]?.[0] !== "時間内(h)" || header.data.values?.[0]?.[1] !== "時間外(h)") {
    throw new Error("自動作成された給与ファイルの期間・見出しを確認できませんでした。");
  }
  const spreadsheetId = id;
  await prisma.$transaction(async tx => {
    const reused = await tx.monthlyClose.findFirst({
      where: { gasSpreadsheetId: spreadsheetId, id: { not: period.id } }, select: { id: true },
    });
    if (reused) throw new Error("別の締め期間と同じ給与ファイルのため連携を止めました。");
    const updated = await tx.monthlyClose.updateMany({
      where: { id: period.id, gasSpreadsheetId: null }, data: { gasSpreadsheetId: spreadsheetId },
    });
    if (!updated.count) {
      const current = await tx.monthlyClose.findUniqueOrThrow({ where: { id: period.id } });
      if (current.gasSpreadsheetId !== spreadsheetId) throw new Error("給与ファイルの登録先が変更されました。再確認します。");
      return;
    }
    await tx.auditLog.create({ data: {
      actorName: "自動確定", action: "GAS_SPREADSHEET_SET", target: period.label,
      detail: `自動作成台帳から給与ファイルを登録: ${id}`,
    } });
  });
  return id;
}
