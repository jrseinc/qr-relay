// Receiver's background thread: reads QR codes from camera frames and runs the fountain decoder, so neither
// holds up the page, and the camera loop keeps handing over frames while a big elimination runs.
import { receive, type Done, type Rx } from './protocol.ts'

// What the page needs of the decoder: which blocks are solved (1) and how many codes it has taken in.
export type View = { id: string; k: number; got: number; syms: number; blocks: Uint8Array }
export type Ev = { seq: number; sym: number; mode: number; changed: boolean }
export type In = { frame: ImageBitmap } | { codes: string[] }
// Replies: first { native }, then one per message. view is left out when nothing was read, and null once done.
export type Out = { native: boolean } | { frame: boolean; events: Ev[]; view?: View | null; done?: Done }

// Two detectors, so two camera frames can be read at once (measured: about 1.7× the frames a second of one).
const ready = (async () =>
  'BarcodeDetector' in self && (await BarcodeDetector.getSupportedFormats()).includes('qr_code')
    ? [0, 1].map(() => new BarcodeDetector({ formats: ['qr_code'] }))
    : null)()
ready.then((d) => self.postMessage({ native: !!d } satisfies Out))

let rx: Rx | null = null
let finished = false
let turn = 0

self.onmessage = async ({ data }: MessageEvent<In>) => {
  let codes: string[] = []
  if ('frame' in data) {
    const d = (await ready)!
    codes = await d[turn++ % d.length].detect(data.frame).then((r) => r.map((c) => c.rawValue), () => [])
    data.frame.close()
  } else codes = data.codes
  const events: Ev[] = []
  let done: Done | undefined
  for (const c of finished ? [] : codes) {
    const res = receive(rx, c)
    rx = res.rx
    if (res.seq !== undefined && res.sym !== undefined) events.push({ seq: res.seq, sym: res.sym, mode: res.mode ?? 0, changed: !!res.changed })
    if (res.done) {
      done = res.done
      finished = true // later frames may still hold codes of this transfer: don't start it over
    }
  }
  const view = done ? null : rx && codes.length ? { id: rx.id, k: rx.k, got: rx.got, syms: rx.syms.size, blocks: Uint8Array.from(rx.blocks, (b) => (b ? 1 : 0)) } : undefined
  self.postMessage({ frame: 'frame' in data, events, view, done } satisfies Out, { transfer: done ? [done.data.buffer] : [] })
}
