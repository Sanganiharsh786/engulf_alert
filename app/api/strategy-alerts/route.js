import { NextResponse } from "next/server";
import { readStore, writeStore } from "@/lib/store";
import { currentUser } from "@/lib/session";
import { listUsers } from "@/lib/auth";
import { runStrategyAlerts } from "@/lib/strategyAlerts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /api/strategy-alerts?strategy=all&timeframe=1d
//
// With `Authorization: Bearer <CRON_SECRET>` it runs every user's alerts.
// Without the secret it runs only the logged-in user's alerts.
export async function GET(req) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  const isCron = secret && auth === `Bearer ${secret}`;
  const { searchParams } = new URL(req.url);
  const opts = {
    strategy: searchParams.get("strategy") || "all",
    timeframe: searchParams.get("timeframe") || "1d",
    dryRun: searchParams.get("dryRun") === "true",
  };

  if (isCron) {
    const users = {};
    for (const user of listUsers()) {
      try {
        const store = await readStore(user);
        const out = await runStrategyAlerts(store, opts);
        await writeStore(user, store);
        users[user] = { entries: out.entries.length, errors: out.errors.length };
      } catch (e) {
        users[user] = `error: ${String(e.message || e)}`;
      }
    }
    return NextResponse.json({ ok: true, ranAt: Date.now(), users });
  }

  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const store = await readStore(user);
    const out = await runStrategyAlerts(store, opts);
    await writeStore(user, store);
    return NextResponse.json(out);
  } catch (e) {
    return NextResponse.json({ error: String(e.message || e) }, { status: 500 });
  }
}

// POST with the same query values, used by the page's "Check now" button.
export async function POST(req) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const body = (await req.json().catch(() => ({}))) || {};
    const store = await readStore(user);
    const out = await runStrategyAlerts(store, {
      strategy: body.strategy || "all",
      timeframe: body.timeframe || "1d",
      dryRun: !!body.dryRun,
    });
    await writeStore(user, store);
    return NextResponse.json(out);
  } catch (e) {
    return NextResponse.json({ error: String(e.message || e) }, { status: 500 });
  }
}
