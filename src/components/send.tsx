import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, Clock, Mic, MicOff, Paperclip, Pause, Play, QrCode, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { FilePreview } from '@/components/file-preview'
import { Qr } from '@/components/qr'
import { packFile } from '@/lib/file'
import { encode, FILE_CHUNK, FRAME_ECL, MAX_FRAMES, stamp } from '@/lib/protocol'
import { Listener, tagOf } from '@/lib/sound'
import { cn, fmtBytes, fmtDuration } from '@/lib/utils'

// Frame interval knob: slower suits weak laptop webcams, faster suits good ones.
const SPEEDS = [
  { label: 'Slow', value: 600 },
  { label: 'Normal', value: 300 },
  { label: 'Fast', value: 150 },
  { label: 'Turbo', value: 100 },
  { label: 'Max', value: 66 }, // about two frames of a 30 fps webcam per code: the practical floor
]
// Codes shown at once: more is faster but each code is smaller, so it needs a sharper camera held closer.
const GRIDS = [
  { label: '1 code', value: 1 },
  { label: '2', value: 2 },
  { label: '4', value: 4 },
]
const MAX_FILE = 20 * 1024 ** 2 // refuse before packing; MAX_FRAMES is the real limit after compression

type Encoded = ReturnType<typeof encode>

export function Send() {
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [packed, setPacked] = useState<{ file: File; payload: string } | null>(null)
  const [error, setError] = useState('')
  const [ms, setMs] = useState(300)
  const [per, setPer] = useState(1)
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
  const enc = useMemo(() => (payload ? (file ? encode(payload, 'f', FILE_CHUNK) : encode(payload, 't')) : null), [payload, file])
  const n = enc?.frames.length ?? 0
  const tooBig = n > MAX_FRAMES
  const loop = Math.ceil(n / per) * ms

  const clear = () => { setText(''); setFile(null); setPacked(null); setError('') }
  const pick = (f?: File) => {
    if (!f) return
    clear()
    if (f.size > MAX_FILE) setError(`${f.name} is ${fmtBytes(f.size)}. The limit is about 6.6 MB after compression.`)
    else setFile(f)
  }

  if (showing && enc && !tooBig)
    return <Display enc={enc} name={file?.name} ms={ms} setMs={setMs} per={per} setPer={setPer} onBack={() => setShowing(false)} onDone={() => { clear(); setShowing(false) }} />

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
                <Clock className="size-5" /> {n === 1 ? 'Instant' : `About ${fmtDuration(loop)}`}
              </p>
              <p className="mt-1 text-[15px]">
                {n === 1 ? 'One code, read in a blink.' : 'One full loop at this speed. Codes the camera misses come round again, which adds time.'}
              </p>
              {n > 1 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Choice label="Speed" options={SPEEDS} value={ms} set={setMs} className="border-brand-ink/20" />
                  <Choice label="Codes on screen" options={GRIDS} value={per} set={setPer} className="border-brand-ink/20" />
                </div>
              )}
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

type Opt = { label: string; value: number }
function Choice(props: { label: string; options: Opt[]; value: number; set: (v: number) => void; className?: string }) {
  const { label, options, value, set, className } = props
  return (
    <div role="group" aria-label={label} className={cn('flex w-fit rounded-lg border p-0.5', className)}>
      {options.map((s) => (
        <button
          key={s.value}
          onClick={() => set(s.value)}
          aria-pressed={value === s.value}
          className={cn(
            'h-10 rounded-md px-3 text-[15px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
            value === s.value ? 'bg-foreground text-background' : 'opacity-70 hover:opacity-100',
          )}
        >
          {s.label}
        </button>
      ))}
    </div>
  )
}

