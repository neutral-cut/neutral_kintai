import { getSheetsClient, hasSheetsCredentials } from "@/lib/sheets/client";
import { parseSheetNumber } from "@/lib/sales/parse-rows";
import { getStoreClosedOverrides } from "@/lib/sales/store-closed-days";
import {
  buildStoreMonthForecast,
  resolveClosedDay,
  type StoreMonthForecast,
} from "@/lib/sales/store-hours";
import {
  formatJstDateKey,
  formatJstDateLabel,
  formatYearMonthLabel,
  shiftWorkDateKey,
  yearMonthDateKeys,
} from "@/lib/time/dates";
import { prisma } from "@/lib/prisma";

/** 日別売上シート: E列=人数、N列=日合計（施術＋商品）。4行目が1日、35行目が月合計 */
const CUSTOMER_COL = 4;
const SALES_COL = 13;

const DEFAULT_STORE_SHEET_IDS: Record<string, string> = {
  sakuradai: "1m4ssQ6TeL-R5WilLx8hhg1tql2iwjAAwm1FU5XN7T_E",
  fujimidai: "1dTNQNKP2Ti_m3TP-pqhRltTIklftkqaopEfy44N8-f8",
  nakamurabashi: "1tMRtIEz3GFhWBTgjcuXtU_dVSmPQ7wNzXF_i_SFfJpE",
  oizumigakuen: "12rRD7kSDlAGkjaedrB1duHAt_nR1I6qomCEBfR_BCjE",
};

const STORE_SHEET_ENV_KEYS: Record<string, string> = {
  sakuradai: "STORE_SALES_SAKURADAI_ID",
  fujimidai: "STORE_SALES_FUJIMIDAI_ID",
  nakamurabashi: "STORE_SALES_NAKAMURABASHI_ID",
  oizumigakuen: "STORE_SALES_OIZUMIGAKUEN_ID",
};

const STORE_DISPLAY_ORDER = ["sakuradai", "fujimidai", "nakamurabashi", "oizumigakuen"];

export type StoreDailySalesDay = {
  dateKey: string;
  amount: number;
  customerCount: number;
};

export type StoreDailySalesCard = {
  storeId: string;
  storeName: string;
  notice?: string;
  today: StoreDailySalesDay;
  yesterday: StoreDailySalesDay;
  monthAmount: number;
  monthLabel: string;
  error: string | null;
};

export type StoreDailySalesOverview = {
  todayKey: string;
  yesterdayKey: string;
  monthLabel: string;
  stores: StoreDailySalesCard[];
  sourceError: string | null;
};

export type StoreMonthSalesRow = {
  dateKey: string;
  dateLabel: string;
  amount: number;
  customerCount: number;
  runningAmount: number;
  isClosed: boolean;
  holidayName: string | null;
  isOverride: boolean;
};

export type StoreMonthSalesDetail = {
  storeId: string;
  storeName: string;
  yearMonth: string;
  monthLabel: string;
  todayKey: string;
  rows: StoreMonthSalesRow[];
  monthAmount: number;
  monthCustomers: number;
  forecast: StoreMonthForecast;
  error: string | null;
  sourceError: string | null;
};

type MonthGrid = {
  days: Map<number, { amount: number; customerCount: number }>;
  monthAmount: number;
};

// 月名だけのタブなので、別の年の同じ月を誤って読まないようにする。
function resolveStoreSpreadsheetId(storeId: string, dateKey: string): string | null {
  const year = dateKey.slice(0, 4);
  if (storeId === "oizumigakuen" && year !== "2027") {
    return year > "2027" ? process.env[`STORE_SALES_OIZUMIGAKUEN_${year}_ID`]?.trim() || null : null;
  }
  const envKey = STORE_SHEET_ENV_KEYS[storeId];
  const fromEnv = envKey ? process.env[envKey]?.trim() : "";
  return fromEnv || DEFAULT_STORE_SHEET_IDS[storeId] || null;
}

