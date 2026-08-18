// Backtester - runs a strategy over a synthetic history window with the same
// execution rules as the live paper portfolio (fees, slippage, one position
// per symbol, ATR stop/target managed on closed candles).

import { SYMBOLS, DEFAULTS, RISK } from '../config.js'
import { MarketEngine } from '../market/engine.js'
import { computeIndicators } from '../analysis/indicators.js'
import { createStrategy } from '../analysis/strategy.js'

export function runBacktest(opts) {
  const symbol = opts.symbol || 'BTCUSD'
  const intervalMinutes = opts.intervalMinutes ?? 1
  const days = opts.days ?? 3
  const capital = opts.capital ?? DEFAULTS.capital
  const feeRate = opts.feeRate ?? DEFAULTS.feeRate
  const slippage = opts.slippage ?? DEFAULTS.slippage
  const positionFraction = opts.positionFraction ?? DEFAULTS.positionFraction
  const strategy = createStrategy(opts.strategy || 'trend')
  const seed = opts.seed || 4242

  const candlesPerDay = Math.round((24 * 60) / intervalMinutes)
  const total = candlesPerDay * days + 80 // warm-up
  const intervalMs = intervalMinutes * 60_000

  const engine = new MarketEngine({ intervalMinutes, historyCandles: total, maxCandles: total + 10 })
  engine.addSymbol(symbol)
  const series = engine.symbols.get(symbol)
  series.candles = series.candles.slice(-total)
  series.indicators = computeIndicators(series.candles, intervalMinutes)

  const candles = series.candles
  const ind = series.indicators
  const closes = candles.map((c) => c.c)

  let cash = capital
  let qty = 0
  let entryPrice = 0
  let entryT = 0
  let stop = null
  let target = null
  let fees = 0
  const trades = []
  const equity = [{ t: candles[0].t, equity: capital }]
  const prices = [candles[0].c]
  const benchmark = [candles[0].c]

  const atrArr = ind.map((r) => r.atr)

  for (let i = 80; i < candles.length; i++) {
    const c = candles[i]
    const atrNow = atrArr[i] || atrArr[i - 1] || c.c * 0.005

    // manage existing position on this candle
    if (qty > 0) {
      let exit = null
      if (stop !== null && c.l <= stop) exit = { price: stop, reason: 'stop-loss' }
      else if (target !== null && c.h >= target) exit = { price: target, reason: 'take-profit' }
      if (!exit) {
        const sig = strategy.evaluate(candles.slice(0, i + 1), ind.slice(0, i + 1))
        if (sig && sig.action === 'sell') exit = { price: c.c, reason: sig.reason }
      }
      if (exit) {
        const exitPx = exit.price * (1 - slippage)
        const proceeds = qty * exitPx
        const fee = proceeds * feeRate
        cash += proceeds - fee
        fees += fee
        const pnl = qty * (exitPx - entryPrice)
        trades.push({
          sym: symbol, qty, side: 'long',
          entry: entryPrice, exit: exitPx,
          entryT, exitT: c.t, pnl,
          pnlPct: (exitPx - entryPrice) / entryPrice * 100,
          reason: exit.reason, holdMs: c.t - entryT,
        })
        qty = 0; stop = null; target = null
      }
    }

    // entries on signal (executed at this candle's close)
    if (qty === 0) {
      const sig = strategy.evaluate(candles.slice(0, i + 1), ind.slice(0, i + 1))
      if (sig && sig.action === 'buy') {
        const budget = (cash + qty * c.c) * positionFraction
        const feePx = c.c * (1 + slippage)
        const fractional = !!SYMBOLS[symbol]?.fractional
        let q = fractional ? Math.round(budget / feePx * 1e8) / 1e8 : Math.floor(budget / feePx)
        const fee = q * feePx * feeRate
        if (q > 0 && q * feePx + fee <= cash) {
          cash -= q * feePx + fee
          fees += fee
          qty = q
          entryPrice = feePx
          entryT = c.t
          stop = c.c - RISK.stopAtrMult * atrNow
          target = c.c + RISK.targetAtrMult * atrNow
        }
      }
    }

    prices.push(qty > 0 ? c.c * qty + cash : cash)
    benchmark.push(c.c)
    equity.push({ t: c.t, equity: cash + qty * c.c })
  }

  // flatten at the end
  if (qty > 0) {
    const c = candles[candles.length - 1]
    const exitPx = c.c * (1 - slippage)
    const proceeds = qty * exitPx
    const fee = proceeds * feeRate
    cash += proceeds - fee
    fees += fee
    const pnl = qty * (exitPx - entryPrice)
    trades.push({
      sym: symbol, qty, side: 'long',
      entry: entryPrice, exit: exitPx,
      entryT, exitT: c.t, pnl,
      pnlPct: (exitPx - entryPrice) / entryPrice * 100,
      reason: 'end of backtest', holdMs: c.t - entryT,
    })
  }

  const finalEq = cash
  const wins = trades.filter((t) => t.pnl > 0)
  const losses = trades.filter((t) => t.pnl <= 0)
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0)
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0))
  let peak = -Infinity, maxDD = 0
  for (const e of equity) { peak = Math.max(peak, e.equity); maxDD = Math.max(maxDD, (peak - e.equity) / peak) }

  // normalize benchmark to start at capital for comparison
  const benchStart = benchmark[0] || 1
  const benchmarkCurve = benchmark.map((p, i) => ({ t: equity[i].t, equity: capital * p / benchStart }))

  return {
    symbol,
    name: SYMBOLS[symbol]?.name || symbol,
    interval: intervalMinutes,
    days,
    strategy: strategy.type,
    strategyLabel: strategy.label,
    capital,
    finalEquity: finalEq,
    returnPct: (finalEq - capital) / capital * 100,
    trades,
    fees,
    stats: {
      trades: trades.length,
      wins: wins.length,
      losses: losses.length,
      winRate: trades.length ? wins.length / trades.length : 0,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0),
      maxDrawdown: maxDD,
      totalPnl: finalEq - capital,
      benchReturnPct: (closes[closes.length - 1] / closes[0] - 1) * 100,
    },
    equityCurve: equity,
    benchmarkCurve,
    candles: candles.slice(-Math.min(total, 600)),
  }
}
