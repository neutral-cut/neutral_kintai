import { readEmployeeDailySalesForRange } from "@/lib/sales/queries";
import { usesRegisterSales } from "@/lib/sales/register-sales-cutover";
import { writeDailySalesToSheet, type SalesSheetWriteResult } from "@/lib/sales/sync-to-sheet";
import { formatJstDateKey } from "@/lib/time/dates";

const failureNote = "個人売上シートへの反映に失敗しました。管理者へ連絡してください。";

export async function syncRegisterSalesAtClockOut(
  employeeId: string, recordedAt: Date,
): Promise<SalesSheetWriteResult | null> {
  const day = formatJstDateKey(recordedAt);
  if (!usesRegisterSales(day)) return null;
  try {
    const rows = await readEmployeeDailySalesForRange([employeeId], day, day);
    const total = rows[0] ?? { amount: 0, customerCount: 0 };
    const result = await writeDailySalesToSheet({
      employeeId, workDateKey: day, amount: total.amount, customerCount: total.customerCount,
    });
    return { synced: result.synced, sheetNote: result.synced ? null : failureNote };
  } catch (error) {
    console.error("[register-sheet-sync] checkout export failed", {
      employeeId, day, error: error instanceof Error ? error.name : "Unknown",
    });
    return { synced: false, sheetNote: failureNote };
  }
}
