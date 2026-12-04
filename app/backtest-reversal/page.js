"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, ArrowLeft, BarChart3, Download, FileUp, Play, RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/backtest/spinner";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { ReversalChart } from "@/components/backtest/reversal-chart";
import { DEFAULT_CONFIG, BACKTEST_TIMEFRAMES } from "@/lib/reversalStrategy";
import { cn } from "@/lib/utils";

const money = (n) =>
  n == null || isNaN(n)
    ? "—"
    : (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
const num = (n, dp = 2) => (n == null || isNaN(n) ? "—" : Number(n).toFixed(dp));
const pct = (n) => (n == null || isNaN(n) ? "—" : `${Number(n).toFixed(2)}%`);
const when = (ts) => (ts ? new Date(ts).toISOString().slice(0, 16).replace("T", " ") : "—");

// ---------------------------------------------------------------------------
// small form controls (same look as the other backtest pages)
// ---------------------------------------------------------------------------
function Num({ label, value, onChange, step = 1, min, hint, w = "w-28" }) {
  return (
    <div className="flex flex-col gap-1">
      <Label className="text-[10px] uppercase tracking-wide text-muted-foreground" title={hint}>{label}</Label>
      <Input
        type="number" step={step} min={min} value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn("h-8 font-mono text-xs", w)}
      />
    </div>
  );
}



function Stat({ label, value, tone }) {
  return (
    <div className="rounded-md border border-border bg-card px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn("mt-0.5 text-base font-bold tabular-nums", tone)}>{value}</div>
    </div>
  );
}

