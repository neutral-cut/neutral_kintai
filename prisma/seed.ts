import { PrismaClient, UserRole, EmploymentType } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

const stores = [
  { id: "sakuradai", name: "桜台店", shortName: "桜台", tabletLabel: "桜台店タブレット #1" },
  { id: "fujimidai", name: "富士見台店", shortName: "富士見台", tabletLabel: "富士見台店タブレット #1" },
  { id: "nakamurabashi", name: "中村橋店", shortName: "中村橋", tabletLabel: "中村橋店タブレット #1" },
  { id: "oizumigakuen", name: "大泉学園店", shortName: "大泉学園", tabletLabel: "大泉学園 #1" },
] as const;

const employees = [
  {
    id: "yajima",
    name: "矢島",
    fullName: "矢島 正美",
    role: UserRole.EMPLOYEE,
    employmentType: EmploymentType.HOURLY,
    hourlyRate: 1880,
    homeStoreId: "sakuradai",
    gasSheetName: "矢島",
    pin: "1234",
  },
  {
    id: "shimizu",
    name: "清水",
    fullName: "清水 太郎",
    role: UserRole.MANAGER,
    employmentType: EmploymentType.MONTHLY,
    homeStoreId: "sakuradai",
    pin: "2345",
  },
  {
    id: "miyagishi",
    name: "宮岸",
    fullName: "宮岸 花子",
    role: UserRole.EMPLOYEE,
    employmentType: EmploymentType.HOURLY,
    hourlyRate: 1100,
    homeStoreId: "fujimidai",
    pin: "3456",
  },
  {
    id: "maruyama",
    name: "丸山",
    fullName: "丸山 健",
    role: UserRole.EMPLOYEE,
    employmentType: EmploymentType.HOURLY,
    hourlyRate: 1100,
    homeStoreId: "nakamurabashi",
    pin: "4567",
  },
  {
    id: "inaba",
    name: "稲葉",
    fullName: "稲葉 美咲",
    role: UserRole.EMPLOYEE,
    employmentType: EmploymentType.HOURLY,
    hourlyRate: 1100,
    homeStoreId: "fujimidai",
    pin: "5678",
  },
  {
    id: "yoshinouchi",
    name: "吉野内",
    fullName: "吉野内",
    role: UserRole.EMPLOYEE,
    employmentType: EmploymentType.HOURLY,
    homeStoreId: "fujimidai",
    gasSheetName: "吉野内",
    pin: "1234",
  },
  {
    id: "iseki",
    name: "伊関",
    fullName: "伊関 誠",
    role: UserRole.OWNER,
    employmentType: EmploymentType.MONTHLY,
    homeStoreId: "sakuradai",
    pin: "0000",
  },
] as const;

async function main() {
  for (const store of stores) {
    await prisma.store.upsert({
      where: { id: store.id },
      create: store,
      update: {
        name: store.name,
        shortName: store.shortName,
        tabletLabel: store.tabletLabel,
      },
    });
  }

  for (const [index, emp] of employees.entries()) {
    const sortOrder = (index + 1) * 10;
    const pinHash = await bcrypt.hash(emp.pin, 10);
    await prisma.employee.upsert({
      where: { id: emp.id },
      create: {
        id: emp.id,
        name: emp.name,
        fullName: emp.fullName,
        pinHash,
        role: emp.role,
        employmentType: emp.employmentType,
        hourlyRate: "hourlyRate" in emp ? emp.hourlyRate : null,
        overtimeRate:
          "hourlyRate" in emp && emp.hourlyRate
            ? Math.round(emp.hourlyRate * 1.25)
            : null,
        homeStoreId: emp.homeStoreId,
        gasSheetName: "gasSheetName" in emp ? emp.gasSheetName : null,
        sortOrder,
      },
      update: {
        // 既存レコードは sortOrder のみ更新（本番データの上書き防止）
        sortOrder,
      },
    });
  }

  const users = [
    {
      id: "user-shimizu",
      email: "shimizu@neutral.local",
      password: "shimizu1234",
      role: UserRole.MANAGER,
      employeeId: "shimizu",
      storeId: "sakuradai",
    },
    {
      id: "user-iseki",
      email: "iseki@neutral.local",
      password: "iseki1234",
      role: UserRole.OWNER,
      employeeId: "iseki",
      storeId: null,
    },
  ] as const;

  for (const user of users) {
    const passwordHash = await bcrypt.hash(user.password, 10);
    await prisma.user.upsert({
      where: { email: user.email },
      create: {
        id: user.id,
        email: user.email,
        passwordHash,
        role: user.role,
        employeeId: user.employeeId,
        storeId: user.storeId,
      },
      update: {
        passwordHash,
        role: user.role,
        employeeId: user.employeeId,
        storeId: user.storeId,
      },
    });
  }

  await prisma.monthlyClose.updateMany({
    where: { status: "OPEN" },
    data: { status: "CLOSED" },
  });

  await prisma.monthlyClose.upsert({
    where: {
      startDate_endDate: {
        startDate: new Date("2026-06-21"),
        endDate: new Date("2026-07-20"),
      },
    },
    create: {
      periodLabel: "2026年6-7月",
      startDate: new Date("2026-06-21"),
      endDate: new Date("2026-07-20"),
      status: "OPEN",
    },
    update: {
      periodLabel: "2026年6-7月",
      status: "OPEN",
    },
  });

  console.log("Seed complete:", {
    stores: stores.length,
    employees: employees.length,
    users: users.length,
  });
  console.log("Admin login (dev):");
  console.log("  shimizu@neutral.local / shimizu1234  (店長・桜台)");
  console.log("  iseki@neutral.local / iseki1234      (オーナー)");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
