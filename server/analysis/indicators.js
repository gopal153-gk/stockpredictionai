// Technical indicators - pure functions over numeric arrays / candle arrays.
// All functions return arrays aligned to the input (leading values are NaN
// until enough history exists).

function na(n) { return new Array(n).fill(NaN) }

export function sma(values, period) {
  const out = na(values.length)
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i]
    if (i >= period) sum -= values[i - period]
    if (i >= period - 1) out[i] = sum / period
  }
  return out
}

export function ema(values, period) {
  const out = na(values.length)
  const k = 2 / (period + 1)
  let prev = NaN
  for (let i = 0; i < values.length; i++) {
    if (Number.isNaN(prev)) {
      if (i < period - 1) continue
      let sum = 0
      for (let j = i - period + 1; j <= i; j++) sum += values[j]
      prev = sum / period
    } else {
      prev = values[i] * k + prev * (1 - k)
    }
    out[i] = prev
  }
  return out
}

// Wilder's RSI
export function rsi(values, period) {
  const out = na(values.length)
  let avgGain = NaN, avgLoss = NaN
  for (let i = 1; i < values.length; i++) {
    const chg = values[i] - values[i - 1]
    const gain = chg > 0 ? chg : 0
    const loss = chg < 0 ? -chg : 0
    if (Number.isNaN(avgGain)) {
      if (i < period) continue
      let g = 0, l = 0
      for (let j = i - period + 1; j <= i; j++) {
        const c = values[j] - values[j - 1]
        g += c > 0 ? c : 0
        l += c < 0 ? -c : 0
      }
      avgGain = g / period
      avgLoss = l / period
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period
      avgLoss = (avgLoss * (period - 1) + loss) / period
    }
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss)
  }
  return out
}

export function macd(values, fast = 12, slow = 26, signal = 9) {
  const ef = ema(values, fast)
  const es = ema(values, slow)
  const line = values.map((_, i) => ef[i] - es[i])
  const sig = ema(line, signal)
  const hist = line.map((v, i) => v - sig[i])
  return { line, signal: sig, hist }
}

export function bollinger(values, period = 20, mult = 2) {
  const mid = sma(values, period)
  const upper = na(values.length)
  const lower = na(values.length)
  for (let i = period - 1; i < values.length; i++) {
    let s = 0
    for (let j = i - period + 1; j <= i; j++) s += (values[j] - mid[i]) ** 2
    const sd = Math.sqrt(s / period)
    upper[i] = mid[i] + mult * sd
    lower[i] = mid[i] - mult * sd
  }
  return { upper, mid, lower }
}

export function atr(candles, period = 14) {
  const out = na(candles.length)
  const trs = na(candles.length)
  for (let i = 0; i < candles.length; i++) {
    if (i === 0) { trs[i] = candles[i].h - candles[i].l; continue }
    const c = candles[i]
    const prevC = candles[i - 1].c
    trs[i] = Math.max(c.h - c.l, Math.abs(c.h - prevC), Math.abs(c.l - prevC))
  }
  // Wilder smoothing
  let prev = NaN
  for (let i = 0; i < candles.length; i++) {
    if (Number.isNaN(prev)) {
      if (i < period - 1) continue
      let s = 0
      for (let j = 0; j <= i; j++) s += trs[j]
      prev = s / i
    } else {
      prev = (prev * (period - 1) + trs[i]) / period
    }
    out[i] = prev
  }
  return out
}

// Rolling highest high / lowest low over the *previous* `period` candles
// (Donchian channels). Excluding the current candle lets strategies test
// breaks of the channel with the current close.
export function rollingHigh(candles, period) {
  const out = na(candles.length)
  for (let i = period; i < candles.length; i++) {
    let h = -Infinity
    for (let j = i - period; j < i; j++) h = Math.max(h, candles[j].h)
    out[i] = h
  }
  return out
}

export function rollingLow(candles, period) {
  const out = na(candles.length)
  for (let i = period; i < candles.length; i++) {
    let l = Infinity
    for (let j = i - period; j < i; j++) l = Math.min(l, candles[j].l)
    out[i] = l
  }
  return out
}

// One-row-per-candle aggregate used by the strategy engine and sent to the UI.
export function computeIndicators(candles, intervalMinutes) {
  const closes = candles.map((c) => c.c)
  const highs = candles.map((c) => c.h)
  const lows = candles.map((c) => c.l)
  const volumes = candles.map((c) => c.v)
  const e12 = ema(closes, 12)
  const e26 = ema(closes, 26)
  const e50 = ema(closes, 50)
  const rsi14 = rsi(closes, 14)
  const bb = bollinger(closes, 20, 2)
  const m = macd(closes, 12, 26, 9)
  const atr14 = atr(candles, 14)
  const dh20 = rollingHigh(candles, 20)
  const dl20 = rollingLow(candles, 20)
  const vAvg = sma(volumes, 20)

  return candles.map((c, i) => ({
    ema12: e12[i],
    ema26: e26[i],
    ema50: e50[i],
    sma20: bb.mid[i],
    bbU: bb.upper[i],
    bbL: bb.lower[i],
    rsi: rsi14[i],
    macd: m.line[i],
    macdSig: m.signal[i],
    macdHist: m.hist[i],
    atr: atr14[i],
    dh20: dh20[i],
    dl20: dl20[i],
    volAvg: vAvg[i],
  }))
}
