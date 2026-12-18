import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, ExternalLink, RotateCcw, ShieldAlert, Volume2, VolumeX } from 'lucide-react'
import QrScanner from 'qr-scanner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { FilePreview } from '@/components/file-preview'
import { PhoneLink } from '@/components/qr'
import { unpackFile } from '@/lib/file'
import { receive, type Done, type Rx } from '@/lib/protocol'
import { MAX_ASK, messageBytes, modulate, tagOf } from '@/lib/sound'
import { cn, fmtDuration } from '@/lib/utils'

// Not in TypeScript's DOM lib yet: https://developer.mozilla.org/docs/Web/API/BarcodeDetector
declare class BarcodeDetector {
  constructor(opts: { formats: string[] })
  static getSupportedFormats(): Promise<string[]>
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>
}

// Native detector returns every code in the frame, so the sender can show several at once.
// Chrome and Edge have it; elsewhere qr-scanner reads one code at a time and can't untangle several.
async function nativeDetector() {
  if (!('BarcodeDetector' in window)) return null
  return (await BarcodeDetector.getSupportedFormats()).includes('qr_code') ? new BarcodeDetector({ formats: ['qr_code'] }) : null
}

// What the camera has read of the codes the phone showed, from their display sequence numbers,
// and which blocks the phone's plain pass has already shown without the camera catching them.
type Track = {
  id: string
  seen: Set<number> // sequence numbers read
  lo: number
  hi: number
  cursor: number | null // block the plain pass last showed
  missed: Set<number> // blocks shown but not received, oldest first
  asked: Map<number, number> // block -> when we asked for it by sound
}
const RECENT = 100 // the live read rate covers the last this-many codes shown
const RETRY_MS = 4000 // ask again for a block that still hasn't arrived

function note(t: Track, rx: Rx, seq: number, sym: number) {
  if (seq < t.lo - 8) Object.assign(t, { seen: new Set(), lo: seq, hi: seq }) // the sender restarted its count
  t.seen.add(seq)
  t.lo = Math.min(t.lo, seq)
  t.hi = Math.max(t.hi, seq)
  if (t.asked.delete(sym)) return // a replay we asked for: says nothing about where the pass is
  // Codes 0..k-1 are the plain pass, shown in order; anything after is a recovery code, so the pass is over.
  const upTo = sym < rx.k ? sym : rx.k
  for (let b = Math.max(0, (t.cursor ?? (sym < rx.k ? sym : 0) - 1) + 1); b < upTo; b++) if (!rx.blocks[b]) t.missed.add(b)
  t.cursor = Math.max(t.cursor ?? -1, Math.min(sym, rx.k - 1))
}

