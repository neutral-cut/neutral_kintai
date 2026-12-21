export type AutoCloseRunResult = {
  status: "idle" | "blocked" | "closed" | "failed";
  message: string;
};

export type AutoClosePeriod = { id: string | null; label: string; ended: boolean; open: boolean };

export type AutoClosePorts = {
  latestUnsynced: () => Promise<{ id: string; label: string } | null>;
  retry: (id: string) => Promise<{ ok: boolean; message: string }>;
  current: () => Promise<AutoClosePeriod>;
  blockers: () => Promise<string[]>;
  prepare: (id: string) => Promise<void>;
  close: () => Promise<{ ok: boolean; synced: boolean; message: string }>;
  record: (status: "blocked" | "closed" | "failed", label: string, message: string) => Promise<void>;
};

/** No remote side effects occur before blockers and the destination are checked. */
export async function runAutoClose(ports: AutoClosePorts): Promise<AutoCloseRunResult> {
  const retryPeriod = await ports.latestUnsynced();
  if (retryPeriod) {
    try {
      await ports.prepare(retryPeriod.id);
      const result = await ports.retry(retryPeriod.id);
      const status = result.ok ? "closed" : "failed";
      await ports.record(status, retryPeriod.label, result.message);
      return { status, message: result.message };
    } catch (error) {
      const message = error instanceof Error ? error.message : "給与連携の再試行に失敗しました";
      await ports.record("failed", retryPeriod.label, message);
      return { status: "failed", message };
    }
  }

  const period = await ports.current();
  if (!period.id || !period.open || !period.ended) return { status: "idle", message: "確定対象の終了済み期間はありません" };
  const reasons = await ports.blockers();
  if (reasons.length) {
    const message = `${reasons.join("、")}あるため確定しませんでした。次の定期実行で再確認します。`;
    await ports.record("blocked", period.label, message);
    return { status: "blocked", message };
  }
  try {
    await ports.prepare(period.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : "給与ファイルの準備に失敗しました";
    await ports.record("blocked", period.label, message);
    return { status: "blocked", message };
  }
  const result = await ports.close();
  const status = result.ok && result.synced ? "closed" : "failed";
  await ports.record(status, period.label, result.message);
  return { status, message: result.message };
}
