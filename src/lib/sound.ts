// Sound back-channel: the receiver's speaker asks the sender's microphone to replay missed codes.
//
// Near-ultrasonic multi-tone FSK. 17 tones 100 Hz apart; a 4-bit value v is sent as the tone
// (previous + 1 + v) mod 17, so consecutive tones always differ and the listener needs no clock:
// it reads one symbol per change of tone. A message ends with silence.
// Message bytes: <transfer tag> <index hi> <index lo>... <crc8>, one or more code indices.
import { checksum } from './protocol.ts'

// Calibration knob: lower if the sender doesn't hear it (some mics roll off near 20 kHz),
// higher if people nearby hear a whine. Most adults hear nothing above ~17 kHz.
export const BASE_HZ = 17_600
const STEP_HZ = 100 // = 1 / 10 ms analysis block, so the tones fall on exact, orthogonal bins
const TONES = 17
const SYMBOL_S = 0.06
const FADE_S = 0.005 // ramps at the ends: a hard edge clicks audibly across the whole spectrum
export const MAX_ASK = 4 // indices per message: 1 + 2*4 + 1 bytes = 21 symbols, about 1.3 s

const hz = (tone: number) => BASE_HZ + tone * STEP_HZ

// Tag a transfer so a sender ignores requests meant for another one.
export const tagOf = (id: string) => parseInt(checksum(id).slice(0, 2), 16)
const crc8 = (b: number[]) => parseInt(checksum(b.map((x) => x.toString(16).padStart(2, '0')).join('')).slice(0, 2), 16)

// A "set auto-speed level" command travels as an index above any real block (blocks stop at 10,000),
// so a sender that doesn't know it just drops it as out of range.
export const TUNE = 0xff00
export const tuneOf = (indices: number[]) => indices.find((i) => i >= TUNE)
export function messageBytes(tag: number, indices: number[]) {
  const b = [tag, ...indices.slice(0, MAX_ASK).flatMap((i) => [(i >> 8) & 0xff, i & 0xff])]
  return [...b, crc8(b)]
}

function parse(b: number[]) {
  if (b.length < 4 || b.length % 2 || crc8(b.slice(0, -1)) !== b.at(-1)) return null
  const indices = []
  for (let k = 1; k < b.length - 1; k += 2) indices.push((b[k] << 8) | b[k + 1])
  return { tag: b[0], indices }
}

// PCM samples for a message, phase-continuous so tone changes don't click.
export function modulate(bytes: number[], rate: number, amp = 0.3) {
  const tones = [0] // reference tone, then one tone per nibble
  for (const v of bytes.flatMap((x) => [x >> 4, x & 15])) tones.push((tones.at(-1)! + 1 + v) % TONES)
  const per = Math.round(SYMBOL_S * rate), fade = Math.round(FADE_S * rate)
  const out = new Float32Array(tones.length * per)
  let phase = 0
  for (let s = 0; s < out.length; s++) {
    phase += (2 * Math.PI * hz(tones[Math.floor(s / per)])) / rate
    const edge = Math.min(1, s / fade, (out.length - 1 - s) / fade)
    out[s] = amp * Math.sin(phase) * (0.5 - 0.5 * Math.cos(Math.PI * edge))
  }
  return out
}

// Streaming decoder: push microphone samples in any chunk size, get messages back.
export class Listener {
  private block: Float32Array
  private fill = 0
  private coeff: number[]
  private run = { tone: -1, n: 0 }
  private quiet = 0
  private tones: number[] = []

  constructor(rate: number) {
    this.block = new Float32Array(Math.round(rate / STEP_HZ)) // 10 ms
    this.coeff = Array.from({ length: TONES }, (_, t) => 2 * Math.cos((2 * Math.PI * hz(t)) / rate))
  }

  push(samples: Float32Array) {
    const got: { tag: number; indices: number[] }[] = []
    for (const x of samples) {
      this.block[this.fill++] = x
      if (this.fill < this.block.length) continue
      this.fill = 0
      const m = this.step(this.peak())
      if (m) got.push(m)
    }
    return got
  }

  // Strongest tone in this block, or -1 when none stands clearly above the rest (silence, or a block straddling two tones).
  private peak() {
    const e = this.coeff.map((c) => {
      let s1 = 0, s2 = 0
      for (const x of this.block) [s1, s2] = [x + c * s1 - s2, s1]
      return s1 * s1 + s2 * s2 - c * s1 * s2
    })
    const best = e.indexOf(Math.max(...e))
    const rest = e.reduce((a, v, i) => (i === best ? a : a + v), 0) / (TONES - 1)
    const floor = this.block.length ** 2 * 1e-7 // about -50 dBFS: ignore room noise
    return e[best] > floor && e[best] > 8 * rest ? best : -1
  }

  private step(tone: number) {
    if (tone < 0) {
      if (++this.quiet === 5 && this.tones.length) return this.finish() // 50 ms of silence ends a message
      this.run = { tone: -1, n: 0 }
      return null
    }
    this.quiet = 0
    this.run = this.run.tone === tone ? { tone, n: this.run.n + 1 } : { tone, n: 1 }
    if (this.run.n === 2 && tone !== this.tones.at(-1)) this.tones.push(tone) // a symbol is a tone held 20 ms
    return null
  }

  private finish() {
    const t = this.tones
    this.tones = []
    const nibbles = t.slice(1).map((x, k) => (x - t[k] - 1 + 2 * TONES) % TONES)
    if (nibbles.some((v) => v > 15) || nibbles.length % 2) return null
    const bytes = []
    for (let k = 0; k < nibbles.length; k += 2) bytes.push((nibbles[k] << 4) | nibbles[k + 1])
    return parse(bytes)
  }
}
