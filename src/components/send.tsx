import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, Clock, Paperclip, Pause, Play, QrCode, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { FilePreview } from '@/components/file-preview'
import { Qr } from '@/components/qr'
import { packFile } from '@/lib/file'
import { encode, MAX_FRAMES } from '@/lib/protocol'
import { cn, fmtBytes, fmtDuration } from '@/lib/utils'

// Frame interval knob: slower suits weak laptop webcams, faster suits good ones.
const SPEEDS = [
  { label: 'Slow', ms: 600 },
  { label: 'Normal', ms: 300 },
  { label: 'Fast', ms: 150 },
]
const MAX_FILE = 20 * 1024 ** 2 // refuse before packing; MAX_FRAMES is the real limit after compression

type Encoded = ReturnType<typeof encode>

export function Send() {
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [packed, setPacked] = useState<{ file: File; payload: string } | null>(null)
  const [error, setError] = useState('')
  const [ms, setMs] = useState(300)
  const [showing, setShowing] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!file) return
    let live = true
    packFile(file).then(
      (payload) => live && setPacked({ file, payload }),
      () => live && setError("Couldn't read that file."),
    )
    return () => { live = false }
  }, [file])

  const payload = file ? (packed?.file === file ? packed.payload : null) : text
  const enc = useMemo(() => (payload ? encode(payload, file ? 'f' : 't') : null), [payload, file])
  const n = enc?.frames.length ?? 0
  const tooBig = n > MAX_FRAMES

  const clear = () => { setText(''); setFile(null); setPacked(null); setError('') }
  const pick = (f?: File) => {
    if (!f) return
    clear()
    if (f.size > MAX_FILE) setError(`${f.name} is ${fmtBytes(f.size)}. The limit is about 3.7 MB after compression.`)
    else setFile(f)
  }

  if (showing && enc && !tooBig)
    return <Display enc={enc} name={file?.name} ms={ms} setMs={setMs} onBack={() => setShowing(false)} onDone={() => { clear(); setShowing(false) }} />

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="flex flex-col gap-3">
        <label htmlFor="send-text" className="text-[15px] font-semibold">What do you want to send?</label>
        {file ? (
          <FilePreview file={file}>
            <Button variant="outline" className="h-11 px-4 text-[15px]" onClick={clear}>
              <X /> Remove
            </Button>
          </FilePreview>
        ) : (
          <Textarea
            id="send-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste a password, a link, some JSON…"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="max-h-[50vh] min-h-48 rounded-2xl p-4 font-mono text-base! md:min-h-72"
          />
        )}
        <div className="flex flex-wrap gap-2">
          <input
            ref={input}
            id="send-file"
            type="file"
            hidden
            onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }}
          />
          <Button variant="outline" className="h-11 px-4 text-[15px]" onClick={() => input.current?.click()}>
            <Paperclip /> {file ? 'Choose another file' : 'Attach a file'}
          </Button>
          {text && !file && (
            <Button variant="ghost" className="h-11 px-4 text-[15px]" onClick={clear}>
              <X /> Clear
            </Button>
          )}
        </div>
        {error && <p className="rounded-xl bg-destructive/10 p-3 text-[15px] text-destructive">{error}</p>}
      </div>

      <div className="flex flex-col justify-between gap-6 rounded-3xl bg-brand p-6 text-brand-ink">
        <div>
          <p className="text-[15px] font-semibold opacity-80">
            {file && !enc ? 'Preparing file…' : enc ? `${fmtBytes(enc.bytes)} to send` : 'Nothing yet'}
          </p>
          <p className="mt-1 text-4xl leading-[1.05] font-extrabold">
            {!enc ? 'Type or attach a file' : tooBig ? 'Too large to send' : n === 1 ? 'Fits in one QR code' : `${n.toLocaleString()} QR codes`}
          </p>
          {tooBig && <p className="mt-2 text-[15px]">That needs {n.toLocaleString()} codes; the limit is {MAX_FRAMES.toLocaleString()}. Try a smaller file.</p>}
          {enc && !tooBig && (
            <>
              <p className="mt-4 flex items-center gap-2 text-xl font-bold">
                <Clock className="size-5" /> {n === 1 ? 'Instant' : `About ${fmtDuration(n * ms)}`}
              </p>
              <p className="mt-1 text-[15px]">
                {n === 1 ? 'One code, read in a blink.' : 'One full loop at this speed. Codes the camera misses come round again, which adds time.'}
              </p>
              {n > 1 && <Speed ms={ms} setMs={setMs} className="mt-3 border-brand-ink/20" />}
              <p className="mt-4 text-[15px]">
                Checksum <code className="rounded bg-brand-ink/10 px-1.5 py-0.5 font-mono font-semibold">{enc.crc}</code>
              </p>
            </>
          )}
        </div>
        <Button
          disabled={!enc || tooBig}
          onClick={() => setShowing(true)}
          className="h-12 bg-brand-ink text-base text-white hover:bg-brand-ink/85 dark:text-brand"
        >
          <QrCode /> Show QR code
        </Button>
      </div>
    </div>
  )
}

