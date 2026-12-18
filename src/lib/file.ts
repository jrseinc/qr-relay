// File payload, sent as base45 (RFC 9285) of: <compressed 0|1>\n<encoded name>\n<mime>\n<bytes>
// Base45 uses only QR's alphanumeric alphabet, which packs 5.5 bits a character against 8 for base64 in byte mode.
type Bytes = Uint8Array<ArrayBuffer>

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
const through = async (b: Bytes, t: CompressionStream | DecompressionStream): Promise<Bytes> =>
  new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(t)).arrayBuffer())

export async function packFile(file: File) {
  const raw = new Uint8Array(await file.arrayBuffer())
  const z = await through(raw, new CompressionStream('deflate-raw'))
  const small = z.length < raw.length // photos and videos are already compressed; text files shrink a lot
  const head = new TextEncoder().encode(`${small ? 1 : 0}\n${encodeURIComponent(file.name)}\n${file.type}\n`)
  const body = small ? z : raw
  const all = new Uint8Array(head.length + body.length)
  all.set(head)
  all.set(body, head.length)
  return toB45(all)
}

export async function unpackFile(payload: string) {
  const all = fromB45(payload)
  let end = -1
  for (let k = 0; k < 3; k++) end = all.indexOf(10, end + 1) // the header is three \n-terminated lines
  if (end < 0) throw new Error('bad file payload')
  const [z, name, type] = new TextDecoder().decode(all.subarray(0, end)).split('\n')
  let bytes: Bytes = all.slice(end + 1)
  if (z === '1') bytes = await through(bytes, new DecompressionStream('deflate-raw'))
  return new File([bytes], decodeURIComponent(name), { type: type || 'application/octet-stream' })
}
