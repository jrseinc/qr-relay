import { useEffect, useRef, useState } from 'react'
import { Check, Copy, ExternalLink, RotateCcw, ShieldAlert } from 'lucide-react'
import QrScanner from 'qr-scanner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { FilePreview } from '@/components/file-preview'
import { PhoneLink } from '@/components/qr'
import { unpackFile } from '@/lib/file'
import { receive, type Done, type Rx } from '@/lib/protocol'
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

export function Receive() {
  const video = useRef<HTMLVideoElement>(null)
  const rxRef = useRef<Rx | null>(null)
  const started = useRef(0)
  const [rx, setRx] = useState<Rx | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [left, setLeft] = useState(0)
  const [camError, setError] = useState('')
  const [cam, setCam] = useState('')
  const error = window.isSecureContext
    ? camError
    : 'The camera only works on HTTPS or localhost. Open this page on the laptop via localhost, or deploy it with HTTPS.'

  useEffect(() => {
    if (done || !window.isSecureContext) return
    const onScan = (data: string) => {
      const res = receive(rxRef.current, data)
      if (res.rx && res.rx.id !== rxRef.current?.id) started.current = performance.now()
      if (res.rx && res.rx !== rxRef.current) {
        // Time left from the rate new codes have arrived so far; optimistic near the end, when the last gaps wait for the loop.
        const got = res.rx.parts.filter((p) => p !== undefined).length
        setLeft(got > 1 ? ((res.rx.total - got) * (performance.now() - started.current)) / got : 0)
      }
      if (res.rx !== rxRef.current) setRx((rxRef.current = res.rx))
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

  const reset = () => {
    rxRef.current = null
    setRx(null)
    setDone(null)
  }

  const got = rx ? rx.parts.filter((p) => p !== undefined).length : 0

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
                {rx ? `Receiving: ${got} of ${rx.total} codes` : 'Waiting for a QR code'}
              </p>
              <p className="mt-1 text-[15px] text-muted-foreground">
                {rx
                  ? `${left > 0 ? `About ${fmtDuration(left)} left. ` : ''}Keep the phone steady; missed codes come round again in the loop.`
                  : 'Hold the phone up to the camera with the code showing.'}
              </p>
              {cam && <p className="mt-1 text-[13px] text-muted-foreground">{cam}</p>}
              {rx && (
                <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(14px,1fr))] gap-1" aria-hidden>
                  {rx.parts.map((p, i) => (
                    <div key={i} className={cn('aspect-square rounded-[3px]', p === undefined ? 'bg-border' : 'bg-brand')} />
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
      <PhoneLink className="self-start" />
    </div>
  )
}

function Result({ done, onReset }: { done: Done; onReset: () => void }) {
  const [copied, setCopied] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [bad, setBad] = useState(false)
  const isFile = done.kind === 'f'
  const url = !isFile && /^https?:\/\/\S+$/.test(done.text.trim()) ? done.text.trim() : null

  useEffect(() => {
    if (isFile && done.ok) unpackFile(done.text).then(setFile, () => setBad(true))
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
          <Textarea id="received-text" readOnly value={done.text} className="max-h-[50vh] min-h-32 rounded-2xl p-4 font-mono text-base!" />
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {!isFile && (
          <Button
            className="h-11 px-4 text-[15px]"
            onClick={async () => {
              await navigator.clipboard.writeText(done.text)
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
