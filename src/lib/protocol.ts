// Transfer protocol: a systematic LT fountain code over QR frames.
//
// The payload (UTF-8 text, or a packed file) is cut into k blocks of BLOCK bytes. Code number `sym` carries
// block `sym` as-is while sym < k (one plain pass: with no misses that is all the receiver needs), and from
// then on an endless stream of recovery codes, each the XOR of a few blocks chosen by a PRNG seeded with sym.
// The receiver solves blocks as codes arrive ("peeling"), so any codes will do: a missed code costs about
// one more code, not a wait for the loop to come round.
//
// Frame: QRR5|<mode>|<seq>|<id>|<sym>|<payload length>|<crc32 of payload>|<kind t=text f=file>|<size>|<base45 block>
// mode is 0 when speed is set by hand, or 1 + the auto-speed level the sender is showing (see auto.ts).
// seq (base 36) counts every code the sender displays, for the receiver's read-rate stats; sym is base 36 too.
// size picks the block size from SIZES, fixed for the whole transfer.
const HEAD = /^QRR5\|([0-9a-z])\|([0-9a-z]+)\|([a-z0-9]+)\|([0-9a-z]+)\|(\d+)\|([0-9a-f]{8})\|([tf])\|([0-9])\|/
// Blocks are sent as base45, which QR stores in its compact alphanumeric mode. Each size is the largest
// block that, with a worst-case header, still fits its QR version at error correction L (the test checks
// every one). Denser codes carry more per code but need a sharper camera. Multiples of 4, so elimination
// can XOR them as 32-bit words.
export const SIZES = [
  { version: 18, block: 648 },
  { version: 25, block: 1188 },
  { version: 32, block: 1844 },
  { version: 40, block: 2816 },
]
export const BLOCK = SIZES[0].block
// Frames are shown on a screen, a clean signal, so low error correction buys about 30% more data per code.
export const FRAME_ECL = 'L'
export const MAX_BLOCKS = 10_000 // ~6.5 MB at the smallest size
export type Kind = 't' | 'f'
type Bytes = Uint8Array<ArrayBuffer>

const TABLE = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})

// CRC32, not SHA-256: crypto.subtle is missing on plain-http LAN pages (sender via dev server).
export function checksum(data: string | Uint8Array) {
  let c = ~0
  for (const b of typeof data === 'string' ? new TextEncoder().encode(data) : data) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (~c >>> 0).toString(16).padStart(8, '0')
}

// Base45 (RFC 9285): only QR's alphanumeric alphabet, 5.5 bits a character against 8 for base64 in byte mode.
const B45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:'
export function toB45(b: Uint8Array) {
  let s = ''
  for (let i = 0; i < b.length; i += 2) {
    let n = i + 1 < b.length ? b[i] * 256 + b[i + 1] : b[i]
    for (let k = i + 1 < b.length ? 3 : 2; k > 0; k--, n = (n / 45) | 0) s += B45[n % 45]
  }
  return s
}
export function fromB45(s: string): Bytes {
  const out: number[] = []
  for (let i = 0; i < s.length; i += 3) {
    const d = [...s.slice(i, i + 3)].map((c) => B45.indexOf(c))
    if (d.includes(-1) || d.length < 2) throw new Error('bad base45')
    const n = d[0] + d[1] * 45 + (d[2] ?? 0) * 2025
    if (d.length === 3) out.push(n >> 8, n & 0xff)
    else out.push(n)
  }
  return Uint8Array.from(out)
}

export const blocksFor = (len: number, block = BLOCK) => Math.max(1, Math.ceil(len / block))
// Block size for a transfer. When it all fits in one code, the block shrinks to the data (to a multiple of 4),
// so a short line of text makes a small code instead of one padded out to a full dense block.
const blockFor = (len: number, size: number) =>
  blocksFor(len, SIZES[size].block) === 1 ? Math.max(4, Math.ceil(len / 4) * 4) : SIZES[size].block

// ponytail: elimination is O(u^3) in the u unsolved blocks, so it only runs below this cap (tens of ms);
// above it, peeling alone shrinks u until elimination can take over. Raising it helps very large, very
// lossy transfers at the cost of receiver CPU.
const ELIMINATE_MAX = 400

