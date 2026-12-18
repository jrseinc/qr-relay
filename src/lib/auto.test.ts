// Run: npm test. The auto-speed controller against simulated cameras: it should settle near the best level.
import assert from 'node:assert/strict'
import { decide, LADDER, rateOf, START_LEVEL, tuner } from './auto.ts'

// Read odds for a level: each code needs about two clean camera frames, and smaller codes (more on screen) read worse.
const camera = (fps: number, sharp: Record<number, number>) => (level: number) => {
  const { per, ms } = LADDER[level]
  return Math.max(0, Math.min(1, (ms * fps) / 1000 / 2.2)) * sharp[per]
}
const cameras = {
  'good 60 fps webcam': camera(60, { 1: 1, 2: 0.97, 4: 0.9 }),
  'typical 30 fps webcam': camera(30, { 1: 1, 2: 0.95, 4: 0.55 }),
  'poor 15 fps webcam, far away': camera(15, { 1: 0.9, 2: 0.5, 4: 0.1 }),
}

let seed = 3
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)

for (const [name, odds] of Object.entries(cameras)) {
  const goodput = (l: number) => rateOf(l) * odds(l)
  const best = Math.max(...LADDER.map((_, l) => goodput(l)))
  const t = tuner()
  let level = START_LEVEL, now = 0
  const visited: number[] = []
  while (now < 120_000) {
    // One measurement window at this level, with sampling noise.
    const ms = 2500, shown = Math.round((rateOf(level) * ms) / 1000)
    let read = 0
    for (let i = 0; i < shown; i++) if (rand() < odds(level)) read++
    now += ms
    const next = decide(t, { level, shown, read, ms }, now)
    if (next !== null) level = next
    visited.push(level)
  }
  // Over the last minute it spends its time close to the best level (probing one up now and then is fine).
  const late = visited.slice(-24)
  const avg = late.reduce((a, l) => a + goodput(l), 0) / late.length
  assert.ok(avg >= 0.8 * best, `${name}: ${avg.toFixed(1)} codes/s read vs best ${best.toFixed(1)}`)
  console.log(`  ${name}: settles at ${avg.toFixed(1)} codes read/s (best possible ${best.toFixed(1)}), levels ${late.join('')}`)
}

console.log('auto ok')
