# Connecting a real market feed

`MarketEngine` (`server/market/engine.js`) is the only component that knows where
prices come from. It currently **simulates** ticks with `_simulateTick(series, now)`.
To trade real markets, replace that method with a feed adapter that pushes real
ticks into the same data structures — nothing else in the system changes.

## Interface contract

The engine holds one `series` object per symbol:

```js
series = {
  sym, meta, price, vol, rand,
  candles:   [{ t, o, h, l, c, v }],   // closed candles (ms timestamps)
  forming:   { t, o, h, l, c, v },     // live candle being built
  lastIndicators, indicators,          // computed rows (see below)
}
```

A feed adapter must, per tick:

1. Update `series.price` to the latest trade price.
2. Mutate `series.forming` so that `o` is the candle open, `h/l` are the running
   high/low, `c` is the latest price and `v` accumulates volume.
3. When the candle period elapses, call the engine's close routine so the candle
   is appended, indicators recomputed and listeners notified.

## Skeleton: Binance-style kline adapter

```js
// server/market/livefeed.js — drop-in replacement for _simulateTick
import WebSocket from 'ws'

export function attachLiveFeed(engine, streamUrls) {
  const ws = new WebSocket(streamUrls) // e.g. wss://stream.binance.com:9443/stream?streams=btcusdt@kline_1m
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString())
    const k = msg.data?.k
    if (!k) return
    const series = engine.symbols.get(msg.data.s.toUpperCase())
    if (!series) return

    const t = k.t                          // kline open time (ms)
    if (!series.forming || series.forming.t !== t) {
      // close previous candle (let the engine finalize indicators/listeners)
      engine.finalizeCandle(series, t)
      series.forming = { t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v, _lastTick: Date.now() }
    } else {
      // mid-candle update
      series.forming.h = +k.h
      series.forming.l = +k.l
      series.forming.c = +k.c
      series.forming.v = +k.v
    }
    series.price = +k.c
    engine.tickListeners.forEach((fn) => fn(series))   // marks, broadcast
  })
}
```

Notes:

* `finalizeCandle(series, boundary)` needs to be exposed on `MarketEngine` — it is
  exactly the body of the current `_closeForming` method (append candle, recompute
  `computeIndicators`, fire `candleListeners`, open the next forming candle).
* A real feed should also seed `series.candles` from a REST history endpoint so
  indicators are warm (see `_generateHistory`).
* Exchange-specific details to handle: symbol mapping, kline/interval alignment,
  reconnect + missed-candle backfill, rate limits, and session gating (equities).
* Keep `server/config.js` as the single source of truth for the symbol universe,
  then map `SYMBOLS` keys to exchange tickers.

## Where to plug in

```js
// server/index.js — replace
const engine = new MarketEngine({ intervalMinutes: DEFAULTS.intervalMinutes })
// with
const engine = new MarketEngine({ intervalMinutes: DEFAULTS.intervalMinutes, live: true })
attachLiveFeed(engine, process.env.FEED_URL)
```

The dashboard, strategy engine, paper portfolio and backtester all operate on
`series.candles` / `series.forming` / `series.price` and need no changes.
