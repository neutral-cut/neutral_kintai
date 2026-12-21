"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeftRight,
  Banknote,
  ClipboardEdit,
  Coffee,
  LineChart,
  LogIn,
  LogOut,
  MapPin,
  Palmtree,
  X,
} from "lucide-react";

import { EmployeeAvatar } from "@/components/kiosk/employee-avatar";
import { KioskRegisterSales } from "@/components/kiosk/kiosk-register-sales";
import { KioskSalesSummaryView } from "@/components/kiosk/kiosk-sales-summary";
import {
  type CorrectionField,
  type CorrectionReasonId,
  correctionFieldOptions,
  correctionReasonOptions,
  minutesToDisplay,
  workMinutesToDecimal,
  workMinutesToDisplay,
  calcWorkMinutes,
} from "@/lib/corrections";
import { formatKioskDate, formatPunchTime } from "@/lib/kiosk/labels";
import type { KioskTodayLog } from "@/lib/kiosk/today-log";
import type {
  KioskBootstrap,
  KioskEmployee,
  KioskOpenSession,
  KioskPunchType,
  KioskStore,
} from "@/lib/kiosk/types";
import { TimeAdjuster, ValueDiff } from "@/components/kiosk/correction-inputs";
import { ReasonSelect } from "@/components/kiosk/reason-select";
import { PaidLeaveScreen } from "@/components/kiosk/paid-leave-screen";
import { TodayPunchLog } from "@/components/kiosk/today-punch-log";
import type { CorrectionContext } from "@/lib/corrections/types";
import type { KioskCorrectionDateOption } from "@/lib/corrections/service";
import type { KioskSalesSummary } from "@/lib/sales/kiosk-summary";
import { formatJstDateKey, formatJstDateLabel } from "@/lib/time/dates";
import { cn } from "@/lib/utils";

type Screen =
  | "employees"
  | "pin"
  | "actions"
  | "second-break"
  | "move-store"
  | "correction"
  | "missed-clockout"
  | "sales"
  | "sales-view"
  | "register-sales"
  | "correction-date"
  | "paid-leave";

const PIN_LENGTH = 4;

function getContextMinutes(
  context: CorrectionContext,
  field: CorrectionField,
): number {
  switch (field) {
    case "clock_in":
      return context.clockInMinutes;
    case "clock_out":
      return context.clockOutMinutes;
    case "break":
      return context.breakMinutes;
  }
}

