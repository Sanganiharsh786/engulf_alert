# Candle-Reversal / First-Opposite-Candle Strategy

Double reversal-candle entry, exit on the **first opposite-colour candle after
continuation resumes**. Multi-timeframe backtester.

* Engine core: [lib/reversalStrategy.js](lib/reversalStrategy.js) — pure, dependency-free state machine
* Backtest / metrics / CSV: [lib/reversalBacktest.js](lib/reversalBacktest.js)
* Tests: `node lib/reversalStrategy.test.mjs`
* API: `POST /api/backtest-reversal`
* UI: `/backtest-reversal`

---

## 0. NOTE ON THE SCREENSHOT

The chart screenshot arrived later in the conversation and the engine was
corrected against it: the "near the bottom" test became leg-relative
(`bottomZonePercentOfLeg`) because a flat percentage of price rejected real
double bottoms whose second low sits slightly above the first.

**The shipped pattern is ONE reversal candle** (`reversalCandlesRequired`,
default `1`): price moves one way, one reversal candle prints at the extreme,
the entry is that candle's close, the trade is held while the move continues
and is closed on the first opposite candle once continuation has resumed.
Short is the exact mirror.

The engine takes any N ≥ 1, and the setting is the only thing that differs
between the three rule sets, so they are directly comparable:

| `reversalCandlesRequired` | pattern |
|---|---|
| `1` (default) | down → green → **ENTRY** |
| `2` | down → green → down → green → **ENTRY** |
| `3` | down → green → down → green → down → green → **ENTRY** |

§8 has the measured comparison. All three are tested.

Every subjective decision is a config key, not a hardcoded constant.

### How the described chart is interpreted (LONG)

```
            ┌─ 5. strong up move ──────────── 9. first RED after resume = EXIT
            │                            ▲   ▼
  1. down   │                         ███ │  ▒▒▒
     leg    │                      ███    │
   ▒▒▒      │                  ▒▒▒  ← 8. temporary pullback (1–2 red candles,
      ▒▒▒   │               ███         NOT an exit)
         ███ ← 2. GREEN candle at the bottom (R1) → ENTRY at its close
              ───── stop below the pattern low

   with reversalCandlesRequired > 1 the attempt repeats before the entry:
         ███ ← R1
            ▒▒▒ ← price dips again (new low)
              ███ ← R2 near the bottom        (N = 2 → ENTRY here)
                 ▒▒▒ ← dips again
                   ███ ← R3 near the bottom   (N = 3 → ENTRY here)
```

The five things that had to be made objective, because a picture cannot define
them:

| Picture says | Engine rule | Config key |
|---|---|---|
| "price is moving downward" | close `legLookback` bars ago is above the current low by ≥ `minLegPercent` % | `legLookback`, `minLegPercent` |
| "at the bottom" (R1) | the candle's low is the lowest in the lookback window, within `bottomTolerancePercent` % | `bottomTolerancePercent` |
| "near the bottom" (R2, R3, …) | the candle's low is inside the bottom `bottomZonePercentOfLeg` % **of the leg's own range**, measured up from the running pattern low. A flat % of price cannot mean the same thing on a 0.5% range and a 5% range, and it made the engine reject real double bottoms whose second low sits a little above the first | `bottomZonePercentOfLeg` |
| "price moves down again" | before each further reversal candle, a candle must print a low strictly below the previous reversal candle's low (or close). One dip is required per gap, so N candles need N−1 dips | `dipReference`, `maxBarsBetweenReversals`, `maxDipPercent` |
| "how many reversal candles" | N attempts, each separated by a dip; entry on the Nth. N = 1 needs no dip at all | `reversalCandlesRequired` (default `1`) |
| "only when the stop is small" | the entry→stop distance must be within `maxRiskPercent` % of the entry price, and optionally within `maxStopPercentOfLeg` % of the leg being reversed | `maxRiskPercent` (default `2`), `maxStopPercentOfLeg` (default off) |
| "a temporary pullback" | see §3.3 — bounded by candle count and by retracement of the run | `maxPullbackCandles`, `maxPullbackRetracePercent` |
| "continuation resumes" | see §3.4 — four selectable objective definitions | `resumeMode`, `minResumePercent` |

SHORT is the exact mirror: every `low`→`high`, `min`→`max`, bullish→bearish.

---

## 1. Candle colour

