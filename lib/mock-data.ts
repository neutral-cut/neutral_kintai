export type Store = {
  id: string;
  name: string;
  shortName: string;
};

export type Employee = {
  id: string;
  name: string;
  fullName: string;
  role: "employee" | "manager" | "owner";
  employmentType: "hourly" | "monthly";
  hourlyRate?: number;
  homeStoreId: string;
  pin: string;
};

export type AttendanceStatus =
  | "working"
  | "on_break"
  | "moving"
  | "off"
  | "paid_leave";

export type DailyRecord = {
  id: string;
  date: string;
  dateLabel: string;
  employeeId: string;
  employeeName: string;
  storeId: string;
  storeName: string;
  clockIn: string | null;
  clockOut: string | null;
  breakTime: string | null;
  workHours: string | null;
  regularHours: string | null;
  overtimeHours: string | null;
  actualDecimal: number | null;
  status: AttendanceStatus;
  segments: string;
  hasCorrection: boolean;
};

export type CorrectionRequest = {
  id: string;
  employeeName: string;
  storeName: string;
  date: string;
  field: "clock_in" | "clock_out" | "break";
  fieldLabel: string;
  beforeValue: string;
  afterValue: string;
  reasonLabel: string;
  requestedAt: string;
  status: "pending" | "approved" | "rejected";
  /** 承認時に連動更新される労働時間（プレビュー用） */
  workHoursAfter?: string;
  actualDecimalAfter?: number;
};

export type AuditLog = {
  id: string;
  at: string;
  actor: string;
  action: string;
  target: string;
  detail: string;
};

export type MonthlyEmployeeSummary = {
  employeeId: string;
  employeeName: string;
  employmentType: "hourly" | "monthly";
  workingDays: number;
  totalHours: number;
  regularHours: number;
  overtimeHours: number;
  paidLeaveDays: number;
  hourlyRate?: number;
  gasSynced: boolean;
};

export type StorePlSummary = {
  employeeName: string;
  storeName: string;
  workHours: number;
  moveHours: number;
};

export const stores: Store[] = [
  { id: "sakuradai", name: "桜台店", shortName: "桜台" },
  { id: "fujimidai", name: "富士見台店", shortName: "富士見台" },
  { id: "nakamurabashi", name: "中村橋店", shortName: "中村橋" },
  { id: "oizumigakuen", name: "大泉学園店", shortName: "大泉学園" },
];

export const employees: Employee[] = [
  {
    id: "yajima",
    name: "矢島",
    fullName: "矢島 正美",
    role: "employee",
    employmentType: "hourly",
    hourlyRate: 1880,
    homeStoreId: "sakuradai",
    pin: "1234",
  },
  {
    id: "shimizu",
    name: "清水",
    fullName: "清水 太郎",
    role: "manager",
    employmentType: "monthly",
    homeStoreId: "sakuradai",
    pin: "2345",
  },
  {
    id: "miyagishi",
    name: "宮岸",
    fullName: "宮岸 花子",
    role: "employee",
    employmentType: "hourly",
    hourlyRate: 1100,
    homeStoreId: "fujimidai",
    pin: "3456",
  },
  {
    id: "maruyama",
    name: "丸山",
    fullName: "丸山 健",
    role: "employee",
    employmentType: "hourly",
    hourlyRate: 1100,
    homeStoreId: "nakamurabashi",
    pin: "4567",
  },
  {
    id: "inaba",
    name: "稲葉",
    fullName: "稲葉 美咲",
    role: "employee",
    employmentType: "hourly",
    hourlyRate: 1100,
    homeStoreId: "fujimidai",
    pin: "5678",
  },
  {
    id: "iseki",
    name: "伊関",
    fullName: "伊関 誠",
    role: "owner",
    employmentType: "monthly",
    homeStoreId: "sakuradai",
    pin: "0000",
  },
];

