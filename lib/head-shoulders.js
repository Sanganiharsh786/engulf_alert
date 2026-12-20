// Strategy 2 — Head & Shoulders breakdown, LONG on the reversal. Pure core.
//
// No external imports. No look-ahead: a swing is only confirmed `lookback`
// bars after the pivot, and the trade only starts at a close below the
// neckline that came after the right shoulder was confirmed.
//
// Pattern (using confirmed swing highs / lows, lookback 3):
//   left shoulder -> head -> right shoulder
//   head higher than both shoulders by >= 2%
//   shoulders within 5% of each other
//   neckline = lowest swing low between the shoulders
//   the two lows between the shoulders sit within 3% of the neckline
//
// Breakdown: a close below the neckline is the entry. Stop = right shoulder
// high. Target = neckline - (head - neckline).
//
// NOTE: the levels in the spec (stop above entry, target below entry) describe
// the breakdown trade itself: it profits when price falls from the neckline to
// the target. P&L is therefore measured downwards and risk is stop - entry.
// Every level is exactly the one the spec names.

export const STAGES = {
  NONE: "NONE",
  FORMING: "FORMING",
  BREAKDOWN: "BREAKDOWN",
  TARGET_HIT: "TARGET_HIT",
  INVALIDATED: "INVALIDATED",
};

const STAGE_LABELS = {
  NONE: "No pattern",
  FORMING: "Pattern forming",
  BREAKDOWN: "Breakdown",
  TARGET_HIT: "Target hit",
  INVALIDATED: "Invalidated",
};

export const DEFAULT_CONFIG = {
  swingLookback: 3,
  emaPeriod: 20,
  emaSlopeBars: 5,
  shoulderTolerancePercent: 5,
  minHeadGapPercent: 2,
  necklineTolerancePercent: 3,
  maxPatternBars: 120,
  maxTradeBars: 80,
  maxRiskPercent: 0, // 0 = off; skip a breakdown whose stop is wider than X% of entry
};

export function headShouldersConfig(overrides = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...(overrides || {}) };
  for (const k of ["swingLookback", "emaPeriod", "emaSlopeBars", "maxPatternBars", "maxTradeBars"]) {
    cfg[k] = Math.max(1, Math.round(Number(cfg[k]) || DEFAULT_CONFIG[k]));
  }
  for (const k of ["shoulderTolerancePercent", "minHeadGapPercent", "necklineTolerancePercent"]) {
    cfg[k] = Number(cfg[k]);
  }
  cfg.maxRiskPercent = Math.max(0, Number(cfg.maxRiskPercent) || 0);
  return cfg;
}

function round(n, dp = 4) {
  if (n == null || !isFinite(n)) return n == null ? null : 0;
  const f = Math.pow(10, dp);
  return Math.round(n * f) / f;
}

// A pivot at k is known only at k + lookback.
export function findSwings(candles, lookback = DEFAULT_CONFIG.swingLookback) {
  const highs = [];
  const lows = [];
  for (let k = lookback; k < candles.length - lookback; k++) {
    const h = candles[k].high;
    const l = candles[k].low;
    let highOk = true;
    let lowOk = true;
    for (let s = 1; s <= lookback; s++) {
      if (candles[k - s].high > h || candles[k + s].high > h) highOk = false;
      if (candles[k - s].low < l || candles[k + s].low < l) lowOk = false;
      if (s === 1 && (candles[k - s].high >= h || candles[k + s].high >= h)) highOk = false;
      if (s === 1 && (candles[k - s].low <= l || candles[k + s].low <= l)) lowOk = false;
    }
    if (highOk) highs.push({ index: k, price: h, confirmedIndex: k + lookback });
    if (lowOk) lows.push({ index: k, price: l, confirmedIndex: k + lookback });
  }
  return { highs, lows };
}

function lowestLowBetween(lows, from, to) {
  let best = null;
  for (const l of lows) {
    if (l.index <= from || l.index >= to) continue;
    if (!best || l.price < best.price) best = l;
  }
  return best;
}

function percentGap(a, b) {
  const base = Math.min(a, b);
  return base > 0 ? (Math.abs(a - b) / base) * 100 : Infinity;
}

