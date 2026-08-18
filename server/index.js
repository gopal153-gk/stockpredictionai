// TradingAI Pro - realtime trading system server.
//
//   * HTTP server  : REST API + static hosting of the built frontend (dist/)
//   * WebSocket    : live streaming of ticks, candles, indicators, signals,
//                    trades and portfolio updates at /ws
//   * Engine       : MarketEngine (realtime market simulator) + PaperPortfolio
//                    (paper trading) + strategy engine
//
// Run:  npm run server   (or node server/index.js, PORT env to override)

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'

import { PORT, DEFAULTS, SYMBOLS, INTERVALS, STRATEGIES } from './config.js'
import { MarketEngine } from './market/engine.js'
import { PaperPortfolio } from './trading/portfolio.js'
import { createStrategy, STRATEGY_TYPES } from './analysis/strategy.js'
import { runBacktest } from './trading/backtest.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.join(__dirname, '..', 'dist')

// ------------------------------------------------------------------ engine

const engine = new MarketEngine({ intervalMinutes: DEFAULTS.intervalMinutes })
const portfolio = new PaperPortfolio({ capital: DEFAULTS.capital })
let strategy = createStrategy('trend')
let activeSymbols = Object.keys(SYMBOLS)
let paused = false

const clients = new Set()

function broadcast(msg) {
  const data = JSON.stringify(msg)
  for (const c of clients) {
    if (c.readyState === 1) c.send(data)
  }
}

function initSymbols() {
  engine.stop()
  for (const sym of activeSymbols) engine.addSymbol(sym)
  engine.start()
}
initSymbols()

// On every tick: mark-to-market (intrabar stop/target exits) + stream ticks.
engine.onTick((series) => {
  const f = series.forming
  const changePct = f.o ? (f.c - f.o) / f.o * 100 : 0
  broadcast({
    type: 'tick',
    symbol: series.sym,
    price: series.price,
    forming: { t: f.t, o: f.o, h: f.h, l: f.l, c: f.c, v: f.v },
    changePct,
    sessionOpen: engine._inSession(series.meta.session, Date.now()),
  })
  const px = {}
  for (const s of engine.symbols.values()) px[s.sym] = s.price
  portfolio.markToMarket(px, Date.now())
})

// On every closed candle: refresh indicators, run strategy, act on signals.
engine.onCandleClose((series, { candle }) => {
  // Update mark prices first so exits (stop/target) are handled before entries.
  const px = {}
  for (const s of engine.symbols.values()) px[s.sym] = s.price
  portfolio.markToMarket(px, Date.now())

  broadcast({
    type: 'candleClosed',
    symbol: series.sym,
    candle,
    indicators: series.lastIndicators,
    interval: engine.intervalMinutes,
  })
  if (paused) return

  const signal = strategy.evaluate(series.candles, series.indicators)
  if (!signal) return
  const atr = series.lastIndicators?.atr || candle.c * 0.005
  if (signal.action === 'buy' && !portfolio.positions.has(series.sym)) {
    portfolio.openPosition(series.sym, series.price, atr, { signal: signal.reason })
    broadcast({ type: 'signal', symbol: series.sym, action: 'buy', reason: signal.reason, price: series.price, time: candle.t, strength: signal.strength, strategy: strategy.type })
  } else if (signal.action === 'sell' && portfolio.positions.has(series.sym)) {
    portfolio.closePosition(series.sym, series.price, signal.reason)
    broadcast({ type: 'signal', symbol: series.sym, action: 'sell', reason: signal.reason, price: series.price, time: candle.t, strength: signal.strength, strategy: strategy.type })
  }
})

portfolio.on((kind, payload) => {
  if (kind === 'trade') broadcast({ type: 'trade', trade: payload })
  if (kind === 'position') broadcast({ type: 'position', position: payload })
  if (kind === 'portfolio') broadcast({ type: 'portfolio', portfolio: payload })
})