function missingSheetMessage(storeId: string, dateKey: string) {
  if (storeId === "oizumigakuen" && dateKey < "2027-01") {
    return "2027年1月から集計します。";
  }
  return `${dateKey.slice(0, 4)}年の日別売上シートが未設定です。`;
}

function monthTabName(dateKey: string): string {
  const month = Number(dateKey.slice(5, 7));
  return `${month}月`;
}

function dayNumber(dateKey: string): number {
  return Number(dateKey.slice(8, 10));
}

function emptyDay(dateKey: string): StoreDailySalesDay {
  return { dateKey, amount: 0, customerCount: 0 };
}

export function parseStoreMonthGrid(rows: unknown[][]): MonthGrid {
  const days = new Map<number, { amount: number; customerCount: number }>();
  let monthAmount = 0;

  for (const row of rows) {
    const label = row[0];
    const labelText = label == null ? "" : String(label).trim();
    if (labelText.includes("合計")) {
      monthAmount = parseSheetNumber(row[SALES_COL]) ?? 0;
      continue;
    }

    const day = parseSheetNumber(label);
    if (day == null || day < 1 || day > 31) continue;

    days.set(day, {
      amount: parseSheetNumber(row[SALES_COL]) ?? 0,
      customerCount: parseSheetNumber(row[CUSTOMER_COL]) ?? 0,
    });
  }

  return { days, monthAmount };
}

function dayFromGrid(
  grid: MonthGrid | null,
  dateKey: string,
): StoreDailySalesDay {
  if (!grid) return emptyDay(dateKey);
  const found = grid.days.get(dayNumber(dateKey));
  return {
    dateKey,
    amount: found?.amount ?? 0,
    customerCount: found?.customerCount ?? 0,
  };
}

function isPermissionError(message: string): boolean {
  return /permission|insufficient|403|not found|404/i.test(message);
}

async function fetchMonthGrid(
  spreadsheetId: string,
  dateKey: string,
): Promise<MonthGrid> {
  const sheets = getSheetsClient();
  const tab = monthTabName(dateKey);
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `'${tab}'!A4:N35`,
    valueRenderOption: "UNFORMATTED_VALUE",
  });
  return parseStoreMonthGrid((response.data.values ?? []) as unknown[][]);
}