// Does a triple of confirmed swing highs form a valid H&S? All information is
// known at rightShoulder.index (the lows between the shoulders come earlier).
function validatePattern(ls, head, rs, lows, cfg) {
  if (!(head.price > ls.price) || !(head.price > rs.price)) return null;
  const headGap = Math.min(
    ((head.price - ls.price) / ls.price) * 100,
    ((head.price - rs.price) / rs.price) * 100
  );
  if (headGap < cfg.minHeadGapPercent) return null;
  const shoulderDiff = ((Math.abs(ls.price - rs.price)) / ((ls.price + rs.price) / 2)) * 100;
  if (shoulderDiff > cfg.shoulderTolerancePercent) return null;

  const lowL = lowestLowBetween(lows, ls.index, head.index);
  const lowR = lowestLowBetween(lows, head.index, rs.index);
  if (!lowL || !lowR) return null;
  const neckline = Math.min(lowL.price, lowR.price);
  if (percentGap(lowL.price, neckline) > cfg.necklineTolerancePercent) return null;
  if (percentGap(lowR.price, neckline) > cfg.necklineTolerancePercent) return null;

  return {
    leftShoulder: ls,
    head,
    rightShoulder: rs,
    leftLow: lowL,
    rightLow: lowR,
    neckline,
    necklineLowIndex: neckline === lowL.price ? lowL.index : lowR.index,
    headGapPercent: headGap,
    shoulderDiffPercent: shoulderDiff,
    necklineTolerancePercent: Math.max(
      percentGap(lowL.price, neckline),
      percentGap(lowR.price, neckline)
    ),
    confirmedIndex: rs.confirmedIndex,
  };
}

function confidenceOf(p, cfg) {
  let score = 55;
  score += p.headGapPercent >= cfg.minHeadGapPercent * 2 ? 15 : 8;
  score += p.shoulderDiffPercent <= cfg.shoulderTolerancePercent / 2 ? 10 : 5;
  score += p.necklineTolerancePercent <= cfg.necklineTolerancePercent / 2 ? 10 : 5;
  return Math.min(95, score);
}

// Walk the bars after the pattern confirmation. Returns the stage, the entry
// and the exit (or null while the trade is still open / not started).
function trackPattern(candles, pattern, cfg) {
  const start = pattern.confirmedIndex;
  let entry = null;
  let exit = null;
  let tp1Like = null; // unused, kept out of the trade record

  for (let i = start; i < candles.length; i++) {
    const c = candles[i];
    if (!entry) {
      if (c.close < pattern.neckline) {
        entry = { index: i, price: c.close };
        pattern.stopLoss = pattern.rightShoulder.price;
        pattern.target = pattern.neckline - (pattern.head.price - pattern.neckline);
      }
      continue;
    }
    if (c.close <= pattern.target) {
      exit = { index: i, price: pattern.target, reason: "TARGET", stage: STAGES.TARGET_HIT };
      break;
    }
    if (c.close > pattern.stopLoss) {
      exit = { index: i, price: c.close, reason: "STOP", stage: STAGES.INVALIDATED };
      break;
    }
    if (i - entry.index >= cfg.maxTradeBars) {
      exit = { index: i, price: c.close, reason: "TIME", stage: STAGES.INVALIDATED };
      break;
    }
  }

  return { entry, exit, tp1Like };
}

function patternResult(candles, pattern, run, cfg) {
  const entry = run.entry;
  const stop = pattern.stopLoss ?? pattern.rightShoulder.price;
  const target = pattern.target ?? pattern.neckline - (pattern.head.price - pattern.neckline);
  const risk = entry ? stop - entry.price : null;
  const riskPercent = entry && risk != null && entry.price > 0 ? (risk / entry.price) * 100 : null;
  const exit = run.exit;
  let pnlPercent = null;
  if (entry && exit) pnlPercent = ((entry.price - exit.price) / entry.price) * 100;
  else if (entry) {
    const last = candles[candles.length - 1];
    pnlPercent = ((entry.price - last.close) / entry.price) * 100;
  }
  return {
    pattern,
    entry,
    exit,
    stopLoss: stop,
    target,
    riskAmount: risk,
    riskPercent,
    pnlPercent: pnlPercent == null ? null : round(pnlPercent, 3),
    rMultiple: risk > 0 && pnlPercent != null ? round(pnlPercent / riskPercent, 3) : null,
    rFactor: risk > 0 ? round((entry.price - target) / risk, 3) : null,
    confidence: confidenceOf(pattern, cfg),
  };
}

