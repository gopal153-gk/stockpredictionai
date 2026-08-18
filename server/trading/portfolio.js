// PaperPortfolio - simulated execution, position and risk management.
//
// The portfolio is capital-constrained, charges a fee on every fill, applies
// slippage to executions, enforces one open position per symbol and manages
// ATR-based stop-loss / take-profit exits. It keeps an equity-curve sample
// buffer, a trade journal and performance stats.

import { DEFAULTS, RISK, SYMBOLS } from '../config.js'

export class PaperPortfolio {
  constructor(opts = {}) {
    this.cash = opts.capital ?? DEFAULTS.capital
    this.startCapital = this.cash
    this.feeRate = opts.feeRate ?? DEFAULTS.feeRate
    this.slippage = opts.slippage ?? DEFAULTS.slippage
    this.positionFraction = opts.positionFraction ?? DEFAULTS.positionFraction
    this.maxTrades = opts.maxTrades ?? DEFAULTS.maxTrades
    this.maxEquitySamples = opts.maxEquitySamples ?? DEFAULTS.maxEquitySamples
    this.positions = new Map()   // sym -> {qty, avgPrice, stop, target, entryT, entryPrice}
    this.trades = []             // closed trades
    this.equitySamples = []      // {t, equity}
    this.feesPaid = 0
    this.listeners = []          // ('trade'|'position'|'portfolio', payload)
    this._sampleT = 0
    this._lastSample = 0
    this._lastEquity = this.cash
  }

  get equity() {
    // cash + current market value of open positions
    let v = this.cash
    for (const p of this.positions.values()) v += p.qty * p.last
    return v
  }

  get unrealizedPnl() {
    let u = 0
    for (const p of this.positions.values()) u += p.qty * (p.last - p.avgPrice)
    return u
  }

  get realizedPnl() {
    return this.trades.reduce((s, t) => s + t.pnl, 0)
  }

  positionValue(sym) {
    const p = this.positions.get(sym)
    return p ? p.qty * p.last : 0
  }

  openPosition(sym, price, atr, extra = {}) {
    if (this.positions.has(sym)) return null
    const equity = this.equity
    const budget = equity * this.positionFraction
    const feePrice = price * (1 + this.slippage)
    let qty = (budget - budget * this.feeRate) / feePrice
    const fractional = !!SYMBOLS[sym]?.fractional
    if (fractional) {
      qty = Math.max(0, Math.round(qty * 1e8) / 1e8) // crypto trades in fractions
    } else {
      qty = Math.max(0, Math.floor(qty / (extra.qtyStep || 1)) * (extra.qtyStep || 1))
    }
    if (qty <= 0) return null
    const cost = qty * feePrice
    const fee = cost * this.feeRate
    if (cost + fee > this.cash) return null

    this.cash -= cost + fee
    this.feesPaid += fee

    const stop = atr ? price - RISK.stopAtrMult * atr : null
    const target = atr ? price + RISK.targetAtrMult * atr : null
    const pos = {
      sym, qty, avgPrice: feePrice, last: price,
      stop, target,
      entryT: Date.now(), entryPrice: price,
      ...extra,
    }
    this.positions.set(sym, pos)
    this._emit('position', { type: 'open', ...this.positionJson(pos) })
    return pos
  }

  closePosition(sym, price, reason = 'signal') {
    const pos = this.positions.get(sym)
    if (!pos) return null
    const exitPrice = price * (1 - this.slippage)
    const proceeds = pos.qty * exitPrice
    const fee = proceeds * this.feeRate
    this.cash += proceeds - fee
    this.feesPaid += fee
    this.positions.delete(sym)

    const pnl = pos.qty * (exitPrice - pos.avgPrice)
    const pnlPct = (exitPrice - pos.avgPrice) / pos.avgPrice * 100
    const trade = {
      sym: pos.sym, side: 'long', qty: pos.qty,
      entry: pos.avgPrice, exit: exitPrice,
      entryT: pos.entryT, exitT: Date.now(),
      pnl, pnlPct, reason, fees: fee + pos.avgPrice * pos.qty * this.feeRate,
      holdMs: Date.now() - pos.entryT,
    }
    this.trades.push(trade)
    if (this.trades.length > this.maxTrades) this.trades.shift()
    this._emit('trade', trade)
    this._emit('position', { type: 'close', sym: pos.sym })
    return trade
  }

