// Strategy 1 — 3 green candles + 2 BOS reversal (LONG only). Pure core.
//
// No external imports, so it runs in Next API routes, the worker, the browser
// and plain node tests. No look-ahead: one forward pass, bar i reads only
// bars <= i. A setup is decided on closed candles only.
//
// Idea:
//   downtrend -> first green candle (its low = BOS 1 level) -> a close below
//   that low (BOS 1) -> second green candle (its low = BOS 2 level) -> a close
//   below that low (BOS 2) -> third green candle closes back above the BOS 2
//   level. That close is the entry; that candle's low is the stop.
//
// Candle shape: { time, open, high, low, close, volume? }

export const STAGES = {
  IDLE: "IDLE",
  WAITING_FIRST_BOS: "WAITING_FIRST_BOS",
  WAITING_PULLBACK: "WAITING_PULLBACK",
  WAITING_SECOND_BOS: "WAITING_SECOND_BOS",
  WAITING_THIRD_CANDLE: "WAITING_THIRD_CANDLE",
  ENTRY: "ENTRY",
  TP1_HIT: "TP1_HIT",
  CLOSED: "CLOSED",
};

const STAGE_LABELS = {
  IDLE: "Idle",
  WAITING_FIRST_BOS: "Waiting for first BOS",
  WAITING_PULLBACK: "Waiting for pullback",
  WAITING_SECOND_BOS: "Waiting for second BOS",
  WAITING_THIRD_CANDLE: "Waiting for third candle",
  ENTRY: "In trade",
  TP1_HIT: "TP1 hit",
  CLOSED: "Closed",
};

export const DEFAULT_CONFIG = {
  swingLookback: 2,
  emaPeriod: 20,
  emaSlopeBars: 3,
  atrPeriod: 14,
  maxBarsFirstBos: 25,
  maxBarsPullback: 30,
  maxBarsSecondBos: 25,
  maxBarsThirdCandle: 15,
  maxTradeBars: 80,
  maxRiskPercent: 8,
  partialClosePercent: 50,
  displayCompletedBars: 80,
};

export function greenBosConfig(overrides = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...(overrides || {}) };
  for (const k of [
    "swingLookback", "emaPeriod", "emaSlopeBars", "atrPeriod",
    "maxBarsFirstBos", "maxBarsPullback", "maxBarsSecondBos",
    "maxBarsThirdCandle", "maxTradeBars", "displayCompletedBars",
  ]) cfg[k] = Math.max(1, Math.round(Number(cfg[k]) || DEFAULT_CONFIG[k]));
  cfg.maxRiskPercent = Math.max(0, Number(cfg.maxRiskPercent) || 0); // 0 = off
  cfg.partialClosePercent = Math.min(100, Math.max(0, Number(cfg.partialClosePercent)));
  return cfg;
}

