"use client";

import { useEffect, useRef, useState } from "react";

// TradingView-style chart for the strategy page.
//
// One trade at a time is drawn as a long / short "position" box:
//   green zone  entry -> take profit
//   red zone    entry -> stop loss
//   dashed line entry -> actual exit (the path the trade took)
// with small TP / SL / R pills and coloured price-axis labels. Pattern points
// (G1, BOS1 … or LS, H, RS) are short markers that can be switched off.
//
// Indices in the trade refer to `ohlc`, the same candle array the strategy
// engine ran on, so bars map 1:1 to logical indices on the time scale.

const C = {
  bg: "#0e1422",
  grid: "rgba(30, 40, 64, 0.6)",
  text: "#8b97b8",
  up: "#26a69a",
  down: "#ef5350",
  profitFill: "rgba(8, 153, 129, 0.22)",
  profitLine: "rgba(8, 153, 129, 0.9)",
  lossFill: "rgba(242, 54, 69, 0.20)",
  lossLine: "rgba(242, 54, 69, 0.9)",
  profitPill: "#089981",
  lossPill: "#f23645",
  entry: "#9598a1",
  path: "rgba(232, 237, 255, 0.55)",
  pattern: "#94a3b8",
  level: "rgba(245, 158, 11, 0.75)",
};

// The chart library draws UTC; shift by +5:30 so the axis reads IST, like the
// rest of the dashboard.
export const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const sec = (ms) => Math.floor((Number(ms) + IST_OFFSET_MS) / 1000);
const ok = (v) => v != null && isFinite(v);

export function priceDecimals(p) {
  const a = Math.abs(Number(p) || 0);
  if (a >= 1000) return 2;
  if (a >= 10) return 2;
  if (a >= 1) return 4;
  if (a >= 0.01) return 5;
  return 8;
}

export function fmtPrice(v, dp) {
  if (!ok(v)) return "—";
  return Number(v).toLocaleString("en-US", {
    minimumFractionDigits: dp,
    maximumFractionDigits: dp,
  });
}

function pct(from, to) {
  if (!ok(from) || !ok(to) || from === 0) return null;
  return ((to - from) / from) * 100;
}