// Robust soliton degree distribution (Luby), as a cumulative table per block count.
const cdfs = new Map<number, number[]>()
function degreeCdf(k: number) {
  let cdf = cdfs.get(k)
  if (cdf) return cdf
  const c = 0.1, delta = 0.5
  const R = c * Math.log(k / delta) * Math.sqrt(k)
  const pivot = Math.max(1, Math.min(k, Math.round(k / R)))
  const mu = Array.from({ length: k + 1 }, (_, d) => {
    if (d === 0) return 0
    const rho = d === 1 ? 1 / k : 1 / (d * (d - 1))
    const tau = d < pivot ? R / (d * k) : d === pivot ? (R * Math.log(R / delta)) / k : 0
    return rho + Math.max(0, tau)
  })
  const z = mu.reduce((a, b) => a + b, 0)
  let acc = 0
  cdf = mu.map((m) => (acc += m / z))
  cdfs.set(k, cdf)
  return cdf
}

// Which blocks code `sym` combines. Sender and receiver both derive it from sym alone.
// Degrees (measured in the test's simulated-loss runs, codes read per block):
// - up to ELIMINATE_MAX blocks, elimination always applies, so dense codes (each block with odds 1/2) are
//   near-optimal: about the number of missing blocks plus two.
// - above that, half robust soliton (low degrees, which peeling needs while many blocks are missing) and half
//   log-uniform (some high degrees, which still touch the last few missing blocks for elimination to finish).
export function neighbours(sym: number, k: number) {
  if (sym < k) return [sym]
  let s = (sym * 0x9e3779b1) >>> 0 // mulberry32, seeded from sym
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  if (k <= ELIMINATE_MAX) {
    const picked = []
    for (let b = 0; b < k; b++) if (rand() < 0.5) picked.push(b)
    return picked.length ? picked : [Math.floor(rand() * k)]
  }
  let d = 1
  if (rand() < 0.5) {
    const cdf = degreeCdf(k), u = rand()
    while (d < k && cdf[d] < u) d++
  } else d = Math.min(k, Math.floor(Math.exp(rand() * Math.log(k + 1))))
  const all = Array.from({ length: k }, (_, i) => i) // partial Fisher-Yates: d distinct blocks
  for (let i = 0; i < d; i++) {
    const j = i + Math.floor(rand() * (k - i))
    ;[all[i], all[j]] = [all[j], all[i]]
  }
  return all.slice(0, d)
}

const xorInto = (a: Uint8Array, b: Uint8Array) => {
  for (let i = 0; i < a.length; i++) a[i] ^= b[i]
}

export function encode(data: Uint8Array, kind: Kind = 't', size = 0) {
  const BLOCK = blockFor(data.length, size)
  const id = Math.random().toString(36).slice(2, 6)
  const crc = checksum(data)
  const k = blocksFor(data.length, BLOCK)
  const padded = new Uint8Array(k * BLOCK)
  padded.set(data)
  const block = (i: number) => padded.subarray(i * BLOCK, (i + 1) * BLOCK)
  return {
    id,
    crc,
    bytes: data.length,
    k,
    // Body of code `sym`; stamp() adds the display sequence number when it's shown.
    frame(sym: number) {
      const out = new Uint8Array(BLOCK)
      for (const b of neighbours(sym, k)) xorInto(out, block(b))
      return `${id}|${sym.toString(36)}|${data.length}|${crc}|${kind}|${size}|${toB45(out)}`
    },
  }
}

export const stamp = (body: string, seq: number, mode = 0) => `QRR5|${mode.toString(36)}|${seq.toString(36)}|${body}`

type Pending = { nbrs: Set<number>; data: Uint8Array }
export type Rx = {
  id: string
  kind: Kind
  len: number
  crc: string
  k: number
  block: number // bytes per block
  blocks: (Uint8Array | undefined)[]
  got: number // blocks solved
  syms: Set<number> // codes taken in
  waiting: Map<number, Pending[]> // unsolved block -> codes that still involve it
  pending: Pending[] // codes not yet solved, for elimination
  tried: number // equations at the last elimination attempt
}
export type Done = { data: Bytes; crc: string | null; ok: boolean; kind: Kind }

function solve(rx: Rx, first: number, data: Uint8Array) {
  const queue: [number, Uint8Array][] = [[first, data]]
  while (queue.length) {
    const [b, d] = queue.pop()!
    if (rx.blocks[b]) continue
    rx.blocks[b] = d
    rx.got++
    for (const p of rx.waiting.get(b) ?? []) {
      if (!p.nbrs.delete(b)) continue
      xorInto(p.data, d)
      if (p.nbrs.size === 1) {
        const [last] = p.nbrs
        p.nbrs.clear()
        queue.push([last, p.data])
      }
    }
    rx.waiting.delete(b)
  }
}