export const todayDashboard = [
  {
    employeeName: "矢島 正美",
    storeName: "桜台店",
    status: "working" as AttendanceStatus,
    since: "9:02",
    segment: "桜台店 勤務中",
  },
  {
    employeeName: "清水 太郎",
    storeName: "桜台店",
    status: "on_break" as AttendanceStatus,
    since: "12:15",
    segment: "休憩中",
  },
  {
    employeeName: "宮岸 花子",
    storeName: "富士見台店",
    status: "working" as AttendanceStatus,
    since: "8:58",
    segment: "富士見台店 勤務中",
  },
  {
    employeeName: "丸山 健",
    storeName: "中村橋店",
    status: "moving" as AttendanceStatus,
    since: "14:10",
    segment: "移動中 → 富士見台店",
  },
  {
    employeeName: "稲葉 美咲",
    storeName: "富士見台店",
    status: "off" as AttendanceStatus,
    since: "—",
    segment: "未出勤",
  },
];

export const dailyRecords: DailyRecord[] = [
  {
    id: "d1",
    date: "2026-06-20",
    dateLabel: "6月20日土",
    employeeId: "yajima",
    employeeName: "矢島 正美",
    storeId: "sakuradai",
    storeName: "桜台店",
    clockIn: "9:00",
    clockOut: "17:00",
    breakTime: "1:00",
    workHours: "7:00",
    regularHours: "7:00",
    overtimeHours: null,
    actualDecimal: 7,
    status: "off",
    segments: "桜台 9:00–17:00",
    hasCorrection: false,
  },
  {
    id: "d2",
    date: "2026-06-19",
    dateLabel: "6月19日金",
    employeeId: "yajima",
    employeeName: "矢島 正美",
    storeId: "sakuradai",
    storeName: "桜台店",
    clockIn: "9:00",
    clockOut: "17:00",
    breakTime: "1:00",
    workHours: "7:00",
    regularHours: "7:00",
    overtimeHours: null,
    actualDecimal: 7,
    status: "off",
    segments: "桜台 9:00–17:00",
    hasCorrection: false,
  },
  {
    id: "d3",
    date: "2026-06-18",
    dateLabel: "6月18日木",
    employeeId: "yajima",
    employeeName: "矢島 正美",
    storeId: "sakuradai",
    storeName: "桜台店",
    clockIn: "9:00",
    clockOut: "17:30",
    breakTime: "1:00",
    workHours: "7:30",
    regularHours: "7:30",
    overtimeHours: null,
    actualDecimal: 7.5,
    status: "off",
    segments: "桜台 9:00–17:30",
    hasCorrection: false,
  },
  {
    id: "d4",
    date: "2026-06-20",
    dateLabel: "6月20日土",
    employeeId: "maruyama",
    employeeName: "丸山 健",
    storeId: "nakamurabashi",
    storeName: "中村橋店",
    clockIn: "9:00",
    clockOut: null,
    breakTime: null,
    workHours: null,
    regularHours: null,
    overtimeHours: null,
    actualDecimal: null,
    status: "moving",
    segments: "中村橋 9:00–14:10 → 移動中",
    hasCorrection: true,
  },
  {
    id: "d5",
    date: "2026-06-20",
    dateLabel: "6月20日土",
    employeeId: "miyagishi",
    employeeName: "宮岸 花子",
    storeId: "fujimidai",
    storeName: "富士見台店",
    clockIn: "8:58",
    clockOut: null,
    breakTime: "0:45",
    workHours: null,
    regularHours: null,
    overtimeHours: null,
    actualDecimal: null,
    status: "working",
    segments: "富士見台 8:58–",
    hasCorrection: false,
  },
];

export const correctionRequests: CorrectionRequest[] = [
  {
    id: "c1",
    employeeName: "丸山 健",
    storeName: "中村橋店",
    date: "6月20日",
    field: "break",
    fieldLabel: "休憩時間",
    beforeValue: "1:00",
    afterValue: "0:45",
    reasonLabel: "休憩が取れなかった",
    requestedAt: "6/20 14:05",
    status: "pending",
    workHoursAfter: "7:15",
    actualDecimalAfter: 7.25,
  },
  {
    id: "c2",
    employeeName: "稲葉 美咲",
    storeName: "富士見台店",
    date: "6月19日",
    field: "clock_out",
    fieldLabel: "退社時刻",
    beforeValue: "17:00",
    afterValue: "18:00",
    reasonLabel: "打刻忘れ",
    requestedAt: "6/20 9:30",
    status: "pending",
    workHoursAfter: "8:00",
    actualDecimalAfter: 8,
  },
  {
    id: "c3",
    employeeName: "矢島 正美",
    storeName: "桜台店",
    date: "6月15日",
    field: "break",
    fieldLabel: "休憩時間",
    beforeValue: "1:00",
    afterValue: "0:00",
    reasonLabel: "記録と実態が違った",
    requestedAt: "6/15 20:10",
    status: "approved",
    workHoursAfter: "5:30",
    actualDecimalAfter: 5.5,
  },
];

