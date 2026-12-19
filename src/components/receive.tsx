import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, ExternalLink, RotateCcw, ShieldAlert, Volume2, VolumeX } from 'lucide-react'
import QrScanner from 'qr-scanner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { FilePreview } from '@/components/file-preview'
import { SenderLink } from '@/components/qr'
import { unpackFile } from '@/lib/file'
import type { Done } from '@/lib/protocol'
import type { In, Out, View as Rx } from '@/lib/scan.worker'
import { MAX_ASK, messageBytes, modulate, tagOf, TUNE } from '@/lib/sound'
import { decide, LADDER, tuner, type Tuner } from '@/lib/auto'
import { cn, fmtDuration } from '@/lib/utils'

// Native detector returns every code in the frame, so the sender can show several at once.
// Chrome and Edge have it; elsewhere qr-scanner reads one code at a time and can't untangle several.
async function nativeDetector() {
  if (!('BarcodeDetector' in window)) return null
  return (await BarcodeDetector.getSupportedFormats()).includes('qr_code') ? new BarcodeDetector({ formats: ['qr_code'] }) : null
}

// What the camera has read of the codes the sender showed, from their display sequence numbers,
// and which blocks the sender's plain pass has already shown without the camera catching them.
type Track = {
  id: string
  seen: Set<number> // sequence numbers read
  lo: number
  hi: number
  cursor: number | null // block the plain pass last showed
  start: number | null // first block of the pass the camera saw; earlier ones were shown before scanning began
  missed: Set<number> // blocks shown but not received, oldest first
  asked: Map<number, number> // block -> when we asked for it by sound
}
const IN_FLIGHT = 2 // camera frames being read at once in the background; more only queue up in the detector
const REDRAW_MS = 100 // the squares can number thousands: redraw at most this often, not once per frame
const RECENT = 100 // the live read rate covers the last this-many codes shown
const RETRY_MS = 4000 // ask again for a block that still hasn't arrived

function note(t: Track, rx: Rx, seq: number, sym: number) {
  if (seq < t.lo - 8) Object.assign(t, { seen: new Set(), lo: seq, hi: seq }) // the sender restarted its count
  t.seen.add(seq)
  t.lo = Math.min(t.lo, seq)
  t.hi = Math.max(t.hi, seq)
  if (t.asked.delete(sym)) return // a replay we asked for: says nothing about where the pass is
  // Codes 0..k-1 are the plain pass, shown in order; anything after is a recovery code, so the pass is over.
  // Scanning can start anywhere, even after the pass (a recovery code): nothing before that point counts as missed.
  const upTo = Math.min(sym, rx.k)
  t.start ??= upTo
  for (let b = t.cursor === null ? upTo : t.cursor + 1; b < upTo; b++) if (!rx.blocks[b]) t.missed.add(b)
  t.cursor = Math.max(t.cursor ?? -1, Math.min(sym, rx.k - 1))
}

function rates(t: Track, rx: Rx) {
  for (const b of t.missed) if (rx.blocks[b]) t.missed.delete(b) // solved since, directly or by recovery codes
  let recent = 0
  for (let s = Math.max(t.lo, t.hi - RECENT + 1); s <= t.hi; s++) if (t.seen.has(s)) recent++
  return {
    shown: t.hi - t.lo + 1, read: t.seen.size, recentShown: Math.min(RECENT, t.hi - t.lo + 1), recent,
    missed: new Set(t.missed), start: t.start ?? 0, cursor: t.cursor ?? -1,
  }
}

// Auto speed, receiver side: measure each level the sender reports, and pick the next one.
type Auto = {
  tuner: Tuner
  win: { level: number; t0: number; lo: number; hi: number } | null // codes seen at the sender's current level
  target: number | null // level we've asked the sender for
  sentAt: number
}
const TUNE_RETRY_MS = 3000 // repeat the command until the sender's codes show the new level

function noteAuto(a: Auto, t: Track, level: number, seq: number, now: number) {
  // Late codes from the previous level can still trickle in: only switch windows to the level we asked for.
  if (a.win?.level !== level) {
    if (a.win && a.target !== null && level !== a.target) return
    a.win = { level, t0: now, lo: seq, hi: seq }
    if (a.target === level) a.target = null
  }
  a.win.lo = Math.min(a.win.lo, seq)
  a.win.hi = Math.max(a.win.hi, seq)
  if (a.target !== null) return // waiting for the sender to switch
  let read = 0
  for (let s = a.win.lo; s <= a.win.hi; s++) if (t.seen.has(s)) read++
  const next = decide(a.tuner, { level, shown: a.win.hi - a.win.lo + 1, read, ms: now - a.win.t0 }, now)
  if (next !== null && next !== level) a.target = next
}