export default function KioskPage() {
  const [screen, setScreen] = useState<Screen>("employees");
  const [selectedEmployee, setSelectedEmployee] = useState<KioskEmployee | null>(
    null,
  );
  const [pin, setPin] = useState("");
  const [stores, setStores] = useState<KioskStore[]>([]);
  const [employees, setEmployees] = useState<KioskEmployee[]>([]);
  const [currentStoreId, setCurrentStoreId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [correctionField, setCorrectionField] =
    useState<CorrectionField>("clock_out");
  const [correctedMinutes, setCorrectedMinutes] = useState(17 * 60);
  const [correctionContext, setCorrectionContext] =
    useState<CorrectionContext | null>(null);
  const [correctionLoading, setCorrectionLoading] = useState(false);
  const [submittingCorrection, setSubmittingCorrection] = useState(false);
  const [correctionReason, setCorrectionReason] =
    useState<CorrectionReasonId | null>(null);
  const [toast, setToast] = useState<{
    name: string;
    message: string;
  } | null>(null);
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [punching, setPunching] = useState(false);
  const [todayLog, setTodayLog] = useState<KioskTodayLog | null>(null);
  const [todayLogLoading, setTodayLogLoading] = useState(false);
  const [openSession, setOpenSession] = useState<KioskOpenSession | null>(null);
  const [openSessions, setOpenSessions] = useState<KioskOpenSession[]>([]);
  const [correctionReturnScreen, setCorrectionReturnScreen] =
    useState<Screen>("actions");
  const [correctionDateOptions, setCorrectionDateOptions] = useState<
    KioskCorrectionDateOption[]
  >([]);
  const [pendingCorrectionOptions, setPendingCorrectionOptions] = useState<{
    returnTo?: Screen;
    field?: CorrectionField;
  }>({});
  const [lastClockInMessage, setLastClockInMessage] = useState<string | null>(
    null,
  );
  const [registerSaleSaving, setRegisterSaleSaving] = useState(false);
  const [registerSalesScreen, setRegisterSalesScreen] = useState({ day: "", clockOut: false, returnTo: "actions" as "actions" | "sales-view" });
  const [salesAmount, setSalesAmount] = useState("");
  const [salesCustomers, setSalesCustomers] = useState("");
  const [salesWorkDateKey, setSalesWorkDateKey] = useState(() =>
    formatJstDateKey(new Date()),
  );
  const [salesReturnScreen, setSalesReturnScreen] = useState<
    "actions" | "sales-view"
  >("actions");
  const [salesClockOut, setSalesClockOut] = useState(false);
  const [salesSubmitting, setSalesSubmitting] = useState(false);
  const [salesSheetNote, setSalesSheetNote] = useState<string | null>(null);
  const [salesSummary, setSalesSummary] = useState<KioskSalesSummary | null>(
    null,
  );
  const [salesSummaryLoading, setSalesSummaryLoading] = useState(false);
  const [salesSummaryError, setSalesSummaryError] = useState<string | null>(
    null,
  );
  const [now, setNow] = useState(() => formatPunchTime(new Date()));
  const [todayLabel, setTodayLabel] = useState(() => formatKioskDate(new Date()));

  const currentStore = useMemo(
    () => stores.find((store) => store.id === currentStoreId) ?? null,
    [stores, currentStoreId],
  );

  async function resolvePreferredStoreId(): Promise<string | null> {
    const params = new URLSearchParams(window.location.search);
    const urlStoreId = params.get("storeId");
    if (urlStoreId) return urlStoreId;

    try {
      const meRes = await fetch("/api/auth/me");
      const meData = (await meRes.json()) as {
        user?: { storeId?: string | null; role?: string };
      };
      if (meData.user?.storeId) return meData.user.storeId;
      if (meData.user?.role === "OWNER") return null;
    } catch {
      // kiosk works without admin login
    }

    return localStorage.getItem("kioskStoreId");
  }

  async function loadBootstrap(explicitStoreId?: string | null) {
    setLoading(true);
    setLoadError(null);

    try {
      const preferredStoreId =
        explicitStoreId ?? (await resolvePreferredStoreId());
      const bootstrapUrl = preferredStoreId
        ? `/api/kiosk/bootstrap?storeId=${encodeURIComponent(preferredStoreId)}`
        : "/api/kiosk/bootstrap";

      const res = await fetch(bootstrapUrl);
      const data = (await res.json()) as KioskBootstrap | { error?: string };

      if (!res.ok || !("stores" in data)) {
        const message =
          "error" in data ? data.error : "データの取得に失敗しました";
        throw new Error(message ?? "データの取得に失敗しました");
      }

      setStores(data.stores);
      setEmployees(data.employees);

      if (data.currentStore) {
        setCurrentStoreId(data.currentStore.id);
        localStorage.setItem("kioskStoreId", data.currentStore.id);
        const url = new URL(window.location.href);
        url.searchParams.set("storeId", data.currentStore.id);
        window.history.replaceState({}, "", url);
      } else {
        setCurrentStoreId(null);
      }
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "データの取得に失敗しました",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadBootstrap();
  }, []);

  function selectStore(storeId: string) {
    resetToEmployees();
    void loadBootstrap(storeId);
  }

  useEffect(() => {
    const timer = setInterval(() => {
      const current = new Date();
      setNow(formatPunchTime(current));
      setTodayLabel(formatKioskDate(current));
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  function showToast(name: string, message: string) {
    setToast({ name, message });
    setTimeout(() => setToast(null), 3800);
  }

  function resetToEmployees() {
    setScreen("employees");
    setSelectedEmployee(null);
    setPin("");
    setCorrectionReason(null);
    setCorrectionField("clock_out");
    setCorrectedMinutes(17 * 60);
    setCorrectionContext(null);
    setTodayLog(null);
    setOpenSession(null);
    setOpenSessions([]);
    setCorrectionReturnScreen("actions");
    setLastClockInMessage(null);
    setSalesAmount("");
    setSalesCustomers("");
    setSalesWorkDateKey(formatJstDateKey(new Date()));
    setSalesReturnScreen("actions");
    setSalesClockOut(false);
    setSalesSheetNote(null);
    setSalesSummary(null);
    setSalesSummaryLoading(false);
    setSalesSummaryError(null);
    setCorrectionDateOptions([]);
    setPendingCorrectionOptions({});
  }

  function applyOpenSessionData(data: {
    openSession?: KioskOpenSession | null;
    openSessions?: KioskOpenSession[];
  }) {
    const sessions = data.openSessions ?? [];
    setOpenSessions(sessions);
    setOpenSession(data.openSession ?? null);
  }

  async function refreshOpenSession(employeeId: string, pinValue: string) {
    try {
      const res = await fetch("/api/kiosk/verify-pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId, pin: pinValue }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        openSession?: KioskOpenSession | null;
        openSessions?: KioskOpenSession[];
      };
      if (data.ok) {
        applyOpenSessionData(data);
      }
    } catch {
      // ignore
    }
  }

  async function fetchTodayLog(employeeId: string, pinValue: string) {
    if (!currentStoreId) return;
    setTodayLogLoading(true);
    try {
      const res = await fetch("/api/kiosk/today-log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId,
          pin: pinValue,
          storeId: currentStoreId,
        }),
      });
      const data = (await res.json()) as KioskTodayLog | { error?: string };
      if (res.ok && "entries" in data) {
        setTodayLog(data);
      } else {
        setTodayLog(null);
      }
    } catch {
      setTodayLog(null);
    } finally {
      setTodayLogLoading(false);
    }
  }

  const allowedPunchTypes = todayLog?.allowedPunchTypes ?? [];

  function isPunchAllowed(type: KioskPunchType): boolean {
    return allowedPunchTypes.includes(type);
  }

  function requestBreakStart() {
    if (todayLog && todayLog.completedBreakCount >= 1) {
      setScreen("second-break");
      return;
    }
    void handlePunch("BREAK_START");
  }

  const canEnterSales = Boolean(todayLog?.entries.length);
  const todayKey = formatJstDateKey(new Date());
  const isEditingPastSales = salesWorkDateKey !== todayKey;

  function openRegisterSales(day: string, clockOut: boolean, returnTo: "actions" | "sales-view" = "actions") {
    setRegisterSalesScreen({ day, clockOut, returnTo });
    setScreen("register-sales");
  }

  function requestClockOut() {
    if (todayLog?.registerSalesEnabled) openRegisterSales(todayKey, true);
    else if (todayLog?.manualSalesAtClockOut) openSalesScreen(true);
    else void handlePunch("CLOCK_OUT");
  }

  function openSalesScreen(clockOut = false) {
    const existing = todayLog?.todaySales;
    setSalesClockOut(clockOut);
    setSalesWorkDateKey(todayKey);
    setSalesReturnScreen("actions");
    setSalesAmount(existing ? String(existing.amount) : "");
    setSalesCustomers(existing ? String(existing.customerCount) : "");
    setSalesSheetNote(null);
    setScreen("sales");
  }

  function openSalesEditFromSummary(row: KioskSalesSummary["rows"][number]) {
    if (!row.manual) return;
    setSalesClockOut(false);
    setSalesWorkDateKey(row.workDate);
    setSalesReturnScreen("sales-view");
    setSalesAmount(String(row.manual.amount));
    setSalesCustomers(String(row.manual.customerCount));
    setSalesSheetNote(null);
    setScreen("sales");
  }

  async function openSalesView() {
    if (!selectedEmployee || !pin) return;

    setScreen("sales-view");
    setSalesSummary(null);
    setSalesSummaryError(null);
    setSalesSummaryLoading(true);

    try {
      const res = await fetch("/api/kiosk/sales/summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: selectedEmployee.id,
          pin,
        }),
      });
      const data = (await res.json()) as KioskSalesSummary | { error?: string };

      if (!res.ok || !("periodLabel" in data)) {
        setSalesSummaryError(
          "error" in data ? (data.error ?? "取得に失敗しました") : "取得に失敗しました",
        );
        return;
      }

      setSalesSummary(data);
    } catch {
      setSalesSummaryError("通信エラーが発生しました");
    } finally {
      setSalesSummaryLoading(false);
    }
  }

  async function submitSales(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedEmployee || !pin || salesSubmitting) return;

    setSalesSubmitting(true);
    try {
      const res = await fetch("/api/kiosk/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: selectedEmployee.id,
          pin,
          amount: Number(salesAmount),
          customerCount: Number(salesCustomers),
          workDateKey: salesWorkDateKey,
          storeId: currentStoreId,
        }),
      });
      const data = (await res.json()) as {
        message?: string;
        error?: string;
        sheetNote?: string | null;
        sheetSynced?: boolean;
      };

      if (!res.ok) {
        showToast(selectedEmployee.name, data.error ?? "保存に失敗しました");
        return;
      }

      setSalesSheetNote(data.sheetNote ?? null);
      showToast(selectedEmployee.name, data.message ?? "売上を記録しました");
      if (salesClockOut) {
        await handlePunch("CLOCK_OUT");
        return;
      }
      await fetchTodayLog(selectedEmployee.id, pin);

      if (salesReturnScreen === "sales-view") {
        await openSalesView();
      } else {
        setScreen("actions");
      }
    } catch {
      showToast(selectedEmployee.name, "通信エラーが発生しました");
    } finally {
      setSalesSubmitting(false);
    }
  }

  async function loadCorrectionContext(
    workDateKey: string,
    options?: {
      returnTo?: Screen;
      field?: CorrectionField;
    },
  ) {
    if (!selectedEmployee || !pin || !currentStoreId) return;

    const targetSession = openSessions.find(
      (session) => session.workDateKey === workDateKey,
    );
    const correctionStoreId = targetSession?.storeId ?? currentStoreId;

    setCorrectionLoading(true);
    try {
      const res = await fetch("/api/kiosk/corrections/context", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: selectedEmployee.id,
          pin,
          storeId: correctionStoreId,
          workDateKey,
        }),
      });
      const data = (await res.json()) as CorrectionContext | { error?: string };

      if (!res.ok || !("clockInMinutes" in data)) {
        showToast(
          selectedEmployee.name,
          "error" in data ? (data.error ?? "取得に失敗しました") : "取得に失敗しました",
        );
        return;
      }

      setCorrectionContext(data);
      const initialField =
        options?.field ??
        (data.isRecentPastSession ? "clock_in" : "clock_out");
      setCorrectionField(initialField);
      setCorrectedMinutes(getContextMinutes(data, initialField));
      setCorrectionReason(
        data.isOpenPastSession || data.isRecentPastSession ? "forgot" : null,
      );
      setCorrectionReturnScreen(options?.returnTo ?? "actions");
      setScreen("correction");
    } catch {
      showToast(selectedEmployee.name, "通信エラーが発生しました");
    } finally {
      setCorrectionLoading(false);
    }
  }

  async function openCorrection(options?: {
    workDateKey?: string;
    returnTo?: Screen;
    field?: CorrectionField;
  }) {
    if (!selectedEmployee || !pin || !currentStoreId) return;

    const explicitWorkDateKey =
      options?.workDateKey ?? openSession?.workDateKey;
    if (explicitWorkDateKey) {
      await loadCorrectionContext(explicitWorkDateKey, options);
      return;
    }

    setCorrectionLoading(true);
    try {
      const res = await fetch("/api/kiosk/corrections/dates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: selectedEmployee.id,
          pin,
        }),
      });
      const data = (await res.json()) as {
        dates?: KioskCorrectionDateOption[];
        error?: string;
      };

      if (!res.ok || !data.dates?.length) {
        showToast(
          selectedEmployee.name,
          data.error ?? "修正できる勤務日がありません",
        );
        return;
      }

      if (data.dates.length === 1) {
        await loadCorrectionContext(data.dates[0].workDateKey, options);
        return;
      }

      setCorrectionDateOptions(data.dates);
      setPendingCorrectionOptions(options ?? {});
      setScreen("correction-date");
    } catch {
      showToast(selectedEmployee.name, "通信エラーが発生しました");
    } finally {
      setCorrectionLoading(false);
    }
  }

  function selectField(field: CorrectionField) {
    if (!correctionContext) return;
    setCorrectionField(field);
    setCorrectedMinutes(getContextMinutes(correctionContext, field));
  }

  const fieldConfig = correctionFieldOptions.find(
    (f) => f.id === correctionField,
  )!;
  const beforeMinutes = correctionContext
    ? getContextMinutes(correctionContext, correctionField)
    : 0;
  const beforeDisplay = minutesToDisplay(
    beforeMinutes,
    fieldConfig.isDuration,
  );
  const afterDisplay = minutesToDisplay(
    correctedMinutes,
    fieldConfig.isDuration,
  );
  const hasChange = beforeMinutes !== correctedMinutes;

  const previewWorkMinutes = correctionContext
    ? calcWorkMinutes(
        correctionField === "clock_in"
          ? correctedMinutes
          : correctionContext.clockInMinutes,
        correctionField === "clock_out"
          ? correctedMinutes
          : correctionContext.clockOutMinutes,
        correctionField === "break"
          ? correctedMinutes
          : correctionContext.breakMinutes,
      )
    : 0;

  async function submitCorrection() {
    if (
      !correctionReason ||
      !hasChange ||
      !selectedEmployee ||
      !pin ||
      !currentStoreId
    ) {
      return;
    }

    setSubmittingCorrection(true);
    try {
      const res = await fetch("/api/kiosk/corrections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: selectedEmployee.id,
          pin,
          storeId: correctionContext?.storeId ?? currentStoreId,
          workDateKey: correctionContext?.workDateKey,
          field: correctionField,
          afterMinutes: correctedMinutes,
          reason: correctionReason,
        }),
      });
      const data = (await res.json()) as { error?: string };

      if (!res.ok) {
        showToast(
          selectedEmployee.name,
          data.error ?? "申請の送信に失敗しました",
        );
        return;
      }

      const reasonLabel = correctionReasonOptions.find(
        (r) => r.id === correctionReason,
      )!.label;
      showToast(
        `${selectedEmployee.name}さん`,
        `${fieldConfig.label} ${beforeDisplay}→${afterDisplay}（${reasonLabel}）を申請しました`,
      );
      await refreshOpenSession(selectedEmployee.id, pin);
      setTimeout(resetToEmployees, 1400);
    } catch {
      showToast(selectedEmployee.name, "通信エラーが発生しました");
    } finally {
      setSubmittingCorrection(false);
    }
  }

  function handlePinDigit(digit: string) {
    if (pin.length >= PIN_LENGTH || verifyingPin) return;
    const next = pin + digit;
    setPin(next);
    if (next.length === PIN_LENGTH) {
      void verifyPin(next);
    }
  }

  async function verifyPin(pinValue: string) {
    if (!selectedEmployee) return;
    setVerifyingPin(true);
    try {
      const res = await fetch("/api/kiosk/verify-pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: selectedEmployee.id,
          pin: pinValue,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        openSession?: KioskOpenSession | null;
        openSessions?: KioskOpenSession[];
      };
      if (data.ok) {
        applyOpenSessionData(data);
        setScreen("actions");
        void fetchTodayLog(selectedEmployee.id, pinValue);
      } else {
        showToast(selectedEmployee.name, "PINが正しくありません");
        setPin("");
      }
    } catch {
      showToast(selectedEmployee.name, "通信エラーが発生しました");
      setPin("");
    } finally {
      setVerifyingPin(false);
    }
  }

  async function handlePunch(type: KioskPunchType) {
    if (!selectedEmployee || !pin || !currentStoreId || punching) return;

    setPunching(true);
    try {
      const res = await fetch("/api/kiosk/punch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: selectedEmployee.id,
          pin,
          storeId: currentStoreId,
          type,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        displayTime?: string;
        actionLabel?: string;
        error?: string;
        sheetNote?: string | null;
      };

      if (data.ok && data.displayTime && data.actionLabel) {
        if (type === "CLOCK_OUT") {
          setScreen("actions");
          setSalesSheetNote(data.sheetNote ?? null);
        }
        await fetchTodayLog(selectedEmployee.id, pin);
        const message = `${data.displayTime}に${data.actionLabel}を記録しました${data.sheetNote ? `。${data.sheetNote}` : ""}`;
        if (
          type === "CLOCK_IN" &&
          openSession &&
          !openSession.pendingClockOutCorrection
        ) {
          setLastClockInMessage(message);
          setScreen("missed-clockout");
        } else {
          showToast(`${selectedEmployee.name}さん`, message);
        }
      } else {
        showToast(selectedEmployee.name, data.error ?? "打刻に失敗しました");
      }
    } catch {
      showToast(selectedEmployee.name, "通信エラーが発生しました");
    } finally {
      setPunching(false);
    }
  }

  async function handleMoveStart(targetStoreId: string) {
    if (!selectedEmployee || !pin || !currentStoreId || punching) return;

    const targetStore = stores.find((store) => store.id === targetStoreId);
    if (!targetStore) return;

    setPunching(true);
    try {
      const res = await fetch("/api/kiosk/punch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: selectedEmployee.id,
          pin,
          storeId: currentStoreId,
          type: "STORE_MOVE",
          moveToStoreId: targetStoreId,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        displayTime?: string;
        error?: string;
      };

      if (data.ok && data.displayTime) {
        await fetchTodayLog(selectedEmployee.id, pin);
        showToast(
          `${selectedEmployee.name}さん`,
          `${data.displayTime}に${targetStore.name}へ移動開始を記録しました`,
        );
      } else {
        showToast(selectedEmployee.name, data.error ?? "打刻に失敗しました");
      }
    } catch {
      showToast(selectedEmployee.name, "通信エラーが発生しました");
    } finally {
      setPunching(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <p className="text-sm text-muted-foreground">読み込み中...</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-canvas px-6">
        <p className="text-sm text-destructive">{loadError}</p>
        <button
          type="button"
          onClick={() => void loadBootstrap()}
          className="rounded-lg border border-border bg-card px-4 py-2 text-sm hover:bg-muted"
        >
          再読み込み
        </button>
      </div>
    );
  }

  if (!currentStore) {
    return (
      <div className="flex min-h-screen flex-col bg-canvas text-foreground">
        <header className="border-b border-border bg-card px-6 py-4">
          <p className="text-xs font-medium tracking-widest text-primary uppercase">
            Neutral 勤怠
          </p>
          <h1 className="mt-1 text-lg font-semibold">打刻する店舗を選んでください</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            PCから打刻する場合も、勤務している店舗を選んでください。
          </p>
        </header>
        <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-3 p-6">
          {stores.map((store) => (
            <button
              key={store.id}
              type="button"
              onClick={() => selectStore(store.id)}
              className="flex items-center gap-3 rounded-2xl border border-border bg-card px-5 py-4 text-left shadow-sm ring-1 ring-foreground/5 transition-all hover:border-primary/30 hover:shadow-md active:scale-[0.98]"
            >
              <MapPin className="size-5 shrink-0 text-primary" />
              <span className="text-lg font-medium">{store.name}</span>
            </button>
          ))}
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-foreground">
      <header className="flex items-center justify-between border-b border-border bg-card px-6 py-4">
        <div>
          <p className="text-xs font-medium tracking-widest text-primary uppercase">
            Neutral 勤怠
          </p>
          <div className="mt-1 flex items-center gap-2">
            <MapPin className="size-4 shrink-0 text-primary" />
            <select
              value={currentStoreId ?? currentStore.id}
              onChange={(event) => selectStore(event.target.value)}
              className="rounded-lg border border-border bg-background px-2 py-1 text-lg font-semibold"
              aria-label="打刻店舗"
            >
              {stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="text-right">
          <p className="text-3xl font-light text-foreground tabular-nums">{now}</p>
          <p className="text-xs text-muted-foreground">{todayLabel}</p>
        </div>
      </header>

      <main className="relative flex flex-1 flex-col p-6">
        {screen === "employees" && (
          <>
            <h2 className="mb-4 text-center text-lg text-muted-foreground">
              名前をタップしてください
            </h2>
            <div className="mx-auto grid w-full max-w-3xl grid-cols-2 gap-3 sm:grid-cols-3">
              {employees.map((emp) => (
                <button
                  key={emp.id}
                  type="button"
                  onClick={() => {
                    setSelectedEmployee(emp);
                    setPin("");
                    setScreen("pin");
                  }}
                  className="flex flex-col items-center justify-center rounded-2xl border border-border bg-card px-4 py-8 shadow-sm ring-1 ring-foreground/5 transition-all hover:border-primary/30 hover:shadow-md active:scale-[0.98]"
                >
                  <EmployeeAvatar employeeId={emp.id} name={emp.name} size="md" />
                  <span className="mt-3 text-xl font-medium">{emp.name}</span>
                  <span className="mt-1 text-xs text-muted-foreground">
                    {stores.find((s) => s.id === emp.homeStoreId)?.shortName}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

        {screen === "pin" && selectedEmployee && (
          <div className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center">
            <button
              type="button"
              onClick={resetToEmployees}
              className="mb-6 flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" /> 戻る
            </button>
            <EmployeeAvatar
              employeeId={selectedEmployee.id}
              name={selectedEmployee.name}
              size="lg"
            />
            <p className="mt-3 text-2xl font-semibold">{selectedEmployee.name}</p>
            <p className="mt-1 text-sm text-muted-foreground">4桁のPINを入力</p>

            <div className="mt-8 flex gap-3">
              {Array.from({ length: PIN_LENGTH }).map((_, i) => (
                <div
                  key={i}
                  className={cn(
                    "flex size-4 items-center justify-center rounded-full border-2",
                    i < pin.length
                      ? "border-primary bg-primary"
                      : "border-border bg-card",
                  )}
                />
              ))}
            </div>

            <div className="mt-8 grid grid-cols-3 gap-3">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map(
                (key) => (
                  <button
                    key={key}
                    type="button"
                    disabled={verifyingPin}
                    onClick={() => {
                      if (key === "C") setPin("");
                      else if (key === "⌫") setPin((p) => p.slice(0, -1));
                      else handlePinDigit(key);
                    }}
                    className="flex h-16 w-20 items-center justify-center rounded-xl border border-border bg-card text-2xl font-medium text-foreground shadow-sm transition-colors hover:bg-muted active:bg-accent disabled:opacity-50"
                  >
                    {key}
                  </button>
                ),
              )}
            </div>
          </div>
        )}

        {screen === "actions" && selectedEmployee && (
          <div className="mx-auto flex w-full max-w-lg flex-1 flex-col">
            <p className="mb-2 text-center text-sm text-muted-foreground">
              {selectedEmployee.fullName}
            </p>

            {openSession && (
              <OpenSessionBanner
                openSession={openSession}
                openSessions={openSessions}
                onRequestCorrection={() =>
                  void openCorrection({
                    workDateKey: openSession.workDateKey,
                    returnTo: "actions",
                    field: "clock_out",
                  })
                }
              />
            )}

            <TodayPunchLog log={todayLog} loading={todayLogLoading} />

            <div className="mt-6 flex flex-1 flex-col items-center justify-center">
            <p className="mb-1 text-4xl font-light text-foreground tabular-nums">
              {now}
            </p>
            <p className="mb-6 text-xs text-muted-foreground">現在時刻</p>
            <h2 className="mb-4 text-xl font-semibold">打刻を選択</h2>
            <div className="grid w-full grid-cols-2 gap-3">
              <ActionButton
                icon={LogIn}
                label="出勤"
                tone="emerald"
                disabled={punching || !isPunchAllowed("CLOCK_IN")}
                onClick={() => void handlePunch("CLOCK_IN")}
              />
              <ActionButton
                icon={LogOut}
                label="退勤"
                tone="rose"
                disabled={punching || !isPunchAllowed("CLOCK_OUT")}
                onClick={requestClockOut}
              />
              <ActionButton
                icon={Coffee}
                label="休憩開始"
                tone="amber"
                disabled={punching || !isPunchAllowed("BREAK_START")}
                onClick={requestBreakStart}
              />
              <ActionButton
                icon={Coffee}
                label="休憩終了"
                tone="amber"
                disabled={punching || !isPunchAllowed("BREAK_END")}
                onClick={() => void handlePunch("BREAK_END")}
              />
              <ActionButton
                icon={ArrowLeftRight}
                label="店舗移動"
                tone="sky"
                className="col-span-2"
                disabled={punching || !isPunchAllowed("STORE_MOVE")}
                onClick={() => setScreen("move-store")}
              />
            </div>

            <div className="mt-6 w-full border-t border-border pt-6 space-y-3">
              <button
                type="button"
                disabled={salesSummaryLoading || punching}
                onClick={() => void openSalesView()}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-4 text-sm font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
              >
                <LineChart className="size-5 text-primary" />
                売上を確認
              </button>
              <p className="text-center text-[11px] text-muted-foreground">
                今月の累計と日別一覧を表示します
              </p>
              <button
                type="button"
                disabled={(!todayLog?.registerSalesEnabled && !canEnterSales) || salesSubmitting || punching}
                onClick={todayLog?.registerSalesEnabled ? () => openRegisterSales(todayKey, false) : () => openSalesScreen()}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-300/40 bg-emerald-50 px-4 py-4 text-sm font-medium text-emerald-950 transition-colors hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Banknote className="size-5" />
                {todayLog?.registerSalesEnabled ? "本日の会計を確認" : todayLog?.todaySales ? "本日の売上を変更" : "本日の売上入力"}
              </button>
              <p className="text-center text-[11px] text-muted-foreground">
                {todayLog?.registerSalesEnabled ? "担当した会計は当日中に修正できます" : "勤務中いつでも入力・変更できます"}
              </p>
              {salesSheetNote && (
                <p className="text-center text-[11px] leading-relaxed text-amber-800">
                  {salesSheetNote}
                </p>
              )}
              <button
                type="button"
                disabled={correctionLoading || punching}
                onClick={() => void openCorrection()}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-primary/25 bg-accent px-4 py-4 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-accent/80"
              >
                <ClipboardEdit className="size-5 text-primary" />
                修正申請
              </button>
              <p className="text-center text-[11px] text-muted-foreground">
                本日・前日の出退勤・休憩を修正できます
              </p>
              <button
                type="button"
                disabled={punching}
                onClick={() => setScreen("paid-leave")}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-sky-300/40 bg-sky-50 px-4 py-4 text-sm font-medium text-sky-950 transition-colors hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Palmtree className="size-5" />
                有給を取得する
              </button>
              <p className="text-center text-[11px] text-muted-foreground">
                残数を確認して、半休・1日の取得を自分で登録できます
              </p>
            </div>

            <button
              type="button"
              onClick={resetToEmployees}
              className="mt-6 w-full rounded-xl border border-border bg-card py-3 text-sm font-medium text-foreground hover:bg-muted"
            >
              完了（名前選択に戻る）
            </button>

            <button
              type="button"
              onClick={resetToEmployees}
              className="mt-3 text-sm text-muted-foreground hover:text-foreground"
            >
              キャンセル
            </button>
            </div>
          </div>
        )}

        {screen === "second-break" && selectedEmployee && (
          <div className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center">
            <p className="text-center text-sm text-muted-foreground">
              {selectedEmployee.fullName}
            </p>
            <h2 className="mt-3 text-center text-xl font-semibold">
              今日は休憩を終えています
            </h2>
            <p className="mt-2 text-center text-sm text-muted-foreground">
              今日の仕事を終えるなら退勤です。
            </p>

            <button
              type="button"
              disabled={punching}
              onClick={requestClockOut}
              className="mt-8 flex w-full flex-col items-center justify-center gap-1 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-8 text-rose-950 shadow-sm transition-all active:scale-[0.98] disabled:opacity-50"
            >
              <LogOut className="size-7 text-rose-700" />
              <span className="text-lg font-semibold">退勤する</span>
              <span className="text-xs font-normal text-rose-900/80">
                押すと今日の出勤は終わり、出勤ボタンでは戻せません
              </span>
            </button>

            <button
              type="button"
              disabled={punching}
              onClick={() => {
                setScreen("actions");
                void handlePunch("BREAK_START");
              }}
              className="mt-3 w-full rounded-xl border border-border bg-card px-4 py-4 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
            >
              まだ働く。休憩だけ取る
            </button>

            <button
              type="button"
              disabled={punching}
              onClick={() => setScreen("actions")}
              className="mt-4 text-sm text-muted-foreground hover:text-foreground"
            >
              戻る
            </button>
          </div>
        )}

        {screen === "missed-clockout" && selectedEmployee && openSession && (
          <div className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center">
            <div className="w-full rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4 text-center text-emerald-950">
              <p className="text-sm font-medium">出勤を記録しました</p>
              {lastClockInMessage && (
                <p className="mt-1 text-sm">{lastClockInMessage}</p>
              )}
            </div>

            <div className="mt-6 w-full rounded-2xl border border-amber-300 bg-amber-50 px-5 py-5 text-amber-950">
              <p className="text-lg font-semibold">
                {openSession.workDateLabel}の退勤が未入力です
              </p>
              <p className="mt-2 text-sm">
                出社 {openSession.clockIn} のまま退勤打刻がありません。
                退勤時刻を修正申請してください。
              </p>
              {openSessions.length > 1 && (
                <p className="mt-2 text-xs text-amber-900/80">
                  ほか {openSessions.length - 1} 件の未退勤日があります。古い日から順にお願いします。
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={correctionLoading}
              onClick={() =>
                void openCorrection({
                  workDateKey: openSession.workDateKey,
                  returnTo: "missed-clockout",
                  field: "clock_out",
                })
              }
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-4 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              <ClipboardEdit className="size-5" />
              退勤時刻を修正申請する
            </button>

            <button
              type="button"
              onClick={() => setScreen("actions")}
              className="mt-4 w-full rounded-xl border border-border bg-card py-3 text-sm font-medium text-foreground hover:bg-muted"
            >
              あとで（打刻画面に戻る）
            </button>

            <button
              type="button"
              onClick={resetToEmployees}
              className="mt-3 text-sm text-muted-foreground hover:text-foreground"
            >
              完了（名前選択に戻る）
            </button>
          </div>
        )}

        {screen === "sales-view" && selectedEmployee && (
          <div className="mx-auto w-full max-w-lg flex-1">
            <button
              type="button"
              onClick={() => setScreen("actions")}
              className="mb-6 flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              ← 打刻画面に戻る
            </button>

            <KioskSalesSummaryView
              employeeName={selectedEmployee.fullName}
              summary={salesSummary}
              todayKey={todayKey}
              loading={salesSummaryLoading}
              error={salesSummaryError}
              onEditDay={openSalesEditFromSummary}
              onViewRegisterDay={(row) => openRegisterSales(row.workDate, false, "sales-view")}
            />

            <button
              type="button"
              onClick={() => setScreen("actions")}
              className="mt-8 w-full rounded-xl border border-border bg-card py-3 text-sm font-medium text-foreground hover:bg-muted"
            >
              閉じる
            </button>
          </div>
        )}

        {screen === "register-sales" && selectedEmployee && (
          <div className="mx-auto w-full max-w-lg space-y-4">
            <button type="button" disabled={punching || registerSaleSaving} onClick={() => {
              if (registerSalesScreen.returnTo === "sales-view") void openSalesView();
              else setScreen("actions");
            }} className="text-sm text-muted-foreground">
              ← {registerSalesScreen.returnTo === "sales-view" ? "日別一覧に戻る" : "打刻画面に戻る"}
            </button>
            {registerSalesScreen.clockOut && (
              <button type="button" disabled={punching || registerSaleSaving} onClick={() => void handlePunch("CLOCK_OUT")}
                className="min-h-12 w-full rounded-xl bg-rose-700 px-4 font-semibold text-white disabled:opacity-50">
                {punching ? "退勤を記録中…" : "退勤する"}
              </button>
            )}
            <KioskRegisterSales key={registerSalesScreen.day} employeeId={selectedEmployee.id} pin={pin} day={registerSalesScreen.day} onSavingChange={setRegisterSaleSaving} />
          </div>
        )}

        {screen === "sales" && selectedEmployee && (
          <div className="mx-auto w-full max-w-lg flex-1">
            <button
              type="button"
              onClick={() =>
                setScreen(
                  salesReturnScreen === "sales-view" ? "sales-view" : "actions",
                )
              }
              className="mb-6 flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              ←{" "}
              {salesReturnScreen === "sales-view"
                ? "一覧に戻る"
                : "打刻画面に戻る"}
            </button>

            <p className="text-sm text-muted-foreground">{selectedEmployee.fullName}</p>
            <h2 className="mt-1 text-2xl font-semibold">
              {salesClockOut ? "退勤時の売上入力" : isEditingPastSales ? "売上の修正" : "売上入力"}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {isEditingPastSales
                ? `${formatJstDateLabel(salesWorkDateKey)}の売上と客数を修正してください。`
                : todayLog?.manualSalesAtClockOut
                  ? "桜台店で担当した売上と客数を入力してください。"
                  : `${todayLog?.workDateLabel ?? "本日"}の売上と客数を入力してください。`}
              登録後、個人売上シートにも自動で反映します。
            </p>

            {salesSheetNote && (
              <p className="mt-3 text-xs leading-relaxed text-amber-800">
                {salesSheetNote}
              </p>
            )}

            <form onSubmit={submitSales} className="mt-6 space-y-4">
              <label className="block space-y-2">
                <span className="text-sm text-muted-foreground">日次売上（円）</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={salesAmount}
                  onChange={(event) => setSalesAmount(event.target.value)}
                  className="flex h-12 w-full rounded-xl border border-input bg-background px-4 text-lg tabular-nums"
                  inputMode="numeric"
                  placeholder="例: 32500"
                />
              </label>
              <label className="block space-y-2">
                <span className="text-sm text-muted-foreground">客数（人）</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={salesCustomers}
                  onChange={(event) => setSalesCustomers(event.target.value)}
                  className="flex h-12 w-full rounded-xl border border-input bg-background px-4 text-lg tabular-nums"
                  inputMode="numeric"
                  placeholder="例: 13"
                />
              </label>

              <button
                type="submit"
                disabled={salesSubmitting || punching}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-4 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
              >
                <Banknote className="size-5" />
                {salesSubmitting
                  ? "保存中…"
                  : salesClockOut ? "保存して退勤する" : isEditingPastSales
                    ? "修正を保存"
                    : "登録する"}
              </button>
            </form>
            {salesClockOut && <button type="button" disabled={salesSubmitting || punching}
              className="mt-4 min-h-10 w-full rounded-xl border text-sm"
              onClick={() => void handlePunch("CLOCK_OUT")}>先に退勤する</button>}
          </div>
        )}

        {screen === "correction-date" && selectedEmployee && (
          <div className="mx-auto w-full max-w-lg flex-1">
            <button
              type="button"
              onClick={() => setScreen("actions")}
              className="mb-6 flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              ← 打刻画面に戻る
            </button>

            <p className="text-sm text-muted-foreground">{selectedEmployee.fullName}</p>
            <h2 className="mt-1 text-2xl font-semibold">修正する日を選択</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              本日または前日の勤務について、修正申請できます。
            </p>

            <div className="mt-6 space-y-3">
              {correctionDateOptions.map((option) => {
                const isToday = option.workDateKey === formatJstDateKey(new Date());
                return (
                  <button
                    key={option.workDateKey}
                    type="button"
                    disabled={correctionLoading}
                    onClick={() =>
                      void loadCorrectionContext(
                        option.workDateKey,
                        pendingCorrectionOptions,
                      )
                    }
                    className="flex w-full items-center justify-between rounded-xl border border-border bg-card px-4 py-4 text-left transition-colors hover:bg-muted disabled:opacity-50"
                  >
                    <div>
                      <p className="text-sm font-medium">
                        {option.workDateLabel}
                        {isToday && (
                          <span className="ml-2 text-xs text-muted-foreground">
                            本日
                          </span>
                        )}
                      </p>
                      {option.isOpenPastSession && (
                        <p className="mt-1 text-xs text-amber-800">
                          退勤未入力
                        </p>
                      )}
                    </div>
                    <span className="text-sm text-muted-foreground">→</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {screen === "paid-leave" && selectedEmployee && pin && (
          <PaidLeaveScreen
            employeeId={selectedEmployee.id}
            employeeName={selectedEmployee.fullName}
            pin={pin}
            onBack={() => setScreen("actions")}
            onSuccess={(message) =>
              showToast(selectedEmployee.fullName, message)
            }
          />
        )}

        {screen === "correction" && selectedEmployee && (
          <div className="mx-auto w-full max-w-lg flex-1">
            <button
              type="button"
              onClick={() => setScreen(correctionReturnScreen)}
              className="mb-6 flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              ← 戻る
            </button>

            <p className="text-sm text-muted-foreground">{selectedEmployee.fullName}</p>
            <h2 className="mt-1 text-2xl font-semibold">修正申請</h2>
            {correctionContext?.isOpenPastSession && (
              <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                {correctionContext.workDateLabel}
                の退勤忘れを修正しています。出社・休憩の打刻はそのまま活かされます。
              </div>
            )}
            {correctionContext?.isRecentPastSession && (
              <div className="mt-4 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950">
                {correctionContext.workDateLabel}
                の勤怠を修正しています。前日分の申請もここからできます。
              </div>
            )}
            <p className="mt-2 text-sm text-muted-foreground">
              時刻・休憩時間を +/- で調整し、理由を選んで申請します。承認されると管理画面の数値も自動で更新されます。
            </p>

            <div className="mt-6 space-y-4">
              <div>
                <label className="mb-2 block text-xs text-muted-foreground">対象日</label>
                <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm ring-1 ring-foreground/5">
                  {correctionContext?.workDateLabel ?? todayLabel}
                </div>
              </div>

              <div>
                <label className="mb-2 block text-xs text-muted-foreground">
                  修正する項目
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {correctionFieldOptions.map((field) => (
                    <button
                      key={field.id}
                      type="button"
                      onClick={() => selectField(field.id)}
                      className={cn(
                        "rounded-xl border px-3 py-3 text-xs font-medium transition-colors sm:text-sm",
                        correctionField === field.id
                          ? "border-primary/40 bg-accent text-foreground"
                          : "border-border bg-card text-foreground/80 hover:bg-muted",
                      )}
                    >
                      {field.label}
                    </button>
                  ))}
                </div>
              </div>

              <ValueDiff
                variant="kiosk"
                fieldLabel="現在の記録"
                before={beforeDisplay}
                after={afterDisplay}
              />

              <TimeAdjuster
                label={`修正後の${fieldConfig.label}`}
                valueMinutes={correctedMinutes}
                onChange={(minutes) => {
                  setCorrectedMinutes(minutes);
                  if (correctionField === "break" && minutes === 0) {
                    setCorrectionReason((current) => current ?? "no_break");
                  }
                }}
                isDuration={fieldConfig.isDuration}
                min={fieldConfig.min}
                max={fieldConfig.max}
                step={fieldConfig.step}
                variant="kiosk"
              />
              {correctionField === "break" && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {correctionContext?.clockedOut
                    ? "退勤後は休憩1時間が自動で引かれています。休憩がなかった場合は0分に変更してください。"
                    : "退勤すると休憩1時間が自動で引かれます。休憩がなかった場合は、退勤前でも0分に変更して申請できます。"}
                </p>
              )}

              {hasChange && (
                <div className="rounded-xl border border-primary/20 bg-accent px-4 py-3 text-sm">
                  <p className="text-xs text-muted-foreground">承認後の労働時間（見込み）</p>
                  <p className="mt-1 font-semibold text-primary tabular-nums">
                    {workMinutesToDisplay(previewWorkMinutes)}
                    <span className="ml-2 text-sm font-normal text-muted-foreground">
                      実働 {workMinutesToDecimal(previewWorkMinutes)}
                    </span>
                  </p>
                </div>
              )}

              <div>
                <label className="mb-2 block text-xs text-muted-foreground">
                  理由（いずれかを選択）
                </label>
                <ReasonSelect
                  value={correctionReason}
                  onChange={setCorrectionReason}
                />
              </div>

              <button
                type="button"
                onClick={() => void submitCorrection()}
                disabled={!correctionReason || !hasChange || submittingCorrection}
                className="w-full rounded-xl bg-primary py-4 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                申請を送信
              </button>
              {!hasChange && (
                <p className="text-center text-[11px] text-muted-foreground">
                  {correctionField === "break"
                    ? "休憩時間を変更すると申請できます"
                    : "時刻を変更すると申請できます"}
                </p>
              )}
            </div>
          </div>
        )}

        {screen === "move-store" && selectedEmployee && (
          <div className="mx-auto w-full max-w-md flex-1">
            <button
              type="button"
              onClick={() => setScreen("actions")}
              className="mb-6 flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              ← 戻る
            </button>
            <h2 className="mb-2 text-xl font-semibold">移動先店舗を選択</h2>
            <p className="mb-6 text-sm text-muted-foreground">
              現在: {currentStore.name}
            </p>
            <div className="space-y-3">
              {stores
                .filter((store) => store.id !== currentStoreId)
                .map((store) => (
                  <button
                    key={store.id}
                    type="button"
                    disabled={punching}
                    onClick={() => void handleMoveStart(store.id)}
                    className="flex w-full items-center gap-3 rounded-xl border border-border bg-card px-5 py-4 text-left shadow-sm ring-1 ring-foreground/5 transition-colors hover:border-primary/30 hover:bg-muted disabled:opacity-50"
                  >
                    <MapPin className="size-5 text-primary" />
                    <span className="text-lg font-medium">{store.name}</span>
                  </button>
                ))}
            </div>
          </div>
        )}

        {toast && (
          <div className="pointer-events-none absolute inset-x-0 bottom-8 flex justify-center px-6">
            <div className="min-w-[16rem] rounded-2xl bg-foreground px-6 py-4 text-center shadow-lg">
              <p className="text-base font-semibold text-background">
                {toast.name}
              </p>
              <p className="mt-1 text-sm text-background/85">{toast.message}</p>
            </div>
          </div>
        )}
      </main>

      <footer className="flex items-center justify-between border-t border-border bg-card px-6 py-3 text-xs text-muted-foreground">
        <span>端末: {currentStore.tabletLabel ?? `${currentStore.name}タブレット`}</span>
        <Link href="/admin" className="hover:text-primary">
          管理画面へ
        </Link>
      </footer>
    </div>
  );
}

const actionButtonTones = {
  emerald: {
    button:
      "border border-emerald-200/90 bg-emerald-50/80 text-emerald-900 hover:bg-emerald-100/90",
    icon: "text-emerald-700/80",
  },
  rose: {
    button:
      "border border-rose-200/90 bg-rose-50/80 text-rose-900 hover:bg-rose-100/90",
    icon: "text-rose-700/80",
  },
  amber: {
    button:
      "border border-amber-200/90 bg-amber-50/80 text-amber-950 hover:bg-amber-100/90",
    icon: "text-amber-800/80",
  },
  sky: {
    button:
      "border border-sky-200/90 bg-sky-50/80 text-sky-900 hover:bg-sky-100/90",
    icon: "text-sky-700/80",
  },
} as const;

function OpenSessionBanner({
  openSession,
  openSessions,
  onRequestCorrection,
}: {
  openSession: KioskOpenSession;
  openSessions: KioskOpenSession[];
  onRequestCorrection: () => void;
}) {
  if (openSession.pendingClockOutCorrection) {
    return (
      <div className="mb-4 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950">
        <p className="font-medium">
          {openSession.workDateLabel}の退勤修正は承認待ちです
        </p>
        {openSessions.length > 1 && (
          <p className="mt-1 text-xs text-sky-900/80">
            未退勤の勤務日がほか {openSessions.length - 1} 件あります。
          </p>
        )}
        <p className="mt-1 text-xs text-sky-900/80">
          店長の承認後に反映されます。本日の打刻は通常どおり行えます。
        </p>
      </div>
    );
  }

  return (
    <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      {openSessions.length > 1 ? (
        <>
          <p className="font-medium">
            退勤未入力の勤務日があります（{openSessions.length}件）
          </p>
          <ul className="mt-2 space-y-1 text-xs text-amber-900/80">
            {openSessions.map((session) => (
              <li key={session.workDateKey}>
                {session.workDateKey === openSession.workDateKey ? "→ " : "　"}
                {session.workDateLabel}（出社 {session.clockIn}）
                {session.pendingClockOutCorrection && " — 承認待ち"}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-amber-900/80">
            古い日から順に修正申請をお願いします。
          </p>
        </>
      ) : (
        <>
          <p className="font-medium">
            {openSession.workDateLabel}の退勤が未入力です（出社 {openSession.clockIn}）
          </p>
          <p className="mt-1 text-xs text-amber-900/80">
            出勤後に退勤時刻の修正申請をお願いします。
          </p>
        </>
      )}
      <button
        type="button"
        onClick={onRequestCorrection}
        className="mt-2 text-xs font-medium text-amber-950 underline underline-offset-2"
      >
        先に修正申請する
      </button>
    </div>
  );
}

function ActionButton({
  icon: Icon,
  label,
  tone,
  className,
  disabled,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  tone: keyof typeof actionButtonTones;
  className?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  const styles = actionButtonTones[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-2xl px-4 py-7 shadow-sm transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50",
        styles.button,
        className,
      )}
    >
      <Icon className={cn("size-7", styles.icon)} />
      <span className="text-base font-semibold">{label}</span>
    </button>
  );
}
