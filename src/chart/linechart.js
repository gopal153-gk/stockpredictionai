// LineChart - simple multi-series line/area chart for equity curves and
// benchmark comparison. Dependency-free canvas.

export class LineChart {
  constructor(canvas, opts = {}) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.series = [] // [{ name, color, points: [{t, value}], fill: bool }]
    this.dpr = 1
    this._ro = new ResizeObserver(() => this.resize())
    this._ro.observe(canvas)
    this.resize()
  }

  setSeries(series) {
    this.series = series.filter((s) => s && s.points && s.points.length > 1)
    this.resize()
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect()
    this.dpr = window.devicePixelRatio || 1
    this.canvas.width = Math.max(10, Math.round(rect.width * this.dpr))
    this.canvas.height = Math.max(10, Math.round(rect.height * this.dpr))
    this.draw()
  }

  draw() {
    const ctx = this.ctx
    const w = this.canvas.width / this.dpr
    const h = this.canvas.height / this.dpr
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = '#0b1020'
    ctx.fillRect(0, 0, w, h)
    if (!this.series.length) return

    let min = Infinity, max = -Infinity
    for (const s of this.series) {
      for (const p of s.points) {
        if (p.value < min) min = p.value
        if (p.value > max) max = p.value
      }
    }
    const pad = (max - min) * 0.08 || max * 0.02 || 1
    min -= pad; max += pad

    const padL = 56, padR = 8, padT = 8, padB = 20
    const px = (v) => padL + (v - min) / (max - min) * (w - padL - padR)
    const py = (v) => padT + (1 - (v - min) / (max - min)) * (h - padT - padB)

    // grid + y labels
    ctx.strokeStyle = 'rgba(148,163,184,0.08)'
    ctx.fillStyle = '#64748b'
    ctx.font = '10px ui-monospace, monospace'
    ctx.textAlign = 'left'
    const steps = 4
    for (let i = 0; i <= steps; i++) {
      const v = min + (max - min) * i / steps
      const y = py(v)
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke()
      ctx.fillText(v.toLocaleString('en-US', { maximumFractionDigits: 0 }), 4, y + 3)
    }

    for (const s of this.series) {
      const t0 = s.points[0].t
      const t1 = s.points[s.points.length - 1].t
      const xOf = (p) => padL + (p.t - t0) / (t1 - t0 || 1) * (w - padL - padR)
      ctx.beginPath()
      s.points.forEach((p, i) => {
        const x = xOf(p)
        const y = py(p.value)
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      })
      ctx.strokeStyle = s.color
      ctx.lineWidth = 1.6
      ctx.stroke()
      if (s.fill) {
        const lastX = xOf(s.points[s.points.length - 1])
        const firstX = xOf(s.points[0])
        ctx.lineTo(lastX, h - padB)
        ctx.lineTo(firstX, h - padB)
        ctx.closePath()
        ctx.fillStyle = s.fill
        ctx.fill()
      }
    }
  }
}