* bullish: `close > open`
* bearish: `close < open`
* `close === open` (doji): `dojiPolicy` = `NEUTRAL` (default — neither, it
  cannot open a pattern and it cannot trigger an exit), `BULL`, or `BEAR`.

Optionally a candle only "counts" as a reversal candle if it has a real body:
`minBodyPercentOfRange` (body / high-low), default `0` = off.

---

## 2. State machine

States are explicit and exported as `STATES`:

```
SEEKING_REVERSAL
  └─ qualifying down-leg + candle at the bottom + bullish candle
FIRST_REVERSAL_CANDLE                      ← R1 recorded, now awaiting a dip
  └─ a later candle dips below the last reversal candle's low
WAITING_FOR_SECOND_REVERSAL_CANDLE         ← "awaiting the next attempt"
  └─ a bullish candle near the running pattern low
     ├─ fewer than N attempts so far → back to FIRST_REVERSAL_CANDLE
     └─ Nth attempt                  → WAITING_FOR_DIRECTIONAL_CONFIRMATION
WAITING_FOR_DIRECTIONAL_CONFIRMATION
  └─ entry at that candle's close
POSITION_OPEN            ← phase CONTINUATION
  ├─ an opposite candle prints → TEMPORARY_PULLBACK     (step 8, never an exit)
  ├─ resume condition met     → CONTINUATION_RESUMED    (step 9, arms the exit)
  └─ first opposite candle while armed → EXIT_ON_FIRST_OPPOSITE_CANDLE
CLOSED
```

At the shipped default (`reversalCandlesRequired: 1`) the setup is created and
resolved on the same bar: `FIRST_REVERSAL_CANDLE` is entered and the entry gate
runs immediately, so there is no dip and no waiting. A setup that fails a gate
is dropped on that bar rather than carried forward — the next qualifying candle
simply starts a new one.

Above 1, the dip/attempt pair repeats until `reversalCandlesRequired` attempts
have been recorded: the two state names are kept from the original spec, and
with N = 3 the machine cycles `FIRST_REVERSAL_CANDLE` →
`WAITING_FOR_SECOND_REVERSAL_CANDLE` twice before the entry.

One bar can legitimately be both the dip and the next attempt: a candle that
trades below the previous reversal low and still closes bullish satisfies both
tests on the same bar, and the engine accepts it.

A setup resets to `SEEKING_REVERSAL` on timeout (`maxBarsBetweenReversals`,
measured between consecutive reversal candles) or on a too-deep dip
(`maxDipPercent`).

### 2.1 No look-ahead, no repainting

* The machine is a single forward pass. On bar `i` it reads only bars `≤ i`.
* Entry fills at the close of the **last** reversal candle — a price known at
  that bar's close, never a later bar.
* An exit decision is made on bar `i`'s close and filled at `close[i]`
  (`exitFill: "CLOSE"`) or `open[i+1]` (`exitFill: "NEXT_OPEN"`).
* "Continuation resumed" is decided when the resume bar closes. It is never
  back-dated onto an earlier bar.
* Only fully-closed candles are fed to the engine; the forming candle is dropped.
* `tests` include an explicit prefix-invariance check: running the engine on
  `rows.slice(0, k)` produces exactly the same trades as running it on the full
  series, for every `k` — which is what "no look-ahead" means operationally.

---

## 3. Rules in detail

### 3.1 Entry

Always the **close of the last (Nth) reversal candle** — with the default
`reversalCandlesRequired: 1` that is the single green candle at the bottom for
a long, the single red candle at the top for a short. There is no entry-mode or
swing-pivot setting: the signal bar has closed, so the price is known and the
fill needs no further confirmation step.

Two gates reject the entry even when the pattern is valid:

