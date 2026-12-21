import { formatJstDateKey, parseWorkDate } from "@/lib/time/dates";

function getJstYearMonth(date: Date): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "numeric",
  }).formatToParts(date);

  return {
    year: Number(parts.find((part) => part.type === "year")?.value),
    month: Number(parts.find((part) => part.type === "month")?.value),
  };
}

export function buildPeriodLabel(startDate: Date, endDate: Date): string {
  const start = getJstYearMonth(startDate);
  const end = getJstYearMonth(endDate);
  if (start.year !== end.year) return `${start.year}年${start.month}月-${end.year}年${end.month}月`;
  return `${start.year}年${start.month}-${end.month}月`;
}

export function nextClosingPeriod(currentEndDate: Date): {
  startDate: Date;
  endDate: Date;
  label: string;
} {
  const endKey = formatJstDateKey(currentEndDate);
  const [year, month, day] = endKey.split("-").map(Number);

  const startDate = parseWorkDate(
    formatJstDateKey(new Date(Date.UTC(year, month - 1, day + 1))),
  );

  const { year: startYear, month: startMonth } = getJstYearMonth(startDate);
  let endMonth = startMonth + 1;
  let endYear = startYear;
  if (endMonth > 12) {
    endMonth = 1;
    endYear += 1;
  }

  const endDate = parseWorkDate(
    `${endYear}-${String(endMonth).padStart(2, "0")}-20`,
  );

  return {
    startDate,
    endDate,
    label: buildPeriodLabel(startDate, endDate),
  };
}

export function formatPeriodRange(startDate: Date, endDate: Date): string {
  return `${formatJstDateKey(startDate)} 〜 ${formatJstDateKey(endDate)}`;
}

export type PayrollPeriod = {
  startDate: Date;
  endDate: Date;
  label: string;
};

/** 指定日が属する給与締め期間（21日〜翌20日）をカレンダーから算出する */
export function getPayrollPeriodContainingDate(dateKey: string): PayrollPeriod {
  const [year, month, day] = dateKey.split("-").map(Number);

  let startYear = year;
  let startMonth = month;
  if (day <= 20) {
    startMonth -= 1;
    if (startMonth < 1) {
      startMonth = 12;
      startYear -= 1;
    }
  }

  const startDate = parseWorkDate(
    `${startYear}-${String(startMonth).padStart(2, "0")}-21`,
  );

  let endMonth = startMonth + 1;
  let endYear = startYear;
  if (endMonth > 12) {
    endMonth = 1;
    endYear += 1;
  }

  const endDate = parseWorkDate(
    `${endYear}-${String(endMonth).padStart(2, "0")}-20`,
  );

  return {
    startDate,
    endDate,
    label: buildPeriodLabel(startDate, endDate),
  };
}

/** 給与締め期間を前後にずらす（delta=-1で前の期間、+1で次の期間） */
export function shiftPayrollPeriod(
  period: PayrollPeriod,
  delta: number,
): PayrollPeriod {
  const startKey = formatJstDateKey(period.startDate);
  const [year, month] = startKey.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1 + delta, 21));
  const shiftedKey = `${shifted.getUTCFullYear()}-${String(
    shifted.getUTCMonth() + 1,
  ).padStart(2, "0")}-21`;

  return getPayrollPeriodContainingDate(shiftedKey);
}

/** 締め終了日が日本時間の今日より前なら、その期間は確定してよい */
export function isClosingPeriodEnded(endDate: Date, todayKey: string): boolean {
  return formatJstDateKey(endDate) < todayKey;
}

/** 本日が属する給与締め期間（21日〜翌20日） */
export function getCurrentPayrollPeriod(
  todayKey = formatJstDateKey(new Date()),
): PayrollPeriod {
  return getPayrollPeriodContainingDate(todayKey);
}

export type CalendarMonthRange = {
  monthKey: string;
  startDate: Date;
  endDate: Date;
  label: string;
};

function currentJstMonthKey(): string {
  return formatJstDateKey(new Date()).slice(0, 7);
}

export function getCalendarMonthRange(monthKey?: string): CalendarMonthRange {
  const key = monthKey ?? currentJstMonthKey();
  const [year, month] = key.split("-").map(Number);

  const startDate = parseWorkDate(`${key}-01`);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const endDate = parseWorkDate(
    `${key}-${String(lastDay).padStart(2, "0")}`,
  );

  return {
    monthKey: key,
    startDate,
    endDate,
    label: `${year}年${month}月`,
  };
}

export function shiftMonthKey(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${shifted.getUTCFullYear()}-${String(
    shifted.getUTCMonth() + 1,
  ).padStart(2, "0")}`;
}