function Speed({ ms, setMs, className }: { ms: number; setMs: (ms: number) => void; className?: string }) {
  return (
    <div role="group" aria-label="Speed" className={cn('flex w-fit rounded-lg border p-0.5', className)}>
      {SPEEDS.map((s) => (
        <button
          key={s.ms}
          onClick={() => setMs(s.ms)}
          aria-pressed={ms === s.ms}
          className={cn(
            'h-10 rounded-md px-3 text-[15px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
            ms === s.ms ? 'bg-foreground text-background' : 'opacity-70 hover:opacity-100',
          )}
        >
          {s.label}
        </button>
      ))}
    </div>
  )
}

function Display(props: { enc: Encoded; name?: string; ms: number; setMs: (ms: number) => void; onBack: () => void; onDone: () => void }) {
  const { enc, name, ms, setMs, onBack, onDone } = props
  const n = enc.frames.length
  const [i, setI] = useState(0)
  const [playing, setPlaying] = useState(true)

  useEffect(() => {
    if (n < 2 || !playing) return
    const t = setInterval(() => setI((x) => (x + 1) % n), ms)
    return () => clearInterval(t)
  }, [n, ms, playing])

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-5">
      {name && <p className="w-full truncate text-[15px] font-semibold">Sending {name}</p>}
      <div className="w-full max-w-[min(100%,68vh)] rounded-3xl bg-white p-2 shadow-[0_20px_60px_-20px_rgb(0_168_107/0.5)] ring-8 ring-brand">
        <Qr text={enc.frames[i]} label={n > 1 ? `QR code, frame ${i + 1} of ${n}` : 'QR code to scan'} />
      </div>

      {n > 1 && (
        <div className="flex w-full flex-col gap-3">
          <div className="flex items-center justify-between gap-3 text-[15px]">
            <span className="font-semibold">Frame {(i + 1).toLocaleString()} of {n.toLocaleString()}</span>
            <span className="text-muted-foreground">One loop takes about {fmtDuration(n * ms)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-brand" style={{ width: `${((i + 1) / n) * 100}%` }} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" className="h-11 w-11" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying(!playing)}>
              {playing ? <Pause /> : <Play />}
            </Button>
            <Speed ms={ms} setMs={setMs} />
          </div>
        </div>
      )}

      <p className="w-full rounded-2xl bg-muted p-4 text-[15px]">
        Checksum <code className="font-mono font-semibold">{enc.crc}</code>. The receiver shows the same code once everything has arrived intact.
        Turn your brightness up and hold the phone about 20–30 cm from the camera.
      </p>

      <div className="flex w-full flex-wrap gap-2">
        <Button variant="outline" className="h-11 flex-1 px-4 text-[15px]" onClick={onBack}>
          <ArrowLeft /> Edit
        </Button>
        <Button className="h-11 flex-1 px-4 text-[15px]" onClick={onDone}>
          <Check /> Done, clear it
        </Button>
      </div>
    </div>
  )
}
