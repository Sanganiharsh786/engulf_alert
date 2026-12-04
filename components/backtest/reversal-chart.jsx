"use client";

import { useEffect, useRef, useState } from "react";

// Annotated candlestick chart for one candle-reversal trade (§6).
//
// Everything drawn here comes from the engine's own annotation payload — the
// chart never re-derives the pattern, so what you see is exactly what the
// backtest decided, including the bars it chose NOT to exit on.
//
// Markers:
//   ⬇ leg      start of the initial directional move
//   R1..Rn     each reversal candle in the pattern (n = reversalCandlesRequired)
//   dip        a bar that made a new extreme between two reversal candles
//              (only when reversalCandlesRequired > 1)
//   ENTRY      the fill — always the LAST reversal candle's close
//   PB1..n     temporary pullback (opposite-colour candles that did NOT exit)
//   RESUME     continuation resumed — this is where the exit arms
//   EXIT       the first opposite candle after the resume
// Price lines: entry, stop, exit.
// R:R boxes: a red RISK box from entry down to the stop, and a green REWARD
// box from entry to where the trade actually closed. Their relative heights
// are the realised reward:risk.

const COL = {
  up: "#26a69a",
  down: "#ef5350",
  grid: "#1e2840",
  text: "#e8edff",
  bg: "#0e1422",
  entry: "#60a5fa",
  stop: "#f87171",
  exit: "#fbbf24",
  pullback: "#a78bfa",
  resume: "#34d399",
};

const sec = (ms) => (ms == null ? null : Math.floor(Number(ms) / 1000));

// Filled rectangle between two (time, price) corners — same primitive shape
// the engulfing chart uses, kept local so the two charts stay independent.
function positionsBox(p1, p2, ratio) {
  const min = Math.min(p1, p2);
  const max = Math.max(p1, p2);
  return { position: Math.round(min * ratio), length: Math.max(1, Math.round((max - min) * ratio)) };
}

function makeZone(startTime, endTime, priceA, priceB, fill, border) {
  return {
    _chart: null, _series: null,
    _p1: { x: null, y: null }, _p2: { x: null, y: null },
    attached({ chart, series }) { this._chart = chart; this._series = series; },
    detached() {},
    updateAllViews() {
      if (!this._chart || !this._series) return;
      const ts = this._chart.timeScale();
      this._p1 = { x: ts.timeToCoordinate(startTime), y: this._series.priceToCoordinate(priceA) };
      this._p2 = { x: ts.timeToCoordinate(endTime), y: this._series.priceToCoordinate(priceB) };
    },
    paneViews() {
      const p1 = this._p1, p2 = this._p2;
      return [{
        renderer: () => ({
          draw(target) {
            target.useBitmapCoordinateSpace((scope) => {
              if (p1.x == null || p1.y == null || p2.x == null || p2.y == null) return;
              const h = positionsBox(p1.x, p2.x, scope.horizontalPixelRatio);
              const v = positionsBox(p1.y, p2.y, scope.verticalPixelRatio);
              const ctx = scope.context;
              ctx.fillStyle = fill;
              ctx.fillRect(h.position, v.position, h.length, v.length);
              if (border) {
                ctx.strokeStyle = border;
                ctx.lineWidth = Math.max(1, scope.verticalPixelRatio);
                ctx.strokeRect(h.position, v.position, h.length, v.length);
              }
            });
          },
        }),
      }];
    },
  };
}

