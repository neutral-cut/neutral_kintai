"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type GasSyncStatus = "success" | "skipped" | "failed" | "partial";

type Feedback = {
  tone: "success" | "warning" | "error";
  lines: string[];
};

function buildFeedback(data: {
  message?: string;
  gasStatus?: GasSyncStatus;
  gasDetail?: string;
}): Feedback {
  const gasStatus = data.gasStatus ?? "skipped";
  const detail = data.gasDetail ? [data.gasDetail] : [];
  const message = data.message ?? "確定しました";

  if (gasStatus === "success") {
    return {
      tone: "success",
      lines: ["✓ DB確定 — ✓ 給与シート反映", message, ...detail],
    };
  }

  if (gasStatus === "skipped") {
    return {
      tone: "warning",
      lines: ["✓ DB確定 — △ 給与シート未反映（スキップ）", message, ...detail],
    };
  }

  if (gasStatus === "partial") {
    return {
      tone: "warning",
      lines: ["✓ DB確定 — △ 給与シート一部のみ反映", message, ...detail],
    };
  }

  return {
    tone: "error",
    lines: ["✓ DB確定 — ✕ 給与シート反映失敗", message, ...detail],
  };
}

export function MonthlyCloseButton({
  disabled,
  canClose,
  periodLabel,
  periodStart,
  periodEnd,
  hasSpreadsheetUrl,
  pendingCorrectionsGlobal,
  unclosedSessionCount,
  automaticFiles = false,
}: {
  disabled: boolean;
  canClose: boolean;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  hasSpreadsheetUrl: boolean;
  pendingCorrectionsGlobal: number;
  unclosedSessionCount: number;
  automaticFiles?: boolean;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const blockedByPending = pendingCorrectionsGlobal > 0;
  const blockedByUnclosed = unclosedSessionCount > 0;

  async function handleClose() {
    const confirmLines = [
      `「${periodLabel}（${periodStart} 〜 ${periodEnd}）」の勤怠データを確定し、給与シートへ書き込みます。`,
      "",
      "確定後は集計が固定され、元に戻せません。この操作は1回だけ実行してください。",
    ];

    if (!hasSpreadsheetUrl && !automaticFiles) {
      confirmLines.push(
        "",
        "⚠ 給与シート URL が未登録です。DB のみ確定され、シートへの書き込みはスキップされます。",
      );
    }
    if (!hasSpreadsheetUrl && automaticFiles) {
      confirmLines.push("", "給与ファイルの自動作成完了後に確定します。準備中の場合は確定せずに待機します。");
    }

    confirmLines.push("", "よろしいですか？");

    if (!window.confirm(confirmLines.join("\n"))) {
      return;
    }

    setLoading(true);
    setFeedback(null);

    try {
      const res = await fetch("/api/admin/monthly/close", { method: "POST" });
      const data = (await res.json()) as {
        message?: string;
        gasStatus?: GasSyncStatus;
        gasDetail?: string;
        error?: string;
      };

      if (!res.ok) {
        setFeedback({
          tone: "error",
          lines: [data.error ?? "確定に失敗しました"],
        });
        return;
      }

      setFeedback(buildFeedback(data));
      router.refresh();
    } catch {
      setFeedback({
        tone: "error",
        lines: ["通信エラーが発生しました"],
      });
    } finally {
      setLoading(false);
    }
  }

  if (!canClose) {
    return (
      <Button size="sm" disabled>
        確定（権限がありません）
      </Button>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        size="sm"
        disabled={disabled || loading || blockedByPending || blockedByUnclosed}
        onClick={handleClose}
      >
        {loading ? "確定中…" : "確定してGAS連携"}
      </Button>
      {blockedByPending && !disabled && (
        <p className="max-w-xs text-right text-xs text-destructive">
          承認待ち {pendingCorrectionsGlobal} 件のため確定できません
        </p>
      )}
      {!blockedByPending && blockedByUnclosed && !disabled && (
        <p className="max-w-xs text-right text-xs text-destructive">
          退勤未入力 {unclosedSessionCount} 件のため確定できません
        </p>
      )}
      {feedback && (
        <div
          className={cn(
            "max-w-sm rounded-lg border px-3 py-2 text-right text-xs",
            feedback.tone === "success" &&
              "border-emerald-500/30 bg-emerald-500/5 text-emerald-900 dark:text-emerald-200",
            feedback.tone === "warning" &&
              "border-amber-500/30 bg-amber-500/5 text-amber-900 dark:text-amber-200",
            feedback.tone === "error" &&
              "border-destructive/30 bg-destructive/5 text-destructive",
          )}
        >
          {feedback.lines.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </div>
      )}
    </div>
  );
}
