// Shared candle loader for the strategy routes.
//
// Turns a symbol string from a query into a Binance pair, fetches the candles
// and shapes them as the strategy modules expect: {time, open, high, low,
// close, volume}, oldest first, closed bars only.

import { fetchOHLCV } from "./market.js";

export const TIMEFRAMES = ["15m", "30m", "1h", "2h", "4h", "1d", "1w", "1M"];

// The only markets the strategy scan, backtest and entry alerts use.
export const WATCHLIST = [
  { symbol: "PAXG/USDT", exchange: "binance", sector: "Gold" },
  { symbol: "BTC/USDT", exchange: "binance", sector: "Layer1" },
  { symbol: "ETH/USDT", exchange: "binance", sector: "Layer1" },
];

const TF_STEP_MS = {
  "15m": 15 * 60 * 1000,
  "30m": 30 * 60 * 1000,
  "1h": 3600 * 1000,
  "2h": 2 * 3600 * 1000,
  "4h": 4 * 3600 * 1000,
  "1d": 24 * 3600 * 1000,
  "1w": 7 * 24 * 3600 * 1000,
  "1M": 30 * 24 * 3600 * 1000,
};

// "1M" is one month (Binance's spelling). Old callers pass "1m" for a month.
const EXCHANGE_TF = { "1m": "1M", "1M": "1M" };

export function tfStepMs(tf) {
  return TF_STEP_MS[tf] || TF_STEP_MS["1d"];
}

export function normalizeSymbol(raw, exchange = "binance") {
  let s = String(raw || "").trim().toUpperCase();
  let ex = String(exchange || "binance").toLowerCase();
  if (s.includes(":")) {
    const parts = s.split(":");
    ex = parts[0].trim().toLowerCase() || ex;
    s = parts.slice(1).join(":").trim();
  }
  if (!s.includes("/")) {
    if (/^[A-Z0-9]+(USDT|USDC|BTC|ETH|BUSD)$/.test(s) && s.length > 4) {
      const quote = ["USDT", "USDC", "BUSD", "BTC", "ETH"].find((q) => s.endsWith(q) && s.length > q.length);
      s = `${s.slice(0, -quote.length)}/${quote}`;
    } else {
      s = `${s}/USDT`;
    }
  }
  return { exchange: ex, symbol: s };
}

export function rowsToCandles(rows, timeframe) {
  const step = tfStepMs(timeframe);
  const now = Date.now();
  return rows
    .filter((r) => r[0] + step <= now)
    .map((r) => ({
      time: r[0],
      open: r[1],
      high: r[2],
      low: r[3],
      close: r[4],
      volume: r[5],
    }));
}

export async function loadCandles({ symbol, exchange = "binance", timeframe = "1d", bars = 500 }) {
  const pair = normalizeSymbol(symbol, exchange);
  const tf = EXCHANGE_TF[timeframe] || timeframe;
  const rows = await fetchOHLCV(pair, tf, Math.max(50, Math.min(1000, Number(bars) || 500)));
  return {
    pair,
    candles: rowsToCandles(rows, timeframe),
  };
}

// Parse a `config` query value (JSON) into an object. Bad JSON is ignored.
export function readConfigParam(raw) {
  if (!raw) return {};
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