// Seeds paper positions when the strategy's conditions are already true on the
// latest closed candle, so the dashboard starts with a live book instead of an
// empty one. Runs at startup and whenever the strategy/interval changes.
function warmUpPositions() {
  for (const series of engine.symbols.values()) {
    if (portfolio.positions.has(series.sym)) continue
    const ind = series.lastIndicators
    if (!ind) continue
    const candles = series.candles
    const i = candles.length - 1
    let active = false
    let reason = ''
    if (strategy.type === 'meanrev') {
      active = ind.rsi < strategy.params.oversold
      reason = `RSI oversold (${ind.rsi.toFixed(0)})`
    } else if (strategy.type === 'breakout') {
      active = candles[i].c > ind.dh20
      reason = `Close above ${strategy.params.entryLookback}-period high`
    } else if (strategy.type === 'trend') {
      const eF = series.indicators.map((r) => r.ema12)
      const eS = series.indicators.map((r) => r.ema26)
      const crossed = i >= 1 && !(eF[i - 1] >= eS[i - 1]) && eF[i] > eS[i]
      const trending = eF[i] > eS[i] && ind.ema26 > ind.ema50 && ind.rsi < strategy.params.maxRsiEntry
      active = crossed || trending
      reason = active ? `EMA uptrend confirmed, RSI ${ind.rsi.toFixed(0)}` : ''
    }
    if (active) {
      const atr = ind.atr || candles[i].c * 0.005
      const pos = portfolio.openPosition(series.sym, series.price, atr, { signal: reason, warmup: true })
      if (pos) {
        broadcast({ type: 'signal', symbol: series.sym, action: 'buy', reason, price: series.price, time: candles[i].t, strength: 0.6, strategy: strategy.type, warmup: true })
        console.log(`[trading] warmup position ${series.sym} @ ${series.price.toFixed(2)} (${reason})`)
      }
    }
  }
  broadcast({ type: 'portfolio', portfolio: portfolio.summary(false) })
}
warmUpPositions()

// ------------------------------------------------------------------ server

const server = http.createServer((req, res) => handleApi(req, res))

const wss = new WebSocketServer({ server, path: '/ws' })

wss.on('connection', (ws) => {
  clients.add(ws)
  ws.send(JSON.stringify({ type: 'hello', serverTime: Date.now(), version: '1.0.0' }))
  ws.send(JSON.stringify({ type: 'state', state: fullState() }))
  for (const sym of activeSymbols) {
    ws.send(JSON.stringify({ type: 'series', payload: engine.seriesPayload(sym) }))
  }
  ws.on('message', (raw) => {
    let msg
    try { msg = JSON.parse(raw.toString()) } catch { return }
    handleClientMessage(ws, msg)
  })
  ws.on('close', () => clients.delete(ws))
})

function handleClientMessage(ws, msg) {
  switch (msg.type) {
    case 'control': {
      if (msg.action === 'pause') paused = true
      if (msg.action === 'resume') paused = false
      if (msg.action === 'reset') { portfolio.reset(); broadcast({ type: 'portfolio', portfolio: portfolio.summary(false) }) }
      broadcast({ type: 'status', paused, running: engine.running, activeSymbols, strategy: strategy.type })
      break
    }
    case 'set_interval': {
      try {
        engine.setInterval(msg.interval)
        for (const sym of activeSymbols) {
          broadcast({ type: 'series', payload: engine.seriesPayload(sym) })
        }
        warmUpPositions()
        broadcast({ type: 'interval', interval: msg.interval })
      } catch (e) {
        ws.send(JSON.stringify({ type: 'error', message: e.message }))
      }
      break
    }
    case 'set_strategy': {
      try {
        strategy = createStrategy(msg.strategy)
        portfolio.closeAll('strategy change') // flatten before switching regime
        warmUpPositions()
        broadcast({ type: 'strategy', strategy: strategy.type, label: strategy.label })
      } catch (e) {
        ws.send(JSON.stringify({ type: 'error', message: e.message }))
      }
      break
    }
    case 'set_capital': {
      const cap = Number(msg.capital)
      if (isFinite(cap) && cap > 0) { portfolio.reset(cap); broadcast({ type: 'portfolio', portfolio: portfolio.summary(false) }) }
      break
    }
    case 'set_position_size': {
      const f = Number(msg.fraction)
      if (isFinite(f) && f > 0 && f <= 1) {
        portfolio.positionFraction = f
        broadcast({ type: 'portfolio', portfolio: portfolio.summary(false) })
      }
      break
    }
  }
}