function Display(props: {
  enc: Encoded; name?: string; ms: number; setMs: (ms: number) => void; per: number; setPer: (n: number) => void
  onBack: () => void; onDone: () => void
}) {
  const { enc, name, ms, setMs, per, setPer, onBack, onDone } = props
  const n = enc.frames.length
  const k = Math.min(per, n)
  // Each displayed code gets the next sequence number. Codes the receiver asked for go first, then the loop carries on.
  const [view, setView] = useState({ seq: 0, idx: Array.from({ length: k }, (_, j) => j), at: k })
  const cursor = useRef(k % n)
  const queue = useRef<number[]>([])
  const [playing, setPlaying] = useState(true)
  const heard = useHeard(enc.id, n, queue)

  useEffect(() => {
    if (n <= k || !playing) return
    const t = setInterval(() => {
      const idx: number[] = []
      while (idx.length < k && queue.current.length) {
        const q = queue.current.shift()!
        if (!idx.includes(q)) idx.push(q)
      }
      while (idx.length < k) {
        idx.push(cursor.current)
        cursor.current = (cursor.current + 1) % n
      }
      const at = cursor.current === 0 ? n : cursor.current
      setView((v) => ({ seq: v.seq + k, idx, at }))
    }, ms)
    return () => clearInterval(t)
  }, [n, k, ms, playing])

  const at = Math.min(view.at, n)
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-5">
      {name && <p className="w-full truncate text-[15px] font-semibold">Sending {name}</p>}
      <div
        className={cn(
          'grid w-full gap-3 rounded-3xl bg-white p-2 shadow-[0_20px_60px_-20px_rgb(0_168_107/0.5)] ring-8 ring-brand',
          k === 2 ? 'max-w-[min(100%,34vh)]' : 'max-w-[min(100%,68vh)]',
          k === 4 && 'grid-cols-2',
        )}
      >
        {/* Keyed by slot, not frame: each canvas stays put and is redrawn, instead of being replaced by a blank one every tick. */}
        {view.idx.slice(0, k).map((f, j) => (
          <Qr key={j} ecl={FRAME_ECL} text={stamp(enc.frames[f], view.seq + j)} label={n > 1 ? `QR code, frame ${f + 1} of ${n}` : 'QR code to scan'} />
        ))}
      </div>

      {n > 1 && (
        <div className="flex w-full flex-col gap-3">
          <div className="flex items-center justify-between gap-3 text-[15px]">
            <span className="font-semibold">Frame {at.toLocaleString()} of {n.toLocaleString()}</span>
            <span className="text-muted-foreground">One loop takes about {fmtDuration(Math.ceil(n / k) * ms)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-brand" style={{ width: `${(at / n) * 100}%` }} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" className="h-11 w-11" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying(!playing)}>
              {playing ? <Pause /> : <Play />}
            </Button>
            <Choice label="Speed" options={SPEEDS} value={ms} set={setMs} />
            <Choice label="Codes on screen" options={GRIDS} value={per} set={setPer} />
          </div>
          <Listen heard={heard} />
        </div>
      )}

      <p className="w-full rounded-2xl bg-muted p-4 text-[15px]">
        Checksum <code className="font-mono font-semibold">{enc.crc}</code>. The receiver shows the same code once everything has arrived intact.
        Turn your brightness up and hold the phone about 20–30 cm from the camera.
        {k > 1 && ' Several codes at once need Chrome or Edge on the receiving laptop.'}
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

type Heard = ReturnType<typeof useHeard>

// Microphone side of the sound back-channel: queue the codes the receiver says it missed.
function useHeard(id: string, n: number, queue: React.RefObject<number[]>) {
  const [state, setState] = useState<'off' | 'starting' | 'on' | string>('off')
  const [log, setLog] = useState({ requests: 0, codes: 0, last: [] as number[], at: 0, fresh: false })
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  const start = async () => {
    setState('starting')
    try {
      // The browser's voice processing would filter out the tones, so ask for the raw signal.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
      const ctx = new AudioContext()
      await ctx.resume()
      const src = ctx.createMediaStreamSource(stream)
      // ponytail: ScriptProcessorNode is deprecated but runs everywhere with no extra module; move to an AudioWorklet if browsers drop it.
      const proc = ctx.createScriptProcessor(4096, 1, 1)
      const listener = new Listener(ctx.sampleRate)
      const tag = tagOf(id)
      proc.onaudioprocess = (e) => {
        for (const m of listener.push(e.inputBuffer.getChannelData(0))) {
          const ask = m.indices.filter((i) => i < n)
          if (m.tag !== tag || !ask.length) continue
          queue.current.push(...ask.filter((i) => !queue.current.includes(i)))
          const at = Date.now()
          setLog((l) => ({ requests: l.requests + 1, codes: l.codes + ask.length, last: ask, at, fresh: true }))
          setTimeout(() => setLog((l) => (l.at === at ? { ...l, fresh: false } : l)), 2000) // highlight for 2 s
        }
      }
      src.connect(proc)
      proc.connect(ctx.destination) // a processor only runs when connected; its output stays silent
      stop.current = () => {
        proc.disconnect()
        src.disconnect()
        stream.getTracks().forEach((t) => t.stop())
        ctx.close()
      }
      setState('on')
    } catch (e) {
      setState(`Couldn't use the microphone: ${e}`)
    }
  }
  const off = () => {
    stop.current?.()
    stop.current = null
    setState('off')
  }
  return { state, log, start, off }
}

function Listen({ heard }: { heard: Heard }) {
  const { state, log, start, off } = heard
  const fresh = log.fresh

  if (!window.isSecureContext)
    return <p className="text-[13px] text-muted-foreground">Replay requests by sound need HTTPS: open the sender from the deployed site.</p>
  if (state !== 'on')
    return (
      <div className="flex flex-col gap-1">
        <Button variant="outline" className="h-11 w-fit px-4 text-[15px]" disabled={state === 'starting'} onClick={start}>
          <Mic /> Listen for replay requests
        </Button>
        <p className="text-[13px] text-muted-foreground">
          {state === 'off' || state === 'starting'
            ? 'The receiver can ask, by near-silent sound, for codes it missed. Uses the microphone; nothing is recorded.'
            : state}
        </p>
      </div>
    )
  return (
    <div
      role="status"
      className={cn(
        'flex flex-wrap items-center gap-3 rounded-2xl p-3 text-[15px] transition-colors duration-500',
        fresh ? 'bg-brand text-brand-ink' : 'bg-muted',
      )}
    >
      <Mic className={cn('size-5 shrink-0', !fresh && 'animate-pulse')} />
      <span className="flex-1">
        {fresh
          ? `Heard a request: replaying code${log.last.length > 1 ? 's' : ''} ${log.last.map((i) => i + 1).join(', ')}`
          : log.requests
            ? `Listening. ${log.requests} request${log.requests > 1 ? 's' : ''} heard, ${log.codes} code${log.codes > 1 ? 's' : ''} replayed.`
            : 'Listening for replay requests…'}
      </span>
      <Button variant="ghost" className="h-9 px-3" onClick={off}>
        <MicOff /> Stop
      </Button>
    </div>
  )
}