* **entry quality** — §3.1a (close position in the candle's range).
* **stop size** — "only consider it when the stop is small". The entry→stop
  distance must be within `maxRiskPercent` % of the entry price (default `2`),
  and, if `maxStopPercentOfLeg` is set, within that share of the leg being
  reversed. The leg-relative form is off by default because it measured no
  better than the plain percentage — see §8. A rejected setup is dropped, not
  deferred.

### 3.2 Stop loss

* Long: `patternLow × (1 − slBufferPercent/100)`
* Short: `patternHigh × (1 + slBufferPercent/100)`

`patternLow` = the lowest low from the first reversal candle through the last
one ("the confirmed reversal swing low") — with three attempts that spans the
whole double/triple bottom, not just the first pair.

Always-active emergency protections, independent of the candle logic:

* `emergencyStopPercent` — hard % stop from entry (`0` = off).
* `maxHoldBars` — force-close at that bar's close (`0` = off).

Intrabar ordering is conservative: on every bar the stop is checked **before**
the candle-colour logic, so a bar that both stops out and would have signalled
an exit books the stop.

### 3.3 Temporary pullback vs. structure break

Entering a pullback: any opposite-colour candle while in `CONTINUATION`.

It stays a *temporary* pullback — and will not close the trade — until either
of these bounds is exceeded:

* `maxPullbackCandles` (default `3`) opposite-colour candles inside the pullback;
* the pullback retraces more than `maxPullbackRetracePercent` (default `61.8`)
  of the move from entry to the pre-pullback swing extreme.

When a bound is exceeded the move is treated as a structure break, not a
pullback. `exitOnFailedContinuation` (default `true`) closes the trade there;
set it `false` to hold until the stop.

Same-colour candles inside a pullback do not end it — that is deliberate, it is
what lets "one or two red candles with a small green between them" stay a
single pullback.

### 3.4 Continuation resumed (`resumeMode`)

| Mode | Condition (long) |
|---|---|
| `NEW_HIGH` (default) | a bar's high exceeds the pre-pullback swing high |
| `CLOSE_ABOVE_PULLBACK_EXTREME` | a bullish bar closes above the highest high the pullback reached before this bar |
| `CLOSE_ABOVE_PRIOR_BAR` | a bullish bar closes above the previous bar's high |

Additionally the bar must have travelled `minResumePercent` % up from the
pullback low (default `0` = off).

The pre-pullback swing extreme only updates while the phase is `CONTINUATION`,
so it is a fixed reference for the whole pullback.

### 3.5 Exit

* `armAfterCycles` (default `1`) — how many pullback→resume cycles must complete
  before the first-opposite-candle exit is armed. `1` is the requested
  behaviour: a red candle during the *first* leg up is a pullback, not an exit.
  Set `0` to exit on the first opposite candle after entry.
* Once armed, the first opposite-colour candle closes the trade. The resume bar
  itself can never be the exit bar (the exit requires a bar strictly after the
  bar that armed it).
* `exitFill`: `CLOSE` (default) or `NEXT_OPEN`.

Exit reasons recorded per trade: `firstOpposite`, `stop`, `emergencyStop`,
`failedContinuation`, `maxHold`, `endOfData`.

---

### 3.1a Entry quality

Measured on real data, the single largest loss source is trades that stop out
before the pattern develops at all. Two filters test whether the second
reversal candle actually showed strength, using only that candle and R1:

* `minClosePositionPercent` (default `55`) — R2 must close in the top 55% of
  its own high-low range (mirrored for shorts). A bullish candle that closes
  near its low is not a reversal.
* `requireSecondStronger` (default off) — R2 must close beyond R1's close.
* `maxRiskPercent` (default `0` = off) — skip a setup whose stop would sit
  further than X% from entry.

## 4. Execution model

Applied by [lib/reversalBacktest.js](lib/reversalBacktest.js) on top of the raw
engine prices, so the signal logic stays price-pure:

```
long  entry fill = px × (1 + spreadPercent/200 + slippagePercent/100)
long  exit  fill = px × (1 − spreadPercent/200 − slippagePercent/100)
short mirrored
fee per side = |fill| × qty × feePercentPerSide/100
```

Defaults: `feePercentPerSide 0.04`, `spreadPercent 0.02`, `slippagePercent 0.01`.
Stop fills take the slippage too, so a stop-out loses slightly more than 1R —
which is the realistic case.

Sizing (`sizingMode`): `RISK_PERCENT` (default, `riskPercent` of *current*
equity per trade), `FIXED_RISK` (`fixedRiskAmount` cash), `FIXED_QTY`
(`fixedQty`), `FIXED_NOTIONAL` (`fixedNotional`).

---

## 4b. Session filter

`sessionFilter` uses the app-wide IST windows from [lib/sessions.js](lib/sessions.js),
so a filter always means the same thing as the session label in the trades
table: Sydney 02:30–05:30 · Tokyo 05:30–12:30 · London 12:30–17:30 ·
New York 17:30–02:30. Values: `ALL`, the four single sessions, the three
adjacent combos (`LONDON_NY` etc.), or `CUSTOM` with `customSessionStart` /
`customSessionEnd` in IST `HH:MM`. A trade is bucketed and filtered by its
**entry** time.

## 5. Instruments and timeframes

Any instrument configured on the dashboard can be backtested — including gold
(`PAXGUSDT.P`). Select several and the run produces one result per
**instrument × timeframe**, each with its own equity curve and sizing, so one
market's drawdown never distorts another's numbers.

### Timeframes

**`15m 1h 4h 1d`** — exported as `BACKTEST_TIMEFRAMES`, and the only values the
UI offers or the API accepts. Each is backtested independently and compared
side by side.

The engine itself still runs on `TIMEFRAMES` = `1m 5m 10m 15m 1h 4h 1d` (the
tests use the smaller ones, and `10m` is built by aggregating `5m` candles
2:1); aggregation is also used for CSV input at any timeframe. The restriction
is on what the backtester offers, not on what the strategy can compute.

Higher-timeframe trend confirmation (`htfTimeframe`, `htfMode`:
`NONE | CANDLE_COLOR | EMA`) is computed by aggregating the same base series
into HTF buckets and, for bar `i`, using only the last HTF bucket that **closed
at or before** `rows[i].ts`. A partially-formed HTF bar is never read, so the
filter adds no look-ahead.

---

## 6. CSV input

Headers are matched case-insensitively and flexibly:
`time|timestamp|date|datetime`, `open|o`, `high|h`, `low|l`, `close|c`,
`volume|vol|v`. Timestamps may be ms epoch, s epoch, or an ISO date string.

Validation reports (and the run refuses on `errors`):

* unparseable / missing timestamps, out-of-order rows
* duplicate timestamps
* missing candles (gaps that are exact multiples of the timeframe)
* OHLC violations: `high < low`, `high < max(open,close)`, `low > min(open,close)`,
  non-positive or non-finite prices

---

## 7. What the metrics mean

Computed only from closed trades, after fees, in `computeStats`:

`totalTrades · wins · losses · winRate · netProfit · netProfitPct ·
grossProfit · grossLoss · totalFees · profitFactor · expectancy (R) ·
expectancyMoney · avgWin · avgLoss · maxDrawdown · maxDrawdownPct ·
avgBarsHeld · avgHoldMinutes · maxConsecWins · maxConsecLosses`,
plus `equityCurve` and `drawdownCurve`.

### Breakdowns

`byMonth · byWeek · byDayOfWeek · bySession · byDirection · byExitReason ·
byPair` — all produced by the one `breakdown()` helper, so each reports the
same columns (`trades, wins, losses, winRate, netProfit, grossProfit,
grossLoss, fees, profitFactor, expectancy, avgBarsHeld, maxDrawdown`) and each
is covered by the same tests. `maxDrawdown` inside a bucket is measured on that
bucket's own run of trades, so the "Tue" row shows the worst run you would have
had trading Tuesdays only.

Buckets are on the IST clock: months `Jan 2024`, weeks keyed by their Monday,
weekdays Mon-first, sessions as in §4b. A trade falls in the bucket of its
**entry**.

## 8. Measured performance — read this before trusting it

Everything here is a real run of this engine. No number in this section is
illustrative.

**Data.** BTCUSDT.P and PAXGUSDT.P from Binance, measured 2026-12-04, on all
four backtest timeframes. `1h`, `4h` and `1d` cover three years
(2023-12 → 2026-12); `15m` covers 180 days, which is as far back as the public
market-data mirror serves that interval. Costs applied throughout: 0.04% fee
per side, 0.02% spread, 0.01% slippage, 1% of equity risked per trade.

### 8a. The shipped defaults — one reversal candle, 2% stop cap

| pair | tf | bars | trades | win % | expectancy | PF | net % | max DD % |
|---|---|---|---|---|---|---|---|---|
| BTCUSDT.P | 15m | 17 279 | 70 | 18.6 | −0.331 R | 0.28 | −20.8 | 20.9 |
| BTCUSDT.P | 1h | 26 279 | 736 | 35.9 | −0.154 R | 0.63 | −69.0 | 70.8 |
| BTCUSDT.P | 4h | 6 569 | 372 | 34.1 | **−0.045 R** | 0.90 | −18.8 | 46.0 |
| BTCUSDT.P | 1d | 1 094 | 23 | 21.7 | −0.304 R | 0.55 | −6.9 | 8.3 |
| PAXGUSDT.P | 15m | 17 279 | 13 | 38.5 | −0.121 R | 0.73 | −1.6 | 2.8 |
| PAXGUSDT.P | 1h | 26 279 | 96 | 31.3 | −0.202 R | 0.57 | −18.1 | 19.1 |
| PAXGUSDT.P | 4h | 6 569 | 129 | 38.0 | −0.186 R | 0.59 | −21.9 | 22.1 |
| PAXGUSDT.P | 1d | 1 094 | 70 | 18.6 | −0.557 R | 0.17 | −32.5 | 32.5 |

**Total: 1 509 trades, 33.53% win rate, −0.1616 R per trade.** BTC 4h is the
only combination that comes close to breakeven.

### 8b. One, two or three reversal candles

Identical config apart from `reversalCandlesRequired`, stop cap off so only the
candle count changes:

| | trades | win % | expectancy |
|---|---|---|---|
| **1 candle** (shipped) | 1 765 | 34.11 | −0.1609 R |
| 2 candles | 905 | 35.91 | **−0.0892 R** |
| 3 candles | 481 | 31.39 | −0.1827 R |

**Two candles measures best of the three; one candle is the rule asked for and
is what ships.** One candle fires roughly twice as often as two and about
3.7× as often as three, and the extra trades are worse than the ones two
candles already took. Three candles is worse again — it filters out winners
faster than losers.

A chronological 2/3-train, 1/3-held-out split over the same eight series agrees
and shows the one-candle rule is at least *stable*: −0.1699 R in-sample,
−0.1445 R out-of-sample, so it is consistently negative rather than
curve-fitted.

### 8c. Does a small stop help?

"Only consider the setup when the stop is small" was tested both ways — as a
flat percentage of the entry price (`maxRiskPercent`) and as a share of the leg
being reversed (`maxStopPercentOfLeg`) — one candle throughout:

| stop cap | trades | win % | expectancy |
|---|---|---|---|
| off | 1 765 | 34.11 | −0.1609 R |
| ≤ 3% of price | 1 661 | 34.20 | −0.1609 R |
| **≤ 2% of price** (shipped) | 1 509 | 33.53 | −0.1616 R |
| ≤ 1% of price | 947 | 32.00 | −0.1803 R |

**The filter does not improve the strategy.** On the full sample it is neutral
down to 2% and harmful below that; on the train/test split it is marginally
positive at 2% (−0.1620 R worse-half vs −0.1699 R with it off), which is well
inside noise. The leg-relative form was swept at 10/15/20/25/30/40/60% and
never beat leaving it off, so it ships disabled.

2% is kept as the default because it bounds the per-trade stop without
measurably costing anything. Set `maxRiskPercent: 0` to turn it off.

### 8d. Which part of the rule set works

Exit reasons at the shipped defaults:

| exit | trades | win % | avg R |
|---|---|---|---|
| `firstOpposite` | 310 | **76.8%** | **+0.996** |
| `failedContinuation` | 708 | 37.9% | −0.018 |
| `stop` | 491 | 0.0% | −1.099 |

The first-opposite-candle exit is consistently the part that works: when a
trade gets moving it averages about +1 R, and that has held across every rule
set tested. The drag is that only ~21% of entries reach it — 33% stop out and
47% fail to continue. Loosening the entry (one candle instead of two or three)
produces more of the trades that never develop, which is exactly what the
numbers above show.

### 8e. Earlier tuning

The non-pattern defaults were chosen by a train/test sweep over BTC / ETH /
PAXG × 15m / 1h / 4h, 180 days, two-thirds train and one-third held out, ranked
by the *worse* half. **No parameter set tested was profitable on both halves —
0 of 252.** Configurations that looked strong in-sample (+0.5 to +0.76 R,
55–59% win rate) collapsed out-of-sample (−0.21 to −0.35 R).

**Bottom line: on the data tested this strategy is not profitable after
realistic costs under any of the three rule sets, with or without the
small-stop filter. The exit rule is sound; the entry is what loses money.**

> Any number shown in the UI comes from an actual run over the candles you
> loaded. The UI labels a run `SAMPLE` only when it used the built-in synthetic
> fixture; live/CSV runs are labelled with the data source and bar count.
