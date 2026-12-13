// Entry alerts for the two strategies, on the 3-coin watchlist only:
// PAXG/USDT, BTC/USDT, ETH/USDT.
//
// An alert fires on the candle that produced the entry:
//   * Green BOS      -> stage ENTRY (third green candle close)
//   * Head & Shoulders -> stage BREAKDOWN (close below the neckline)
// Each symbol + timeframe + strategy + entry candle is sent once. The key is
// stored in store.strategyAlertedKeys.

import { analyzeGreenBos } from "./green-bos.js";
import { analyzeHeadShoulders } from "./head-shoulders.js";
import { sendAlertEmail } from "./mailer.js";
import { sendTelegramMessage } from "./telegram.js";
import { loadCandles, WATCHLIST } from "./strategyData.js";

export const STRATEGIES = {
  "green-bos": {
    label: "3 Green + 2 BOS",
    analyze: analyzeGreenBos,
    entryStage: "ENTRY",
  },
  "head-shoulders": {
    label: "Head & Shoulders",
    analyze: analyzeHeadShoulders,
    entryStage: "BREAKDOWN",
  },
};

function round(n, dp = 4) {
  if (n == null || !isFinite(n)) return "—";
  const f = Math.pow(10, dp);
  return Math.round(n * f) / f;
}

