"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, Bell, ChevronLeft, ChevronRight, Crosshair, Layers, Maximize2, Play, RefreshCw, Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/backtest/spinner";
import { cn } from "@/lib/utils";
import { StrategyChart, toChartTrade, fmtPrice, priceDecimals } from "@/components/strategy-chart";

const STRATEGIES = [
  { key: "green-bos", label: "3 Green + 2 BOS" },
  { key: "head-shoulders", label: "Head & Shoulders" },
];

const TIMEFRAMES = ["1h", "4h", "1d", "1w", "1m"];

const WATCHLIST = ["PAXG/USDT", "BTC/USDT", "ETH/USDT"];

function round(n, dp = 2) {
  if (n == null || isNaN(n)) return "—";
  const f = Math.pow(10, dp);
  return Math.round(n * f) / f;
}

function fmtDate(ms) {
  if (!ms) return "—";
  const d = new Date(ms);
  return d.toISOString().slice(0, 10);
}

function StatCard({ label, value, accent = "default" }) {
  const accentClass =
    accent === "bull" ? "text-bull" : accent === "bear" ? "text-bear" : "text-foreground";
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn("mt-1 font-mono text-lg font-bold tnum", accentClass)}>{value}</div>
    </div>
  );
}

function Level({ label, value, tone = "default" }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border py-1.5 last:border-0">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span
        className={cn(
          "font-mono text-xs font-semibold tnum",
          tone === "bear" ? "text-bear" : tone === "bull" ? "text-bull" : "text-foreground"
        )}
      >
        {value}
      </span>
    </div>
  );
}