// ---------------------------------------------------------------------------
// Indicators. Both return arrays aligned to the candles, null while warming up.
// ---------------------------------------------------------------------------
export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (!values.length) return out;
  const k = 2 / (period + 1);
  let prev = null;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i === period - 1) {
      prev = sum / period;
      out[i] = prev;
    } else if (i >= period) {
      prev = values[i] * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

// Wilder's ATR.
export function atr(candles, period) {
  const out = new Array(candles.length).fill(null);
  if (candles.length < 2) return out;
  const tr = [null];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    tr.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  let prev = null;
  let sum = 0;
  for (let i = 1; i < candles.length; i++) {
    sum += tr[i];
    if (i === period) {
      prev = sum / period;
      out[i] = prev;
    } else if (i > period) {
      prev = (prev * (period - 1) + tr[i]) / period;
      out[i] = prev;
    }
  }
  return out;
}

export function isGreen(c) { return !!c && c.close > c.open; }
export function isRed(c) { return !!c && c.close < c.open; }

// Confirmed swing highs. A pivot at k is only known `lookback` bars later, at
// k + lookback. Strictly higher than its immediate neighbours so a flat top is
// not counted many times.
export function swingHighs(candles, lookback = DEFAULT_CONFIG.swingLookback) {
  const out = [];
  for (let k = lookback; k < candles.length - lookback; k++) {
    const h = candles[k].high;
    let ok = true;
    for (let s = 1; s <= lookback; s++) {
      if (candles[k - s].high > h || candles[k + s].high > h) { ok = false; break; }
      if (s === 1 && (candles[k - s].high >= h || candles[k + s].high >= h)) { ok = false; break; }
    }
    if (ok) out.push({ index: k, price: h, confirmedIndex: k + lookback });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Confidence at entry. Only the numbers from the spec's list are used.
// ---------------------------------------------------------------------------
function computeConfidence(st, cfg) {
  let score = 55;
  const g1 = st.green1;
  const e = st.entry;
  if (g1 && g1.atr != null) {
    const body = Math.abs(g1.close - g1.open);
    if (body > g1.atr) score += 8;
    if (body > 1.5 * g1.atr) score += 5;
  }
  // A sweep is a wick through the broken level: the second green candle's low
  // undercuts BOS 1, and the entry candle's low undercuts BOS 2.
  if (st.green2 && st.green2.low < st.bos1.level) score += 6;
  if (e && e.stop < st.green2.low) score += 6;

  const riskPct = e ? e.riskPercent : null;
  if (riskPct != null) {
    if (riskPct <= 3) score += 10;
    if (riskPct <= 6) score += 5;
  }
  if (e && e.atr != null) {
    const body = Math.abs(e.close - e.open);
    if (body > 0.5 * e.atr) score += 5;
    if (e.close - st.bos2.level > 0.3 * e.atr) score += 5;
  }
  return Math.min(95, score);
}

// Nearest confirmed swing high above entry that formed after the second BOS.
// Falls back to entry + 2 * risk when there is none.
function potentialTarget(st, candles, cfg) {
  const entry = st.entry;
  const after = st.bos2.index;
  let best = null;
  for (let k = after + 1; k < entry.index; k++) {
    if (k + cfg.swingLookback > entry.index) break;
    const h = candles[k].high;
    if (h <= entry.price) continue;
    let pivot = true;
    for (let s = 1; s <= cfg.swingLookback; s++) {
      if (candles[k - s].high > h || candles[k + s].high > h) { pivot = false; break; }
    }
    if (pivot && (best == null || h < best)) best = h;
  }
  return best != null ? best : entry.price + 2 * entry.risk;
}

function blankSetup(lastClose = null) {
  return {
    found: false,
    stage: STAGES.IDLE,
    stageLabel: STAGE_LABELS.IDLE,
    info: "No setup.",
    message: "No setup.",
    lastClose,
    green1Index: null, green1Price: null,
    bos1Level: null, bos1Index: null, bos1SwingIndex: null,
    green2Index: null, green2Price: null,
    bos2Level: null, bos2Index: null, bos2SwingIndex: null,
    entryIndex: null, entryPrice: null,
    stopLoss: null, riskAmount: null, riskPercent: null,
    tp1Index: null, tp1Price: null,
    tp2Index: null, tp2Price: null, tp2Level: null,
    outcome: null,
    potentialTarget: null, rFactor: null,
    confidence: null,
    barsSinceGreen1: null,
    chart: null,
  };
}

const INFO = {
  WAITING_FIRST_BOS: "First green candle found. Waiting for a close below its low (BOS 1).",
  WAITING_PULLBACK: "BOS 1 confirmed. Waiting for the second green candle.",
  WAITING_SECOND_BOS: "Second green candle found. Waiting for a close below its low (BOS 2).",
  WAITING_THIRD_CANDLE: "BOS 2 confirmed. Waiting for a green candle to close above the BOS 2 level.",
  ENTRY: "Entry taken at the third green candle close.",
  TP1_HIT: "TP1 hit on the first red candle. Holding the rest.",
  CLOSED: "Setup closed.",
  IDLE: "No setup.",
};

function buildSetup(st, closed, candles, cfg) {
  const lastClose = candles.length ? candles[candles.length - 1].close : null;
  if (!st) {
    const blank = blankSetup(lastClose);
    if (closed) return closed;
    return blank;
  }
  const out = blankSetup(lastClose);
  out.found = true;
  out.stage = st.stage;
  out.stageLabel = STAGE_LABELS[st.stage] || st.stage;
  out.info = INFO[st.stage] || "";
  out.message = out.info;
  if (st.green1) {
    out.green1Index = st.green1.index;
    out.green1Price = st.green1.close;
  }
  if (st.bos1) {
    out.bos1Level = st.bos1.level;
    out.bos1Index = st.bos1.index;
    out.bos1SwingIndex = st.bos1.swingIndex;
  }
  if (st.green2) {
    out.green2Index = st.green2.index;
    out.green2Price = st.green2.close;
  }
  if (st.bos2) {
    out.bos2Level = st.bos2.level;
    out.bos2Index = st.bos2.index;
    out.bos2SwingIndex = st.bos2.swingIndex;
  }
  if (st.entry) {
    out.entryIndex = st.entry.index;
    out.entryPrice = st.entry.price;
    out.stopLoss = st.entry.stop;
    out.riskAmount = st.entry.risk;
    out.riskPercent = st.entry.riskPercent;
    out.potentialTarget = st.entry.potentialTarget;
    out.rFactor = st.entry.rFactor;
    out.confidence = st.entry.confidence;
  }
  if (st.tp1) { out.tp1Index = st.tp1.index; out.tp1Price = st.tp1.price; }
  if (st.tp2) { out.tp2Index = st.tp2.index; out.tp2Price = st.tp2.price; out.tp2Level = st.tp2.level; }
  out.outcome = st.outcome || null;
  out.barsSinceGreen1 = st.green1 ? candles.length - 1 - st.green1.index : null;
  const chart = buildChart(st, candles);
  out.chart = chart;
  return out;
}

function buildChart(st, candles) {
  const levels = [];
  const markers = [];
  const zones = [];
  if (st.green1) markers.push({ index: st.green1.index, label: "Green 1", type: "green" });
  if (st.bos1) {
    levels.push({ key: "bos1", label: "BOS 1", price: st.bos1.level, color: "#ef4444" });
    markers.push({ index: st.bos1.index, label: "BOS 1", type: "bos" });
  }
  if (st.green2) markers.push({ index: st.green2.index, label: "Green 2", type: "green" });
  if (st.bos2) {
    levels.push({ key: "bos2", label: "BOS 2", price: st.bos2.level, color: "#ef4444" });
    markers.push({ index: st.bos2.index, label: "BOS 2", type: "bos" });
  }
  if (st.entry) {
    levels.push({ key: "entry", label: "Entry", price: st.entry.price, color: "#3b82f6" });
    levels.push({ key: "stop", label: "Stop loss", price: st.entry.stop, color: "#ef4444" });
    markers.push({ index: st.entry.index, label: "Entry", type: "entry" });
    zones.push({ from: st.entry.stop, to: st.entry.price, color: "rgba(239,68,68,0.18)" });
  }
  if (st.tp1) levels.push({ key: "tp1", label: "TP1", price: st.tp1.price, color: "#22c55e" });
  const tp2Level = st.tp2 ? st.tp2.price : st.entry && st.entry.potentialTarget;
  if (tp2Level != null) {
    levels.push({ key: "tp2", label: "TP2", price: tp2Level, color: "#22c55e" });
    if (st.entry) zones.push({ from: st.entry.price, to: tp2Level, color: "rgba(34,197,94,0.15)" });
  }
  return {
    levels,
    markers: markers.map((m) => ({ ...m, time: candles[m.index] ? candles[m.index].time : null })),
    zones,
    tp2Level: tp2Level ?? null,
  };
}

// ---------------------------------------------------------------------------
// Closed-trade record + statistics.
// ---------------------------------------------------------------------------
function finaliseTrade(st, candles) {
  const e = st.entry;
  const pnl = st.pnlPercent;
  return {
    entryIndex: e.index,
    entryTime: candles[e.index].time,
    entryPrice: e.price,
    stopLoss: e.stop,
    riskAmount: e.risk,
    riskPercent: e.riskPercent,
    exitIndex: st.exit.index,
    exitTime: candles[st.exit.index].time,
    exitPrice: st.exit.price,
    exitReason: st.exit.reason,
    tp1Index: st.tp1 ? st.tp1.index : null,
    tp1Time: st.tp1 ? candles[st.tp1.index].time : null,
    tp1Price: st.tp1 ? st.tp1.price : null,
    tp2Index: st.tp2 ? st.tp2.index : null,
    tp2Time: st.tp2 ? candles[st.tp2.index].time : null,
    tp2Price: st.tp2 ? st.tp2.price : null,
    outcome: st.outcome,
    pnlPercent: round(pnl, 3),
    rMultiple: e.riskPercent > 0 ? round(pnl / e.riskPercent, 3) : null,
    barsHeld: st.exit.index - e.index,
    potentialTarget: e.potentialTarget,
    rFactor: e.rFactor,
    confidence: e.confidence,
    // pattern points, for drawing the trade on a chart
    green1Index: st.green1 ? st.green1.index : null,
    bos1Index: st.bos1 ? st.bos1.index : null,
    bos1Level: st.bos1 ? st.bos1.level : null,
    green2Index: st.green2 ? st.green2.index : null,
    bos2Index: st.bos2 ? st.bos2.index : null,
    bos2Level: st.bos2 ? st.bos2.level : null,
  };
}

function round(n, dp = 4) {
  if (n == null || !isFinite(n)) return n == null ? null : 0;
  const f = Math.pow(10, dp);
  return Math.round(n * f) / f;
}

export function computeStats(trades) {
  const wins = trades.filter((t) => t.pnlPercent > 0);
  const losses = trades.filter((t) => t.pnlPercent < 0);
  const grossProfit = wins.reduce((a, t) => a + t.pnlPercent, 0);
  const grossLoss = -losses.reduce((a, t) => a + t.pnlPercent, 0);
  let run = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const t of trades) {
    run += t.pnlPercent;
    if (run > peak) peak = run;
    if (peak - run > maxDrawdown) maxDrawdown = peak - run;
  }
  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length ? round((wins.length / trades.length) * 100, 2) : 0,
    totalPnlPercent: round(run, 2),
    avgWin: wins.length ? round(grossProfit / wins.length, 2) : 0,
    avgLoss: losses.length ? round(grossLoss / losses.length, 2) : 0,
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss, 2) : grossProfit > 0 ? null : 0,
    maxDrawdown: round(maxDrawdown, 2),
  };
}