export const auditLogs: AuditLog[] = [
  {
    id: "a1",
    at: "2026/06/20 14:12",
    actor: "丸山 健",
    action: "店舗移動",
    target: "中村橋店 → 富士見台店",
    detail: "移動開始打刻",
  },
  {
    id: "a2",
    at: "2026/06/20 09:30",
    actor: "稲葉 美咲",
    action: "修正申請",
    target: "6/19 退勤時刻",
    detail: "17:00 → 18:00 に変更申請",
  },
  {
    id: "a3",
    at: "2026/06/15 20:15",
    actor: "清水 太郎",
    action: "申請承認",
    target: "矢島 正美 / 6/15 休憩",
    detail: "休憩 1:00 → 0 を承認",
  },
  {
    id: "a4",
    at: "2026/05/21 10:00",
    actor: "伊関 誠",
    action: "月次確定",
    target: "2026年4-5月",
    detail: "GAS連携完了（全6名）",
  },
];

export const monthlySummaries: MonthlyEmployeeSummary[] = [
  {
    employeeId: "yajima",
    employeeName: "矢島 正美",
    employmentType: "hourly",
    workingDays: 23,
    totalHours: 162,
    regularHours: 162,
    overtimeHours: 0,
    paidLeaveDays: 0,
    hourlyRate: 1880,
    gasSynced: false,
  },
  {
    employeeId: "shimizu",
    employeeName: "清水 太郎",
    employmentType: "monthly",
    workingDays: 22,
    totalHours: 176,
    regularHours: 160,
    overtimeHours: 16,
    paidLeaveDays: 1,
    gasSynced: false,
  },
  {
    employeeId: "miyagishi",
    employeeName: "宮岸 花子",
    employmentType: "hourly",
    workingDays: 20,
    totalHours: 140,
    regularHours: 138,
    overtimeHours: 2,
    paidLeaveDays: 0,
    hourlyRate: 1100,
    gasSynced: false,
  },
  {
    employeeId: "maruyama",
    employeeName: "丸山 健",
    employmentType: "hourly",
    workingDays: 21,
    totalHours: 155,
    regularHours: 152,
    overtimeHours: 3,
    paidLeaveDays: 0,
    hourlyRate: 1100,
    gasSynced: false,
  },
];

export const plSummaries: StorePlSummary[] = [
  { employeeName: "矢島 正美", storeName: "桜台店", workHours: 120, moveHours: 8 },
  { employeeName: "矢島 正美", storeName: "富士見台店", workHours: 34, moveHours: 0 },
  { employeeName: "清水 太郎", storeName: "桜台店", workHours: 176, moveHours: 0 },
  { employeeName: "宮岸 花子", storeName: "富士見台店", workHours: 130, moveHours: 6 },
  { employeeName: "宮岸 花子", storeName: "中村橋店", workHours: 10, moveHours: 4 },
  { employeeName: "丸山 健", storeName: "中村橋店", workHours: 100, moveHours: 12 },
  { employeeName: "丸山 健", storeName: "富士見台店", workHours: 43, moveHours: 0 },
];

export const closingPeriod = {
  label: "2026年5-6月",
  start: "2026-05-21",
  end: "2026-06-20",
  status: "open" as "open" | "closed",
};

export function statusLabel(status: AttendanceStatus): string {
  const map: Record<AttendanceStatus, string> = {
    working: "勤務中",
    on_break: "休憩中",
    moving: "移動中",
    off: "退勤済",
    paid_leave: "有給",
  };
  return map[status];
}

export function statusVariant(
  status: AttendanceStatus,
): "default" | "secondary" | "warning" | "success" | "outline" {
  const map: Record<
    AttendanceStatus,
    "default" | "secondary" | "warning" | "success" | "outline"
  > = {
    working: "success",
    on_break: "warning",
    moving: "default",
    off: "outline",
    paid_leave: "secondary",
  };
  return map[status];
}