// One line above the chart with the exact numbers, so the chart itself only
// needs the box and a few pills.
function TradeStrip({ trade, dp }) {
  if (!trade) return null;
  if (!trade.hasEntry) {
    return (
      <div className="rounded-md bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
        No entry yet — pattern levels only.
      </div>
    );
  }
  const long = trade.dir === "long";
  const pc = (to) => (trade.entry ? ((to - trade.entry) / trade.entry) * 100 : null);
  const risk = trade.stop != null ? Math.abs(trade.entry - trade.stop) : null;
  const reward = trade.target != null ? Math.abs(trade.target - trade.entry) : null;
  const sgn = (v) => (v == null || isNaN(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md bg-muted/40 px-3 py-2 font-mono text-[11px] tnum">
      <span
        className={cn(
          "rounded px-1.5 py-0.5 text-[10px] font-bold uppercase",
          long ? "bg-bull/20 text-bull" : "bg-bear/20 text-bear"
        )}
      >
        {long ? "Long" : "Short"}
      </span>
      <span>Entry <b>{fmtPrice(trade.entry, dp)}</b></span>
      <span className="text-bear">SL <b>{fmtPrice(trade.stop, dp)}</b> ({sgn(pc(trade.stop))})</span>
      <span className="text-bull">TP <b>{fmtPrice(trade.target, dp)}</b> ({sgn(pc(trade.target))})</span>
      <span>RR <b>1 : {risk && reward != null ? (reward / risk).toFixed(2) : "—"}</b></span>
      {trade.closed ? (
        <span className={trade.pnl > 0 ? "text-bull" : trade.pnl < 0 ? "text-bear" : ""}>
          Exit <b>{fmtPrice(trade.exitPrice, dp)}</b> · {sgn(trade.pnl)}
          {trade.outcome ? <span className="text-muted-foreground"> · {trade.outcome}</span> : null}
        </span>
      ) : trade.ended ? (
        <span className="text-muted-foreground">{trade.outcome || "Closed"}</span>
      ) : (
        <span className="text-primary">Open</span>
      )}
    </div>
  );
}

export default function StrategiesPage() {
  const [strategy, setStrategy] = useState("green-bos");
  const [symbol, setSymbol] = useState("BTC/USDT");
  const [timeframe, setTimeframe] = useState("1d");
  const [backtest, setBacktest] = useState(true);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [stages, setStages] = useState("");
  const [sector, setSector] = useState("");
  const [scanHits, setScanHits] = useState([]);
  const [scanInfo, setScanInfo] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState("");

  const [wlRows, setWlRows] = useState([]);
  const [wlLoading, setWlLoading] = useState(false);
  const [wlError, setWlError] = useState("");
  const [alertInfo, setAlertInfo] = useState(null);
  const [alertError, setAlertError] = useState("");
  const [alertChecking, setAlertChecking] = useState(false);

  // chart: "setup" = the current setup, a number = index into backtest trades
  const [sel, setSel] = useState("setup");
  const [showPattern, setShowPattern] = useState(true);
  const [fitKey, setFitKey] = useState(0);
  const chartCardRef = useRef(null);

  async function run(boad) {
    setLoading(true);
    setError("");
    setData(null);
    try {
      const bt = boad === undefined ? backtest : boad;
      const qs = new URLSearchParams({
        symbol,
        timeframe,
        backtest: String(bt),
        chart: "true",
      });
      const res = await fetch(`/api/${strategy}?${qs.toString()}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      showData(json);
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  }

  // Pick what the chart opens on: the live setup if it has anything to show,
  // otherwise the newest backtest trade.
  function showData(json) {
    setData(json);
    const t = json?.backtest?.trades || [];
    const s = json?.setup;
    setSel(s && s.found ? "setup" : t.length ? t.length - 1 : "setup");
  }

  useEffect(() => {
    run(backtest);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strategy]);

  async function scanNext() {
    setScanning(true);
    setScanError("");
    try {
      const offset = scanInfo ? scanInfo.nextOffset : 0;
      const qs = new URLSearchParams({
        strategy,
        timeframe,
        offset: String(offset || 0),
        limit: "10",
        backtest: "true",
      });
      if (stages.trim()) qs.set("stages", stages.trim().toUpperCase());
      if (sector.trim()) qs.set("sector", sector.trim());
      const res = await fetch(`/api/strategy-scan?${qs.toString()}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      const fresh = offset ? scanHits : [];
      setScanHits([...fresh, ...json.hits]);
      setScanInfo({
        scanned: (offset || 0) + json.scanned,
        total: json.total,
        errors: (scanInfo && offset ? scanInfo.errors : 0) + json.errors,
        nextOffset: json.nextOffset,
      });
    } catch (e) {
      setScanError(String(e.message || e));
    } finally {
      setScanning(false);
    }
  }

  function resetScan() {
    setScanHits([]);
    setScanInfo(null);
    setScanError("");
  }

  async function runWatchlist() {
    setWlLoading(true);
    setWlError("");
    setWlRows([]);
    const rows = [];
    try {
      for (const coin of WATCHLIST) {
        for (const s of STRATEGIES) {
          const qs = new URLSearchParams({ symbol: coin, timeframe, backtest: "true" });
          const res = await fetch(`/api/${s.key}?${qs.toString()}`);
          const json = await res.json().catch(() => ({}));
          if (!res.ok || json.error) {
            rows.push({ coin, strategy: s.label, error: json.error || `HTTP ${res.status}` });
            continue;
          }
          rows.push({ coin, strategy: s.label, stats: json.backtest?.stats, stage: json.setup?.stage });
        }
      }
      setWlRows(rows);
    } catch (e) {
      setWlError(String(e.message || e));
    } finally {
      setWlLoading(false);
    }
  }

  async function checkAlerts() {
    setAlertChecking(true);
    setAlertError("");
    setAlertInfo(null);
    try {
      const res = await fetch("/api/strategy-alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ strategy: "all", timeframe }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
      setAlertInfo(json);
    } catch (e) {
      setAlertError(String(e.message || e));
    } finally {
      setAlertChecking(false);
    }
  }

  function openHit(hit) {
    setSymbol(hit.symbol);
    setData(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
    fetch(`/api/${strategy}?symbol=${encodeURIComponent(hit.symbol)}&timeframe=${timeframe}&backtest=true&chart=true`)
      .then((r) => r.json())
      .then((json) => (json.error ? setError(json.error) : showData(json)))
      .catch((e) => setError(String(e.message || e)));
  }

  const setup = data?.setup;
  const stats = data?.backtest?.stats;
  const trades = data?.backtest?.trades || [];
  const isGreen = strategy === "green-bos";
  const chartStrategy = data?.strategy || strategy;
  const ohlc = data?.ohlc;

  const chartTrade = useMemo(() => {
    if (!data || !ohlc) return null;
    const list = data.backtest?.trades || [];
    let src = sel === "setup" ? data.setup : list[sel];
    // A closed setup has no exit fields of its own; its backtest trade does.
    if (sel === "setup" && src?.entryIndex != null) {
      const same = list.find((t) => t.entryIndex === src.entryIndex);
      if (same) src = { ...src, ...same };
    }
    return toChartTrade(chartStrategy, src, ohlc.length - 1);
  }, [data, ohlc, sel, chartStrategy]);

  function pickTrade(i) {
    setSel(i);
    chartCardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <main className="mx-auto max-w-[1200px] px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex items-center gap-3">
          <span className="flex size-8 items-center justify-center rounded-lg border border-border bg-card">
            <Crosshair className="size-4" />
          </span>
          <div>
            <h1 className="text-lg font-bold tracking-tight">Strategy Check</h1>
            <p className="text-xs text-muted-foreground">
              Long-side reversal setups, levels and backtest
            </p>
          </div>
        </div>
        <Button variant="outline" size="sm" asChild>
          <a href="/">
            <ArrowLeft />
            Dashboard
          </a>
        </Button>
      </header>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {STRATEGIES.map((s) => (
          <Button
            key={s.key}
            size="sm"
            variant={strategy === s.key ? "default" : "outline"}
            onClick={() => {
              setStrategy(s.key);
              resetScan();
            }}
          >
            <Layers />
            {s.label}
          </Button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">Symbol</Label>
          <Input
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            placeholder="BTC/USDT"
            className="h-8 w-40 font-mono text-xs"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">Timeframe</Label>
          <select
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value)}
            className="h-8 rounded-md border border-border bg-card px-2 font-mono text-xs"
          >
            {TIMEFRAMES.map((tf) => (
              <option key={tf} value={tf}>{tf}</option>
            ))}
          </select>
        </div>
        <label className="flex h-8 cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 text-xs">
          <input
            type="checkbox"
            checked={backtest}
            onChange={(e) => setBacktest(e.target.checked)}
            className="size-3.5"
          />
          Backtest
        </label>
        <Button size="sm" onClick={() => run(backtest)} disabled={loading}>
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          {loading ? "Running…" : "Run"}
        </Button>
      </div>

      {error && (
        <Alert className="mt-4 border-bear/40 bg-bear/10">
          <AlertDescription className="text-sm text-bear">{error}</AlertDescription>
        </Alert>
      )}

      {data && ohlc && (
        <Card ref={chartCardRef} className="mt-4 scroll-mt-4">
          <CardHeader className="pb-2">
            <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-mono">
                {data.symbol} · {data.timeframe}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant={sel === "setup" ? "default" : "outline"}
                  className="h-7 px-2 text-xs"
                  onClick={() => setSel("setup")}
                >
                  Current setup
                </Button>
                {trades.length > 0 && (
                  <div className="flex items-center rounded-md border border-border">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-1.5"
                      disabled={sel === 0}
                      onClick={() => setSel(sel === "setup" ? trades.length - 1 : Math.max(0, sel - 1))}
                    >
                      <ChevronLeft className="size-3.5" />
                    </Button>
                    <span className="min-w-[72px] text-center font-mono text-[11px] text-muted-foreground">
                      {sel === "setup"
                        ? `${trades.length} trade${trades.length === 1 ? "" : "s"}`
                        : `Trade ${sel + 1}/${trades.length}`}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-1.5"
                      disabled={sel === "setup" || sel >= trades.length - 1}
                      onClick={() => setSel(sel === "setup" ? trades.length - 1 : sel + 1)}
                    >
                      <ChevronRight className="size-3.5" />
                    </Button>
                  </div>
                )}
                <Button
                  size="sm"
                  variant={showPattern ? "secondary" : "outline"}
                  className="h-7 px-2 text-xs"
                  onClick={() => setShowPattern((v) => !v)}
                >
                  Pattern
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2"
                  title="Zoom to trade"
                  onClick={() => setFitKey((k) => k + 1)}
                >
                  <Maximize2 className="size-3.5" />
                </Button>
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 pt-0">
            <TradeStrip trade={chartTrade} dp={priceDecimals(ohlc[ohlc.length - 1][4])} />
            <StrategyChart ohlc={ohlc} trade={chartTrade} showPattern={showPattern} fitKey={fitKey} />
          </CardContent>
        </Card>
      )}

      <Card className="mt-4">
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>Watchlist backtest · PAXG, BTC, ETH</span>
            <Button size="sm" variant="outline" onClick={runWatchlist} disabled={wlLoading}>
              <RefreshCw className={cn("size-3.5", wlLoading && "animate-spin")} />
              {wlLoading ? "Running…" : "Backtest 3 coins"}
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {wlError && <p className="px-4 py-3 text-xs text-bear">{wlError}</p>}
          {wlRows.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-border text-left text-[10px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2">Symbol</th>
                    <th className="px-4 py-2">Strategy</th>
                    <th className="px-4 py-2">Stage</th>
                    <th className="px-4 py-2">Trades</th>
                    <th className="px-4 py-2">Win rate</th>
                    <th className="px-4 py-2">Total P&L</th>
                    <th className="px-4 py-2">Profit factor</th>
                    <th className="px-4 py-2">Max DD</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {wlRows.map((r, i) => (
                    <tr key={i}>
                      <td className="px-4 py-2 font-mono font-semibold">{r.coin}</td>
                      <td className="px-4 py-2">{r.strategy}</td>
                      <td className="px-4 py-2">{r.error ? <span className="text-bear">{r.error}</span> : r.stage}</td>
                      <td className="px-4 py-2 font-mono">{r.stats ? r.stats.trades : "—"}</td>
                      <td className="px-4 py-2 font-mono">{r.stats ? `${round(r.stats.winRate)}%` : "—"}</td>
                      <td className={cn("px-4 py-2 font-mono font-semibold", r.stats && r.stats.totalPnlPercent > 0 ? "text-bull" : r.stats && r.stats.totalPnlPercent < 0 ? "text-bear" : "")}>
                        {r.stats ? `${r.stats.totalPnlPercent > 0 ? "+" : ""}${round(r.stats.totalPnlPercent)}%` : "—"}
                      </td>
                      <td className="px-4 py-2 font-mono">{r.stats ? (r.stats.profitFactor == null ? "∞" : round(r.stats.profitFactor)) : "—"}</td>
                      <td className="px-4 py-2 font-mono text-bear">{r.stats ? `${round(r.stats.maxDrawdown)}%` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="px-4 py-6 text-center text-xs text-muted-foreground">
              Runs both strategies on the 3 watched coins only.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="flex items-center gap-2">
              <Bell className="size-4" />
              Entry alerts · PAXG, BTC, ETH
            </span>
            <Button size="sm" variant="outline" onClick={checkAlerts} disabled={alertChecking}>
              <Bell className={cn("size-3.5", alertChecking && "animate-pulse")} />
              {alertChecking ? "Checking…" : "Check entries & notify"}
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <p className="text-xs text-muted-foreground">
            Sends one alert for each new entry on these 3 coins. Telegram and email come from the dashboard settings. You must be logged in.
          </p>
          {alertInfo && (
            <p className="mt-2 text-xs">
              Checked {alertInfo.scanned} symbol-tests · {alertInfo.entries.length} new entries · email {""}
              {alertInfo.channels.email ? "on" : "off"} · Telegram {""}
              {alertInfo.channels.telegram ? "on" : "off"}
            </p>
          )}
          {alertError && <p className="mt-2 text-xs text-bear">{alertError}</p>}
        </CardContent>
      </Card>

      {loading && !data && (
        <div className="mt-16 flex flex-col items-center justify-center gap-3 text-muted-foreground">
          <Spinner />
          <p className="text-sm">Running {isGreen ? "3 Green + 2 BOS" : "Head & Shoulders"}…</p>
        </div>
      )}

      {data && setup && (
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>Current Setup · {data.symbol}</span>
                <Badge
                  variant="outline"
                  className={cn(
                    setup.stage === "ENTRY" || setup.stage === "BREAKDOWN" || setup.stage === "TP1_HIT"
                      ? "border-bull/40 text-bull"
                      : setup.stage === "CLOSED" || setup.stage === "TARGET_HIT"
                      ? "border-bull/40 text-bull"
                      : setup.stage === "INVALIDATED"
                      ? "border-bear/40 text-bear"
                      : "text-muted-foreground"
                  )}
                >
                  {setup.stage} · {setup.stageLabel || "—"}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              <p className="text-xs text-muted-foreground">{setup.message}</p>
              <div className="mt-3 grid grid-cols-2 gap-x-4">
                <Level label="Last close" value={round(setup.lastClose)} />
                <Level label="Confidence" value={setup.confidence != null ? `${setup.confidence}` : "—"} />
                {isGreen ? (
                  <>
                    <Level label="Green 1 price" value={round(setup.green1Price)} />
                    <Level label="BOS 1 level" value={round(setup.bos1Level)} tone="bear" />
                    <Level label="Green 2 price" value={round(setup.green2Price)} />
                    <Level label="BOS 2 level" value={round(setup.bos2Level)} tone="bear" />
                    <Level label="Entry" value={round(setup.entryPrice)} />
                    <Level label="Stop loss" value={round(setup.stopLoss)} tone="bear" />
                    <Level label="TP1" value={round(setup.tp1Price)} tone="bull" />
                    <Level label="TP2" value={round(setup.tp2Price ?? setup.chart?.tp2Level)} tone="bull" />
                    <Level label="Risk" value={setup.riskPercent != null ? `${round(setup.riskPercent)}%` : "—"} />
                    <Level label="Target / R" value={`${round(setup.potentialTarget)} / ${round(setup.rFactor)}R`} />
                    <Level label="Outcome" value={setup.outcome || "—"} />
                    <Level label="Bars since green 1" value={setup.barsSinceGreen1 ?? "—"} />
                  </>
                ) : (
                  <>
                    <Level label="Left shoulder" value={round(setup.leftShoulderPrice)} />
                    <Level label="Head" value={round(setup.headPrice)} />
                    <Level label="Right shoulder" value={round(setup.rightShoulderPrice)} />
                    <Level label="Neckline" value={round(setup.neckline)} tone="bear" />
                    <Level label="Entry" value={round(setup.entryPrice)} />
                    <Level label="Stop loss" value={round(setup.stopLoss)} tone="bear" />
                    <Level label="Target" value={round(setup.target)} tone="bull" />
                    <Level label="Risk" value={setup.riskPercent != null ? `${round(setup.riskPercent)}%` : "—"} />
                    <Level label="R factor" value={setup.rFactor != null ? `${round(setup.rFactor)}R` : "—"} />
                    <Level label="Outcome" value={setup.outcome || "—"} />
                  </>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Backtest · {data.candles} bars · {data.timeframe}</CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              {stats && backtest ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <StatCard label="Trades" value={stats.trades} />
                  <StatCard label="Win rate" value={`${round(stats.winRate)}%`} accent={stats.winRate >= 50 ? "bull" : "bear"} />
                  <StatCard
                    label="Total P&L"
                    value={`${stats.totalPnlPercent > 0 ? "+" : ""}${round(stats.totalPnlPercent)}%`}
                    accent={stats.totalPnlPercent >= 0 ? "bull" : "bear"}
                  />
                  <StatCard label="Avg win" value={`+${round(stats.avgWin)}%`} accent="bull" />
                  <StatCard label="Avg loss" value={`-${round(stats.avgLoss)}%`} accent="bear" />
                  <StatCard label="Profit factor" value={stats.profitFactor == null ? "∞" : round(stats.profitFactor)} />
                  <StatCard label="Max drawdown" value={`${round(stats.maxDrawdown)}%`} accent="bear" />
                  <StatCard label="Wins / Losses" value={`${stats.wins} / ${stats.losses}`} />
                </div>
              ) : (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  Backtest is off. Tick it and press Run.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {backtest && trades.length > 0 && (
        <Card className="mt-4">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between text-sm">
              <span>Trades ({trades.length})</span>
              <span className="text-[11px] font-normal text-muted-foreground">Click a row to see it on the chart</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-border text-left text-[10px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2">Entry</th>
                    <th className="px-4 py-2">Exit</th>
                    <th className="px-4 py-2">Entry price</th>
                    <th className="px-4 py-2">Exit price</th>
                    <th className="px-4 py-2">Outcome</th>
                    <th className="px-4 py-2">P&L</th>
                    <th className="px-4 py-2">Bars</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {[...trades].reverse().map((t, i) => {
                    const idx = trades.length - 1 - i;
                    return (
                    <tr
                      key={idx}
                      onClick={() => pickTrade(idx)}
                      className={cn("cursor-pointer hover:bg-muted/40", sel === idx && "bg-primary/10")}
                      title="Show on chart"
                    >
                      <td className="px-4 py-2 font-mono">{fmtDate(t.entryTime)}</td>
                      <td className="px-4 py-2 font-mono">{fmtDate(t.exitTime)}</td>
                      <td className="px-4 py-2 font-mono">{round(t.entryPrice)}</td>
                      <td className="px-4 py-2 font-mono">{round(t.exitPrice)}</td>
                      <td className="px-4 py-2">{t.outcome}</td>
                      <td
                        className={cn(
                          "px-4 py-2 font-mono font-semibold",
                          t.pnlPercent > 0 ? "text-bull" : t.pnlPercent < 0 ? "text-bear" : ""
                        )}
                      >
                        {t.pnlPercent > 0 ? "+" : ""}{round(t.pnlPercent)}%
                      </td>
                      <td className="px-4 py-2 font-mono">{t.barsHeld}</td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="mt-6">
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="flex items-center gap-2">
              <Search className="size-4" />
              Scan universe
            </span>
            {scanInfo && (
              <span className="text-xs font-normal text-muted-foreground">
                {scanInfo.scanned}/{scanInfo.total} symbols · {scanHits.length} hits · {scanInfo.errors} errors
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">Stages</Label>
              <Input
                value={stages}
                onChange={(e) => setStages(e.target.value)}
                placeholder="e.g. ENTRY,TP1_HIT"
                className="h-8 w-44 font-mono text-xs"
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">Sector</Label>
              <Input
                value={sector}
                onChange={(e) => setSector(e.target.value)}
                placeholder="e.g. DeFi"
                className="h-8 w-32 font-mono text-xs"
              />
            </div>
            <Button size="sm" onClick={scanNext} disabled={scanning || scanInfo?.nextOffset === null && !!scanInfo}>
              <Play className={cn("size-3.5", scanning && "animate-pulse")} />
              {scanning ? "Scanning…" : scanInfo ? "Next page" : "Start scan"}
            </Button>
            <Button size="sm" variant="outline" onClick={resetScan} disabled={scanning}>
              Reset
            </Button>
          </div>

          {scanError && (
            <Alert className="mt-3 border-bear/40 bg-bear/10">
              <AlertDescription className="text-sm text-bear">{scanError}</AlertDescription>
            </Alert>
          )}

          {scanHits.length > 0 ? (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-border text-left text-[10px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Symbol</th>
                    <th className="px-3 py-2">Sector</th>
                    <th className="px-3 py-2">Stage</th>
                    <th className="px-3 py-2">Close</th>
                    <th className="px-3 py-2">Confidence</th>
                    <th className="px-3 py-2">Entry</th>
                    <th className="px-3 py-2">Stop</th>
                    <th className="px-3 py-2">Target</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {scanHits.map((h, i) => (
                    <tr key={`${h.symbol}-${i}`}>
                      <td className="px-3 py-2 font-mono font-semibold">{h.symbol}</td>
                      <td className="px-3 py-2 text-muted-foreground">{h.sector || "—"}</td>
                      <td className="px-3 py-2">
                        <Badge variant="outline" className="text-[10px]">{h.stage}</Badge>
                      </td>
                      <td className="px-3 py-2 font-mono">{round(h.lastClose)}</td>
                      <td className="px-3 py-2 font-mono">{h.confidence ?? "—"}</td>
                      <td className="px-3 py-2 font-mono">{round(h.entryPrice)}</td>
                      <td className="px-3 py-2 font-mono text-bear">{round(h.stopLoss)}</td>
                      <td className="px-3 py-2 font-mono text-bull">
                        {round(h.tp2Price ?? h.tp2Level ?? h.target ?? h.potentialTarget)}
                      </td>
                      <td className="px-3 py-2">
                        <Button size="sm" variant="outline" className="h-6 px-2 text-[10px]" onClick={() => openHit(h)}>
                          Open
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="py-6 text-center text-xs text-muted-foreground">
              No scan results yet. Press Start scan.
            </p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
