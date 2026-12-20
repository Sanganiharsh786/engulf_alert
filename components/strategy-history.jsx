"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, MousePointerClick } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  IST_OFFSET_MS,
  StrategyChart,
  fmtPrice,
  priceDecimals,
  toChartTrade,
} from "@/components/strategy-chart";

export const STRATEGY_LABEL = {
  "green-bos": "3 Green + 2 BOS",
  "head-shoulders": "Head & Shoulders",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Mon first

const ok = (v) => v != null && isFinite(v);

// IST wall-clock pieces of a ms timestamp.
function ist(ms) {
  return new Date(Number(ms) + IST_OFFSET_MS).toISOString();
}

export function fmtIst(ms, withTime = true) {
  if (!ms) return "—";
  const s = ist(ms);
  const d = `${s.slice(8, 10)} ${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
  return withTime ? `${d}, ${s.slice(11, 16)}` : d;
}

function monthKeyOf(ms) {
  return ist(ms).slice(0, 7);
}

function dayKeyOf(ms) {
  return ist(ms).slice(0, 10);
}

function weekdayOf(ms) {
  return new Date(Number(ms) + IST_OFFSET_MS).getUTCDay();
}

function monthLabel(key) {
  const [y, m] = key.split("-");
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

function signedPct(v, dp = 2) {
  if (!ok(v)) return "—";
  return `${v > 0 ? "+" : ""}${Number(v).toFixed(dp)}%`;
}

function signedR(v) {
  if (!ok(v)) return "—";
  return `${v > 0 ? "+" : ""}${Number(v).toFixed(2)}R`;
}

// ---------------------------------------------------------------------------
// Flatten strategy results into one history list (newest first).
// results: [{ symbol, strategy, timeframe, ohlc, trades }]
// ---------------------------------------------------------------------------
export function buildHistory(results) {
  const out = [];
  for (const r of results || []) {
    if (!r || !r.ohlc) continue;
    (r.trades || []).forEach((t, i) => {
      const isGreen = r.strategy === "green-bos";
      const target = isGreen ? t.potentialTarget : t.target;
      const side = ok(t.stopLoss) && ok(t.entryPrice) && t.stopLoss > t.entryPrice ? "SELL" : "BUY";
      const open = t.outcome === "OPEN" || t.exitReason === "OPEN";
      const pnl = ok(t.pnlPercent) ? t.pnlPercent : null;
      const result = open ? "OPEN" : pnl > 0 ? "WIN" : pnl < 0 ? "LOSS" : "BE";
      const r_ = ok(t.rMultiple)
        ? t.rMultiple
        : ok(pnl) && ok(t.riskPercent) && t.riskPercent > 0
        ? pnl / t.riskPercent
        : null;
      out.push({
        key: `${r.strategy}|${r.symbol}|${r.timeframe}|${t.entryTime}|${i}`,
        symbol: r.symbol,
        strategy: r.strategy,
        timeframe: r.timeframe,
        ohlc: r.ohlc,
        src: t,
        side,
        entryTime: t.entryTime,
        exitTime: open ? null : t.exitTime,
        month: monthKeyOf(t.entryTime),
        day: dayKeyOf(t.entryTime),
        weekday: weekdayOf(t.entryTime),
        riskPct: ok(t.riskPercent) ? Math.abs(t.riskPercent) : null,
        entry: t.entryPrice,
        stop: t.stopLoss,
        target,
        exitPrice: open ? null : t.exitPrice,
        exitReason: t.exitReason,
        outcome: t.outcome,
        result,
        pnl,
        r: open ? null : r_,
        bars: t.barsHeld,
      });
    });
  }
  out.sort((a, b) => b.entryTime - a.entryTime);
  return out;
}

function summarize(items) {
  const closed = items.filter((t) => t.result !== "OPEN");
  const wins = closed.filter((t) => t.result === "WIN").length;
  const losses = closed.filter((t) => t.result === "LOSS").length;
  const net = closed.reduce((a, t) => a + (t.pnl || 0), 0);
  const netR = closed.reduce((a, t) => a + (t.r || 0), 0);
  return {
    trades: items.length,
    open: items.length - closed.length,
    wins,
    losses,
    winRate: closed.length ? Math.round((wins / closed.length) * 100) : 0,
    net,
    netR,
  };
}

function SideBadge({ side }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "px-1.5 text-[10px] font-bold",
        side === "BUY" ? "border-bull/40 bg-bull/10 text-bull" : "border-bear/40 bg-bear/10 text-bear"
      )}
    >
      {side}
    </Badge>
  );
}

function ResultBadge({ result }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "px-1.5 text-[10px]",
        result === "WIN"
          ? "border-bull/40 bg-bull/10 text-bull"
          : result === "LOSS"
          ? "border-bear/40 bg-bear/10 text-bear"
          : result === "OPEN"
          ? "border-primary/40 bg-primary/10 text-primary"
          : "border-border text-muted-foreground"
      )}
    >
      {result}
    </Badge>
  );
}

function Seg({ value, onChange, options }) {
  return (
    <div className="flex rounded-md border border-border p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded px-2 py-1 text-[11px] transition",
            value === o.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Month cards + month-grouped trade history.
// ---------------------------------------------------------------------------
export function StrategyHistory({ items, onOpen, scope, onScope, loading, showPair }) {
  const [month, setMonth] = useState(null); // "YYYY-MM"
  const [day, setDay] = useState(null); // "YYYY-MM-DD"
  const [weekday, setWeekday] = useState(null); // 0..6
  const [side, setSide] = useState("ALL");
  const [result, setResult] = useState("ALL");
  const [tf, setTf] = useState("ALL");

  const tfOptions = useMemo(() => {
    const set = new Set();
    for (const t of items) if (t.timeframe) set.add(t.timeframe);
    const order = ["15m", "30m", "1h", "2h", "4h", "1d", "1w", "1M"];
    return [...set].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  }, [items]);

  useEffect(() => {
    if (tf !== "ALL" && !items.some((t) => t.timeframe === tf)) setTf("ALL");
  }, [items, tf]);

  // A new data set clears filters that no longer exist.
  useEffect(() => {
    if (month && !items.some((t) => t.month === month)) {
      setMonth(null);
      setDay(null);
    }
  }, [items, month]);

  const base = useMemo(
    () =>
      items.filter(
        (t) =>
          (tf === "ALL" || t.timeframe === tf) &&
          (side === "ALL" || t.side === side) &&
          (result === "ALL" || t.result === result)
      ),
    [items, tf, side, result]
  );

  // Weekday cards: everything in scope except the weekday filter itself.
  const weekdays = useMemo(() => {
    const scoped = month ? base.filter((t) => t.month === month) : base;
    return WEEK_ORDER.map((d) => {
      const list = scoped.filter((t) => t.weekday === d);
      return { d, label: WEEKDAYS[d], ...summarize(list) };
    });
  }, [base, month]);

  const sideFiltered = useMemo(
    () => (weekday == null ? base : base.filter((t) => t.weekday === weekday)),
    [base, weekday]
  );

  // Daily calendar for the picked month.
  const dayMap = useMemo(() => {
    if (!month) return {};
    const map = {};
    for (const t of sideFiltered) {
      if (t.month !== month) continue;
      (map[t.day] = map[t.day] || []).push(t);
    }
    return Object.fromEntries(Object.entries(map).map(([k, list]) => [k, summarize(list)]));
  }, [sideFiltered, month]);

  const months = useMemo(() => {
    const map = new Map();
    for (const t of sideFiltered) {
      if (!map.has(t.month)) map.set(t.month, []);
      map.get(t.month).push(t);
    }
    return [...map.entries()]
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(([key, list]) => ({ key, label: monthLabel(key), list, ...summarize(list) }));
  }, [sideFiltered]);

  const visibleMonths = useMemo(() => {
    const ms = month ? months.filter((m) => m.key === month) : months;
    if (!day) return ms;
    return ms
      .map((m) => {
        const list = m.list.filter((t) => t.day === day);
        return { ...m, list, ...summarize(list) };
      })
      .filter((m) => m.list.length);
  }, [months, month, day]);
  const flat = useMemo(() => visibleMonths.flatMap((m) => m.list), [visibleMonths]);
  const total = summarize(sideFiltered);
  const cols = showPair ? 15 : 13;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-sm">Trade history · month wise</CardTitle>
            <CardDescription className="mt-1 flex items-center gap-1.5 text-xs">
              <MousePointerClick className="size-3.5" aria-hidden="true" />
              Click any trade to open it on the chart
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onScope && (
              <Seg
                value={scope}
                onChange={onScope}
                options={[
                  { value: "run", label: "This symbol" },
                  { value: "all", label: "All coins · both strategies" },
                ]}
              />
            )}
            {tfOptions.length > 1 && (
              <select
                value={tf}
                onChange={(e) => setTf(e.target.value)}
                aria-label="Timeframe"
                className="h-7 rounded-md border border-border bg-card px-2 font-mono text-[11px]"
              >
                <option value="ALL">All timeframes</option>
                {tfOptions.map((x) => (
                  <option key={x} value={x}>{x}</option>
                ))}
              </select>
            )}
            <Seg
              value={side}
              onChange={setSide}
              options={[
                { value: "ALL", label: "All" },
                { value: "BUY", label: "Buy" },
                { value: "SELL", label: "Sell" },
              ]}
            />
            <Seg
              value={result}
              onChange={setResult}
              options={[
                { value: "ALL", label: "Any" },
                { value: "WIN", label: "Win" },
                { value: "LOSS", label: "Loss" },
                { value: "OPEN", label: "Open" },
              ]}
            />
          </div>
        </div>
        {items.length > 0 && (
          <div className="mt-2 font-mono text-[11px] tnum text-muted-foreground">
            {total.trades} trades · <span className="text-bull">{total.wins}W</span>{" "}
            <span className="text-bear">{total.losses}L</span>
            {total.open ? <span className="text-primary"> · {total.open} open</span> : null} · win rate{" "}
            {total.winRate}% · net{" "}
            <span className={total.net >= 0 ? "text-bull" : "text-bear"}>{signedPct(total.net)}</span> ·{" "}
            <span className={total.netR >= 0 ? "text-bull" : "text-bear"}>{signedR(total.netR)}</span>
          </div>
        )}
      </CardHeader>

      <CardContent className="p-0">
        {loading ? (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">Loading trades…</p>
        ) : items.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-muted-foreground">
            No trades yet. Turn on Backtest and press Run.
          </p>
        ) : (
          <>
            {/* month cards */}
            <div className="grid grid-cols-2 gap-2 px-4 pb-4 sm:grid-cols-3 lg:grid-cols-6">
              {months.map((m) => {
                const active = month === m.key;
                return (
                  <button
                    key={m.key}
                    onClick={() => {
                      setMonth(active ? null : m.key);
                      setDay(null);
                    }}
                    aria-pressed={active}
                    className={cn(
                      "rounded-lg border p-2.5 text-left transition",
                      active ? "border-primary bg-primary/10" : "border-border bg-popover hover:border-primary/40"
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">{m.label}</span>
                      <span className="text-[10px] text-muted-foreground">{m.trades}</span>
                    </div>
                    <div
                      className={cn(
                        "mt-1 font-mono text-base font-bold tnum",
                        m.net > 0 ? "text-bull" : m.net < 0 ? "text-bear" : "text-muted-foreground"
                      )}
                    >
                      {signedPct(m.net, 1)}
                    </div>
                    <div className="font-mono text-[10px] tnum">
                      <span className="text-bull">{m.wins}W</span>{" "}
                      <span className="text-bear">{m.losses}L</span>
                      {m.open ? <span className="text-primary"> {m.open}open</span> : null}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* daily calendar inside the picked month */}
            {month && (
              <div className="px-4 pb-4">
                <div className="mb-2 text-[10px] uppercase tracking-wide text-muted-foreground">
                  Daily · {monthLabel(month)} · click a day to see its trades
                </div>
                <DayCalendar monthKey={month} dayMap={dayMap} selected={day} onPick={(k) => setDay(day === k ? null : k)} />
              </div>
            )}

            {/* which weekday works */}
            <div className="px-4 pb-4">
              <div className="mb-2 flex items-center justify-between text-[10px] uppercase tracking-wide text-muted-foreground">
                <span>By weekday{month ? ` · ${monthLabel(month)}` : ""} · click to filter</span>
                {(weekday != null || day) && (
                  <button
                    className="normal-case text-primary hover:underline"
                    onClick={() => {
                      setWeekday(null);
                      setDay(null);
                    }}
                  >
                    Clear day filters
                  </button>
                )}
              </div>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                {weekdays.map((w) => {
                  const active = weekday === w.d;
                  return (
                    <button
                      key={w.d}
                      disabled={!w.trades}
                      onClick={() => setWeekday(active ? null : w.d)}
                      className={cn(
                        "rounded-md border p-2 text-left transition",
                        !w.trades
                          ? "cursor-default border-border/40 opacity-40"
                          : active
                          ? "border-primary bg-primary/10"
                          : "border-border bg-popover hover:border-primary/40"
                      )}
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold">{w.label}</span>
                        <span className="text-muted-foreground">{w.trades}</span>
                      </div>
                      <div
                        className={cn(
                          "mt-0.5 font-mono text-sm font-bold tnum",
                          w.net > 0 ? "text-bull" : w.net < 0 ? "text-bear" : "text-muted-foreground"
                        )}
                      >
                        {w.trades ? signedPct(w.net, 1) : "—"}
                      </div>
                      <div className="font-mono text-[10px] tnum text-muted-foreground">
                        {w.trades ? `${w.winRate}% win` : ""}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* grouped table */}
            <div className="overflow-x-auto border-t border-border">
              <table className="w-full text-xs">
                <thead className="text-left text-[10px] uppercase tracking-wide text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="whitespace-nowrap px-3 py-2">Entry (IST)</th>
                    <th className="px-3 py-2">Day</th>
                    {showPair && <th className="px-3 py-2">Pair</th>}
                    {showPair && <th className="px-3 py-2">Strategy</th>}
                    {showPair && <th className="px-3 py-2">TF</th>}
                    <th className="px-3 py-2">Side</th>
                    <th className="px-3 py-2">Entry</th>
                    <th className="px-3 py-2">SL</th>
                    <th className="whitespace-nowrap px-3 py-2">SL %</th>
                    <th className="px-3 py-2">TP</th>
                    <th className="px-3 py-2">Exit</th>
                    <th className="px-3 py-2">Result</th>
                    <th className="px-3 py-2">P&L</th>
                    <th className="px-3 py-2">R</th>
                    <th className="px-3 py-2">Bars</th>
                  </tr>
                </thead>
                <tbody className="font-mono tnum">
                  {visibleMonths.map((m) => (
                    <MonthRows key={m.key} m={m} cols={cols} showPair={showPair} onOpen={(t) => onOpen(t, flat)} />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function DayCalendar({ monthKey, dayMap, selected, onPick }) {
  const [y, m] = monthKey.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0 = Sun
  const lead = (first + 6) % 7; // Monday-first grid
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  return (
    <div>
      <div className="mb-1 grid grid-cols-7 gap-1">
        {WEEK_ORDER.map((d) => (
          <div key={d} className="text-center text-[10px] text-muted-foreground">
            {WEEKDAYS[d]}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((d, i) => {
          if (d == null) return <div key={i} className="h-14" />;
          const key = `${monthKey}-${String(d).padStart(2, "0")}`;
          const s = dayMap[key];
          const active = selected === key;
          return (
            <button
              key={i}
              disabled={!s}
              onClick={() => onPick(key)}
              className={cn(
                "relative h-14 rounded-md border text-left transition",
                !s
                  ? "cursor-default border-border/30 text-muted-foreground/40"
                  : active
                  ? "border-primary bg-primary/15"
                  : s.net > 0
                  ? "border-bull/30 bg-bull/10 hover:border-bull"
                  : s.net < 0
                  ? "border-bear/30 bg-bear/10 hover:border-bear"
                  : "border-border bg-popover hover:border-primary/40"
              )}
            >
              <span className="absolute left-1.5 top-1 text-[10px]">{d}</span>
              {s && (
                <span className="absolute bottom-1 left-1.5 right-1.5 flex items-end justify-between">
                  <span
                    className={cn(
                      "font-mono text-[11px] font-bold tnum",
                      s.net > 0 ? "text-bull" : s.net < 0 ? "text-bear" : "text-muted-foreground"
                    )}
                  >
                    {s.trades === s.open ? "open" : signedPct(s.net, 1)}
                  </span>
                  <span className="text-[9px] text-muted-foreground">{s.trades}t</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function MonthRows({ m, cols, showPair, onOpen }) {
  return (
    <>
      <tr className="border-b border-border bg-muted/40">
        <td colSpan={cols} className="px-3 py-1.5 font-sans text-[11px]">
          <span className="font-semibold text-foreground">{m.label}</span>
          <span className="ml-2 text-muted-foreground">
            {m.trades} trades · <span className="text-bull">{m.wins}W</span>{" "}
            <span className="text-bear">{m.losses}L</span> ·{" "}
            <span className={m.net >= 0 ? "text-bull" : "text-bear"}>{signedPct(m.net)}</span>
          </span>
        </td>
      </tr>
      {m.list.map((t) => {
        const dp = priceDecimals(t.entry);
        const intraday = !["1d", "1w", "1m", "1M"].includes(t.timeframe);
        return (
          <tr
            key={t.key}
            onClick={() => onOpen(t)}
            className="cursor-pointer border-b border-border/60 hover:bg-primary/5"
            title="Open on chart"
          >
            <td className="whitespace-nowrap px-3 py-2">{fmtIst(t.entryTime, intraday)}</td>
            <td className="px-3 py-2 font-sans text-muted-foreground">{WEEKDAYS[t.weekday]}</td>
            {showPair && <td className="whitespace-nowrap px-3 py-2 font-semibold">{t.symbol}</td>}
            {showPair && (
              <td className="whitespace-nowrap px-3 py-2 font-sans text-muted-foreground">
                {STRATEGY_LABEL[t.strategy]}
              </td>
            )}
            {showPair && <td className="px-3 py-2 text-muted-foreground">{t.timeframe}</td>}
            <td className="px-3 py-2">
              <SideBadge side={t.side} />
            </td>
            <td className="px-3 py-2">{fmtPrice(t.entry, dp)}</td>
            <td className="px-3 py-2 text-bear">{fmtPrice(t.stop, dp)}</td>
            <td className="px-3 py-2 text-muted-foreground">{ok(t.riskPct) ? `${t.riskPct.toFixed(2)}%` : "—"}</td>
            <td className="px-3 py-2 text-bull">{fmtPrice(t.target, dp)}</td>
            <td className="px-3 py-2">{t.exitPrice == null ? "—" : fmtPrice(t.exitPrice, dp)}</td>
            <td className="px-3 py-2">
              <ResultBadge result={t.result} />
            </td>
            <td
              className={cn(
                "px-3 py-2 font-semibold",
                t.pnl > 0 ? "text-bull" : t.pnl < 0 ? "text-bear" : "text-muted-foreground"
              )}
            >
              {signedPct(t.pnl)}
            </td>
            <td className={cn("px-3 py-2", t.r > 0 ? "text-bull" : t.r < 0 ? "text-bear" : "text-muted-foreground")}>
              {signedR(t.r)}
            </td>
            <td className="px-3 py-2 text-muted-foreground">{t.bars ?? "—"}</td>
          </tr>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------------------
// Trade chart dialog. `item` is a history entry (or a current-setup entry
// with the same fields). `list` lets the arrows walk through the history.
// ---------------------------------------------------------------------------
function Stat({ label, value, className }) {
  return (
    <div className="rounded-md border border-border bg-popover px-2 py-2 text-center">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn("mt-0.5 font-mono text-sm font-bold tnum", className)}>{value}</div>
    </div>
  );
}

export function StrategyTradeDialog({ item, list, onSelect, onClose }) {
  const [showPattern, setShowPattern] = useState(true);
  const [fitKey, setFitKey] = useState(0);
  const idx = item && list ? list.findIndex((t) => t.key === item.key) : -1;
  const prev = idx > 0 ? list[idx - 1] : null; // newer
  const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null; // older

  useEffect(() => {
    if (!item) return;
    const onKey = (e) => {
      if (e.key === "ArrowLeft" && next) onSelect(next);
      if (e.key === "ArrowRight" && prev) onSelect(prev);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [item, prev, next, onSelect]);

  const chartTrade = useMemo(
    () => (item ? toChartTrade(item.strategy, item.src, item.ohlc.length - 1) : null),
    [item]
  );

  if (!item) return null;
  const dp = priceDecimals(item.entry ?? item.ohlc[item.ohlc.length - 1][4]);
  const pc = (to) => (ok(item.entry) && ok(to) ? ((to - item.entry) / item.entry) * 100 : null);
  const risk = ok(item.entry) && ok(item.stop) ? Math.abs(item.entry - item.stop) : null;
  const reward = ok(item.entry) && ok(item.target) ? Math.abs(item.target - item.entry) : null;
  const intraday = !["1d", "1w", "1m", "1M"].includes(item.timeframe);

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex max-h-[95dvh] w-[calc(100vw-1.5rem)] max-w-6xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-4 py-3 pr-12 text-left sm:px-6">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base">
            <span className="font-mono">{item.symbol}</span>
            <span className="text-xs font-normal text-muted-foreground">{item.timeframe}</span>
            {item.side && <SideBadge side={item.side} />}
            {item.result && <ResultBadge result={item.result} />}
            <span className="text-xs font-normal text-muted-foreground">{STRATEGY_LABEL[item.strategy]}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            {item.entryTime
              ? <>Entry {fmtIst(item.entryTime, intraday)} IST{item.exitTime ? <> · Exit {fmtIst(item.exitTime, intraday)} IST</> : null}</>
              : item.note || "No entry yet"}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-3 sm:p-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {list && list.length > 1 && idx >= 0 && (
                <>
                  <Button size="sm" variant="outline" className="h-7 px-2" disabled={!next} onClick={() => onSelect(next)}>
                    <ChevronLeft className="size-3.5" /> Older
                  </Button>
                  <span className="px-1 font-mono text-[11px] text-muted-foreground">
                    {list.length - idx}/{list.length}
                  </span>
                  <Button size="sm" variant="outline" className="h-7 px-2" disabled={!prev} onClick={() => onSelect(prev)}>
                    Newer <ChevronRight className="size-3.5" />
                  </Button>
                </>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant={showPattern ? "secondary" : "outline"}
                className="h-7 px-2 text-xs"
                onClick={() => setShowPattern((v) => !v)}
              >
                Pattern
              </Button>
              <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setFitKey((k) => k + 1)}>
                Reset zoom
              </Button>
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-border">
            <StrategyChart
              key={item.key}
              ohlc={item.ohlc}
              trade={chartTrade}
              height={460}
              showPattern={showPattern}
              fitKey={fitKey}
            />
          </div>

          {ok(item.entry) && (
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              <Stat label="Entry" value={fmtPrice(item.entry, dp)} className="text-primary" />
              <Stat label={`Stop loss ${signedPct(pc(item.stop))}`} value={fmtPrice(item.stop, dp)} className="text-bear" />
              <Stat label={`Target ${signedPct(pc(item.target))}`} value={fmtPrice(item.target, dp)} className="text-bull" />
              <Stat label="Planned RR" value={risk && reward != null ? `1 : ${(reward / risk).toFixed(2)}` : "—"} />
              <Stat
                label={`Exit${item.exitReason && item.exitReason !== "OPEN" ? ` · ${item.outcome || item.exitReason}` : ""}`}
                value={item.exitPrice == null ? "Open" : fmtPrice(item.exitPrice, dp)}
              />
              <Stat
                label="P&L"
                value={signedPct(item.pnl)}
                className={item.pnl > 0 ? "text-bull" : item.pnl < 0 ? "text-bear" : ""}
              />
              <Stat
                label="Result R"
                value={signedR(item.r)}
                className={item.r > 0 ? "text-bull" : item.r < 0 ? "text-bear" : ""}
              />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
