import { NextResponse } from "next/server";
import { analyzeHeadShoulders } from "@/lib/head-shoulders";
import { loadCandles, readConfigParam, TIMEFRAMES } from "@/lib/strategyData";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /api/head-shoulders?symbol=BTC/USDT&timeframe=1d&backtest=true
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const symbol = searchParams.get("symbol");
  if (!symbol) {
    return NextResponse.json({ error: "symbol is required" }, { status: 400 });
  }
  const timeframe = searchParams.get("timeframe") || "1d";
  if (!TIMEFRAMES.includes(timeframe)) {
    return NextResponse.json(
      { error: `timeframe must be one of: ${TIMEFRAMES.join(", ")}` },
      { status: 400 }
    );
  }
  const backtest = searchParams.get("backtest") === "true";
  const withChart = searchParams.get("chart") === "true";
  const bars = Number(searchParams.get("bars")) || (backtest ? 1000 : 500);
  const config = readConfigParam(searchParams.get("config"));

  try {
    const { pair, candles } = await loadCandles({
      symbol,
      exchange: searchParams.get("exchange") || "binance",
      timeframe,
      bars,
    });
    if (candles.length < 30) {
      return NextResponse.json({
        symbol: pair.symbol,
        exchange: pair.exchange,
        timeframe,
        candles: candles.length,
        error: `only ${candles.length} closed candles available`,
      });
    }
    const result = analyzeHeadShoulders(candles, config);
    return NextResponse.json({
      strategy: "head-shoulders",
      symbol: pair.symbol,
      exchange: pair.exchange,
      timeframe,
      candles: candles.length,
      setup: result.setup,
      backtest: backtest
        ? { stats: result.stats, trades: result.trades }
        : null,
      config: result.config,
      // [time, open, high, low, close] — same array the strategy ran on, so
      // setup / trade indices line up with it.
      ohlc: withChart
        ? candles.map((c) => [c.time, c.open, c.high, c.low, c.close])
        : undefined,
    });
  } catch (e) {
    return NextResponse.json(
      { error: String(e.message || e), symbol, timeframe },
      { status: 502 }
    );
  }
}
