// Strategy engine - turns closed candles + indicators into trading signals.
//
// Each strategy is a pure function over the full candle series. It returns
// either null or { action: 'buy' | 'sell', reason, strength (0..1) }.
// The portfolio layer enforces one-position-per-symbol and turns buy/sell
// signals into paper fills.

import { STRATEGIES } from '../config.js'

function last(arr) { return arr[arr.length - 1] }
function prev(arr, n = 1) { return arr[arr.length - 1 - n] }
function isCrossUp(a, b, i) { return !(a[i - 1] >= b[i - 1]) && a[i] > b[i] }
function isCrossDown(a, b, i) { return !(a[i - 1] <= b[i - 1]) && a[i] < b[i] }

const strategies = {
  // EMA(12)/EMA(26) crossover with an RSI filter:
  //  - go long on a bullish cross while RSI is not overbought
  //  - exit on a bearish cross or RSI overbought
  trend: (candles, ind, params) => {
    const i = candles.length - 1
    if (i < 30) return null
    const { fast, slow, rsiPeriod, maxRsiEntry, exitRsi } = params
    const eF = ind.map((r) => r.ema12)
    const eS = ind.map((r) => r.ema26)
    const r = ind.map((x) => x.rsi)
    const prevClose = prev(candles).c
    const close = candles[i].c

    if (isCrossUp(eF, eS, i) && r[i] < maxRsiEntry) {
      const strength = Math.min(1, Math.abs(eF[i] - eS[i]) / close * 20 + 0.4)
      return { action: 'buy', reason: `EMA${fast} crossed above EMA${slow}, RSI ${r[i].toFixed(0)}`, strength }
    }
    if (isCrossDown(eF, eS, i)) {
      return { action: 'sell', reason: `EMA${fast} crossed below EMA${slow}`, strength: 0.7 }
    }
    if (r[i] > exitRsi) {
      return { action: 'sell', reason: `RSI overbought (${r[i].toFixed(0)})`, strength: 0.55 }
    }
    return null
  },

  // Mean reversion: buy oversold, exit near neutral.
  meanrev: (candles, ind, params) => {
    const i = candles.length - 1
    if (i < 20) return null
    const { period, oversold, exitRsi } = params
    const r = ind[i].rsi
    if (Number.isNaN(r)) return null
    if (r < oversold) {
      return { action: 'buy', reason: `RSI oversold (${r.toFixed(0)})`, strength: Math.min(1, (oversold - r) / 15 + 0.4) }
    }
    if (r > exitRsi) {
      return { action: 'sell', reason: `RSI recovered to ${r.toFixed(0)}`, strength: 0.6 }
    }
    return null
  },

  // Breakout: close above 20-period high on above-average volume; exit below 10-period low.
  breakout: (candles, ind, params) => {
    const i = candles.length - 1
    if (i < 25) return null
    const { entryLookback, exitLookback, volumeMult } = params
    const c = candles[i]
    const prevC = prev(candles).c
    const high = ind[i].dh20
    const low = ind[i].dl20
    const volOk = c.v > (ind[i].volAvg || 0) * volumeMult
    if (c.c > high && volOk) {
      const strength = Math.min(1, (c.c - high) / c.c * 100 * 2 + 0.4)
      return { action: 'buy', reason: `Close broke ${entryLookback}-period high on volume`, strength }
    }
    if (c.c < low) {
      return { action: 'sell', reason: `Close broke ${exitLookback}-period low`, strength: 0.6 }
    }
    return null
  },
}

export function createStrategy(type) {
  const def = STRATEGIES[type]
  if (!def) throw new Error(`Unknown strategy '${type}'`)
  return {
    type,
    label: def.label,
    params: { ...def.params },
    evaluate(candles, indicators) {
      return strategies[type](candles, indicators, this.params)
    },
  }
}

export const STRATEGY_TYPES = Object.keys(STRATEGIES)
