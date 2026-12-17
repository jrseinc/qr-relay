// File payload, sent as text: <compressed 0|1>\n<encoded name>\n<mime>\n<base64 bytes>
type Bytes = Uint8Array<ArrayBuffer>

const toB64 = (b: Bytes) => {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
const fromB64 = (s: string): Bytes => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const through = async (b: Bytes, t: CompressionStream | DecompressionStream): Promise<Bytes> =>
  new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(t)).arrayBuffer())

export async function packFile(file: File) {
  const raw = new Uint8Array(await file.arrayBuffer())
  const z = await through(raw, new CompressionStream('deflate-raw'))
  const small = z.length < raw.length // photos and videos are already compressed; text files shrink a lot
  return `${small ? 1 : 0}\n${encodeURIComponent(file.name)}\n${file.type}\n${toB64(small ? z : raw)}`
}

export async function unpackFile(payload: string) {
  const [z, name, type, data] = payload.split('\n')
  let bytes = fromB64(data)
  if (z === '1') bytes = await through(bytes, new DecompressionStream('deflate-raw'))
  return new File([bytes], decodeURIComponent(name), { type: type || 'application/octet-stream' })
}
