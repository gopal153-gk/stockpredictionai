// MarketEngine - realtime OHLCV market simulator.
//
// Generates a warm historical series per symbol, then streams live 1-second
// ticks that build a "forming" candle. When the candle period elapses the
// candle is closed, appended to the ring buffer, indicators are refreshed and
// listeners are notified. Instruments follow a geometric random walk with
// volatility clustering, occasional news shocks and session-aware trading
// (crypto 24/7, equities during the US session).
//
// The class is deliberately decoupled from the data source so a real feed
// (Binance/Coinbase/Alpaca WebSocket) can replace `_simulateTick` with the
// same public API (`onTick`/`onCandleClose` are all the engine needs).

import { SYMBOLS, DEFAULTS } from '../config.js'
import { mulberry32, hashSeed, gauss, alignDown, alignUp } from './rng.js'
import { computeIndicators } from '../analysis/indicators.js'

const MINUTE = 60_000
const SESSION_OPEN_UTC = 13.5 * 60 * MINUTE // 13:30 UTC
const SESSION_CLOSE_UTC = 20 * 60 * MINUTE  // 20:00 UTC

export class MarketEngine {
  constructor(opts = {}) {
    this.intervalMinutes = opts.intervalMinutes ?? DEFAULTS.intervalMinutes
    this.historyCandles = opts.historyCandles ?? DEFAULTS.historyCandles
    this.maxCandles = opts.maxCandles ?? DEFAULTS.maxCandles
    this.tickEveryMs = opts.tickEveryMs ?? DEFAULTS.tickEveryMs
    this.symbols = new Map() // sym -> series
    this.intervalMs = this.intervalMinutes * MINUTE
    this._timer = null
    this._startedAt = 0
    this._ticks = 0
    this._closed = 0
    this.candleListeners = []   // (series, {candle, indicators, prevIndicators}) on close
    this.tickListeners = []     // (series) on every tick (forming candle mutated)
  }

  get running() { return !!this._timer }
  get startedAt() { return this._startedAt }

  addSymbol(sym) {
    const meta = SYMBOLS[sym]
    if (!meta) throw new Error(`Unknown symbol ${sym}`)
    const rand = mulberry32(hashSeed(sym))
    const series = {
      sym,
      meta,
      rand,
      price: meta.base,
      vol: meta.vol,
      drift: meta.drift,
      candles: [],          // closed candles {t,o,h,l,c,v}
      forming: null,        // live candle being built
      indicators: [],       // array of indicator value rows, index-aligned to candles
      lastIndicators: null, // most recent row (for forming candle display)
      tradesToday: 0,
    }
    this.symbols.set(sym, series)
    this._generateHistory(series)
    this._openForming(series)
    return series
  }

  removeSymbol(sym) {
    this.symbols.delete(sym)
  }

  // ---------------------------------------------------------------- history

  _generateHistory(series) {
    // Walk backwards from the last closed interval so the stream is seamless.
    const now = Date.now()
    const end = alignDown(now, this.intervalMs)
    const n = this.historyCandles + 1
    const ts = []
    for (let i = n; i > 0; i--) ts.push(end - i * this.intervalMs)

    // Pre-warm volatility series so the first candles are already "regime-y".
    for (let i = 0; i < 60; i++) this._advanceVol(series)

    let price = series.meta.base
    for (const t of ts) {
      // Historical candles always trade (session gating only applies to the
      // live candle) so equity charts are alive even outside market hours.
      const c = this._simulateCandle(series, price, t, true)
      series.candles.push(c)
      price = c.c
    }
    series.price = price
    series.candles = series.candles.slice(-this.maxCandles)
    series.indicators = computeIndicators(series.candles, this.intervalMinutes)
    series.lastIndicators = series.indicators[series.indicators.length - 1] || null
  }

  _advanceVol(series) {
    const r = series.rand
    const base = series.meta.vol
    // 2% chance of a volatility/regime shock per simulated minute
    if (r() < 0.02) {
      series.vol = base * (1 + r() * 3)
    } else {
      series.vol = base + (series.vol - base) * 0.85
    }
  }

  // Momentum regime switching: occasional flips into trend days (positive or
  // negative drift) that decay back toward the base drift. This creates the
  // trending stretches real markets show, which momentum strategies feed on.
  _advanceRegime(series) {
    const r = series.rand
    const base = series.meta.drift
    if (r() < 0.004) {
      const dir = r() < 0.5 ? -1 : 1
      series.drift = base + dir * base * (8 + r() * 24)
    } else {
      series.drift = base + (series.drift - base) * 0.9
    }
  }