export function ReversalChart({ trade, rows, height = 420 }) {
  const containerRef = useRef(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!containerRef.current || !rows || !rows.length || !trade) return;
    let chart = null;
    let cancelled = false;
    let onResize = null;

    (async () => {
      try {
        const lwc = await import("lightweight-charts");
        if (cancelled || !containerRef.current) return;

        chart = lwc.createChart(containerRef.current, {
          layout: {
            background: { type: lwc.ColorType.Solid, color: COL.bg },
            textColor: COL.text,
            fontFamily: "ui-sans-serif, system-ui, sans-serif",
          },
          grid: { vertLines: { color: COL.grid }, horzLines: { color: COL.grid } },
          crosshair: { mode: lwc.CrosshairMode.Normal },
          rightPriceScale: { borderColor: COL.grid, scaleMargins: { top: 0.12, bottom: 0.2 } },
          timeScale: { borderColor: COL.grid, timeVisible: true, secondsVisible: false },
          width: containerRef.current.clientWidth,
          height,
        });

        const series = chart.addCandlestickSeries({
          upColor: COL.up, downColor: COL.down,
          borderUpColor: COL.up, borderDownColor: COL.down,
          wickUpColor: COL.up, wickDownColor: COL.down,
        });

        const a = trade.annotationTs || {};
        const long = trade.direction === "long";

        // Window the candles around the trade so the pattern is readable.
        const from = a.legStart ?? trade.entryTs;
        const to = a.exit ?? trade.exitTs ?? trade.entryTs;
        const idxFrom = Math.max(0, rows.findIndex((r) => r[0] >= from) - 15);
        let idxTo = rows.findIndex((r) => r[0] >= to);
        idxTo = idxTo < 0 ? rows.length - 1 : Math.min(rows.length - 1, idxTo + 15);
        const win = rows.slice(idxFrom, idxTo + 1);

        series.setData(
          win.map((r) => ({ time: sec(r[0]), open: r[1], high: r[2], low: r[3], close: r[4] }))
        );

        // ---- markers -------------------------------------------------------
        const markers = [];
        const add = (ts, position, color, shape, text) => {
          const t = sec(ts);
          if (t == null) return;
          markers.push({ time: t, position, color, shape, text });
        };

        add(a.legStart, long ? "aboveBar" : "belowBar", "#94a3b8", long ? "arrowDown" : "arrowUp",
          long ? "down move starts" : "up move starts");
        // every dip between the attempts
        const revs = a.reversals?.length ? a.reversals : [a.reversal1, a.reversal2].filter(Boolean);
        for (const d of (a.dips || [])) {
          if (revs.includes(d)) continue; // a bar that is both dip and attempt is labelled as the attempt
          add(d, long ? "belowBar" : "aboveBar", "#94a3b8", "circle", "dip");
        }
        // every reversal candle, labelled R1..Rn. The last one is also the
        // entry bar, which gets its own arrow stacked under the Rn circle.
        revs.forEach((r, k) => {
          add(r, long ? "belowBar" : "aboveBar", COL.up, "circle", `R${k + 1}`);
        });
        add(a.entry, long ? "belowBar" : "aboveBar", COL.entry, long ? "arrowUp" : "arrowDown",
          long ? "ENTRY LONG" : "ENTRY SHORT");

        (a.pullbacks || []).forEach((p, i) => {
          add(p.start, long ? "aboveBar" : "belowBar", COL.pullback, "square",
            `PB${i + 1} · ${p.candles} held`);
        });
        (a.resumes || []).forEach((ts) => {
          add(ts, long ? "belowBar" : "aboveBar", COL.resume, long ? "arrowUp" : "arrowDown", "RESUME");
        });
        if (a.exit) {
          const label = trade.exitReason === "firstOpposite"
            ? `EXIT · first ${long ? "red" : "green"} candle`
            : `EXIT · ${trade.exitReason}`;
          add(a.exit, long ? "aboveBar" : "belowBar", COL.exit, long ? "arrowDown" : "arrowUp", label);
        }

        markers.sort((x, y) => x.time - y.time);
        series.setMarkers(markers);

        // ---- price lines ---------------------------------------------------
        const line = (price, color, title, style = 0) => {
          if (price == null || !isFinite(price)) return;
          series.createPriceLine({
            price: Number(price), color, lineWidth: 1, lineStyle: style,
            axisLabelVisible: true, title,
          });
        };
        line(trade.entryFill ?? trade.entryPrice, COL.entry, "entry");
        line(trade.stopPrice, COL.stop, "stop", 2);
        line(trade.exitFill ?? trade.exitPrice, COL.exit, "exit", 2);
        if (trade.emergencyPrice != null) line(trade.emergencyPrice, "#fb923c", "emergency", 3);

        // ---- R:R boxes -----------------------------------------------------
        // risk = entry -> stop, reward = entry -> actual exit. Both run from
        // the entry bar to the exit bar, so the box widths are the holding
        // time and the heights are the realised reward:risk.
        const entryPx = Number(trade.entryFill ?? trade.entryPrice);
        const exitPx = Number(trade.exitFill ?? trade.exitPrice);
        const stopPx = Number(trade.stopPrice);
        const eSec = sec(a.entry ?? trade.entryTs);
        const xSec = sec(a.exit ?? trade.exitTs);
        if (eSec != null && xSec != null && xSec > eSec && isFinite(entryPx)) {
          if (isFinite(stopPx)) {
            series.attachPrimitive(makeZone(eSec, xSec, entryPx, stopPx,
              "rgba(239, 83, 80, 0.20)", "rgba(239, 83, 80, 0.55)"));
          }
          if (isFinite(exitPx)) {
            const won = long ? exitPx > entryPx : exitPx < entryPx;
            series.attachPrimitive(makeZone(eSec, xSec, entryPx, exitPx,
              won ? "rgba(38, 166, 154, 0.22)" : "rgba(148, 163, 184, 0.18)",
              won ? "rgba(38, 166, 154, 0.6)" : "rgba(148, 163, 184, 0.5)"));
          }
        }

        chart.timeScale().fitContent();

        onResize = () => {
          if (containerRef.current && chart) {
            chart.applyOptions({ width: containerRef.current.clientWidth });
          }
        };
        window.addEventListener("resize", onResize);
      } catch (e) {
        if (!cancelled) setError(String(e.message || e));
      }
    })();

    return () => {
      cancelled = true;
      if (onResize) window.removeEventListener("resize", onResize);
      if (chart) chart.remove();
    };
  }, [trade, rows, height]);

  if (error) {
    return <div className="p-4 text-xs text-destructive">Chart failed to load: {error}</div>;
  }
  // Realised reward:risk — risk is entry→stop, reward is entry→actual exit.
  const ePx = Number(trade.entryFill ?? trade.entryPrice);
  const xPx = Number(trade.exitFill ?? trade.exitPrice);
  const sPx = Number(trade.stopPrice);
  const risk = isFinite(ePx) && isFinite(sPx) ? Math.abs(ePx - sPx) : null;
  const reward = isFinite(ePx) && isFinite(xPx) ? Math.abs(xPx - ePx) : null;
  const rr = risk ? (reward / risk) : null;
  const won = isFinite(xPx) && isFinite(ePx)
    ? (trade.direction === "long" ? xPx > ePx : xPx < ePx) : false;
  const n4 = (v) => (v == null || !isFinite(v) ? "—" : Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 }));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-md bg-muted/40 px-3 py-2 font-mono text-[11px] tabular-nums">
        <span>entry <b>{n4(ePx)}</b></span>
        <span className="text-red-400">stop <b>{n4(sPx)}</b> · risk {n4(risk)}</span>
        <span className={won ? "text-emerald-500" : "text-muted-foreground"}>
          exit <b>{n4(xPx)}</b> · {won ? "reward" : "give-back"} {n4(reward)}
        </span>
        <span>
          R:R <b>1 : {rr == null ? "—" : rr.toFixed(2)}</b>
          {trade.r != null && <span className="ml-1 text-muted-foreground">(result {Number(trade.r).toFixed(2)}R)</span>}
        </span>
        {trade.reversalCount != null && <span className="text-muted-foreground">{trade.reversalCount} reversal candles</span>}
      </div>
      <div ref={containerRef} style={{ height }} className="w-full overflow-hidden rounded-md" />
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-muted-foreground">
        <Legend color="#94a3b8" label="initial move" />
        <Legend color={COL.up} label="reversal candles R1…Rn" />
        <Legend color={COL.entry} label="entry" />
        <Legend color={COL.pullback} label="temporary pullback (held)" />
        <Legend color={COL.resume} label="continuation resumed (exit arms)" />
        <Legend color={COL.exit} label="first opposite candle = exit" />
        <Legend color={COL.stop} label="risk box (entry → stop)" />
        <Legend color={COL.up} label="reward box (entry → exit)" />
      </div>
    </div>
  );
}

function Legend({ color, label }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="inline-block h-2 w-2 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}
