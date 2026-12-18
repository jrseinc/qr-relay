// Run: npm test. The modem end to end in software: noise, loud audible sound, two sample rates, ragged chunks.
import assert from 'node:assert/strict'
import { Listener, messageBytes, modulate, tagOf, TUNE, tuneOf } from './sound.ts'

let seed = 1
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1

for (const rate of [48_000, 44_100]) {
  const msgs = [messageBytes(tagOf('ab12'), [7, 300, 9999, 0]), messageBytes(tagOf('ab12'), [42])]
  const gap = new Float32Array(rate * 0.2)
  const parts = [gap, ...msgs.flatMap((m) => [modulate(m, rate, 0.01), gap])] // quiet: 1% of full scale
  const signal = new Float32Array(parts.reduce((a, p) => a + p.length, 0))
  parts.reduce((at, p) => (signal.set(p, at), at + p.length), 0)
  for (let s = 0; s < signal.length; s++) {
    signal[s] += 0.003 * rand() // hiss
    signal[s] += 0.3 * Math.sin((2 * Math.PI * 1000 * s) / rate) // loud audible tone, 30x the message
  }
  const l = new Listener(rate)
  const heard = []
  for (let at = 0; at < signal.length; ) {
    const n = 100 + Math.floor(Math.abs(rand()) * 3000) // mic callbacks come in uneven sizes
    heard.push(...l.push(signal.subarray(at, at + n)))
    at += n
  }
  assert.deepEqual(heard, [
    { tag: tagOf('ab12'), indices: [7, 300, 9999, 0] },
    { tag: tagOf('ab12'), indices: [42] },
  ], `rate ${rate}`)
}

// a damaged message is dropped, not misread
const rate = 48_000
const bad = modulate(messageBytes(1, [5, 6]), rate)
bad.fill(0, rate * 0.3, rate * 0.36) // one symbol lost
assert.deepEqual(new Listener(rate).push(Float32Array.from([...bad, ...new Float32Array(rate * 0.1)])), [])

// it's near-ultrasonic: nearly all the energy sits above 17 kHz
const sig = modulate(messageBytes(1, [1, 2, 3, 4]), rate)
let audible = 0, total = 0
for (let f = 100; f < 24_000; f += 100) {
  let re = 0, im = 0
  for (let s = 0; s < sig.length; s += 1) { re += sig[s] * Math.cos((2 * Math.PI * f * s) / rate); im += sig[s] * Math.sin((2 * Math.PI * f * s) / rate) }
  const e = re * re + im * im
  total += e
  if (f < 16_000) audible += e
}
assert.ok(audible / total < 0.001, `audible share ${(audible / total).toExponential(1)}`)

// the auto-speed command survives the trip and is told apart from replay requests
{
  const r = 48_000
  const [m] = new Listener(r).push(Float32Array.from([...modulate(messageBytes(9, [TUNE | 6]), r), ...new Float32Array(r / 10)]))
  assert.equal(tuneOf(m.indices), TUNE | 6)
  assert.equal(tuneOf([3, 40]), undefined)
}

console.log('sound ok')
