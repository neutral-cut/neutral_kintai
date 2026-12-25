import { isAuthorizedCron } from "@/lib/auth/cron";
import { prisma } from "@/lib/prisma";
import { reconcileClosedRegisterSales } from "@/lib/sales/register-sheet-resync";
import { formatJstDateKey } from "@/lib/time/dates";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 240;

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return Response.json({ error: "権限がありません" }, { status: 401 });
  try {
    const now = new Date();
    // Leave the immediate clock-out write time to finish before reconciliation.
    const result = await reconcileClosedRegisterSales(new Date(now.getTime() - 60_000));
    const where = { action: "REGISTER_SHEET_CHECK", target: formatJstDateKey(now) };
    const latest = await prisma.auditLog.findFirst({ where, orderBy: { createdAt: "desc" }, select: { detail: true } });
    const detail = JSON.stringify(result);
    if (latest?.detail !== detail) {
      await prisma.auditLog.create({ data: { ...where, actorName: "個人売上自動反映", detail } });
    }
    return Response.json(result, { status: result.failed ? 503 : 200 });
  } catch {
    console.error("[register-sheet-resync] automatic check failed");
    return Response.json({ error: "個人売上を再確認できませんでした" }, { status: 503 });
  }
}