function chartOf(pattern, entry, candles) {
  const levels = [];
  const markers = [];
  const zones = [];
  const add = (key, label, price, color) => {
    if (price != null) levels.push({ key, label, price: round(price), color });
  };
  const marker = (swing, label, type) =>
    markers.push({ index: swing.index, label, type, time: candles[swing.index]?.time ?? null });

  marker(pattern.leftShoulder, "Left shoulder", "shoulder");
  marker(pattern.head, "Head", "head");
  marker(pattern.rightShoulder, "Right shoulder", "shoulder");

  add("neckline", "Neckline", pattern.neckline, "#f59e0b");
  add("stop", "Stop loss", pattern.stopLoss ?? pattern.rightShoulder.price, "#ef4444");
  add("target", "Target", pattern.target, "#22c55e");
  if (entry) {
    add("entry", "Entry", entry.price, "#3b82f6");
    markers.push({ index: entry.index, label: "Entry", type: "entry", time: candles[entry.index]?.time ?? null });
    const stop = pattern.stopLoss ?? pattern.rightShoulder.price;
    zones.push({ from: stop, to: entry.price, color: "rgba(239,68,68,0.18)" });
    if (pattern.target != null) {
      zones.push({ from: entry.price, to: pattern.target, color: "rgba(34,197,94,0.15)" });
    }
  }
  return { levels, markers, zones };
}

function blankSetup(lastClose = null) {
  return {
    found: false,
    stage: STAGES.NONE,
    stageLabel: STAGE_LABELS.NONE,
    message: "No head and shoulders pattern.",
    lastClose,
    leftShoulderIndex: null, leftShoulderPrice: null,
    headIndex: null, headPrice: null,
    rightShoulderIndex: null, rightShoulderPrice: null,
    neckline: null, necklineLowIndex: null,
    entryIndex: null, entryPrice: null,
    stopLoss: null, target: null,
    riskPercent: null, potentialTarget: null, rFactor: null,
    outcome: null, confidence: null,
    chart: null,
  };
}

function setupFrom(candles, pattern, run, cfg) {
  const last = candles[candles.length - 1];
  const out = blankSetup(last ? last.close : null);
  out.found = true;
  out.leftShoulderIndex = pattern.leftShoulder.index;
  out.leftShoulderPrice = pattern.leftShoulder.price;
  out.headIndex = pattern.head.index;
  out.headPrice = pattern.head.price;
  out.rightShoulderIndex = pattern.rightShoulder.index;
  out.rightShoulderPrice = pattern.rightShoulder.price;
  out.neckline = pattern.neckline;
  out.necklineLowIndex = pattern.necklineLowIndex;

  const r = patternResult(candles, pattern, run, cfg);
  out.confidence = r.confidence;
  out.stopLoss = r.stopLoss;
  out.target = r.target;
  out.potentialTarget = r.target;
  out.rFactor = r.rFactor;
  out.riskPercent = r.riskPercent;
  if (r.entry) {
    out.entryIndex = r.entry.index;
    out.entryPrice = r.entry.price;
  }

  if (r.exit) {
    out.stage = r.exit.stage;
    out.outcome = r.exit.reason;
  } else if (r.entry) {
    out.stage = STAGES.BREAKDOWN;
    out.outcome = "OPEN";
  } else {
    out.stage = STAGES.FORMING;
  }
  out.stageLabel = STAGE_LABELS[out.stage];
  out.message =
    out.stage === STAGES.FORMING ? "Head and shoulders confirmed. Waiting for a close below the neckline." :
    out.stage === STAGES.BREAKDOWN ? "Neckline broken. Trade is open." :
    out.stage === STAGES.TARGET_HIT ? `Target hit at ${round(r.exit.price)}.` :
    out.stage === STAGES.INVALIDATED
      ? `Invalidated (${r.exit.reason}) at ${round(r.exit.price)}.`
      : out.message;
  out.chart = chartOf(pattern, r.entry, candles);
  out.pnlPercent = r.pnlPercent;
  out.rMultiple = r.rMultiple;
  return out;
}