function formatTime(ms) {
  return new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export function entryMessage({ strategy, symbol, timeframe, setup, entryTime }) {
  const info = STRATEGIES[strategy];
  const target =
    strategy === "green-bos" ? setup.potentialTarget : setup.target;
  const lines = [
    `ENTRY — ${info.label}`,
    `--------------------------------------`,
    `Symbol     : ${symbol}`,
    `Timeframe  : ${timeframe}`,
    `Stage      : ${setup.stageLabel}`,
    `Close      : ${round(setup.lastClose)}`,
    `Entry      : ${round(setup.entryPrice)}`,
    `Stop loss  : ${round(setup.stopLoss)}   (risk ${round(setup.riskPercent, 2)}%)`,
    `Target     : ${round(target)}${setup.rFactor != null ? `   (${round(setup.rFactor, 2)}R)` : ""}`,
    `Confidence : ${setup.confidence != null ? setup.confidence : "—"}`,
    `Candle     : ${formatTime(entryTime)}`,
    "",
    setup.message || "",
  ];
  return lines.join("\n");
}

// Find fresh entries for one strategy across the watchlist. No look-ahead: the
// entry must be the close of the last supplied candle.
export async function findEntries({ strategy, timeframe = "1d", bars = 500, symbols = WATCHLIST }) {
  const info = STRATEGIES[strategy];
  if (!info) throw new Error(`unknown strategy: ${strategy}`);
  const entries = [];
  const errors = [];

  for (const item of symbols) {
    try {
      const { pair, candles } = await loadCandles({
        symbol: item.symbol,
        exchange: item.exchange,
        timeframe,
        bars,
      });
      if (candles.length < 30) {
        errors.push({ symbol: item.symbol, error: `only ${candles.length} closed candles` });
        continue;
      }
      const result = info.analyze(candles);
      const setup = result.setup;
      const lastIndex = candles.length - 1;
      if (!setup || setup.stage !== info.entryStage) continue;
      if (setup.entryIndex !== lastIndex) continue;
      entries.push({
        strategy,
        strategyLabel: info.label,
        symbol: pair.symbol,
        timeframe,
        stage: setup.stage,
        entryIndex: setup.entryIndex,
        entryTime: candles[setup.entryIndex].time,
        setup,
        message: entryMessage({
          strategy,
          symbol: pair.symbol,
          timeframe,
          setup,
          entryTime: candles[setup.entryIndex].time,
        }),
      });
    } catch (e) {
      errors.push({ symbol: item.symbol, error: String(e.message || e) });
    }
  }
  return { entries, errors };
}

function alertKey(entry) {
  return `${entry.strategy}|${entry.symbol}|${entry.timeframe}|${entry.entryTime}`;
}

function notifyTargets(settings = {}) {
  return {
    email:
      process.env.GMAIL_SENDER ||
      (settings.email && settings.email.sender) ||
      null,
    telegram:
      (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) ||
      (settings.telegram && settings.telegram.botToken && settings.telegram.chatId) ||
      null,
  };
}

// Scan the watchlist and send the alerts that are new. `store` is the user's
// store; it holds the dedupe keys and the notification settings.
export async function runStrategyAlerts(store, opts = {}) {
  const strategies = opts.strategy && opts.strategy !== "all"
    ? [opts.strategy]
    : Object.keys(STRATEGIES);
  const timeframe = opts.timeframe || "1d";
  const dryRun = !!opts.dryRun;
  const settings = store.settings || {};
  const targets = notifyTargets(settings);
  if (!Array.isArray(store.strategyAlertedKeys)) store.strategyAlertedKeys = [];
  if (!Array.isArray(store.strategyAlerts)) store.strategyAlerts = [];

  const out = [];
  let scanned = 0;
  const errors = [];

  for (const strategy of strategies) {
    if (!STRATEGIES[strategy]) {
      errors.push({ strategy, error: "unknown strategy" });
      continue;
    }
    const found = await findEntries({ strategy, timeframe, bars: opts.bars });
    scanned += WATCHLIST.length;
    errors.push(...found.errors.map((e) => ({ ...e, strategy })));

    for (const entry of found.entries) {
      const key = alertKey(entry);
      if (store.strategyAlertedKeys.includes(key)) continue;
      const record = {
        key,
        strategy,
        strategyLabel: entry.strategyLabel,
        symbol: entry.symbol,
        timeframe,
        stage: entry.stage,
        entryTime: entry.entryTime,
        entryPrice: entry.setup.entryPrice,
        stopLoss: entry.setup.stopLoss,
        target: strategy === "green-bos" ? entry.setup.potentialTarget : entry.setup.target,
        confidence: entry.setup.confidence,
        riskPercent: entry.setup.riskPercent,
        message: entry.message,
        at: Date.now(),
        emailed: false,
        telegramSent: false,
      };

      if (!dryRun) {
        if (targets.email) {
          try {
            await sendAlertEmail(settings.email, {
              subject: `[${entry.symbol}] ${entry.strategyLabel} entry at ${round(entry.setup.entryPrice)}`,
              text: entry.message,
              filename: `${entry.symbol.replace("/", "")}_${strategy}.txt`,
            });
            record.emailed = true;
          } catch (e) {
            record.emailError = String(e.message || e);
          }
        }
        if (targets.telegram) {
          const telegramOptions = {};
          if (settings.telegram && settings.telegram.chatId) telegramOptions.chatId = settings.telegram.chatId;
          if (settings.telegram && settings.telegram.botToken) telegramOptions.botToken = settings.telegram.botToken;
          try {
            await sendTelegramMessage(entry.message, telegramOptions);
            record.telegramSent = true;
          } catch (e) {
            record.telegramError = String(e.message || e);
          }
        }
        // Keep the key even when no channel is configured, so turning a
        // channel on later does not replay old entries.
        store.strategyAlertedKeys.push(key);
        store.strategyAlerts.push(record);
        if (store.strategyAlertedKeys.length > 1000) {
          store.strategyAlertedKeys = store.strategyAlertedKeys.slice(-700);
        }
        if (store.strategyAlerts.length > 500) {
          store.strategyAlerts = store.strategyAlerts.slice(-300);
        }
      }
      out.push(record);
    }
  }

  return {
    ranAt: Date.now(),
    timeframe,
    strategies,
    watchlist: WATCHLIST.map((w) => w.symbol),
    scanned,
    entries: out,
    errors,
    channels: { email: !!targets.email, telegram: !!targets.telegram },
    dryRun,
  };
}
