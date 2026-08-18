// Deterministic RNG helpers so simulated history is reproducible per symbol.
// mulberry32 - tiny, fast, decent-quality PRNG.
export function mulberry32(seed) {
  let a = seed >>> 0
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hashSeed(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

// Standard normal via Box-Muller (uses the passed PRNG).
export function gauss(rand) {
  let u = 0, v = 0
  while (u === 0) u = rand()
  while (v === 0) v = rand()
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v)
}

// Align a timestamp down to the start of the interval it belongs to.
export function alignDown(ts, intervalMs) {
  return Math.floor(ts / intervalMs) * intervalMs
}

export function alignUp(ts, intervalMs) {
  return Math.ceil(ts / intervalMs) * intervalMs
}
