// CandleChart - dependency-free canvas candlestick chart with volume,
// EMA/BB overlays, signal markers, crosshair and an RSI/MACD sub-panel.
// Used by the TradingAI Pro realtime dashboard.

const COLORS = {
  bg: '#0b1020',
  grid: 'rgba(148,163,184,0.08)',
  axis: '#64748b',
  text: '#94a3b8',
  up: '#10b981',
  down: '#ef4444',
  ema12: '#f59e0b',
  ema26: '#38bdf8',
  sma20: '#a78bfa',
  bb: 'rgba(167,139,250,0.10)',
  cross: 'rgba(226,232,240,0.45)',
  last: '#e2e8f0',
  buy: '#10b981',
  sell: '#ef4444',
  rsi: '#f59e0b',
  macd: '#38bdf8',
  macdSig: '#f59e0b',
}

const PAD = { top: 8, right: 8, bottom: 22, left: 8 }

export class CandleChart {
  constructor(canvas, opts = {}) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.onHover = opts.onHover || null
    this.maxCandles = opts.maxCandles || 1500

    this.candles = []
    this.indicators = []
    this.forming = null
    this.markers = []
    this.subpanel = 'rsi' // 'rsi' | 'macd' | 'none'
    this.showBB = true
    this.showEma = true

    this.hoverIndex = -1
    this._dpr = 1

    this._resizeObserver = new ResizeObserver(() => this.resize())
    this._resizeObserver.observe(canvas)