// ---------------------------------------------------------------------------
// The engine. One forward pass over `candles`, newest candle last.
// ---------------------------------------------------------------------------
export function analyzeGreenBos(candles, overrides = {}) {
  const cfg = greenBosConfig(overrides);
  const bars = Array.isArray(candles) ? candles : [];
  const emaArr = ema(bars.map((c) => c.close), cfg.emaPeriod);
  const atrArr = atr(bars, cfg.atrPeriod);
  const trades = [];

  let st = null;
  let closed = null;

  const begin = (i) => {
    const c = bars[i];
    const prev = bars[i - 1];
    if (!isGreen(c) || !isRed(prev)) return false;
    if (emaArr[i] == null || emaArr[i - cfg.emaSlopeBars] == null) return false;
    if (!(c.close < emaArr[i])) return false;
    if (!(emaArr[i] < emaArr[i - cfg.emaSlopeBars])) return false;
    st = {
      stage: STAGES.WAITING_FIRST_BOS,
      green1: {
        index: i, close: c.close, low: c.low, high: c.high,
        open: c.open, atr: atrArr[i],
      },
      bos1: null, green2: null, bos2: null, entry: null,
      tp1: null, tp2: null, highestHigh: null, outcome: null, exit: null,
    };
    return true;
  };

  const reset = (i) => {
    st = null;
    begin(i);
  };

  const enter = (i, c) => {
    const entry = c.close;
    const stop = c.low;
    const risk = entry - stop;
    if (!(risk > 0)) return false;
    const riskPercent = (risk / entry) * 100;
    if (cfg.maxRiskPercent > 0 && riskPercent > cfg.maxRiskPercent) return false;

    const next = {
      stage: STAGES.ENTRY,
      green1: st.green1,
      bos1: st.bos1,
      green2: st.green2,
      bos2: st.bos2,
      entry: {
        index: i, price: entry, stop, open: c.open, close: c.close,
        risk, riskPercent, atr: atrArr[i],
        confidence: 0, potentialTarget: null, rFactor: null,
      },
      tp1: null, tp2: null, highestHigh: c.high, outcome: null, exit: null,
    };
    next.entry.confidence = computeConfidence(next, cfg);
    next.entry.potentialTarget = potentialTarget(next, bars, cfg);
    next.entry.rFactor = next.entry.risk > 0
      ? round((next.entry.potentialTarget - next.entry.price) / next.entry.risk, 3)
      : null;
    st = next;
    return true;
  };

  for (let i = 0; i < bars.length; i++) {
    const c = bars[i];

    // -- 1) manage an open trade ------------------------------------------
    if (st && st.entry && st.stage !== STAGES.CLOSED) {
      if (i > st.entry.index) {
        const e = st.entry;
        if (c.low <= e.stop) {
          st.exit = { index: i, price: e.stop, reason: "STOP" };
        } else if (i - e.index >= cfg.maxTradeBars) {
          st.exit = { index: i, price: c.close, reason: "TIME" };
        } else {
          if (!st.tp1 && isRed(c)) st.tp1 = { index: i, price: c.close };
          if (c.close > st.highestHigh) {
            st.tp2 = { index: i, price: c.close, level: st.highestHigh };
            st.exit = { index: i, price: c.close, reason: "TP2" };
          }
        }
        if (!st.exit) st.highestHigh = Math.max(st.highestHigh, c.high);

        if (st.exit) {
          const tp1Pct = st.tp1 ? ((st.tp1.price - e.price) / e.price) * 100 : null;
          const restPct = ((st.exit.price - e.price) / e.price) * 100;
          const part = st.tp1 ? cfg.partialClosePercent / 100 : 0;
          st.pnlPercent = st.tp1 ? part * tp1Pct + (1 - part) * restPct : restPct;
          const parts = [];
          if (st.tp1) parts.push("TP1");
          parts.push(st.exit.reason);
          st.outcome = parts.join("+");
          st.stage = STAGES.CLOSED;
          trades.push(finaliseTrade(st, bars));
          closed = buildSetup(st, null, bars, cfg);
          closed.stageLabel = STAGE_LABELS.CLOSED;
          closed.info = closed.message = `Closed: ${st.outcome} at ${round(st.exit.price)}.`;
          closed.outcome = st.outcome;
          st = null;
          continue;
        }
        st.stage = st.tp1 ? STAGES.TP1_HIT : STAGES.ENTRY;
      }
      continue;
    }

    // -- 2) advance the setup state machine --------------------------------
    if (!st) {
      begin(i);
      continue;
    }

    switch (st.stage) {
      case STAGES.WAITING_FIRST_BOS: {
        if (c.close > st.green1.high) { reset(i); break; }
        if (c.close < st.green1.low) {
          st.bos1 = { level: st.green1.low, index: i, swingIndex: st.green1.index };
          st.stage = STAGES.WAITING_PULLBACK;
          break;
        }
        if (i - st.green1.index > cfg.maxBarsFirstBos) reset(i);
        break;
      }
      case STAGES.WAITING_PULLBACK: {
        if (c.close > st.bos1.level) { reset(i); break; }
        if (i - st.bos1.index > cfg.maxBarsPullback) { reset(i); break; }
        if (isGreen(c)) {
          st.green2 = { index: i, close: c.close, low: c.low, high: c.high };
          st.stage = STAGES.WAITING_SECOND_BOS;
        }
        break;
      }
      case STAGES.WAITING_SECOND_BOS: {
        if (c.close > st.bos1.level) { reset(i); break; }
        if (i - st.green2.index > cfg.maxBarsSecondBos) { reset(i); break; }
        if (c.close < st.green2.low) {
          st.bos2 = { level: st.green2.low, index: i, swingIndex: st.green2.index };
          st.stage = STAGES.WAITING_THIRD_CANDLE;
        }
        break;
      }
      case STAGES.WAITING_THIRD_CANDLE: {
        if (i - st.bos2.index > cfg.maxBarsThirdCandle) { reset(i); break; }
        if (isGreen(c) && c.close > st.bos2.level) {
          if (!enter(i, c)) reset(i);
        }
        break;
      }
      default:
        break;
    }
  }

  // An open trade at the end of the data is reported as ENTRY / TP1_HIT.
  const setup = st ? buildSetup(st, null, bars, cfg) : (closed || blankSetup(bars.length ? bars[bars.length - 1].close : null));
  const stats = computeStats(trades);
  return { setup, trades, stats, config: cfg };
}

export function runGreenBosBacktest(candles, overrides = {}) {
  const { trades, stats, config } = analyzeGreenBos(candles, overrides);
  return { trades, stats, config, candles: candles.length };
}
