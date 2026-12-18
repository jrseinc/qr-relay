// Frame: QRR2|<seq>|<id>|<index>|<total>|<crc32 of whole payload>|<kind t=text f=file>|<chunk text>
// seq (base 36) counts every code the sender displays, so the receiver can tell exactly how many it missed.
const HEAD = /^QRR2\|([0-9a-z]+)\|([a-z0-9]+)\|(\d+)\|(\d+)\|([0-9a-f]{8})\|([tf])\|/
export const CHUNK_BYTES = 500
// File chunks are base45, which QR stores in its compact alphanumeric mode: 990 characters (660 bytes of file)
// make a version 18 code at error correction L, the same density as a 500-byte text chunk at M.
export const FILE_CHUNK = 990
// Frames are shown on a screen, a clean signal, so low error correction buys about 30% more data per code.
export const FRAME_ECL = 'L'
export const MAX_FRAMES = 10_000 // ~6.6 MB of file
export type Kind = 't' | 'f'

const TABLE = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})

// CRC32, not SHA-256: crypto.subtle is missing on plain-http LAN pages (phone via dev server).
export function checksum(text: string) {
  let c = ~0
  for (const b of new TextEncoder().encode(text)) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (~c >>> 0).toString(16).padStart(8, '0')
}

const utf8Len = (cp: number) => (cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4)

// Split on code points so no chunk ends mid-character.
function split(text: string, max: number) {
  const out: string[] = []
  let cur = '', size = 0
  for (const ch of text) {
    const b = utf8Len(ch.codePointAt(0)!)
    if (size + b > max && cur) { out.push(cur); cur = ''; size = 0 }
    cur += ch
    size += b
  }
  out.push(cur)
  return out
}

export function encode(text: string, kind: Kind = 't', max = CHUNK_BYTES) {
  const id = Math.random().toString(36).slice(2, 6)
  const crc = checksum(text)
  const chunks = split(text, max)
  return {
    id,
    crc,
    bytes: new TextEncoder().encode(text).length,
    // Frame bodies; stamp() adds the display sequence number when a code is shown.
    frames: chunks.map((c, i) => `${id}|${i}|${chunks.length}|${crc}|${kind}|${c}`),
  }
}

export const stamp = (body: string, seq: number) => `QRR2|${seq.toString(36)}|${body}`

export type Rx = { id: string; total: number; crc: string; kind: Kind; parts: (string | undefined)[] }
export type Done = { text: string; crc: string | null; ok: boolean; kind: Kind }

type Got = { rx: Rx | null; done?: Done; seq?: number; index?: number }

// Feed one scanned string. Returns the updated receive state, plus the result once complete,
// and the frame's display sequence number and chunk index (for the receiver's read-rate stats).
export function receive(rx: Rx | null, raw: string): Got {
  const m = HEAD.exec(raw)
  if (!m) return { rx: null, done: { text: raw, crc: null, ok: true, kind: 't' } } // plain QR from anywhere
  const [head, s, id, i, n, crc, kind] = m as unknown as [string, string, string, string, string, string, Kind]
  const total = Number(n), seq = parseInt(s, 36), index = Number(i)
  if (index >= total || total > MAX_FRAMES) return { rx } // malformed frame, ignore
  const base = rx?.id === id ? rx : { id, total, crc, kind, parts: Array<string | undefined>(total).fill(undefined) }
  if (base.parts[index] !== undefined) return { rx: base, seq, index } // duplicate frame
  const parts = base.parts.slice()
  parts[index] = raw.slice(head.length)
  const next = { ...base, parts }
  if (parts.includes(undefined)) return { rx: next, seq, index }
  const text = next.parts.join('')
  return { rx: null, done: { text, crc, ok: checksum(text) === crc, kind: next.kind }, seq, index }
}
