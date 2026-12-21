"use server";

import { redirect } from "next/navigation";
import { requireAdminSession } from "@/lib/admin/context";
import { applySheetBackfill } from "@/lib/sales/sheet-backfill";

export async function exportSalesToSheets(form: FormData) {
  const session = await requireAdminSession();
  if (session.role !== "OWNER") redirect("/admin");
  const from = String(form.get("from") ?? "");
  const through = String(form.get("through") ?? "");
  const params = new URLSearchParams({ from, through });
  try {
    const result = await applySheetBackfill(session, from, through, String(form.get("fingerprint") ?? ""));
    params.set("updated", String(result.updated));
    if (result.errors.length) params.set("error", result.errors.join(" / "));
  } catch (error) {
    params.set("error", error instanceof Error ? error.message : "同期できませんでした。");
  }
  redirect("/admin/sales/sheet-sync?" + params);
}