export function Receive() {
  const video = useRef<HTMLVideoElement>(null)
  const rxRef = useRef<Rx | null>(null)
  const started = useRef(0)
  const [rx, setRx] = useState<Rx | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [left, setLeft] = useState(0)
  const [camError, setError] = useState('')
  const [cam, setCam] = useState('')
  const track = useRef<Track | null>(null)
  const [stats, setStats] = useState<ReturnType<typeof rates> | null>(null)
  const [speaker, setSpeaker] = useState<AudioContext | null>(null)
  const [asking, setAsking] = useState<number[]>([])
  const auto = useRef<Auto>({ tuner: tuner(), win: null, target: null, sentAt: 0 })
  const [autoView, setAutoView] = useState<{ level: number; target: number | null; readPerS: number } | null>(null)
  const error = window.isSecureContext
    ? camError
    : 'The camera only works on HTTPS or localhost. Open this page on the receiver via localhost, or deploy it with HTTPS.'

  useEffect(() => {
    if (done || !window.isSecureContext) return
    // Results arrive per camera frame; the screen state is gathered here and drawn every REDRAW_MS.
    const next: { rx?: Rx | null; stats?: ReturnType<typeof rates>; autoView?: NonNullable<typeof autoView>; left?: number } = {}
    let redraw = 0
    const flush = () => {
      redraw = 0
      if (next.rx !== undefined) setRx(next.rx)
      if (next.stats) setStats(next.stats)
      if (next.autoView) setAutoView(next.autoView)
      if (next.left !== undefined) setLeft(next.left)
      for (const key of Object.keys(next)) delete next[key as keyof typeof next]
    }
    const onResult = ({ events, view, done }: Extract<Out, { events: unknown }>) => {
      if (view && view.id !== rxRef.current?.id) started.current = performance.now()
      for (const e of view ? events : []) {
        if (view!.id !== track.current?.id)
          track.current = { id: view!.id, seen: new Set(), lo: e.seq, hi: e.seq, cursor: null, start: null, missed: new Set(), asked: new Map() }
        note(track.current, view!, e.seq, e.sym)
        if (e.mode) {
          // The sender is on Auto, showing level mode - 1.
          const a = auto.current, now = performance.now()
          noteAuto(a, track.current, e.mode - 1, e.seq, now)
          const w = a.win!
          let read = 0
          for (let s = w.lo; s <= w.hi; s++) if (track.current.seen.has(s)) read++
          next.autoView = { level: w.level, target: a.target, readPerS: now - w.t0 > 500 ? (read * 1000) / (now - w.t0) : 0 }
        }
      }
      if (view && track.current) next.stats = rates(track.current, view)
      if (view && events.some((e) => e.changed)) {
        // Time left from the rate new codes have arrived; about k codes (plus a few percent) finish the job.
        next.left = view.syms > 1 ? (Math.max(0, view.k * 1.03 - view.syms) * (performance.now() - started.current)) / view.syms : 0
      }
      if (view !== undefined) {
        next.rx = view
        rxRef.current = view
      }
      if (done) {
        flush()
        setDone(done)
      } else if (!redraw) redraw = window.setTimeout(flush, REDRAW_MS)
    }
    let live = true
    const worker = new Worker(new URL('../lib/scan.worker.ts', import.meta.url), { type: 'module' })
    const native = new Promise<boolean>((res) => {
      worker.onmessage = ({ data }: MessageEvent<Out>) => ('native' in data ? res(data.native) : live && onResult(data))
    })
    let stream: MediaStream | undefined
    let engine: ReturnType<typeof QrScanner.createQrEngine> | undefined
    ;(async () => {
      // 60 fps where the camera has it: each code needs about two clean camera frames, so the frame rate caps the speed.
      const want = { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } }
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: want })
      if (!live) return stream.getTracks().forEach((t) => t.stop())
      const track = stream.getVideoTracks()[0]
      // "ideal" weighs frame rate against size, so a camera with 1080p at 30 fps and 720p at 60 is often opened at
      // 1080p 30. Where it lists 60 fps, insist on it (the sharpest mode that keeps it); if refused, keep the best it gave.
      if ((track.getCapabilities?.().frameRate?.max ?? 0) >= 59 && (track.getSettings().frameRate ?? 0) < 59)
        await track.applyConstraints({ ...want, frameRate: { min: 59 } }).catch(() => {})
      const v = video.current!
      const { width, height, frameRate } = track.getSettings()
      setCam(`Camera: ${width}×${height} at ${Math.round(frameRate ?? 0)} fps${(await native) ? `, reading ${IN_FLIGHT} frames at once in the background` : ''}`)
      v.srcObject = stream
      await v.play()
      const nextFrame = () => new Promise((r) => ('requestVideoFrameCallback' in v ? v.requestVideoFrameCallback(r) : requestAnimationFrame(r)))
      if (await native) {
        // Background reading: hand over each new camera frame, up to IN_FLIGHT at once; skip frames while all are busy.
        let busy = 0
        worker.addEventListener('message', ({ data }: MessageEvent<Out>) => 'frame' in data && data.frame && busy--)
        while (live) {
          await nextFrame()
          if (busy >= IN_FLIGHT) continue
          busy++
          createImageBitmap(v).then(
            (frame) => (live ? worker.postMessage({ frame } satisfies In, [frame]) : frame.close()),
            () => busy--,
          )
        }
        return
      }
      // No detector in the worker: read here (native in the page, else qr-scanner), decode in the worker.
      const page = await nativeDetector()
      if (!page) engine = QrScanner.createQrEngine()
      const work = document.createElement('canvas')
      while (live) {
        const codes = page
          ? (await page.detect(v).catch(() => [])).map((c) => c.rawValue)
          : await QrScanner.scanImage(v, {
              qrEngine: engine,
              canvas: work,
              returnDetailedScanResult: true,
              // Whole frame at full resolution: dense codes don't survive the default 400px downscale.
              scanRegion: { x: 0, y: 0, width: v.videoWidth, height: v.videoHeight, downScaledWidth: v.videoWidth, downScaledHeight: v.videoHeight },
            }).then((r) => [r.data], () => [])
        if (!live) break
        if (codes.length) worker.postMessage({ codes } satisfies In)
        // Wait for the camera's next frame, not the screen's: no time spent rescanning a frame already read.
        await nextFrame()
      }
    })().catch((e) => live && setError(`Couldn't start the camera: ${e}`))
    return () => {
      live = false
      clearTimeout(redraw)
      worker.terminate()
      stream?.getTracks().forEach((t) => t.stop())
      engine?.then((e) => e instanceof Worker && e.terminate())
    }
  }, [done])

  // Speaker side of the sound back-channel: tell an Auto sender its level, and ask for the oldest missed blocks.
  useEffect(() => {
    if (!speaker || done) return
    let busy = false
    const t = setInterval(() => {
      const tr = track.current, rx = rxRef.current
      if (busy || !tr || !rx) return
      const now = performance.now(), a = auto.current
      let want: number[]
      if (a.target !== null && now - a.sentAt > TUNE_RETRY_MS) {
        a.sentAt = now
        want = [TUNE | a.target] // speed first: it helps every code from now on
      } else {
        want = [...tr.missed].filter((i) => now - (tr.asked.get(i) ?? -Infinity) > RETRY_MS).slice(0, MAX_ASK)
        if (!want.length) return
        want.forEach((i) => tr.asked.set(i, now))
      }
      const pcm = modulate(messageBytes(tagOf(rx.id), want), speaker.sampleRate)
      const buf = speaker.createBuffer(1, pcm.length, speaker.sampleRate)
      buf.copyToChannel(pcm, 0)
      const src = speaker.createBufferSource()
      src.buffer = buf
      src.connect(speaker.destination)
      src.onended = () => {
        busy = false
        setAsking([])
      }
      busy = true
      setAsking(want.filter((i) => i < TUNE))
      src.start()
    }, 200)
    return () => clearInterval(t)
  }, [speaker, done])

  // Sound on from the start: the tones speed the transfer up. The click that opened the receiver, or the camera
  // grant, normally lets it play; if not, the first tap does.
  useEffect(() => {
    const c = new AudioContext()
    if (c.state !== 'running') addEventListener('pointerdown', () => c.resume().catch(() => {}), { once: true })
    setSpeaker(c)
    return () => void (c.state !== 'closed' && c.close())
  }, [])

  const toggleSpeaker = () => {
    if (speaker) {
      speaker.close()
      setSpeaker(null)
      setAsking([])
    } else {
      const c = new AudioContext() // made in the click, so the browser lets it play
      c.resume()
      setSpeaker(c)
    }
  }

  const reset = () => {
    auto.current = { tuner: tuner(), win: null, target: null, sentAt: 0 }
    setAutoView(null)
    track.current = null
    setStats(null)
    rxRef.current = null
    setRx(null)
    setDone(null)
  }

  // Blocks solved lag far behind on a late join: recovery codes mix several blocks and mostly solve together
  // at the end. Codes taken in (about k * 1.03 finish it, as for the time left) track it steadily.
  const pct = rx ? Math.min(99, Math.floor(Math.max(rx.got / rx.k, rx.syms / (rx.k * 1.03)) * 100)) : 0

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-4">
        {done ? (
          <Result done={done} onReset={reset} />
        ) : (
          <>
            <div className="relative aspect-video overflow-hidden rounded-3xl bg-[#04140d]">
              <video ref={video} muted playsInline className="size-full object-cover" />
              {!error && <Corners />}
              {error && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
                  <ShieldAlert className="size-8 text-blush" />
                  <p className="max-w-md text-[15px]">{error}</p>
                </div>
              )}
            </div>
            <div className="rounded-3xl bg-muted p-5">
              <p className="text-xl leading-tight font-extrabold">
                {rx ? `Received ${pct}%` : 'Waiting for a QR code'}
              </p>
              <p className="mt-1 text-[15px] text-muted-foreground">
                {rx
                  ? `${left > 0 ? `About ${fmtDuration(left)} left. ` : ''}Keep the sender steady. Missed codes cost little: the sender's recovery codes fill the gaps.`
                  : 'Hold the sender up to the camera with the code showing.'}
              </p>
              {cam && <p className="mt-1 text-[13px] text-muted-foreground">{cam}</p>}
              {stats && stats.shown > 1 && <ReadRate stats={stats} />}
              {autoView && (
                <p className="mt-2 text-[15px]" role="status">
                  <span className="font-semibold">Auto speed:</span> the sender shows {describe(LADDER[autoView.level])}
                  {autoView.readPerS > 0 && `, ${autoView.readPerS.toFixed(1)} codes read a second`}.
                  {!speaker
                    ? ' Turn on sound below so this receiver can tune it.'
                    : autoView.target !== null && ` Asking for ${describe(LADDER[autoView.target])}…`}
                </p>
              )}
              {rx && (
                <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(14px,1fr))] gap-1" aria-hidden>
                  {Array.from(rx.blocks, (b, i) => (
                    <div
                      key={i}
                      className={cn(
                        'aspect-square rounded-[3px]',
                        b ? GREEN
                          : !stats ? QUEUED
                          : stats.missed.has(i) ? RED
                          : i < stats.start ? BEFORE
                          : i > stats.cursor ? QUEUED
                          : 'bg-border',
                        asking.includes(i) && 'animate-pulse',
                      )}
                    />
                  ))}
                </div>
              )}
              {rx && (
                <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
                  {([[GREEN, 'Received'], [RED, 'Missed while scanning'], [BEFORE, 'Shown before scanning began'], [QUEUED, 'Coming up']] as const).map(([c, t]) => (
                    <span key={t}><span className={cn('mr-1 inline-block size-2.5 rounded-[2px] align-[-1px]', c)} />{t}</span>
                  ))}
                  <span>Recovery codes fill red and striped ones.</span>
                </p>
              )}
              <div className="mt-4 flex flex-col gap-1">
                <Button variant={speaker ? 'default' : 'outline'} className="h-11 w-fit px-4 text-[15px]" onClick={toggleSpeaker}>
                  {speaker ? <Volume2 /> : <VolumeX />} {speaker ? 'Talking to the sender by sound' : 'Talk to the sender by sound'}
                </Button>
                <p className="text-[13px] text-muted-foreground">
                  {asking.length
                    ? `Asking for code${asking.length > 1 ? 's' : ''} ${asking.map((i) => i + 1).join(', ')}…`
                    : speaker
                      ? 'Near-silent tones from this receiver\'s speaker. Turn the volume up, and keep the sender\'s microphone on.'
                      : 'Lets this receiver set an Auto sender\'s speed, and ask it to replay what the camera missed. Needs the sender listening too.'}
                </p>
              </div>
            </div>
          </>
        )}
      </div>
      <SenderLink className="self-start" />
    </div>
  )
}