  _simulateCandle(series, price, t, forceSession = false) {
    const { meta, rand, vol } = series
    const open = price
    let hi = open
    let lo = open
    let close = open
    let volume = 0

    const inSession = forceSession || this._inSession(meta.session, t)
    if (inSession) {
      // ~6 sub-steps per candle so OHLC is meaningful
      this._advanceRegime(series)
      const steps = 6
      for (let s = 0; s < steps; s++) {
        const stepVol = vol / Math.sqrt(steps)
        let shock = gauss(rand)
        // occasional news jump inside the candle
        if (rand() < 0.015) shock += (rand() < 0.5 ? -1 : 1) * (2 + rand() * 3) * stepVol
        const ret = series.drift + shock * stepVol
        close = close * (1 + ret)
        hi = Math.max(hi, close)
        lo = Math.min(lo, close)
      }
      const move = Math.abs(close - open) / open
      const baseVol = meta.volBase / (this.intervalMinutes === 1 ? 1 : this.intervalMinutes)
      volume = Math.round((baseVol * (0.6 + rand()) * (1 + move / Math.max(vol, 1e-9) * 6)) )
    }
    series.price = close
    return { t, o: open, h: hi, l: lo, c: close, v: volume }
  }

  _inSession(session, ts) {
    if (session !== 'eq') return true
    const d = new Date(ts)
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) return false
    const ms = (d.getUTCHours() * 60 + d.getUTCMinutes()) * MINUTE + d.getUTCSeconds() * 1000
    return ms >= SESSION_OPEN_UTC && ms < SESSION_CLOSE_UTC
  }

  _openForming(series) {
    const now = Date.now()
    const boundary = alignUp(now, this.intervalMs)
    series.forming = {
      t: boundary,
      o: series.price,
      h: series.price,
      l: series.price,
      c: series.price,
      v: 0,
      _lastTick: now,
    }
  }

  // ------------------------------------------------------------------ ticks

  start() {
    if (this._timer) return
    this._startedAt = Date.now()
    // Tick on a 1s cadence aligned to the wall clock
    this._timer = setInterval(() => this._tick(), this.tickEveryMs)
    // immediate first tick so charts populate without waiting 1s
    this._tick()
  }

  stop() {
    if (!this._timer) return
    clearInterval(this._timer)
    this._timer = null
  }

  _tick() {
    this._ticks++
    const now = Date.now()
    for (const series of this.symbols.values()) {
      const boundary = series.forming.t
      if (now >= boundary) {
        // close the forming candle, then open a new one
        this._closeForming(series, boundary, now)
      }
      this._simulateTick(series, now)
      this.tickListeners.forEach((fn) => fn(series))
    }
  }

  _simulateTick(series, now) {
    const { meta } = series
    // volatility clustering per tick
    const r = series.rand
    if (r() < 0.004) {
      series.vol = meta.vol * (1 + r() * 4)
    } else {
      series.vol = meta.vol + (series.vol - meta.vol) * 0.9
    }
    this._advanceRegime(series)
    const inSession = this._inSession(meta.session, now)
    const f = series.forming
    if (!inSession) return // price frozen outside session

    const dt = now - f._lastTick
    f._lastTick = now
    const steps = Math.max(1, Math.round(dt / 1000))
    let lastRet = 0
    for (let s = 0; s < steps; s++) {
      const shock = gauss(r)
      lastRet = series.drift + shock * series.vol
      series.price = series.price * (1 + lastRet)
    }
    f.c = series.price
    f.h = Math.max(f.h, f.c)
    f.l = Math.min(f.l, f.c)
    // tick volume proportional to move size + noise
    const move = Math.abs(lastRet) / Math.max(series.vol, 1e-9)
    f.v += Math.max(0, Math.round(meta.volBase / 90 * (0.4 + r()) * (1 + move * 4)))
  }

  _closeForming(series, boundary, now) {
    const f = series.forming
    // trim forming candle to its window (should be exact)
    const closed = { t: boundary, o: f.o, h: f.h, l: f.l, c: f.c, v: f.v }
    series.candles.push(closed)
    if (series.candles.length > this.maxCandles) series.candles.shift()

    const prev = series.lastIndicators
    series.indicators = computeIndicators(series.candles, this.intervalMinutes)
    series.lastIndicators = series.indicators[series.indicators.length - 1] || null

    series.price = f.c
    series.forming = {
      t: boundary + this.intervalMs,
      o: f.c, h: f.c, l: f.c, c: f.c, v: 0,
      _lastTick: now,
    }
    this._closed++
    this.candleListeners.forEach((fn) => fn(series, { candle: closed, prevIndicators: prev }))
  }

  setInterval(minutes) {
    const next = Number(minutes)
    if (![1, 5, 15].includes(next)) throw new Error('Interval must be 1, 5 or 15 minutes')
    if (next === this.intervalMinutes) return
    this.intervalMinutes = next
    this.intervalMs = next * MINUTE
    for (const series of this.symbols.values()) {
      series.forming = null
      series.indicators = []
      series.lastIndicators = null
      this._generateHistory(series)
      this._openForming(series)
    }
  }

  seriesPayload(sym) {
    const s = this.symbols.get(sym)
    if (!s) return null
    return {
      symbol: sym,
      name: s.meta.name,
      session: s.meta.session,
      interval: this.intervalMinutes,
      price: s.price,
      candles: s.candles,
      indicators: s.indicators,
      lastIndicators: s.lastIndicators,
    }
  }

  onCandleClose(fn) { this.candleListeners.push(fn) }
  onTick(fn) { this.tickListeners.push(fn) }

  status() {
    return { running: this.running, ticks: this._ticks, closedCandles: this._closed, startedAt: this._startedAt }
  }
}