function signed(v, dp = 2) {
  if (!ok(v)) return "—";
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(dp)}%`;
}

// ---------------------------------------------------------------------------
// Normalise a strategy setup / backtest trade into one drawable shape.
// ---------------------------------------------------------------------------
export function toChartTrade(strategy, src, lastIndex) {
  if (!src) return null;
  const isGreen = strategy === "green-bos";
  const entryIndex = src.entryIndex ?? null;
  const entry = src.entryPrice ?? null;
  const stop = src.stopLoss ?? null;
  const target = isGreen
    ? src.potentialTarget ?? src.tp2Level ?? null
    : src.target ?? src.potentialTarget ?? null;
  const hasEntry = entryIndex != null && ok(entry);
  const closed = hasEntry && src.exitIndex != null && src.outcome !== "OPEN" && src.exitReason !== "OPEN";
  // A finished setup without exit fields (backtest off): box stops short of
  // the last bar instead of running into the future.
  const ended = closed || ["CLOSED", "TARGET_HIT", "INVALIDATED"].includes(src.stage);
  const exitIndex = closed ? src.exitIndex : null;
  const exitPrice = closed ? src.exitPrice : null;
  const dir = ok(stop) && ok(entry) && stop > entry ? "short" : "long";
  const lineEnd = hasEntry ? entryIndex : lastIndex;

  const points = [];
  const segments = [];
  const pt = (index, label, pos) => {
    if (index != null) points.push({ index, label, pos });
  };

  if (isGreen) {
    pt(src.green1Index, "G1", "below");
    pt(src.bos1Index, "BOS1", "above");
    pt(src.green2Index, "G2", "below");
    pt(src.bos2Index, "BOS2", "above");
    if (ok(src.bos1Level) && src.green1Index != null) {
      segments.push({ from: src.green1Index, to: src.bos1Index ?? lastIndex, price: src.bos1Level });
    }
    if (ok(src.bos2Level) && src.green2Index != null) {
      segments.push({ from: src.green2Index, to: hasEntry ? entryIndex : lastIndex, price: src.bos2Level });
    }
  } else {
    pt(src.leftShoulderIndex, "LS", "above");
    pt(src.headIndex, "H", "above");
    pt(src.rightShoulderIndex, "RS", "above");
    if (ok(src.neckline) && src.leftShoulderIndex != null) {
      segments.push({ from: src.leftShoulderIndex, to: lineEnd, price: src.neckline });
    }
  }

  // TP1 partial (green-bos only): first red candle after entry.
  const tp1 = isGreen && src.tp1Index != null && ok(src.tp1Price)
    ? { index: src.tp1Index, price: src.tp1Price }
    : null;

  const pnl = src.pnlPercent ?? (closed ? (dir === "long" ? pct(entry, exitPrice) : -pct(entry, exitPrice)) : null);

  return {
    dir,
    hasEntry,
    closed,
    ended,
    entryIndex,
    entry,
    stop,
    target,
    exitIndex,
    exitPrice,
    pnl,
    outcome: src.outcome || null,
    tp1,
    points,
    segments,
  };
}

// ---------------------------------------------------------------------------
// Series primitive: the long / short position box.
// ---------------------------------------------------------------------------
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function pill(ctx, text, cx, y, bg, anchor, align = "center") {
  ctx.font = "600 11px Inter, ui-sans-serif, system-ui, sans-serif";
  const w = ctx.measureText(text).width + 12;
  if (align === "left") cx += w / 2; // cx is the left edge

  const h = 18;
  const top = anchor === "above" ? y - h - 3 : anchor === "below" ? y + 3 : y - h / 2;
  roundRect(ctx, cx - w / 2, top, w, h, 3);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, cx, top + h / 2 + 0.5);
}

class PositionPrimitive {
  constructor(trade, opts) {
    this.t = trade;
    this.o = opts; // { lastIndex, dp, showPattern }
    this.chart = null;
    this.series = null;
    this.g = null; // geometry, recomputed in updateAllViews
    const self = this;
    this._back = {
      zOrder: () => "bottom",
      renderer: () => ({ draw: (target) => self._drawBack(target) }),
    };
    this._front = {
      zOrder: () => "top",
      renderer: () => ({ draw: (target) => self._drawFront(target) }),
    };
    this._axis = this._buildAxisViews();
  }

  attached({ chart, series }) {
    this.chart = chart;
    this.series = series;
  }

  detached() {
    this.chart = null;
    this.series = null;
  }

  boxEnd() {
    const t = this.t;
    if (!t.hasEntry) return null;
    const raw = t.closed ? t.exitIndex : t.ended ? t.entryIndex + 10 : this.o.lastIndex + 6;
    return Math.max(raw, t.entryIndex + 4);
  }

  updateAllViews() {
    if (!this.chart || !this.series) return;
    const ts = this.chart.timeScale();
    const s = this.series;
    const t = this.t;
    const x = (i) => (i == null ? null : ts.logicalToCoordinate(i));
    const y = (p) => (ok(p) ? s.priceToCoordinate(p) : null);
    this.g = {
      x1: t.hasEntry ? x(t.entryIndex) : null,
      x2: t.hasEntry ? x(this.boxEnd()) : null,
      yE: y(t.entry),
      yS: y(t.stop),
      yT: y(t.target),
      exit: t.closed ? { x: x(t.exitIndex), y: y(t.exitPrice) } : null,
      segments: t.segments.map((sg) => ({ x1: x(sg.from), x2: x(sg.to), y: y(sg.price) })),
    };
  }

  paneViews() {
    return [this._back, this._front];
  }

  priceAxisViews() {
    return this._axis;
  }

  // Keep the stop and target in view when the box is on screen.
  autoscaleInfo(from, to) {
    const t = this.t;
    if (!t.hasEntry) return null;
    const end = this.boxEnd();
    if (end < from || t.entryIndex > to) return null;
    const prices = [t.entry, t.stop, t.target].filter(ok);
    if (!prices.length) return null;
    return { priceRange: { minValue: Math.min(...prices), maxValue: Math.max(...prices) } };
  }

  _buildAxisViews() {
    const t = this.t;
    if (!t.hasEntry) return [];
    const self = this;
    const dp = this.o.dp;
    const view = (price, bg) => ({
      coordinate: () => (self.series && ok(price) ? self.series.priceToCoordinate(price) ?? -100 : -100),
      text: () => fmtPrice(price, dp),
      textColor: () => "#ffffff",
      backColor: () => bg,
      visible: () => ok(price),
      tickVisible: () => true,
    });
    return [
      view(t.target, C.profitPill),
      view(t.entry, "#4b5563"),
      view(t.stop, C.lossPill),
    ];
  }

  _drawBack(target) {
    const g = this.g;
    const t = this.t;
    if (!g) return;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      // pattern levels (BOS / neckline): thin dashed amber segments
      if (this.o.showPattern) {
        ctx.save();
        ctx.strokeStyle = C.level;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        for (const sg of g.segments) {
          if (sg.x1 == null || sg.x2 == null || sg.y == null) continue;
          ctx.beginPath();
          ctx.moveTo(sg.x1, Math.round(sg.y) + 0.5);
          ctx.lineTo(sg.x2, Math.round(sg.y) + 0.5);
          ctx.stroke();
        }
        ctx.restore();
      }

      if (g.x1 == null || g.x2 == null || g.yE == null) return;
      const left = Math.min(g.x1, g.x2);
      const w = Math.max(2, Math.abs(g.x2 - g.x1));

      const zone = (yA, yB, fill, line) => {
        if (yA == null || yB == null) return;
        const top = Math.min(yA, yB);
        const h = Math.max(1, Math.abs(yB - yA));
        ctx.fillStyle = fill;
        ctx.fillRect(left, top, w, h);
        ctx.strokeStyle = line;
        ctx.lineWidth = 1;
        // outer edge only (TP top / SL bottom), like TradingView
        const edge = yB;
        ctx.beginPath();
        ctx.moveTo(left, Math.round(edge) + 0.5);
        ctx.lineTo(left + w, Math.round(edge) + 0.5);
        ctx.stroke();
      };
      zone(g.yE, g.yT, C.profitFill, C.profitLine);
      zone(g.yE, g.yS, C.lossFill, C.lossLine);

      // entry line
      ctx.strokeStyle = C.entry;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left, Math.round(g.yE) + 0.5);
      ctx.lineTo(left + w, Math.round(g.yE) + 0.5);
      ctx.stroke();

      // trade path: entry -> exit
      if (g.exit && g.exit.x != null && g.exit.y != null) {
        ctx.save();
        ctx.strokeStyle = C.path;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(g.x1, g.yE);
        ctx.lineTo(g.exit.x, g.exit.y);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = t.pnl > 0 ? C.profitPill : t.pnl < 0 ? C.lossPill : C.entry;
        ctx.beginPath();
        ctx.arc(g.exit.x, g.exit.y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  _drawFront(target) {
    const g = this.g;
    const t = this.t;
    if (!g || g.x1 == null || g.x2 == null || g.yE == null) return;
    const dp = this.o.dp;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      const cx = (g.x1 + g.x2) / 2;
      const long = t.dir === "long";
      const tpPct = pct(t.entry, t.target);
      const slPct = pct(t.entry, t.stop);
      if (g.yT != null) {
        pill(ctx, `TP ${fmtPrice(t.target, dp)}  ${signed(tpPct)}`, cx, g.yT, C.profitPill, long ? "above" : "below");
      }
      if (g.yS != null) {
        pill(ctx, `SL ${fmtPrice(t.stop, dp)}  ${signed(slPct)}`, cx, g.yS, C.lossPill, long ? "below" : "above");
      }
      const risk = ok(t.stop) ? Math.abs(t.entry - t.stop) : null;
      const reward = ok(t.target) ? Math.abs(t.target - t.entry) : null;
      if (risk && reward != null) {
        pill(ctx, `${(reward / risk).toFixed(2)}R`, Math.min(g.x1, g.x2) + 4, g.yE, "rgba(75, 85, 99, 0.95)", "middle", "left");
      }
      // realised result, next to the exit dot
      if (g.exit && g.exit.x != null && g.exit.y != null && ok(t.pnl)) {
        const bg = t.pnl > 0 ? C.profitPill : t.pnl < 0 ? C.lossPill : "#4b5563";
        const right = g.exit.x + 6;
        ctx.font = "600 10px Inter, ui-sans-serif, system-ui, sans-serif";
        const label = signed(t.pnl, 1);
        const w = ctx.measureText(label).width + 8;
        const above = g.exit.y <= g.yE; // keep the tag off the entry line
        const top = above ? g.exit.y - 18 : g.exit.y + 4;
        roundRect(ctx, right, top, w, 14, 3);
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(label, right + 4, top + 7.5);
      }
    });
  }
}

// ---------------------------------------------------------------------------
// React component
// ---------------------------------------------------------------------------
export function StrategyChart({ ohlc, trade, height = 520, showPattern = true, fitKey }) {
  const boxRef = useRef(null);
  const chartRef = useRef(null);
  const seriesRef = useRef(null);
  const primRef = useRef(null);
  const [ready, setReady] = useState(0);
  const [legend, setLegend] = useState(null);
  const [error, setError] = useState("");

  const lastIndex = ohlc ? ohlc.length - 1 : 0;
  const dp = ohlc && ohlc.length ? priceDecimals(ohlc[ohlc.length - 1][4]) : 2;

  // Build the chart once per candle set.
  useEffect(() => {
    if (!boxRef.current || !ohlc || !ohlc.length) return;
    let chart = null;
    let ro = null;
    let cancelled = false;

    (async () => {
      try {
        const lwc = await import("lightweight-charts");
        if (cancelled || !boxRef.current) return;
        chart = lwc.createChart(boxRef.current, {
          width: boxRef.current.clientWidth,
          height,
          layout: {
            background: { type: lwc.ColorType.Solid, color: C.bg },
            textColor: C.text,
            fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
            fontSize: 11,
          },
          grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
          crosshair: {
            mode: lwc.CrosshairMode.Normal,
            vertLine: { color: "rgba(139,151,184,0.5)", labelBackgroundColor: "#1e2840" },
            horzLine: { color: "rgba(139,151,184,0.5)", labelBackgroundColor: "#1e2840" },
          },
          rightPriceScale: { borderColor: C.grid, scaleMargins: { top: 0.1, bottom: 0.1 } },
          timeScale: { borderColor: C.grid, timeVisible: true, secondsVisible: false, rightOffset: 8 },
        });
        const series = chart.addCandlestickSeries({
          upColor: C.up,
          downColor: C.down,
          borderUpColor: C.up,
          borderDownColor: C.down,
          wickUpColor: C.up,
          wickDownColor: C.down,
          priceLineVisible: false,
          priceFormat: { type: "price", precision: dp, minMove: Math.pow(10, -dp) },
        });
        series.setData(ohlc.map((r) => ({ time: sec(r[0]), open: r[1], high: r[2], low: r[3], close: r[4] })));

        chart.subscribeCrosshairMove((p) => {
          const d = p && p.seriesData ? p.seriesData.get(series) : null;
          setLegend(d ? { o: d.open, h: d.high, l: d.low, c: d.close } : null);
        });

        ro = new ResizeObserver(() => {
          if (boxRef.current && chart) chart.applyOptions({ width: boxRef.current.clientWidth });
        });
        ro.observe(boxRef.current);

        chartRef.current = chart;
        seriesRef.current = series;
        setReady((n) => n + 1);
      } catch (e) {
        if (!cancelled) setError(String(e.message || e));
      }
    })();

    return () => {
      cancelled = true;
      if (ro) ro.disconnect();
      if (chart) chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      primRef.current = null;
    };
  }, [ohlc, height, dp]);

  // Draw the selected trade.
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series || !ohlc) return;

    if (primRef.current) {
      series.detachPrimitive(primRef.current);
      primRef.current = null;
    }
    series.setMarkers([]);
    if (!trade) return;

    const prim = new PositionPrimitive(trade, { lastIndex, dp, showPattern });
    series.attachPrimitive(prim);
    primRef.current = prim;

    const timeAt = (i) => (i != null && ohlc[i] ? sec(ohlc[i][0]) : null);
    const markers = [];
    const add = (i, position, color, shape, text) => {
      const time = timeAt(i);
      if (time != null) markers.push({ time, position, color, shape, text, size: 0.8 });
    };
    if (showPattern) {
      for (const p of trade.points) {
        add(p.index, p.pos === "above" ? "aboveBar" : "belowBar", C.pattern, "circle", p.label);
      }
    }
    if (trade.hasEntry) {
      const long = trade.dir === "long";
      add(trade.entryIndex, long ? "belowBar" : "aboveBar", "#3b82f6", long ? "arrowUp" : "arrowDown", "");
      if (trade.tp1) add(trade.tp1.index, long ? "aboveBar" : "belowBar", C.profitPill, "square", "TP1");
    }
    // Two markers on one bar must keep a stable order: sort by time only.
    markers.sort((a, b) => a.time - b.time);
    series.setMarkers(markers);
  }, [trade, ready, ohlc, lastIndex, dp, showPattern]);

  // Zoom to the trade when it changes (or when "Fit" is pressed).
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !ohlc) return;
    if (!trade) {
      chart.timeScale().setVisibleLogicalRange({ from: lastIndex - 120, to: lastIndex + 8 });
      return;
    }
    const idx = [
      ...trade.points.map((p) => p.index),
      ...trade.segments.map((s) => s.from),
      trade.entryIndex,
      trade.exitIndex,
    ].filter((v) => v != null);
    const start = idx.length ? Math.min(...idx) : lastIndex - 60;
    const end = trade.hasEntry
      ? Math.max(
          trade.closed ? trade.exitIndex : trade.ended ? trade.entryIndex + 10 : lastIndex + 6,
          trade.entryIndex + 4
        )
      : lastIndex;
    const span = Math.max(30, end - start);
    const pad = Math.max(10, Math.round(span * 0.25));
    chart.timeScale().setVisibleLogicalRange({ from: start - pad, to: end + pad });
  }, [trade, ready, fitKey, ohlc, lastIndex]);

  if (error) {
    return <div className="p-4 text-xs text-bear">Chart failed to load: {error}</div>;
  }

  return (
    <div className="relative">
      <div ref={boxRef} style={{ height }} className="w-full overflow-hidden rounded-md" />
      {legend && (
        <div className="pointer-events-none absolute left-2 top-2 z-10 flex gap-2 rounded bg-[#0e1422]/80 px-1.5 py-0.5 font-mono text-[10px] tnum text-muted-foreground">
          <span>O <b className="text-foreground">{fmtPrice(legend.o, dp)}</b></span>
          <span>H <b className="text-foreground">{fmtPrice(legend.h, dp)}</b></span>
          <span>L <b className="text-foreground">{fmtPrice(legend.l, dp)}</b></span>
          <span>C <b className={legend.c >= legend.o ? "text-bull" : "text-bear"}>{fmtPrice(legend.c, dp)}</b></span>
        </div>
      )}
    </div>
  );
}