// Take in one code. Returns whether it taught the receiver anything.
function absorb(rx: Rx, sym: number, data: Uint8Array) {
  if (rx.syms.has(sym)) return false
  rx.syms.add(sym)
  const nbrs = new Set<number>()
  for (const b of neighbours(sym, rx.k)) {
    const known = rx.blocks[b]
    if (known) xorInto(data, known)
    else nbrs.add(b)
  }
  if (nbrs.size === 1) solve(rx, [...nbrs][0], data)
  else if (nbrs.size > 1) {
    const p = { nbrs, data }
    for (const b of nbrs) {
      const list = rx.waiting.get(b)
      if (list) list.push(p)
      else rx.waiting.set(b, [p])
    }
    rx.pending.push(p)
  }
  if (rx.got < rx.k && rx.k - rx.got <= ELIMINATE_MAX) eliminate(rx)
  return true
}

// Peeling stalls near the end on codes that each still miss two or more blocks. Solving the remaining
// unknowns together as XOR equations (Gaussian elimination over GF(2)) finishes with almost no extra codes.
function eliminate(rx: Rx) {
  rx.pending = rx.pending.filter((p) => p.nbrs.size > 1)
  const unknown: number[] = []
  rx.blocks.forEach((b, i) => b || unknown.push(i))
  const u = unknown.length
  // Wait for enough equations, and after a failed try for a few more, so it doesn't rerun on every code.
  if (rx.pending.length < u || rx.pending.length - rx.tried < Math.max(1, u / 10)) return
  rx.tried = rx.pending.length
  const eqs = rx.pending.slice(-(u + 64)) // the newest are enough; more only cost time
  const col = new Map(unknown.map((b, i) => [b, i]))
  const W = (u + 31) >>> 5
  const rows = eqs.map((p) => {
    const bits = new Uint32Array(W)
    for (const b of p.nbrs) {
      const c = col.get(b)!
      bits[c >>> 5] |= 1 << (c & 31)
    }
    return { bits, data: new Uint32Array(p.data.slice().buffer) } // blocks are multiples of 4 bytes
  })
  const pivot: number[] = []
  let r = 0
  for (let c = 0; c < u && r < rows.length; c++) {
    const w = c >>> 5, m = 1 << (c & 31)
    let p = r
    while (p < rows.length && !(rows[p].bits[w] & m)) p++
    if (p === rows.length) continue
    ;[rows[r], rows[p]] = [rows[p], rows[r]]
    const piv = rows[r]
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      if (i === r || !(row.bits[w] & m)) continue
      for (let j = 0; j < W; j++) row.bits[j] ^= piv.bits[j]
      for (let j = 0; j < row.data.length; j++) row.data[j] ^= piv.data[j]
    }
    pivot[c] = r++
  }
  // Fully reduced: a row left with a single unknown has solved it.
  for (let c = 0; c < u; c++) {
    const row = rows[pivot[c] ?? -1]
    if (row && row.bits.reduce((n, x) => n + (x ? 1 : 0), 0) === 1 && (row.bits[c >>> 5] & (row.bits[c >>> 5] - 1)) === 0)
      solve(rx, unknown[c], new Uint8Array(row.data.buffer))
  }
}

type Got = { rx: Rx | null; done?: Done; changed?: boolean; seq?: number; sym?: number; mode?: number }

// Feed one scanned string. Returns the receive state (updated in place), whether the code was new,
// the result once complete, and the code's display sequence number and code number (for read-rate stats).
export function receive(rx: Rx | null, raw: string): Got {
  const m = HEAD.exec(raw)
  // A plain QR code from anywhere: take its text as it is.
  if (!m) return { rx: null, done: { data: new TextEncoder().encode(raw), crc: null, ok: true, kind: 't' } }
  const [head, md, s, id, sy, n, crc, kind, sz] = m as unknown as [string, string, string, string, string, string, string, Kind, string]
  const len = Number(n), block = SIZES[Number(sz)] && blockFor(len, Number(sz))
  const mode = parseInt(md, 36), seq = parseInt(s, 36), sym = parseInt(sy, 36), k = blocksFor(len, block)
  let data: Uint8Array
  try {
    data = fromB45(raw.slice(head.length))
  } catch {
    return { rx }
  }
  if (!block || data.length !== block || k > MAX_BLOCKS) return { rx } // malformed frame, ignore
  const cur: Rx = rx?.id === id ? rx : { id, kind, len, crc, k, block, blocks: Array(k).fill(undefined), got: 0, syms: new Set(), waiting: new Map(), pending: [], tried: 0 }
  const changed = absorb(cur, sym, data)
  if (cur.got < k) return { rx: cur, changed, seq, sym, mode }
  const all = new Uint8Array(k * block)
  cur.blocks.forEach((b, i) => all.set(b!, i * block))
  const out = all.slice(0, len)
  return { rx: null, done: { data: out, crc, ok: checksum(out) === crc, kind }, changed, seq, sym, mode }
}