function rates(t: Track, rx: Rx) {
  for (const b of t.missed) if (rx.blocks[b]) t.missed.delete(b) // solved since, directly or by recovery codes
  let recent = 0
  for (let s = Math.max(t.lo, t.hi - RECENT + 1); s <= t.hi; s++) if (t.seen.has(s)) recent++
  return { shown: t.hi - t.lo + 1, read: t.seen.size, recentShown: Math.min(RECENT, t.hi - t.lo + 1), recent, missed: new Set(t.missed) }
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
  const error = window.isSecureContext
    ? camError
    : 'The camera only works on HTTPS or localhost. Open this page on the laptop via localhost, or deploy it with HTTPS.'

  useEffect(() => {
    if (done || !window.isSecureContext) return
    const onScan = (data: string) => {
      const res = receive(rxRef.current, data)
      if (res.rx && res.rx.id !== rxRef.current?.id) started.current = performance.now()
      if (res.rx && res.rx.id !== track.current?.id && res.seq !== undefined)
        track.current = { id: res.rx.id, seen: new Set(), lo: res.seq, hi: res.seq, cursor: null, missed: new Set(), asked: new Map() }
      if (res.rx && track.current && res.seq !== undefined && res.sym !== undefined) {
        note(track.current, res.rx, res.seq, res.sym)
        setStats(rates(track.current, res.rx))
      }
      if (res.rx && res.changed) {
        // Time left from the rate new codes have arrived; about k codes (plus a few percent) finish the job.
        const codes = res.rx.syms.size
        setLeft(codes > 1 ? (Math.max(0, res.rx.k * 1.03 - codes) * (performance.now() - started.current)) / codes : 0)
      }
      // The decoder updates in place; a shallow copy tells React to redraw.
      if (res.rx !== rxRef.current || res.changed) setRx(res.rx && { ...res.rx })
      rxRef.current = res.rx
      if (res.done) setDone(res.done)
    }
    let live = true
    let stream: MediaStream | undefined
    let engine: ReturnType<typeof QrScanner.createQrEngine> | undefined
    ;(async () => {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        // 60 fps where the camera has it: each code needs about two clean camera frames, so the frame rate caps the speed.
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } },
      })
      if (!live) return stream.getTracks().forEach((t) => t.stop())
      const v = video.current!
      const { width, height, frameRate } = stream.getVideoTracks()[0].getSettings()
      setCam(`Camera: ${width}×${height} at ${Math.round(frameRate ?? 0)} fps`)
      v.srcObject = stream
      await v.play()
      const native = await nativeDetector()
      if (!native) engine = QrScanner.createQrEngine()
      const work = document.createElement('canvas')
      while (live) {
        const codes = native
          ? (await native.detect(v).catch(() => [])).map((c) => c.rawValue)
          : await QrScanner.scanImage(v, {
              qrEngine: engine,
              canvas: work,
              returnDetailedScanResult: true,
              // Whole frame at full resolution: dense codes don't survive the default 400px downscale.
              scanRegion: { x: 0, y: 0, width: v.videoWidth, height: v.videoHeight, downScaledWidth: v.videoWidth, downScaledHeight: v.videoHeight },
            }).then((r) => [r.data], () => [])
        if (!live) break
        codes.forEach(onScan)
        // Wait for the camera's next frame, not the screen's: no time spent rescanning a frame already read.
        await new Promise((r) => ('requestVideoFrameCallback' in v ? v.requestVideoFrameCallback(r) : requestAnimationFrame(r)))
      }
    })().catch((e) => live && setError(`Couldn't start the camera: ${e}`))
    return () => {
      live = false
      stream?.getTracks().forEach((t) => t.stop())
      engine?.then((e) => e instanceof Worker && e.terminate())
    }
  }, [done])

  // Speaker side of the sound back-channel: keep asking for the oldest codes the loop went past.
  useEffect(() => {
    if (!speaker || done) return
    let busy = false
    const t = setInterval(() => {
      const tr = track.current, rx = rxRef.current
      if (busy || !tr || !rx) return
      const now = performance.now()
      const want = [...tr.missed].filter((i) => now - (tr.asked.get(i) ?? -Infinity) > RETRY_MS).slice(0, MAX_ASK)
      if (!want.length) return
      want.forEach((i) => tr.asked.set(i, now))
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
      setAsking(want)
      src.start()
    }, 200)
    return () => clearInterval(t)
  }, [speaker, done])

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
    track.current = null
    setStats(null)
    rxRef.current = null
    setRx(null)
    setDone(null)
  }

  const got = rx?.got ?? 0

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
                {rx ? `Received ${got.toLocaleString()} of ${rx.k.toLocaleString()} parts` : 'Waiting for a QR code'}
              </p>
              <p className="mt-1 text-[15px] text-muted-foreground">
                {rx
                  ? `${left > 0 ? `About ${fmtDuration(left)} left. ` : ''}Keep the phone steady. Missed codes cost little: the phone's recovery codes fill the gaps.`
                  : 'Hold the phone up to the camera with the code showing.'}
              </p>
              {cam && <p className="mt-1 text-[13px] text-muted-foreground">{cam}</p>}
              {stats && stats.shown > 1 && <ReadRate stats={stats} />}
              {rx && (
                <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(14px,1fr))] gap-1" aria-hidden>
                  {rx.blocks.map((b, i) => (
                    <div
                      key={i}
                      className={cn(
                        'aspect-square rounded-[3px]',
                        b ? 'bg-brand' : stats?.missed.has(i) ? 'bg-destructive/60' : 'bg-border',
                        asking.includes(i) && 'animate-pulse',
                      )}
                    />
                  ))}
                </div>
              )}
              {rx && (
                <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
                  <span><span className="mr-1 inline-block size-2.5 rounded-[2px] bg-brand" />Received</span>
                  <span><span className="mr-1 inline-block size-2.5 rounded-[2px] bg-destructive/60" />Missed, recovery codes will fill it</span>
                  <span><span className="mr-1 inline-block size-2.5 rounded-[2px] bg-border" />Not shown yet</span>
                </p>
              )}
              <div className="mt-4 flex flex-col gap-1">
                <Button variant={speaker ? 'default' : 'outline'} className="h-11 w-fit px-4 text-[15px]" onClick={toggleSpeaker}>
                  {speaker ? <Volume2 /> : <VolumeX />} {speaker ? 'Asking the phone for missed codes' : 'Ask the phone for missed codes by sound'}
                </Button>
                <p className="text-[13px] text-muted-foreground">
                  {asking.length
                    ? `Asking for code${asking.length > 1 ? 's' : ''} ${asking.map((i) => i + 1).join(', ')}…`
                    : speaker
                      ? 'Near-silent tones from this laptop\'s speaker. Turn the volume up, and tap “Listen for replay requests” on the phone.'
                      : 'Instead of waiting a whole loop, the phone replays what the camera missed. Needs the phone listening too.'}
                </p>
              </div>
            </div>
          </>
        )}
      </div>
      <PhoneLink className="self-start" />
    </div>
  )
}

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
        <p className="text-[13px] text-destructive">Dropping a lot: pick a slower speed or fewer codes on the phone, or hold it closer and steadier.</p>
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