const GREEN = 'bg-emerald-500'
const RED = 'bg-red-500'
const BEFORE = 'bg-[repeating-linear-gradient(135deg,color-mix(in_oklab,var(--color-muted-foreground)_55%,transparent)_0_2px,transparent_2px_5px)]'
const QUEUED = 'bg-amber-300'

const describe = ({ per, ms }: { per: number; ms: number }) => `${per} code${per > 1 ? 's' : ''} every ${ms} ms`

function ReadRate({ stats }: { stats: ReturnType<typeof rates> }) {
  const pct = Math.round((100 * stats.recent) / stats.recentShown)
  const dropped = stats.shown - stats.read
  return (
    <div className="mt-3 flex flex-col gap-1" role="status">
      <p className="text-[15px]">
        <span className={cn('text-2xl font-extrabold', pct >= 90 ? 'text-brand' : pct < 70 && 'text-destructive')}>{pct}%</span> of the
        last {stats.recentShown} codes read. {stats.read.toLocaleString()} of {stats.shown.toLocaleString()} shown so far,{' '}
        {dropped.toLocaleString()} dropped.
      </p>
      {stats.recentShown >= 30 && pct < 70 && (
        <p className="text-[13px] text-destructive">Dropping a lot: pick a slower speed or fewer codes on the sender, or hold it closer and steadier.</p>
      )}
    </div>
  )
}

