import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { analyzeGreenBos, STAGES as GREEN_BOS_STAGES } from "@/lib/green-bos";
import { analyzeHeadShoulders, STAGES as HEAD_SHOULDERS_STAGES } from "@/lib/head-shoulders";
import { loadCandles, normalizeSymbol, readConfigParam, TIMEFRAMES } from "@/lib/strategyData";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UNIVERSE_FILE = path.join(process.cwd(), "data", "strategy-universe.json");

function readUniverse() {
  try {
    const list = JSON.parse(fs.readFileSync(UNIVERSE_FILE, "utf8"));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

const STRATEGIES = {
  "green-bos": {
    stages: GREEN_BOS_STAGES,
    analyze: analyzeGreenBos,
  },
  "head-shoulders": {
    stages: HEAD_SHOULDERS_STAGES,
    analyze: analyzeHeadShoulders,
  },
};

// GET /api/strategy-scan?strategy=green-bos&timeframe=1d&offset=0&limit=40
//   &stages=ENTRY,TP1_HIT&sector=DeFi&backtest=true
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const strategyKey = searchParams.get("strategy") || "green-bos";
  const strategy = STRATEGIES[strategyKey];
  if (!strategy) {
    return NextResponse.json(
      { error: `strategy must be one of: ${Object.keys(STRATEGIES).join(", ")}` },
      { status: 400 }
    );
  }
  const timeframe = searchParams.get("timeframe") || "1d";
  if (!TIMEFRAMES.includes(timeframe)) {
    return NextResponse.json(
      { error: `timeframe must be one of: ${TIMEFRAMES.join(", ")}` },
      { status: 400 }
    );
  }

  const offset = Math.max(0, Math.floor(Number(searchParams.get("offset")) || 0));
  const limit = Math.min(100, Math.max(1, Math.floor(Number(searchParams.get("limit")) || 40)));
  const backtest = searchParams.get("backtest") === "true";
  const bars = Number(searchParams.get("bars")) || (backtest ? 1000 : 500);
  const config = readConfigParam(searchParams.get("config"));
  const stageFilter = String(searchParams.get("stages") || "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s) => Object.values(strategy.stages).includes(s));
  const sector = String(searchParams.get("sector") || "").trim().toLowerCase();

  // A symbols list overrides the built-in universe, so any market can be
  // scanned without editing the file.
  let symbols;
  const symbolsParam = searchParams.get("symbols");
  if (symbolsParam && symbolsParam.trim()) {
    symbols = symbolsParam
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const pair = normalizeSymbol(s, searchParams.get("exchange") || "binance");
        return { symbol: pair.symbol, exchange: pair.exchange, sector: "custom" };
      });
  } else {
    symbols = readUniverse();
  }
  if (sector) {
    symbols = symbols.filter((s) => String(s.sector || "").toLowerCase() === sector);
  }

  const total = symbols.length;
  const page = symbols.slice(offset, offset + limit);
  const hits = [];
  let scanned = 0;
  let errors = 0;
  const errorDetails = [];

  for (const entry of page) {
    scanned++;
    try {
      const { pair, candles } = await loadCandles({
        symbol: entry.symbol,
        exchange: entry.exchange,
        timeframe,
        bars,
      });
      if (candles.length < 30) {
        errors++;
        errorDetails.push({ symbol: entry.symbol, error: `only ${candles.length} closed candles` });
        continue;
      }
      const result = strategy.analyze(candles, config);
      const setup = result.setup;
      if (!setup) continue;

      const isHit = stageFilter.length
        ? stageFilter.includes(setup.stage)
        : setup.found && setup.stage !== "IDLE" && setup.stage !== "NONE";
      if (!isHit) continue;

      hits.push({
        symbol: pair.symbol,
        exchange: pair.exchange,
        sector: entry.sector || null,
        timeframe,
        stage: setup.stage,
        stageLabel: setup.stageLabel,
        message: setup.message,
        confidence: setup.confidence,
        lastClose: setup.lastClose,
        green1Index: setup.green1Index,
        green1Price: setup.green1Price,
        bos1Level: setup.bos1Level,
        bos1Index: setup.bos1Index,
        bos1SwingIndex: setup.bos1SwingIndex,
        green2Index: setup.green2Index,
        green2Price: setup.green2Price,
        bos2Level: setup.bos2Level,
        bos2Index: setup.bos2Index,
        bos2SwingIndex: setup.bos2SwingIndex,
        entryIndex: setup.entryIndex,
        entryPrice: setup.entryPrice,
        stopLoss: setup.stopLoss,
        riskAmount: setup.riskAmount,
        riskPercent: setup.riskPercent,
        tp1Index: setup.tp1Index,
        tp1Price: setup.tp1Price,
        tp2Index: setup.tp2Index,
        tp2Price: setup.tp2Price,
        tp2Level: setup.tp2Level,
        outcome: setup.outcome,
        potentialTarget: setup.potentialTarget,
        rFactor: setup.rFactor,
        barsSinceGreen1: setup.barsSinceGreen1,
        // head & shoulders levels (null for green-bos)
        leftShoulderPrice: setup.leftShoulderPrice ?? null,
        headPrice: setup.headPrice ?? null,
        rightShoulderPrice: setup.rightShoulderPrice ?? null,
        neckline: setup.neckline ?? null,
        target: setup.target ?? null,
        chart: setup.chart,
        setup,
        stats: backtest ? result.stats : null,
      });
    } catch (e) {
      errors++;
      errorDetails.push({ symbol: entry.symbol, error: String(e.message || e) });
    }
  }

  const nextOffset = offset + limit < total ? offset + limit : null;
  return NextResponse.json({
    strategy: strategyKey,
    timeframe,
    hits,
    scanned,
    errors,
    errorDetails,
    total,
    nextOffset,
    backtest,
  });
}
