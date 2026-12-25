import { usesRegisterSales } from "@/lib/sales/register-sales-cutover";
import { exportRegisterClockOut } from "@/lib/sales/register-sheet-resync";
import type { SalesSheetWriteResult } from "@/lib/sales/sync-to-sheet";
import { formatJstDateKey } from "@/lib/time/dates";

const failureNote = "個人売上シートへの反映を確認できません。自動で再確認します。反映されない場合は管理者へ連絡してください。";

export async function syncRegisterSalesAtClockOut(
  employeeId: string, recordedAt: Date,
): Promise<SalesSheetWriteResult | null> {
  const day = formatJstDateKey(recordedAt);
  if (!usesRegisterSales(day)) return null;
  try {
    const synced = await exportRegisterClockOut(employeeId, day);
    return { synced, sheetNote: synced ? null : failureNote };
  } catch {
    console.error("[register-sheet-sync] checkout export failed", { day });
    return { synced: false, sheetNote: failureNote };
  }
}