    canvas.addEventListener('mousemove', (e) => this._onMouse(e))
    canvas.addEventListener('mouseleave', () => {
      this.hoverIndex = -1
      if (this.onHover) this.onHover(null)
      this.draw()
    })
    this.resize()
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect()
    this._dpr = window.devicePixelRatio || 1
    this.canvas.width = Math.max(10, Math.round(rect.width * this._dpr))
    this.canvas.height = Math.max(10, Math.round(rect.height * this._dpr))
    this.draw()
  }

  setData({ candles, indicators }) {
    this.candles = candles || []
    this.indicators = indicators || []
    if (this.candles.length > this.maxCandles) {
      this.candles = this.candles.slice(-this.maxCandles)
      this.indicators = this.indicators.slice(-this.maxCandles)
    }
    this.draw()
  }

  updateForming(forming) {
    this.forming = forming || null
    this.draw()
  }

  appendClosed({ candle, indicators }) {
    this.candles.push(candle)
    this.indicators.push(indicators)
    if (this.candles.length > this.maxCandles) {
      this.candles.shift()
      this.indicators.shift()
    }
    this.forming = null
    this.draw()
  }

  setSubpanel(sp) {
    this.subpanel = sp
    this.draw()
  }

  addMarker({ t, price, action }) {
    this.markers.push({ t, price, action })
    if (this.markers.length > 200) this.markers.splice(0, this.markers.length - 200)
  }

  clearMarkers() { this.markers = [] }

  // ----------------------------------------------------------------- layout

  _layout() {
    const w = this.canvas.width / this._dpr
    const h = this.canvas.height / this._dpr
    const hasSub = this.subpanel !== 'none'
    const volH = Math.round(h * 0.12)
    const subH = hasSub ? Math.round(h * 0.20) : 0
    const gap = 16
    const mainH = h - PAD.top - PAD.bottom - volH - subH - gap
    return {
      w, h, hasSub,
      main: { x: PAD.left, y: PAD.top, w: w - PAD.left - PAD.right, h: mainH },
      vol: { x: PAD.left, y: PAD.top + mainH + 4, w: w - PAD.left - PAD.right, h: volH - 8 },
      sub: hasSub
        ? { x: PAD.left, y: PAD.top + mainH + volH + 4, w: w - PAD.left - PAD.right, h: subH - 8 }
        : null,
      priceAxisW: 64,
    }
  }

  _visible() {
    const { main } = this._layout()
    const bw = Math.max(2, main.w / Math.max(1, this.candles.length + (this.forming ? 1 : 0)))
    const maxVisible = Math.floor(main.w / Math.max(3, bw * 0.6))
    const count = Math.min(this.candles.length, maxVisible)
    const start = this.candles.length - count
    return { start, count, bw }
  }

  _allData() {
    // candles + forming as one series for scale computation
    const items = this.candles.slice()
    if (this.forming) items.push(this.forming)
    return items
  }

  // ------------------------------------------------------------------ draw

  draw() {
    const ctx = this.ctx
    const { w, h, main, vol, sub, hasSub } = this._layout()
    ctx.setTransform(this._dpr, 0, 0, this._dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = COLORS.bg
    ctx.fillRect(0, 0, w, h)

    const { start, count, bw } = this._visible()
    const visible = this._allData().slice(start)
    if (!visible.length) return

    // ---- price scale over visible range + indicator overlays + markers
    let min = Infinity, max = -Infinity
    for (const c of visible) {
      min = Math.min(min, c.l); max = Math.max(max, c.h)
    }
    for (let i = start; i < this.candles.length; i++) {
      const ind = this.indicators[i]
      if (!ind) continue
      if (this.showEma) {
        if (Number.isFinite(ind.ema12)) { min = Math.min(min, ind.ema12); max = Math.max(max, ind.ema12) }
        if (Number.isFinite(ind.ema26)) { min = Math.min(min, ind.ema26); max = Math.max(max, ind.ema26) }
      }
      if (this.showBB && Number.isFinite(ind.bbU)) { min = Math.min(min, ind.bbL); max = Math.max(max, ind.bbU) }
    }
    const range = max - min || 1
    const padPx = main.h * 0.08
    min -= range * (padPx / main.h) * 0.5
    max += range * (padPx / main.h) * 0.5
    const prange = max - min || 1

    const xAt = (i) => main.x + (i - start) * bw + bw / 2
    const yAt = (px) => main.y + (1 - (px - min) / prange) * main.h

    this._drawGrid(main, min, max)
    this._drawCandles(main, visible, start, bw, yAt)
    this._drawVolume(vol, visible, start, bw)
    this._drawIndicators(main, start, bw, xAt, yAt, visible)
    this._drawMarkers(main, start, bw, xAt, yAt)
    this._drawLastPrice(main, visible, yAt, max, min)
    if (hasSub) this._drawSubpanel(sub, start, bw)
    this._drawTimeAxis(main, visible, start, bw)
    this._drawCrosshair(main, visible, start, bw, yAt, vol, sub)
  }

  _drawGrid(main, min, max) {
    const ctx = this.ctx
    ctx.strokeStyle = COLORS.grid
    ctx.lineWidth = 1
    ctx.fillStyle = COLORS.axis
    ctx.font = '10px ui-monospace, monospace'
    ctx.textAlign = 'left'
    const steps = 5
    for (let i = 0; i <= steps; i++) {
      const v = min + (max - min) * i / steps
      const y = main.y + main.h - main.h * i / steps
      ctx.beginPath(); ctx.moveTo(main.x, y); ctx.lineTo(main.x + main.w, y); ctx.stroke()
      ctx.fillText(v.toPrecision(5), main.x + main.w + 6, y + 3)
    }
  }

  _drawCandles(main, visible, start, bw, yAt) {
    const ctx = this.ctx
    const wickW = Math.max(1, bw * 0.08)
    const bodyW = Math.max(2, bw * 0.62)
    for (let i = 0; i < visible.length; i++) {
      const c = visible[i]
      const x = main.x + i * bw + bw / 2
      const up = c.c >= c.o
      ctx.strokeStyle = up ? COLORS.up : COLORS.down
      ctx.fillStyle = up ? COLORS.up : COLORS.down
      ctx.lineWidth = wickW
      ctx.beginPath()
      ctx.moveTo(x, yAt(c.h))
      ctx.lineTo(x, yAt(c.l))
      ctx.stroke()
      const yO = yAt(c.o)
      const yC = yAt(c.c)
      const top = Math.min(yO, yC)
      const bh = Math.max(1, Math.abs(yC - yO))
      ctx.fillRect(x - bodyW / 2, top, bodyW, bh)
    }
  }

  _drawVolume(vol, visible, start, bw) {
    const ctx = this.ctx
    let vmax = 1
    for (const c of visible) vmax = Math.max(vmax, c.v)
    for (let i = 0; i < visible.length; i++) {
      const c = visible[i]
      const x = vol.x + i * bw + bw / 2
      const bh = (c.v / vmax) * (vol.h - 4)
      ctx.fillStyle = c.c >= c.o ? 'rgba(16,185,129,0.35)' : 'rgba(239,68,68,0.35)'
      ctx.fillRect(x - bw * 0.35, vol.y + vol.h - bh, Math.max(1.5, bw * 0.7), bh)
    }
  }

  _drawIndicators(main, start, bw, xAt, yAt) {
    const ctx = this.ctx
    if (this.showBB) {
      ctx.beginPath()
      let started = false
      for (let i = start; i < this.candles.length; i++) {
        const v = this.indicators[i]?.bbU
        if (!Number.isFinite(v)) continue
        const x = xAt(i)
        if (!started) { ctx.moveTo(x, yAt(v)); started = true } else ctx.lineTo(x, yAt(v))
      }
      for (let i = this.candles.length - 1; i >= start; i--) {
        const v = this.indicators[i]?.bbL
        if (!Number.isFinite(v)) continue
        ctx.lineTo(xAt(i), yAt(v))
      }
      ctx.closePath()
      ctx.fillStyle = COLORS.bb
      ctx.fill()
      ctx.strokeStyle = 'rgba(167,139,250,0.5)'
      ctx.lineWidth = 1
      ctx.stroke()
    }
    if (this.showEma) {
      this._drawLine(start, (i) => this.indicators[i]?.ema12, xAt, yAt, COLORS.ema12, 1.4)
      this._drawLine(start, (i) => this.indicators[i]?.ema26, xAt, yAt, COLORS.ema26, 1.4)
    }
    this._drawLine(start, (i) => this.indicators[i]?.sma20, xAt, yAt, COLORS.sma20, 1, true)
  }

  _drawLine(start, getter, xAt, yAt, color, width, dash = false) {
    const ctx = this.ctx
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.setLineDash(dash ? [4, 3] : [])
    ctx.beginPath()
    let started = false
    for (let i = start; i < this.candles.length; i++) {
      const v = getter(i)
      if (!Number.isFinite(v)) continue
      const x = xAt(i)
      if (!started) { ctx.moveTo(x, yAt(v)); started = true } else ctx.lineTo(x, yAt(v))
    }
    ctx.stroke()
    ctx.setLineDash([])
  }

  _drawMarkers(main, start, bw, xAt, yAt, visible) {
    if (!this.markers.length) return
    const ctx = this.ctx
    const t0 = this._allData()[start]?.t ?? 0
    const t1 = this._allData().length ? this._allData()[this._allData().length - 1].t : Infinity
    for (const m of this.markers) {
      if (m.t < t0 || m.t > t1) continue
      // find index by time
      const idx = this._allData().findIndex((c) => c.t === m.t)
      if (idx < start) continue
      const x = xAt(idx)
      const y = yAt(m.price)
      ctx.font = `${m.action === 'buy' ? 11 : 11}px sans-serif`
      ctx.textAlign = 'center'
      if (m.action === 'buy') {
        ctx.fillStyle = COLORS.buy
        ctx.beginPath()
        ctx.moveTo(x, y - 8); ctx.lineTo(x + 7, y + 2); ctx.lineTo(x - 7, y + 2)
        ctx.closePath(); ctx.fill()
      } else {
        ctx.fillStyle = COLORS.sell
        ctx.beginPath()
        ctx.moveTo(x, y + 8); ctx.lineTo(x + 7, y - 2); ctx.lineTo(x - 7, y - 2)
        ctx.closePath(); ctx.fill()
      }
    }
  }

  _drawLastPrice(main, visible, yAt, max, min) {
    const last = this.forming || visible[visible.length - 1]
    if (!last) return
    const y = yAt(last.c)
    const ctx = this.ctx
    ctx.strokeStyle = COLORS.last
    ctx.setLineDash([3, 3])
    ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(main.x, y); ctx.lineTo(main.x + main.w, y); ctx.stroke()
    ctx.setLineDash([])
    const label = last.c.toPrecision(6)
    ctx.font = '700 11px ui-monospace, monospace'
    const tw = ctx.measureText(label).width + 8
    const x = main.x + main.w - tw
    ctx.fillStyle = last.c >= (this.candles[this.candles.length - 1]?.o ?? last.c) ? COLORS.up : COLORS.down
    ctx.fillRect(x, y - 8, tw, 15)
    ctx.fillStyle = COLORS.bg
    ctx.fillText(label, x + 4, y + 4)
  }

  _drawSubpanel(sub, start, bw) {
    const ctx = this.ctx
    ctx.strokeStyle = COLORS.grid
    ctx.beginPath(); ctx.moveTo(sub.x, sub.y); ctx.lineTo(sub.x + sub.w, sub.y); ctx.stroke()
    ctx.fillStyle = COLORS.axis
    ctx.font = '10px ui-monospace, monospace'
    ctx.fillText(this.subpanel === 'rsi' ? 'RSI (14)' : 'MACD (12,26,9)', sub.x + 4, sub.y + 10)

    if (this.subpanel === 'rsi') {
      const getV = (i) => this.indicators[i]?.rsi
      const [vmin, vmax] = [0, 100]
      const yAt = (v) => sub.y + (1 - (v - vmin) / (vmax - vmin)) * sub.h
      ctx.strokeStyle = 'rgba(148,163,184,0.25)'
      for (const level of [30, 50, 70]) {
        ctx.beginPath(); ctx.moveTo(sub.x, yAt(level)); ctx.lineTo(sub.x + sub.w, yAt(level)); ctx.stroke()
      }
      this._drawLineSeries(start, getV, bw, sub, yAt, COLORS.rsi, 1.4)
    } else {
      const getV = (i) => this.indicators[i]?.macdHist
      let hmax = 1
      for (let i = start; i < this.candles.length; i++) {
        const v = Math.abs(this.indicators[i]?.macdHist || 0)
        hmax = Math.max(hmax, v)
      }
      for (let i = start; i < this.candles.length; i++) {
        const v = this.indicators[i]?.macdHist
        if (!Number.isFinite(v)) continue
        const x = sub.x + (i - start) * bw + bw / 2
        const bh = Math.abs(v) / hmax * (sub.h - 8)
        const yBase = sub.y + sub.h - 4
        ctx.fillStyle = v >= 0 ? 'rgba(16,185,129,0.5)' : 'rgba(239,68,68,0.5)'
        ctx.fillRect(x - bw * 0.3, v >= 0 ? yBase - bh : yBase, Math.max(1.5, bw * 0.6), bh)
      }
      const yMid = sub.y + sub.h / 2
      const scaleV = (v) => yMid - v / hmax * (sub.h - 8) / 2
      this._drawLineSeries(start, (i) => this.indicators[i]?.macd, bw, sub, scaleV, COLORS.macd, 1.2)
      this._drawLineSeries(start, (i) => this.indicators[i]?.macdSig, bw, sub, scaleV, COLORS.macdSig, 1.2)
    }
  }

  _drawLineSeries(start, getter, bw, pane, yAt, color, width) {
    const ctx = this.ctx
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.beginPath()
    let started = false
    for (let i = start; i < this.candles.length; i++) {
      const v = getter(i)
      if (!Number.isFinite(v)) continue
      const x = pane.x + (i - start) * bw + bw / 2
      if (!started) { ctx.moveTo(x, yAt(v)); started = true } else ctx.lineTo(x, yAt(v))
    }
    ctx.stroke()
  }

  _drawTimeAxis(main, visible, start, bw) {
    const ctx = this.ctx
    ctx.fillStyle = COLORS.axis
    ctx.font = '10px ui-monospace, monospace'
    ctx.textAlign = 'center'
    const n = 6
    for (let i = 0; i <= n; i++) {
      const idx = Math.min(visible.length - 1, Math.round(i * (visible.length - 1) / n))
      const c = visible[idx]
      if (!c) continue
      const x = main.x + idx * bw + bw / 2
      const d = new Date(c.t)
      const label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      ctx.fillText(label, x, main.y + main.h + 14)
    }
  }

  _drawCrosshair(main, visible, start, bw, yAt, vol, sub) {
    if (this.hoverIndex < start || this.hoverIndex >= start + visible.length) return
    const idx = this.hoverIndex
    const x = main.x + (idx - start) * bw + bw / 2
    const c = visible[idx - start]
    const ctx = this.ctx
    ctx.strokeStyle = COLORS.cross
    ctx.setLineDash([4, 3])
    ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(x, main.y); ctx.lineTo(x, main.y + main.h); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(main.x, yAt(c.c)); ctx.lineTo(main.x + main.w, yAt(c.c)); ctx.stroke()
    ctx.setLineDash([])
  }

  _onMouse(e) {
    const rect = this.canvas.getBoundingClientRect()
    const mx = (e.clientX - rect.left) * this.canvas.width / rect.width / this._dpr
    const { main } = this._layout()
    if (mx < main.x || mx > main.x + main.w) return
    const { start, count, bw } = this._visible()
    const idx = start + Math.floor((mx - main.x) / bw)
    if (idx >= 0 && idx < this.candles.length) {
      this.hoverIndex = idx
      if (this.onHover) this.onHover(this.candles[idx])
      this.draw()
    }
  }
}