function Result({ done, onReset }: { done: Done; onReset: () => void }) {
  const [copied, setCopied] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [bad, setBad] = useState(false)
  const isFile = done.kind === 'f'
  const text = useMemo(() => (isFile ? '' : new TextDecoder().decode(done.data)), [done, isFile])
  const url = !isFile && /^https?:\/\/\S+$/.test(text.trim()) ? text.trim() : null

  useEffect(() => {
    if (isFile && done.ok) unpackFile(done.data).then(setFile, () => setBad(true))
  }, [done, isFile])

  const ok = done.ok && !bad
  return (
    <>
      <div className={cn('rounded-3xl p-6', ok ? 'bg-brand text-brand-ink' : 'bg-destructive text-white')}>
        <p className="text-4xl leading-[1.05] font-extrabold">
          {bad ? "Couldn't open the file" : !done.ok ? 'Checksum mismatch' : done.crc ? 'Received and verified' : 'Received'}
        </p>
        <p className="mt-2 text-[15px]">
          {done.crc ? (
            <>
              Checksum <code className="rounded bg-black/10 px-1.5 py-0.5 font-mono font-semibold">{done.crc}</code>{' '}
              {done.ok ? 'matches the sender.' : "doesn't match. Scan again."}
            </>
          ) : (
            'A plain QR code from another app, so there is no checksum to verify.'
          )}
        </p>
      </div>
      {isFile ? (
        file && <FilePreview file={file} download />
      ) : (
        <>
          <label htmlFor="received-text" className="sr-only">Received text</label>
          <Textarea id="received-text" readOnly value={text} className="max-h-[50vh] min-h-32 rounded-2xl p-4 font-mono text-base!" />
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {!isFile && (
          <Button
            className="h-11 px-4 text-[15px]"
            onClick={async () => {
              await navigator.clipboard.writeText(text)
              setCopied(true)
            }}
          >
            {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
          </Button>
        )}
        {url && (
          <Button variant="outline" className="h-11 px-4 text-[15px]" onClick={() => window.open(url, '_blank', 'noopener')}>
            <ExternalLink /> Open link
          </Button>
        )}
        <Button variant="ghost" className="h-11 px-4 text-[15px]" onClick={onReset}>
          <RotateCcw /> Scan another
        </Button>
      </div>
    </>
  )
}

function Corners() {
  const c = 'absolute size-10 border-brand'
  return (
    <div className="pointer-events-none absolute inset-[12%_22%]">
      <div className={cn(c, 'top-0 left-0 rounded-tl-xl border-t-4 border-l-4')} />
      <div className={cn(c, 'top-0 right-0 rounded-tr-xl border-t-4 border-r-4')} />
      <div className={cn(c, 'bottom-0 left-0 rounded-bl-xl border-b-4 border-l-4')} />
      <div className={cn(c, 'right-0 bottom-0 rounded-br-xl border-r-4 border-b-4')} />
    </div>
  )
}
