// Run: npm test
import assert from 'node:assert/strict'
import { unpackFile, packFile } from './file.ts'
import { checksum, encode, receive, type Done, type Kind, type Rx } from './protocol.ts'

assert.equal(checksum('123456789'), 'cbf43926') // standard CRC32 check value

const roundtrip = (text: string, kind?: Kind, max?: number, order?: (f: string[]) => string[]) => {
  const { frames } = encode(text, kind, max)
  let rx: Rx | null = null, done: Done | undefined
  for (const f of order ? order(frames) : frames) ({ rx, done } = receive(rx, f))
  return { frames, done }
}

const single = roundtrip('hunter2|with|pipes')
assert.equal(single.frames.length, 1)
assert.deepEqual(single.done, { text: 'hunter2|with|pipes', crc: checksum('hunter2|with|pipes'), ok: true, kind: 't' })

const big = 'héllo 👋 wörld '.repeat(200)
const multi = roundtrip(big, 't', 100, (f) => [...f.slice(3), f[1], f[1], f[0], f[2]].reverse()) // shuffled + dupes
assert.ok(multi.frames.length > 1)
for (const f of multi.frames) assert.ok(new TextEncoder().encode(f.split('|').slice(6).join('|')).length <= 100)
assert.equal(multi.done?.text, big)
assert.equal(multi.done?.ok, true)

// corrupted chunk -> checksum fails
const { frames } = encode('abcdefghij', 't', 4)
frames[1] = frames[1].replace(/[^|]+$/, 'XXXX')
let rx: Rx | null = null, done: Done | undefined
for (const f of frames) ({ rx, done } = receive(rx, f))
assert.equal(done?.ok, false)

assert.deepEqual(receive(null, 'https://example.com').done, { text: 'https://example.com', crc: null, ok: true, kind: 't' })

// files: compressible text and incompressible bytes both survive the trip, name and type intact
for (const bytes of [new TextEncoder().encode('{"a":1}\n'.repeat(500)), crypto.getRandomValues(new Uint8Array(3000))]) {
  const sent = new File([bytes], 'my file\nü.bin', { type: 'image/png' })
  const r = roundtrip(await packFile(sent), 'f')
  assert.equal(r.done?.kind, 'f')
  assert.equal(r.done?.ok, true)
  const got = await unpackFile(r.done!.text)
  assert.equal(got.name, sent.name)
  assert.equal(got.type, 'image/png')
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()), bytes)
}

console.log('protocol ok')
