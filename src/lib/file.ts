// File payload bytes: <compressed 0|1>\n<encoded name>\n<mime>\n<bytes>
type Bytes = Uint8Array<ArrayBuffer>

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
  return all
}

export async function unpackFile(all: Uint8Array) {
  let end = -1
  for (let k = 0; k < 3; k++) end = all.indexOf(10, end + 1) // the header is three \n-terminated lines
  if (end < 0) throw new Error('bad file payload')
  const [z, name, type] = new TextDecoder().decode(all.subarray(0, end)).split('\n')
  let bytes: Bytes = all.slice(end + 1)
  if (z === '1') bytes = await through(bytes, new DecompressionStream('deflate-raw'))
  return new File([bytes], decodeURIComponent(name), { type: type || 'application/octet-stream' })
}
