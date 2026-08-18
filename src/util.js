// Small DOM + formatting helpers shared across the dashboard.

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v
    else if (k === 'html') node.innerHTML = v
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v)
    else if (v !== null && v !== undefined) node.setAttribute(k, v)
  }
  for (const c of [].concat(children)) {
    if (c === null || c === undefined) continue
    node.append(c.nodeType ? c : document.createTextNode(c))
  }
  return node
}

export function fmtMoney(v, digits = 2) {
  const sign = v < 0 ? '-' : ''
  return sign + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function fmtNum(v, digits = 2) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function fmtPct(v, digits = 2, signed = true) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  const s = signed && v > 0 ? '+' : ''
  return `${s}${v.toFixed(digits)}%`
}

export function fmtQty(v) {
  if (v === null || v === undefined) return '—'
  return v >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : v.toLocaleString('en-US', { maximumFractionDigits: 6 })
}

export function fmtTime(ts, withDate = false) {
  const d = new Date(ts)
  const t = d.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
  return withDate ? `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${t}` : t
}

export function fmtClock(ts) {
  const d = new Date(ts)
  return d.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function pnlClass(v) {
  if (v > 0) return 'pos'
  if (v < 0) return 'neg'
  return ''
}

export function throttle(fn, ms) {
  let last = 0
  let timer = null
  return (...args) => {
    const now = Date.now()
    if (now - last >= ms) {
      last = now
      fn(...args)
    } else if (!timer) {
      timer = setTimeout(() => { timer = null; last = Date.now(); fn(...args) }, ms - (now - last))
    }
  }
}

export function wsUrl() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${location.host}/ws`
}
