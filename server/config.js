// TradingAI Pro - global configuration for the realtime trading engine.

export const PORT = Number(process.env.PORT || 8787)

// Default paper-trading account settings
export const DEFAULTS = {
  capital: 100_000,        // starting cash for the paper account
  feeRate: 0.001,          // 0.1% commission per filled side
  slippage: 0.0003,        // 0.03% adverse slippage applied to simulated fills
  positionFraction: 0.25,  // fraction of equity allocated per position
  intervalMinutes: 1,      // candle interval used at startup (1|5|15)
  historyCandles: 420,     // warm-up candles generated per symbol (kept in ring buffer)
  maxCandles: 1500,        // ring-buffer cap per symbol
  maxTrades: 500,          // trade history cap
  maxEquitySamples: 6000,  // equity-curve sample cap
  tickEveryMs: 1000,       // simulator tick (1s)
  equitySampleEveryMs: 4000,
}

// The tradable universe. Each entry describes how the *simulated* market
// behaves for that instrument. `session` gates trading hours:
//   crypto  = 24/7,  eq      = US equity session (13:30-20:00 UTC, Mon-Fri)
export const SYMBOLS = {
  BTCUSD: { name: 'Bitcoin',     base: 62400, vol: 0.0011, drift: 0.000004, spread: 0.0002, tick: 0.01, session: 'crypto', volBase: 900, fractional: true },
  ETHUSD: { name: 'Ethereum',    base: 3420,  vol: 0.0014, drift: 0.000006, spread: 0.0003, tick: 0.01, session: 'crypto', volBase: 6200, fractional: true },
  SOLUSD: { name: 'Solana',      base: 148.2, vol: 0.0020, drift: 0.000012, spread: 0.0005, tick: 0.001, session: 'crypto', volBase: 31000, fractional: true },
  GS:     { name: 'Goldman Sachs', base: 478.4, vol: 0.0008, drift: 0.000002, spread: 0.0001, tick: 0.01, session: 'eq', volBase: 520000 },
  AAPL:   { name: 'Apple',       base: 228.9, vol: 0.0007, drift: 0.000003, spread: 0.0001, tick: 0.01, session: 'eq', volBase: 2100000 },
  NVDA:   { name: 'NVIDIA',      base: 131.6, vol: 0.0013, drift: 0.000015, spread: 0.0001, tick: 0.01, session: 'eq', volBase: 4100000 },
}

export const INTERVALS = [1, 5, 15]

export const STRATEGIES = {
  trend: {
    label: 'Trend Momentum (EMA cross + RSI filter)',
    params: { fast: 12, slow: 26, rsiPeriod: 14, maxRsiEntry: 72, exitRsi: 78 },
  },
  meanrev: {
    label: 'Mean Reversion (RSI)',
    params: { period: 14, oversold: 30, exitRsi: 55 },
  },
  breakout: {
    label: 'Breakout (Donchian + volume)',
    params: { entryLookback: 20, exitLookback: 10, volumeMult: 1.25 },
  },
}

// ATR multiples used for managed exits (stop-loss / take-profit) in live mode
export const RISK = {
  stopAtrMult: 2.0,
  targetAtrMult: 3.0,
}