  closeAll(reason = 'manual') {
    for (const sym of [...this.positions.keys()]) {
      this.closePosition(sym, this.positions.get(sym).last, reason)
    }
  }

  // Called every tick with the latest market prices; updates marks, enforces
  // stop-loss / take-profit, and samples the equity curve.
  markToMarket(prices, now = Date.now()) {
    let changed = false
    for (const p of this.positions.values()) {
      const px = prices[p.sym]
      if (px === undefined) continue
      p.last = px
      if (p.stop !== null && px <= p.stop) {
        this.closePosition(p.sym, p.stop, 'stop-loss')
        changed = true
      } else if (p.target !== null && px >= p.target) {
        this.closePosition(p.sym, p.target, 'take-profit')
        changed = true
      }
    }
    const eq = this.equity
    this._lastEquity = eq
    if (now - this._lastSample >= DEFAULTS.equitySampleEveryMs) {
      this._lastSample = now
      this.equitySamples.push({ t: now, equity: eq })
      if (this.equitySamples.length > this.maxEquitySamples) this.equitySamples.shift()
      this._emit('portfolio', { ...this.summary(false), equitySample: { t: now, equity: eq } })
    }
    return changed
  }

  stats() {
    const trades = this.trades
    const wins = trades.filter((t) => t.pnl > 0)
    const losses = trades.filter((t) => t.pnl <= 0)
    const grossWin = wins.reduce((s, t) => s + t.pnl, 0)
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0))
    let peak = -Infinity
    let maxDD = 0
    const all = this.equitySamples.length
      ? this.equitySamples
      : [{ t: this._sampleT, equity: this.startCapital }]
    for (const s of all) {
      peak = Math.max(peak, s.equity)
      maxDD = Math.max(maxDD, (peak - s.equity) / peak)
    }
    const avgWin = wins.length ? grossWin / wins.length : 0
    const avgLoss = losses.length ? grossLoss / losses.length : 0
    const totalPnl = this.realizedPnl + this.unrealizedPnl
    return {
      trades: trades.length,
      wins: wins.length,
      losses: losses.length,
      winRate: trades.length ? wins.length / trades.length : 0,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0),
      avgWin, avgLoss,
      totalPnl,
      realizedPnl: this.realizedPnl,
      unrealizedPnl: this.unrealizedPnl,
      maxDrawdown: maxDD,
      feesPaid: this.feesPaid,
      equity: this.equity,
      returnPct: (this.equity - this.startCapital) / this.startCapital * 100,
    }
  }

  summary(includeCurve = true) {
    const s = this.stats()
    return {
      startCapital: this.startCapital,
      cash: this.cash,
      equity: this.equity,
      feeRate: this.feeRate,
      positionFraction: this.positionFraction,
      openPositions: [...this.positions.values()].map((p) => this.positionJson(p)),
      trades: this.trades.slice(-40).reverse(),
      stats: s,
      equityCurve: includeCurve ? this.equitySamples : undefined,
    }
  }

  positionJson(p) {
    return {
      sym: p.sym, qty: p.qty, avgPrice: p.avgPrice, last: p.last,
      stop: p.stop, target: p.target,
      entryT: p.entryT, entryPrice: p.entryPrice,
      pnl: p.qty * (p.last - p.avgPrice),
      pnlPct: (p.last - p.avgPrice) / p.avgPrice * 100,
    }
  }

  reset(capital) {
    this.cash = capital ?? this.startCapital
    this.startCapital = this.cash
    this.positions.clear()
    this.trades = []
    this.equitySamples = [{ t: Date.now(), equity: this.cash }]
    this.feesPaid = 0
    this._lastSample = Date.now()
    this._emit('portfolio', { ...this.summary(false), equitySample: this.equitySamples[0] })
  }

  on(fn) { this.listeners.push(fn) }
  _emit(kind, payload) { this.listeners.forEach((fn) => fn(kind, payload)) }
}
