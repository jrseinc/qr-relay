// Auto speed: the receiver tunes the sender's speed and codes-on-screen to what its camera actually reads.
//
// One ladder, ordered by codes shown per second. Codes on screen only grow going up, so the layout
// doesn't flip back and forth. The receiver hill-climbs on codes *read* per second (every fountain code
// read is useful, so reading 90% of 30/s beats 100% of 15/s), and tells the sender the level by sound.
export const LADDER = [
  { per: 1, ms: 600 },
  { per: 1, ms: 300 },
  { per: 1, ms: 150 },
  { per: 1, ms: 100 },
  { per: 1, ms: 66 },
  { per: 2, ms: 100 },
  { per: 2, ms: 66 },
  { per: 4, ms: 100 },
  { per: 4, ms: 66 },
]
export const START_LEVEL = 2 // 1 code every 150 ms: safe for most webcams, and a few steps from the top
const SETTLE_MS = 2500 // measure each level this long before judging it
const MIN_SHOWN = 15 // ...and over at least this many codes
const BACKOFF_MS = 30_000 // after a step up that read less, don't retry that level for this long

export const rateOf = (level: number) => (LADDER[level].per * 1000) / LADDER[level].ms

export type Tuner = {
  best: number[] // codes read per second, last measured at each level
  ceiling: { level: number; until: number }
}
export const tuner = (): Tuner => ({ best: [], ceiling: { level: Infinity, until: 0 } })

// One measurement of the current level: codes shown and read since it began, over `ms` milliseconds.
export type Window = { level: number; shown: number; read: number; ms: number }

// The level to ask for next, or null to stay. Call it as the window grows; it waits until it's long enough.
export function decide(t: Tuner, w: Window, now: number): number | null {
  if (w.ms < SETTLE_MS || w.shown < MIN_SHOWN) return null
  const goodput = (w.read * 1000) / w.ms, ratio = w.read / w.shown
  t.best[w.level] = goodput
  const below = t.best[w.level - 1]
  if (w.level > 0 && below !== undefined && goodput < below * 0.95) {
    t.ceiling = { level: w.level, until: now + BACKOFF_MS } // faster, but read less: back off
    return w.level - 1
  }
  if (ratio < 0.5 && w.level > 0) return w.level - 1 // reading collapsed
  const up = w.level + 1
  if (ratio >= 0.8 && up < LADDER.length && !(t.ceiling.level <= up && now < t.ceiling.until)) return up
  return null
}