export async function getStoreDailySalesOverview(
  today = new Date(),
): Promise<StoreDailySalesOverview> {
  const todayKey = formatJstDateKey(today);
  const yesterdayKey = shiftWorkDateKey(todayKey, -1);
  const monthLabel = `${Number(todayKey.slice(5, 7))}月`;

  const empty: StoreDailySalesOverview = {
    todayKey,
    yesterdayKey,
    monthLabel,
    stores: [],
    sourceError: null,
  };

  if (!hasSheetsCredentials()) {
    return {
      ...empty,
      sourceError:
        "スプレッドシート認証が未設定のため、店舗売上を表示できません。",
    };
  }

  const dbStores = await prisma.store.findMany({
    select: { id: true, name: true },
  });
  const storeById = new Map(dbStores.map((store) => [store.id, store]));

  const storeIds = [
    ...STORE_DISPLAY_ORDER.filter((id) => storeById.has(id)),
    ...dbStores
      .map((store) => store.id)
      .filter((id) => !STORE_DISPLAY_ORDER.includes(id)),
  ].filter((id) => id === "oizumigakuen" || resolveStoreSpreadsheetId(id, todayKey));

  const yesterdaySameMonth = yesterdayKey.slice(0, 7) === todayKey.slice(0, 7);

  const stores = await Promise.all(
    storeIds.map(async (storeId): Promise<StoreDailySalesCard> => {
      const storeName = storeById.get(storeId)?.name ?? storeId;
      const spreadsheetId = resolveStoreSpreadsheetId(storeId, todayKey);
      const fallback: StoreDailySalesCard = {
        storeId,
        storeName,
        today: emptyDay(todayKey),
        yesterday: emptyDay(yesterdayKey),
        monthAmount: 0,
        monthLabel,
        error: null,
      };

      if (!spreadsheetId) {
        return { ...fallback, notice: missingSheetMessage(storeId, todayKey) };
      }

      try {
        const currentGrid = await fetchMonthGrid(spreadsheetId, todayKey);
        const yesterdayId = resolveStoreSpreadsheetId(storeId, yesterdayKey);
        const yesterdayGrid = yesterdaySameMonth
          ? currentGrid
          : yesterdayId ? await fetchMonthGrid(yesterdayId, yesterdayKey) : null;

        return {
          ...fallback,
          today: dayFromGrid(currentGrid, todayKey),
          yesterday: dayFromGrid(yesterdayGrid, yesterdayKey),
          monthAmount: currentGrid.monthAmount,
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "シート読み取りに失敗しました";
        return {
          ...fallback,
          error: isPermissionError(message)
            ? "日別売上シートをアプリ用アカウントへ共有してください"
            : message,
        };
      }
    }),
  );

  return { todayKey, yesterdayKey, monthLabel, stores, sourceError: null };
}

export async function getStoreMonthSales(
  storeId: string,
  yearMonth: string,
  today = new Date(),
): Promise<StoreMonthSalesDetail | null> {
  const todayKey = formatJstDateKey(today);
  const monthLabel = formatYearMonthLabel(yearMonth);
  const dateKeys = yearMonthDateKeys(yearMonth);

  const store = await prisma.store.findUnique({
    where: { id: storeId },
    select: { id: true, name: true },
  });
  if (!store) return null;

  const overrides = await getStoreClosedOverrides(storeId, yearMonth);

  const emptyRows = dateKeys.map((dateKey) => {
    const closed = resolveClosedDay(storeId, dateKey, overrides.get(dateKey));
    return {
      dateKey,
      dateLabel: formatJstDateLabel(dateKey),
      amount: 0,
      customerCount: 0,
      runningAmount: 0,
      isClosed: closed.isClosed,
      holidayName: closed.holidayName,
      isOverride: closed.isOverride,
    };
  });

  const empty: StoreMonthSalesDetail = {
    storeId: store.id,
    storeName: store.name,
    yearMonth,
    monthLabel,
    todayKey,
    rows: emptyRows,
    monthAmount: 0,
    monthCustomers: 0,
    forecast: buildStoreMonthForecast(storeId, emptyRows, todayKey),
    error: null,
    sourceError: null,
  };

  if (!hasSheetsCredentials()) {
    return {
      ...empty,
      sourceError:
        "スプレッドシート認証が未設定のため、店舗売上を表示できません。",
    };
  }

  const spreadsheetId = resolveStoreSpreadsheetId(storeId, yearMonth);
  if (!spreadsheetId) {
    return { ...empty, sourceError: missingSheetMessage(storeId, yearMonth) };
  }

  try {
    const grid = await fetchMonthGrid(spreadsheetId, `${yearMonth}-01`);
    let runningAmount = 0;
    let monthCustomers = 0;
    const rows = dateKeys.map((dateKey) => {
      const day = dayFromGrid(grid, dateKey);
      const closed = resolveClosedDay(storeId, dateKey, overrides.get(dateKey));
      runningAmount += day.amount;
      monthCustomers += day.customerCount;
      return {
        dateKey,
        dateLabel: formatJstDateLabel(dateKey),
        amount: day.amount,
        customerCount: day.customerCount,
        runningAmount,
        isClosed: closed.isClosed,
        holidayName: closed.holidayName,
        isOverride: closed.isOverride,
      };
    });

    return {
      ...empty,
      rows,
      monthAmount: runningAmount,
      monthCustomers,
      forecast: buildStoreMonthForecast(storeId, rows, todayKey),
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "シート読み取りに失敗しました";
    return {
      ...empty,
      error: isPermissionError(message)
        ? "日別売上シートをアプリ用アカウントへ共有してください"
        : message,
    };
  }
}