// One table shape for every breakdown (month, week, weekday, session,
// direction, exit reason) — they all come from the same `breakdown()` helper
// in lib/reversalBacktest.js, so they all report the same columns.
function BreakTable({ title, rows, firstCol = "Bucket", note }) {
  return (
    <div>
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</div>
      {note && <div className="mb-1 text-[10px] text-muted-foreground">{note}</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-[10px] uppercase text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-2 py-1 text-left">{firstCol}</th>
              {["Trades", "Win %", "Net P&L", "PF", "Exp (R)", "Max DD", "Avg bars"].map((h) => (
                <th key={h} className="px-2 py-1 text-right">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="font-mono tabular-nums">
            {rows?.map((r) => (
              <tr key={r.key} className="border-b border-border/50">
                <td className="px-2 py-1">{r.label}</td>
                <td className="px-2 py-1 text-right">{r.trades}</td>
                <td className="px-2 py-1 text-right">{pct(r.winRate)}</td>
                <td className={cn("px-2 py-1 text-right font-bold", r.netProfit > 0 ? "text-emerald-500" : r.netProfit < 0 ? "text-red-500" : "")}>
                  {money(r.netProfit)}
                </td>
                <td className="px-2 py-1 text-right">{r.profitFactor == null ? "∞" : num(r.profitFactor)}</td>
                <td className="px-2 py-1 text-right">{num(r.expectancy, 3)}</td>
                <td className="px-2 py-1 text-right text-red-400">{money(r.maxDrawdown)}</td>
                <td className="px-2 py-1 text-right text-muted-foreground">{num(r.avgBarsHeld, 1)}</td>
              </tr>
            ))}
            {!rows?.length && (
              <tr><td colSpan={8} className="py-3 text-center text-muted-foreground">No closed trades.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Minimal inline SVG line chart — avoids pulling a chart lib for two curves.
function LineChart({ points, valueKey, height = 160, color = "#60a5fa", zeroBase = false }) {
  if (!points || points.length < 2) {
    return <div className="py-8 text-center text-xs text-muted-foreground">Not enough closed trades to draw a curve.</div>;
  }
  const vals = points.map((p) => p[valueKey]);
  let min = Math.min(...vals);
  let max = Math.max(...vals);
  if (zeroBase) max = Math.max(max, 0);
  if (min === max) { min -= 1; max += 1; }
  const W = 1000;
  const H = height;
  const x = (i) => (i / (points.length - 1)) * W;
  const y = (v) => H - ((v - min) / (max - min)) * H;
  const d = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(2)},${y(p[valueKey]).toFixed(2)}`).join(" ");
  const area = `${d} L${W},${H} L0,${H} Z`;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-40 w-full">
        <path d={area} fill={color} opacity="0.12" />
        <path d={d} fill="none" stroke={color} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex justify-between text-[10px] text-muted-foreground">
        <span>{num(min)}</span>
        <span>{points.length} points</span>
        <span>{num(max)}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
export default function ReversalBacktestPage() {
  const [cfg, setCfg] = useState({ ...DEFAULT_CONFIG });
  const [timeframes, setTimeframes] = useState([...BACKTEST_TIMEFRAMES]);
  const [allPairs, setAllPairs] = useState([]);
  const [pairs, setPairs] = useState([]);
  // the pattern filter is selective, so a short window yields too few trades
  // to judge anything — default to a sample worth reading
  const [days, setDays] = useState(180);
  const [csv, setCsv] = useState(null); // { name, text }
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [res, setRes] = useState(null);
  const [activeTf, setActiveTf] = useState(null);
  const [chartTrade, setChartTrade] = useState(null);
  const fileRef = useRef(null);

  const set = (k) => (v) => setCfg((c) => ({ ...c, [k]: v }));

  // Instrument list comes from the dashboard's own pair config, so gold
  // (PAXGUSDT.P) and anything else you add there shows up here automatically.
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const r = await fetch("/api/backtest-reversal");
        if (!r.ok) return;
        const j = await r.json();
        if (dead || !j.pairs?.length) return;
        setAllPairs(j.pairs);
        setPairs((cur) => (cur.length ? cur : j.pairs.map((p) => p.name)));
      } catch { /* the selector just stays empty */ }
    })();
    return () => { dead = true; };
  }, []);

  // `activeTf` holds a result id ("PAIR|tf") so the same timeframe on two
  // different instruments stays distinguishable.
  const active = useMemo(() => {
    if (!res?.results?.length) return null;
    return res.results.find((r) => r.id === activeTf) || res.results[0];
  }, [res, activeTf]);

  const toggleTf = (tf) =>
    setTimeframes((list) => (list.includes(tf) ? list.filter((x) => x !== tf) : [...list, tf]));
  const togglePair = (name) =>
    setPairs((list) => (list.includes(name) ? list.filter((x) => x !== name) : [...list, name]));

  async function onFile(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    const text = await f.text();
    setCsv({ name: f.name, text });
    setError("");
  }

  async function run() {
    if (!timeframes.length) { setError("Pick at least one timeframe."); return; }
    setRunning(true);
    setError("");
    try {
      // the strategy is fixed; capital and risk are the only user inputs
      const body = {
        config: { initialCapital: Number(cfg.initialCapital), riskPercent: Number(cfg.riskPercent) },
        timeframes, days: Number(days) || 30, pairs,
      };
      if (csv) { body.csv = csv.text; body.symbol = csv.name; }
      const r = await fetch("/api/backtest-reversal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!r.ok) {
        setError(j.error || `Request failed (${r.status})`);
        setRes(j.validation ? { ...j, results: [], comparison: [] } : null);
        return;
      }
      setRes(j);
      setActiveTf(j.results[0]?.id || null);
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setRunning(false);
    }
  }

  function exportCsv() {
    if (!active) return;
    const cols = [
      "direction", "entryDate", "entryTime", "entryPrice", "entryFill", "stopPrice",
      "exitDate", "exitTime", "exitPrice", "exitFill", "exitReason",
      "qty", "riskCash", "grossPnl", "fees", "netPnl", "r", "barsHeld", "holdMinutes",
      "pullbackCount", "resumeCount",
    ];
    const lines = [["pair", "timeframe", "session", "month", "week", "weekday", ...cols].join(",")];
    for (const t of active.trades) {
      lines.push([
        active.pair, active.timeframe, t.session, t.monthKey, t.weekKey, t.dowLabel,
        ...cols.map((c) => t[c] ?? ""),
      ].join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `reversal-trades-${active.pair}-${active.timeframe}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const v = res?.validation;
  const st = active?.stats;

  return (
    <main className="mx-auto max-w-[1600px] space-y-4 p-4">
      {/* ---- header ------------------------------------------------------ */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" asChild>
          <a href="/"><ArrowLeft /> Dashboard</a>
        </Button>
        <h1 className="flex items-center gap-2 text-lg font-bold">
          <BarChart3 className="h-5 w-5" />
          Candle-Reversal / First-Opposite-Candle Backtester
        </h1>
        {res && (
          <Badge variant={res.source === "csv" ? "secondary" : "outline"} className="font-mono text-[10px]">
            {res.source === "csv" ? "CSV" : "LIVE"} · {(res.pairs || []).join(", ")}
          </Badge>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        Price moves one way, one reversal candle prints at the extreme and you enter at its close —
        only when the stop is small. Then hold through temporary pullbacks and exit on the first
        opposite-colour candle <em>after</em> continuation resumes. The rules are fixed — pick the
        instruments, timeframes and your risk, and run.
        See <code className="font-mono">REVERSAL_STRATEGY_README.md</code> for the exact definitions and
        the measured performance.
      </p>

      {/* ---- data source ------------------------------------------------- */}
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">1 · Data</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">
              Instruments {csv && <span className="normal-case text-amber-500">(ignored — CSV loaded)</span>}
            </Label>
            <div className="flex flex-wrap gap-1">
              {allPairs.map((p) => (
                <button
                  key={p.name}
                  onClick={() => togglePair(p.name)}
                  title={`${p.symbol} · ${p.market || "market"}`}
                  className={cn(
                    "h-8 rounded-md border px-2 font-mono text-xs",
                    pairs.includes(p.name)
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border bg-card text-muted-foreground"
                  )}
                >
                  {p.market === "gold" && "🥇 "}{p.name}
                </button>
              ))}
              {!allPairs.length && <span className="text-xs text-muted-foreground">loading…</span>}
            </div>
          </div>
          <Num label="Days of history" value={days} onChange={setDays} min={1} w="w-24" />
          <div className="flex flex-col gap-1">
            <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">Timeframes</Label>
            <div className="flex flex-wrap gap-1">
              {BACKTEST_TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  onClick={() => toggleTf(tf)}
                  className={cn(
                    "h-8 rounded-md border px-2 font-mono text-xs",
                    timeframes.includes(tf)
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border bg-card text-muted-foreground"
                  )}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">Or upload OHLCV CSV</Label>
            <div className="flex items-center gap-2">
              <input ref={fileRef} type="file" accept=".csv,.txt,text/csv" onChange={onFile} className="hidden" />
              <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                <FileUp /> {csv ? csv.name : "Choose CSV"}
              </Button>
              {csv && <Button variant="ghost" size="sm" onClick={() => { setCsv(null); if (fileRef.current) fileRef.current.value = ""; }}>clear</Button>}
            </div>
          </div>
          <Button size="sm" onClick={run} disabled={running}>
            {running ? <RefreshCw className="animate-spin" /> : <Play />}
            {running ? "Running…" : "Run backtest"}
          </Button>
        </CardContent>
      </Card>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* ---- CSV validation report --------------------------------------- */}
      {v && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">CSV validation</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              <Stat label="Lines" value={v.totalLines} />
              <Stat label="Valid candles" value={v.parsed} />
              <Stat label="Dropped" value={v.dropped} tone={v.dropped ? "text-amber-500" : ""} />
              <Stat label="Duplicates" value={v.duplicateTimestamps} tone={v.duplicateTimestamps ? "text-amber-500" : ""} />
              <Stat label="Bad OHLC" value={v.badOhlc} tone={v.badOhlc ? "text-amber-500" : ""} />
              <Stat label="Bad timestamps" value={v.badTimestamp} tone={v.badTimestamp ? "text-amber-500" : ""} />
              <Stat label="Missing candles" value={v.missingCandles} tone={v.missingCandles ? "text-amber-500" : ""} />
            </div>
            <div className="text-muted-foreground">
              Detected bar spacing:{" "}
              <span className="font-mono">{v.detectedStepMs ? `${Math.round(v.detectedStepMs / 60000)}m` : "unknown"}</span>
              {" · "}range <span className="font-mono">{when(v.firstTs)} → {when(v.lastTs)}</span>
            </div>
            {v.skippedTimeframes?.length > 0 && (
              <div className="text-amber-500">
                Skipped {v.skippedTimeframes.join(", ")} — below the file&apos;s own bar spacing (a CSV can only be
                aggregated up, never down).
              </div>
            )}
            {v.warnings?.map((w, i) => <div key={i} className="text-amber-500">⚠ {w}</div>)}
          </CardContent>
        </Card>
      )}

      {/* ---- risk (the only thing left to set) --------------------------- */}
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">2 · Risk</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap items-end gap-4">
          <Num label="Capital" value={cfg.initialCapital} onChange={set("initialCapital")} step={100} min={1} w="w-36"
            hint="Starting account size the equity curve compounds from" />
          <Num label="Risk % per trade" value={cfg.riskPercent} onChange={set("riskPercent")} step={0.1} min={0} w="w-28"
            hint="Percent of current equity risked between entry and stop on each trade" />
          <div className="text-[11px] leading-relaxed text-muted-foreground">
            The strategy itself is fixed — the reversal candle at the swing, entry at its close, a stop
            below the reversal swing capped at {cfg.maxRiskPercent}% of price, and the
            first-opposite-candle exit are all built in.
            Costs are applied at {cfg.feePercentPerSide}% fee per side, {cfg.spreadPercent}% spread
            and {cfg.slippagePercent}% slippage.
          </div>
        </CardContent>
      </Card>

      {running && <div className="flex justify-center py-8"><Spinner /></div>}

      {/* ---- cross-timeframe comparison ---------------------------------- */}
      {res?.comparison?.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">
              3 · Results by instrument &amp; timeframe
              <span className="ml-2 font-normal text-muted-foreground">
                computed from {res.source === "csv" ? "your uploaded candles" : "live exchange candles"} · run at {when(res.ranAt)}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
                <tr className="border-b border-border">
                  {["Pair", "TF", "Bars", "Trades", "Win %", "Net P&L", "Net %", "PF", "Expectancy (R)", "Max DD", "Max DD %", "Avg bars", "Avg hold", "Fees"].map((h) => (
                    <th key={h} className="px-2 py-1.5 text-right first:text-left">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums">
                {res.comparison.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => setActiveTf(r.id)}
                    className={cn(
                      "cursor-pointer border-b border-border/50 hover:bg-muted/40",
                      activeTf === r.id && "bg-primary/10"
                    )}
                  >
                    <td className="px-2 py-1.5">{r.market === "gold" && "🥇 "}{r.pair}</td>
                    <td className="px-2 py-1.5 font-bold">{r.timeframe}</td>
                    <td className="px-2 py-1.5 text-right">{r.bars}</td>
                    <td className="px-2 py-1.5 text-right">{r.totalTrades}</td>
                    <td className="px-2 py-1.5 text-right">{pct(r.winRate)}</td>
                    <td className={cn("px-2 py-1.5 text-right font-bold", r.netProfit > 0 ? "text-emerald-500" : r.netProfit < 0 ? "text-red-500" : "")}>
                      {money(r.netProfit)}
                    </td>
                    <td className="px-2 py-1.5 text-right">{pct(r.netProfitPct)}</td>
                    <td className="px-2 py-1.5 text-right">{r.profitFactor == null ? "∞" : num(r.profitFactor)}</td>
                    <td className="px-2 py-1.5 text-right">{num(r.expectancy, 3)}</td>
                    <td className="px-2 py-1.5 text-right">{money(r.maxDrawdown)}</td>
                    <td className="px-2 py-1.5 text-right">{pct(r.maxDrawdownPct)}</td>
                    <td className="px-2 py-1.5 text-right">{num(r.avgBarsHeld, 1)}</td>
                    <td className="px-2 py-1.5 text-right">{r.avgHoldMinutes ? `${num(r.avgHoldMinutes, 0)}m` : "—"}</td>
                    <td className="px-2 py-1.5 text-right text-muted-foreground">{money(r.totalFees)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {res.errors?.length > 0 && (
              <div className="mt-2 space-y-1 text-[11px] text-amber-500">
                {res.errors.map((e, i) => <div key={i}>⚠ {e.pair ? `${e.pair} ` : ""}{e.timeframe}: {e.error}</div>)}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* ---- single-timeframe detail ------------------------------------- */}
      {st && (
        <>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">
                4 · {active.pair} · {active.timeframe} detail
                <span className="ml-2 font-normal text-muted-foreground">{active.bars} candles</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                <Stat label="Total trades" value={st.totalTrades} />
                <Stat label="Win rate" value={pct(st.winRate)} />
                <Stat label="Net profit (after fees)" value={money(st.netProfit)}
                  tone={st.netProfit > 0 ? "text-emerald-500" : st.netProfit < 0 ? "text-red-500" : ""} />
                <Stat label="Profit factor" value={st.profitFactor == null ? "∞" : num(st.profitFactor)} />
                <Stat label="Expectancy" value={`${num(st.expectancy, 3)} R`} />
                <Stat label="Max drawdown" value={`${money(st.maxDrawdown)} (${pct(st.maxDrawdownPct)})`} tone="text-red-400" />
                <Stat label="Avg win" value={money(st.avgWin)} tone="text-emerald-500" />
                <Stat label="Avg loss" value={money(st.avgLoss)} tone="text-red-500" />
                <Stat label="Avg hold" value={`${num(st.avgBarsHeld, 1)} bars / ${num(st.avgHoldMinutes, 0)}m`} />
                <Stat label="Gross profit / loss" value={`${money(st.grossProfit)} / ${money(st.grossLoss)}`} />
                <Stat label="Total fees" value={money(st.totalFees)} tone="text-muted-foreground" />
                <Stat label="Max consec W / L" value={`${st.maxConsecWins} / ${st.maxConsecLosses}`} />
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div>
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Equity curve</div>
                  <LineChart points={st.equityCurve} valueKey="equity" color="#60a5fa" />
                </div>
                <div>
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Drawdown</div>
                  <LineChart points={st.drawdownCurve} valueKey="drawdown" color="#f87171" zeroBase />
                </div>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <BreakTable title="By direction" firstCol="Direction" rows={st.byDirection} />
                <BreakTable
                  title="By exit reason"
                  firstCol="Reason"
                  rows={st.byExitReason}
                  note="How often the first-opposite-candle rule actually closed the trade, versus the stop or a structure break."
                />
                <BreakTable
                  title="By session"
                  firstCol="Session"
                  rows={st.bySession}
                  note="IST windows: Sydney 02:30–05:30 · Tokyo 05:30–12:30 · London 12:30–17:30 · New York 17:30–02:30. Bucketed by entry time."
                />
                <BreakTable title="By weekday" firstCol="Day" rows={st.byDayOfWeek} note="Entry weekday, IST." />
                <BreakTable title="By month" firstCol="Month" rows={st.byMonth} />
                <BreakTable title="By week" firstCol="Week commencing (Mon, IST)" rows={st.byWeek} />
              </div>

            </CardContent>
          </Card>

          {/* ---- trade history ------------------------------------------- */}
          <Card>
            <CardHeader className="flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm">5 · Trade history ({active.trades.length})</CardTitle>
              <Button variant="outline" size="sm" onClick={exportCsv}><Download /> Export CSV</Button>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {active.rowsOmitted && (
                <div className="mb-2 text-[11px] text-muted-foreground">
                  Charts are attached to the {active.chartedTrades} most recent trades on this timeframe —
                  older rows show “—” in the chart column because the candle budget for one response ran out.
                </div>
              )}
              <table className="w-full text-xs">
                <thead className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  <tr className="border-b border-border">
                    {["Dir", "Entry time", "Session", "Entry", "Stop", "Exit time", "Exit", "Reason", "Qty", "Fees", "Net P&L", "R", "Bars", "PB", "Chart"].map((h) => (
                      <th key={h} className="px-2 py-1.5 text-right first:text-left">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="font-mono tabular-nums">
                  {active.trades.map((t, i) => (
                    <tr key={i} className="border-b border-border/50 hover:bg-muted/40">
                      <td className={cn("px-2 py-1.5 font-bold", t.direction === "long" ? "text-emerald-500" : "text-red-500")}>
                        {t.direction === "long" ? "LONG" : "SHORT"}
                      </td>
                      <td className="px-2 py-1.5 text-right">{t.entryDate} {t.entryTime}</td>
                      <td className="px-2 py-1.5 text-right text-muted-foreground">{t.session}</td>
                      <td className="px-2 py-1.5 text-right">{num(t.entryFill, 4)}</td>
                      <td className="px-2 py-1.5 text-right text-red-400">{num(t.stopPrice, 4)}</td>
                      <td className="px-2 py-1.5 text-right">{t.exitDate} {t.exitTime}</td>
                      <td className="px-2 py-1.5 text-right">{num(t.exitFill, 4)}</td>
                      <td className="px-2 py-1.5 text-right">
                        <Badge variant={t.exitReason === "firstOpposite" ? "default" : "secondary"} className="text-[9px]">
                          {t.exitReason}
                        </Badge>
                      </td>
                      <td className="px-2 py-1.5 text-right text-muted-foreground">{num(t.qty, 4)}</td>
                      <td className="px-2 py-1.5 text-right text-muted-foreground">{money(t.fees)}</td>
                      <td className={cn("px-2 py-1.5 text-right font-bold", t.netPnl > 0 ? "text-emerald-500" : "text-red-500")}>{money(t.netPnl)}</td>
                      <td className="px-2 py-1.5 text-right">{num(t.r, 2)}</td>
                      <td className="px-2 py-1.5 text-right">{t.barsHeld ?? "—"}</td>
                      <td className="px-2 py-1.5 text-right" title={`${t.pullbackCount} pullback(s), ${t.resumeCount} resume(s)`}>
                        {t.pullbackCount}/{t.resumeCount}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        {t.chartRows?.length ? (
                          <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" onClick={() => setChartTrade(t)}>
                            view
                          </Button>
                        ) : "—"}
                      </td>
                    </tr>
                  ))}
                  {!active.trades.length && (
                    <tr><td colSpan={15} className="py-6 text-center text-muted-foreground">
                      No trades on {active.timeframe} with these rules. Loosen the leg or bottom-tolerance settings.
                    </td></tr>
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}

      {/* ---- annotated chart dialog -------------------------------------- */}
      <Dialog open={!!chartTrade} onOpenChange={(o) => !o && setChartTrade(null)}>
        <DialogContent className="max-w-5xl">
          <DialogHeader>
            <DialogTitle className="text-sm">
              {chartTrade?.direction === "long" ? "LONG" : "SHORT"} · {active?.pair} {active?.timeframe} ·{" "}
              {chartTrade?.entryDate} {chartTrade?.entryTime} → {chartTrade?.exitReason}
            </DialogTitle>
          </DialogHeader>
          {chartTrade?.chartRows?.length ? (
            <ReversalChart trade={chartTrade} rows={chartTrade.chartRows} />
          ) : null}
        </DialogContent>
      </Dialog>
    </main>
  );
}