function tradeOf(candles, pattern, run, cfg) {
  const r = patternResult(candles, pattern, run, cfg);
  if (!r.entry) return null;
  const exit = r.exit;
  const exitIndex = exit ? exit.index : candles.length - 1;
  return {
    entryIndex: r.entry.index,
    entryTime: candles[r.entry.index].time,
    entryPrice: r.entry.price,
    stopLoss: r.stopLoss,
    riskAmount: r.riskAmount,
    riskPercent: r.riskPercent,
    exitIndex,
    exitTime: candles[exitIndex].time,
    exitPrice: exit ? exit.price : candles[exitIndex].close,
    exitReason: exit ? exit.reason : "OPEN",
    outcome: exit ? (exit.reason === "TARGET" ? "TARGET_HIT" : "INVALIDATED") : "OPEN",
    barsHeld: exitIndex - r.entry.index,
    pnlPercent: exit ? r.pnlPercent : round(((r.entry.price - candles[exitIndex].close) / r.entry.price) * 100, 3),
    rMultiple: exit ? r.rMultiple : null,
    confidence: r.confidence,
    neckline: pattern.neckline,
    headPrice: pattern.head.price,
    target: r.target,
    // pattern points, for drawing the trade on a chart
    leftShoulderIndex: pattern.leftShoulder.index,
    leftShoulderPrice: pattern.leftShoulder.price,
    headIndex: pattern.head.index,
    rightShoulderIndex: pattern.rightShoulder.index,
    rightShoulderPrice: pattern.rightShoulder.price,
    necklineLowIndex: pattern.necklineLowIndex,
  };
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

// Collect every valid pattern whose right shoulder is inside the lookback
// window, then simulate them in order without overlapping trades.
export function analyzeHeadShoulders(candles, overrides = {}) {
  const cfg = headShouldersConfig(overrides);
  const bars = Array.isArray(candles) ? candles : [];
  const { highs, lows } = findSwings(bars, cfg.swingLookback);
  const patterns = [];

  // Every pattern in the full history, so the backtest covers all bars.
  // maxPatternBars only limits which pattern is shown as the current setup.
  for (let j = 2; j < highs.length; j++) {
    const ls = highs[j - 2];
    const head = highs[j - 1];
    const rs = highs[j];
    if (rs.confirmedIndex > bars.length - 1) continue;
    const p = validatePattern(ls, head, rs, lows, cfg);
    if (p) patterns.push(p);
  }

  // one pass, no overlapping trades
  const trades = [];
  let lastExitIndex = -1;
  const entered = [];
  for (const p of patterns) {
    if (p.confirmedIndex <= lastExitIndex) continue;
    const run = trackPattern(bars, p, cfg);
    if (!run.entry || run.entry.index <= lastExitIndex) continue;
    const trade = tradeOf(bars, p, run, cfg);
    if (!trade) continue;
    // stop too wide: the trade is not taken, so it does not block later ones
    if (cfg.maxRiskPercent > 0 && !(trade.riskPercent <= cfg.maxRiskPercent)) continue;
    trades.push(trade);
    entered.push({ pattern: p, run });
    lastExitIndex = trade.exitIndex;
  }

  // The setup that is reported is the newest pattern, open or closed.
  let setup = blankSetup(bars.length ? bars[bars.length - 1].close : null);
  if (entered.length) {
    const lastEntry = entered[entered.length - 1];
    setup = setupFrom(bars, lastEntry.pattern, lastEntry.run, cfg);
  } else if (patterns.length) {
    // Only a recent pattern is reported as the current setup.
    const recent = patterns.filter((p) => bars.length - 1 - p.rightShoulder.index <= cfg.maxPatternBars);
    if (recent.length) {
      const newest = recent[recent.length - 1];
      const run = trackPattern(bars, newest, cfg);
      setup = setupFrom(bars, newest, run, cfg);
    }
  }

  const stats = computeStats(trades.filter((t) => t.outcome !== "OPEN"));
  return { setup, trades, stats, patterns, config: cfg };
}

export function runHeadShouldersBacktest(candles, overrides = {}) {
  const { trades, stats, config } = analyzeHeadShoulders(candles, overrides);
  return { trades, stats, config, candles: candles.length };
}