// ---------------------------------------------------------------- REST API

async function readBody(req) {
  let data = ''
  for await (const chunk of req) data += chunk
  try { return JSON.parse(data || '{}') } catch { return {} }
}

function json(res, code, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(body)
}

async function handleApi(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  const p = url.pathname

  try {
    if (req.method === 'GET' && p === '/api/health') {
      return json(res, 200, { ok: true, uptime: process.uptime(), engine: engine.status(), symbols: activeSymbols.length, serverTime: Date.now() })
    }
    if (req.method === 'GET' && p === '/api/state') {
      return json(res, 200, fullState())
    }
    const candleMatch = p.match(/^\/api\/symbols\/([A-Z0-9]+)\/candles$/)
    if (req.method === 'GET' && candleMatch) {
      const sym = candleMatch[1]
      if (!SYMBOLS[sym]) return json(res, 404, { error: `Unknown symbol ${sym}` })
      const limit = Math.min(1500, Number(url.searchParams.get('limit')) || 300)
      const payload = engine.seriesPayload(sym)
      return json(res, 200, {
        symbol: sym, name: payload.name, interval: payload.interval,
        candles: payload.candles.slice(-limit),
        indicators: payload.indicators.slice(-limit),
      })
    }
    if (req.method === 'POST' && p === '/api/backtest') {
      const body = await readBody(req)
      const result = runBacktest({
        symbol: body.symbol || 'BTCUSD',
        intervalMinutes: body.interval || 1,
        days: body.days ?? 3,
        capital: body.capital ?? DEFAULTS.capital,
        strategy: body.strategy || 'trend',
        feeRate: DEFAULTS.feeRate,
        slippage: DEFAULTS.slippage,
        positionFraction: body.positionFraction ?? DEFAULTS.positionFraction,
        seed: body.seed,
      })
      return json(res, 200, result)
    }
    if (req.method === 'GET' && p === '/api/config') {
      return json(res, 200, {
        symbols: Object.entries(SYMBOLS).map(([sym, m]) => ({ symbol: sym, ...m })),
        intervals: INTERVALS,
        strategies: Object.entries(STRATEGIES).map(([k, v]) => ({ key: k, label: v.label, params: v.params })),
        defaults: DEFAULTS,
      })
    }
    // static frontend (production build)
    return serveStatic(req, res, url.pathname)
  } catch (err) {
    json(res, 500, { error: err.message })
  }
}

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json',
}

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 404, { error: 'not found' })
  if (!fs.existsSync(DIST)) return json(res, 404, { error: 'frontend not built - run `npm run build`' })
  let file = pathname === '/' ? '/index.html' : pathname
  let abs = path.join(DIST, file)
  if (!abs.startsWith(DIST)) return json(res, 403, { error: 'forbidden' })
  if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
    abs = path.join(DIST, 'index.html')
  }
  const ext = path.extname(abs)
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
  fs.createReadStream(abs).pipe(res)
}

function fullState() {
  return {
    serverTime: Date.now(),
    running: engine.running,
    paused,
    interval: engine.intervalMinutes,
    strategy: { type: strategy.type, label: strategy.label, params: strategy.params },
    activeSymbols,
    symbols: Object.entries(SYMBOLS).map(([sym, m]) => ({ symbol: sym, ...m })),
    intervals: INTERVALS,
    strategies: Object.entries(STRATEGIES).map(([k, v]) => ({ key: k, label: v.label, params: v.params })),
    portfolio: portfolio.summary(true),
    defaults: DEFAULTS,
  }
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[trading] TradingAI Pro server listening on http://0.0.0.0:${PORT}`)
  console.log(`[trading] REST  : http://localhost:${PORT}/api/health`)
  console.log(`[trading] WS    : ws://localhost:${PORT}/ws`)
  console.log(`[trading] symbols: ${activeSymbols.join(', ')} | interval: ${engine.intervalMinutes}m | strategy: ${strategy.type}`)
})
