import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

async function main() {
  const env = { ...process.env };
  const globals = globalThis as typeof globalThis & { prisma?: unknown };
  const previous = globals.prisma;
  const logs: { detail: string }[] = [];
  let checks = 0;
  try {
    globals.prisma = {
      workSession: { findMany: async () => { checks++; return []; } },
      auditLog: {
        findFirst: async () => logs.at(-1),
        create: async ({ data }: { data: { detail: string } }) => logs.push(data),
      },
    };
    process.env.REGISTER_SALES_CUTOVER_DATE = "2026-12-08";
    const { GET } = await import("../app/api/cron/register-sales/route");
    const request = (authorization = "") => GET(new Request("https://example.invalid/api/cron/register-sales",
      { headers: { authorization } }));
    delete process.env.CRON_SECRET;
    assert.equal((await request()).status, 401);
    process.env.CRON_SECRET = randomUUID();
    assert.equal((await request()).status, 401);
    assert.equal((await request("Bearer " + randomUUID())).status, 401);
    assert.equal(checks, 0);
    const run = () => request("Bearer " + process.env.CRON_SECRET);
    assert.deepEqual(await (await run()).json(), { checked: 0, updated: 0, blocked: 0, failed: 0 });
    assert.equal((await run()).status, 200);
    assert.equal(logs.length, 1);
    console.log("PASS: cron authorization, no active targets, daily audit deduplication");
  } finally {
    if (previous === undefined) delete globals.prisma;
    else globals.prisma = previous;
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
