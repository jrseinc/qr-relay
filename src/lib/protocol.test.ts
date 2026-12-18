// Run: npm test
import assert from 'node:assert/strict'
import QRCode from 'qrcode'
import { packFile, unpackFile } from './file.ts'
import { BLOCK, checksum, SIZES, encode, FRAME_ECL, fromB45, receive, stamp, toB45, type Done, type Rx } from './protocol.ts'

assert.equal(checksum('123456789'), 'cbf43926') // standard CRC32 check value
const utf8 = (t: string) => new TextEncoder().encode(t)
const text = (d?: Done) => new TextDecoder().decode(d?.data)

// base45: RFC 9285 vectors, and every byte value both ways
assert.equal(toB45(utf8('AB')), 'BB8')
assert.equal(toB45(utf8('Hello!!')), '%69 VD92EX0')
assert.equal(toB45(utf8('base-45')), 'UJCLQE7W581')
const every = Uint8Array.from({ length: 257 }, (_, i) => (i * 7) % 256)
assert.deepEqual(fromB45(toB45(every)), every)

// Feed codes sym = 0, 1, 2, … to a receiver until it's done; `lost(sym)` drops codes the camera missed.
function transfer(data: Uint8Array, lost: (sym: number) => boolean = () => false, kind: 't' | 'f' = 't') {
  const enc = encode(data, kind)
  let rx: Rx | null = null, done: Done | undefined, sym = 0, read = 0
  for (; !done && sym < enc.k * 5; sym++) {
    if (lost(sym)) continue
    read++
    ;({ rx, done } = receive(rx, stamp(enc.frame(sym), sym)))
  }
  return { enc, done, shown: sym, read }
}

// short text: one code
const one = transfer(utf8('hunter2|with|pipes'))
assert.equal(one.enc.k, 1)
assert.equal(one.shown, 1)
assert.deepEqual(one.done, { data: utf8('hunter2|with|pipes'), crc: checksum('hunter2|with|pipes'), ok: true, kind: 't' })

// longer text, no losses: the plain pass alone, exactly k codes
const big = 'héllo 👋 wörld '.repeat(400)
const clean = transfer(utf8(big))
assert.ok(clean.enc.k > 5)
assert.equal(clean.shown, clean.enc.k)
assert.equal(text(clean.done), big)
assert.equal(clean.done?.ok, true)

// out of order, with duplicates: still fine
{
  const enc = encode(utf8(big))
  let rx: Rx | null = null, done: Done | undefined
  for (const s of [enc.k + 3, 4, 4, enc.k + 9, 0, 2, 1, 3, 6, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].slice(0, enc.k + 8))
    if (!done) ({ rx, done } = receive(rx, stamp(enc.frame(s), 100 + s)))
  assert.equal(text(done), big)
}

// THE POINT: with codes missed, recovery codes make up for them, at little more than one code each.
// Simulated camera that misses a share of codes at random; measured on several sizes and loss rates.
let seed = 7
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
for (const blocks of [10, 100, 1000]) {
  const data = Uint8Array.from({ length: blocks * BLOCK - 17 }, () => Math.floor(rand() * 256))
  for (const loss of [0.1, 0.3]) {
    const runs = blocks === 1000 ? 3 : 10
    let worst = 0, sum = 0
    for (let run = 0; run < runs; run++) {
      const r = transfer(data, () => rand() < loss, 'f')
      assert.ok(r.done?.ok, `k=${blocks} loss=${loss}`)
      assert.deepEqual(r.done!.data, data)
      worst = Math.max(worst, r.read)
      sum += r.read
    }
    // Codes read beyond the k a perfect code needs. A plain loop needs far more at these losses: every miss
    // waits a whole loop. Allow 20%, plus a few codes for tiny transfers.
    assert.ok(worst - blocks <= 0.2 * blocks + 6, `k=${blocks} loss=${loss}: read ${worst} codes`)
    console.log(`  ${blocks} blocks, ${loss * 100}% of codes missed: read ${(sum / runs / blocks).toFixed(2)} codes per block on average, worst ${(worst / blocks).toFixed(2)}`)
  }
}

// corrupted code -> checksum fails, never a silently wrong result
{
  const enc = encode(utf8(big))
  let rx: Rx | null = null, done: Done | undefined
  for (let s = 0; !done && s < enc.k; s++) {
    let f = stamp(enc.frame(s), s)
    if (s === 1) f = f.slice(0, -6) + (f.endsWith('000000') ? '111111' : '000000')
    ;({ rx, done } = receive(rx, f))
  }
  assert.equal(done?.ok, false)
}

assert.deepEqual(receive(null, 'https://example.com').done, { data: utf8('https://example.com'), crc: null, ok: true, kind: 't' })

// files: compressible text and incompressible bytes both survive the trip, name and type intact
for (const bytes of [utf8('{"a":1}\n'.repeat(500)), crypto.getRandomValues(new Uint8Array(3000))]) {
  const sent = new File([bytes], 'my file\nü.bin', { type: 'image/png' })
  const r = transfer(await packFile(sent), (s) => s % 3 === 1, 'f')
  assert.equal(r.done?.kind, 'f')
  assert.equal(r.done?.ok, true)
  const got = await unpackFile(r.done!.data)
  assert.equal(got.name, sent.name)
  assert.equal(got.type, 'image/png')
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()), bytes)
}

// every size's full code fits its QR version, with worst-case numbers in the header
// (a 10,000-block file, shown for hours), and round-trips
for (const [size, { version, block }] of SIZES.entries()) {
  const noise = new Uint8Array(10_000 * block)
  for (let i = 0, x = 1; i < noise.length; i++) noise[i] = (x = (x * 1103515245 + 12345) >>> 0) >>> 24 // varied bytes, like real data
  const enc = encode(noise, 'f', size)
  assert.equal(QRCode.create(stamp(enc.frame(36 ** 4), 36 ** 5 - 1, 35), { errorCorrectionLevel: FRAME_ECL }).version, version)
  const small = encode(noise.subarray(0, 3 * block + 5), 't', size)
  let rx: Rx | null = null, done: Done | undefined
  for (let s = 0; !done && s < 20; s++) ({ rx, done } = receive(rx, stamp(small.frame(s), s)))
  assert.ok(done?.ok && done.data.length === 3 * block + 5, `size ${size} round trip`)
}

// a one-line text makes a small code, not one padded out to a full block, and still verifies
{
  const enc = encode(new TextEncoder().encode('Meet me at the north gate at seven.'), 't')
  const f = stamp(enc.frame(0), 0)
  assert.ok(QRCode.create(f, { errorCorrectionLevel: FRAME_ECL }).version <= 5, 'small code')
  const { done } = receive(null, f)
  assert.ok(done?.ok && new TextDecoder().decode(done.data) === 'Meet me at the north gate at seven.')
}

// receive reports each code's display sequence number and code number
{
  const enc = encode(utf8('x'.repeat(3000)))
  const r = receive(null, stamp(enc.frame(2), 1234, 7))
  assert.deepEqual([r.seq, r.sym, r.changed, r.mode], [1234, 2, true, 7])
}

console.log('protocol ok')
