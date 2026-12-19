import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, Clock, Mic, MicOff, Paperclip, Pause, Play, QrCode, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { FilePreview } from '@/components/file-preview'
import { Qr } from '@/components/qr'
import { packFile } from '@/lib/file'
import { encode, FRAME_ECL, MAX_BLOCKS, SIZES, stamp } from '@/lib/protocol'
import { Listener, tagOf, TUNE, tuneOf } from '@/lib/sound'
import { LADDER, START_LEVEL } from '@/lib/auto'
import { cn, fmtBytes, fmtDuration } from '@/lib/utils'

// Frame interval knob: slower suits weak receiver webcams, faster suits good ones.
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
const AUTO = { label: 'Auto', value: 0 } // first in both groups: the receiver picks speed and codes on screen
// Bigger QR versions carry more per code (×1, ×1.8, ×2.8, ×4.3) with smaller squares: a sharp, steady camera needed.
const DENSITIES = ['Normal', 'Dense', 'Denser', 'Densest'].map((label, value) => ({ label, value }))
const MAX_FILE = 20 * 1024 ** 2 // refuse before packing; MAX_BLOCKS is the real limit after compression

type Encoded = ReturnType<typeof encode>

// Speed and codes on screen: set by hand, or Auto, where the receiver moves the sender up and down LADDER by sound.
function useSpeed() {
  const [auto, setAuto] = useState(false)
  const [level, setLevel] = useState(START_LEVEL)
  const [manual, setManual] = useState({ ms: 300, per: 1 })
  const cur = auto ? LADDER[level] : manual
  return {
    auto, level, setLevel, ...cur,
    // Auto in either group turns both to Auto; a number in either goes manual, starting from what's showing now.
    onSpeed: (v: number) => (v ? (setManual({ per: cur.per, ms: v }), setAuto(false)) : setAuto(true)),
    onGrid: (v: number) => (v ? (setManual({ ms: cur.ms, per: v }), setAuto(false)) : setAuto(true)),
  }
}
type Speed = ReturnType<typeof useSpeed>

function Controls({ speed, className, onAuto }: { speed: Speed; className?: string; onAuto?: () => void }) {
  const pick = (set: (v: number) => void) => (v: number) => {
    set(v)
    if (!v) onAuto?.()
  }
  return (
    <>
      <Choice label="Speed" options={[AUTO, ...SPEEDS]} value={speed.auto ? 0 : speed.ms} set={pick(speed.onSpeed)} className={className} />
      <Choice label="Codes on screen" options={[AUTO, ...GRIDS]} value={speed.auto ? 0 : speed.per} set={pick(speed.onGrid)} className={className} />
    </>
  )
}
const describe = ({ per, ms }: { per: number; ms: number }) => `${per} code${per > 1 ? 's' : ''} every ${ms} ms`

export function Send() {
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [packed, setPacked] = useState<{ file: File; payload: Uint8Array } | null>(null)
  const [error, setError] = useState('')
  const speed = useSpeed()
  const { ms, per } = speed
  const [showing, setShowing] = useState(false)
  const [size, setSize] = useState(0) // index into SIZES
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

  const filePayload = file && packed?.file === file ? packed.payload : null
  const enc = useMemo(
    () => (file ? filePayload && encode(filePayload, 'f', size) : text ? encode(new TextEncoder().encode(text), 't', size) : null),
    [file, filePayload, text, size],
  )
  const n = enc?.k ?? 0
  const tooBig = n > MAX_BLOCKS
  const pass = Math.ceil(n / per) * ms

  const clear = () => { setText(''); setFile(null); setPacked(null); setError('') }
  const pick = (f?: File) => {
    if (!f) return
    clear()
    if (f.size > MAX_FILE) setError(`${f.name} is ${fmtBytes(f.size)}. The limit is about 6.5 MB after compression.`)
    else setFile(f)
  }

  if (showing && enc && !tooBig)
    return <Display enc={enc} name={file?.name} speed={speed} onBack={() => setShowing(false)} onDone={() => { clear(); setShowing(false) }} />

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
          {tooBig && <p className="mt-2 text-[15px]">That needs {n.toLocaleString()} codes; the limit is {MAX_BLOCKS.toLocaleString()}. Try a smaller file.</p>}
          {enc && !tooBig && (
            <>
              <p className="mt-4 flex items-center gap-2 text-xl font-bold">
                <Clock className="size-5" /> {n === 1 ? 'Instant' : `About ${fmtDuration(pass)}`}
              </p>
              <p className="mt-1 text-[15px]">
                {n === 1
                  ? 'One code, read in a blink.'
                  : speed.auto
                    ? `At the starting speed (${describe(speed)}). Auto then speeds up as far as the receiver's camera keeps up.`
                    : 'If the camera reads every code. Any it misses cost about one extra code each: after one pass the sender shows recovery codes.'}
              </p>
              {(n > 1 || size > 0) && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Controls speed={speed} className="border-brand-ink/20" />
                  <Choice label="QR density" options={DENSITIES} value={size} set={setSize} className="border-brand-ink/20" />
                </div>
              )}
              {size > 0 && (
                <p className="mt-2 text-[13px]">
                  {DENSITIES[size].label}: {fmtBytes(SIZES[size].block)} a code, {(SIZES[size].block / SIZES[0].block).toFixed(1)}× Normal, with smaller
                  squares. Needs a sharp receiver camera, a big bright screen and a steady hand; go back to Normal if the receiver reads few codes.
                </p>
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
  enc: Encoded; name?: string; speed: Speed; onBack: () => void; onDone: () => void
}) {
  const { enc, name, speed, onBack, onDone } = props
  const { ms, per } = speed
  const n = enc.k // blocks
  const k = Math.min(per, n) // codes on screen
  // Code numbers count up forever: 0..n-1 are the blocks themselves (one plain pass), then recovery codes.
  // Each displayed code also gets the next sequence number. Blocks the receiver asked for by sound go first.
  // queued/replayed mirror the replay queue for the screen: what the receiver asked for, waiting and already shown.
  const [view, setView] = useState({ seq: 0, syms: Array.from({ length: k }, (_, j) => j), next: k, queued: [] as number[], at: 0, replayed: [] as number[] })
  const cursor = useRef(k)
  const queue = useRef<number[]>([])
  const [playing, setPlaying] = useState(true)
  // The receiver's "set level" commands apply only while Auto is on.
  const tune = useRef<(level: number) => void>(() => {})
  useEffect(() => {
    tune.current = (level) => speed.auto && speed.setLevel(level)
  })
  const heard = useHeard(enc.id, n, queue, tune)
  const mode = speed.auto ? speed.level + 1 : 0

  useEffect(() => {
    if (n <= k || !playing) return
    const t = setInterval(() => {
      const syms: number[] = []
      while (syms.length < k && queue.current.length) {
        const q = queue.current.shift()!
        if (!syms.includes(q)) syms.push(q)
      }
      const replays = syms.length
      while (syms.length < k) syms.push(cursor.current++)
      setView((v) => ({
        seq: v.seq + k, syms, next: cursor.current, queued: [...queue.current], at: Date.now(),
        replayed: replays ? [...syms.slice(0, replays).reverse(), ...v.replayed].slice(0, REPLAYED_SHOWN) : v.replayed,
      }))
    }, ms)
    return () => clearInterval(t)
  }, [n, k, ms, playing])

  const codes = useMemo(() => view.syms.slice(0, k).map((sym, j) => ({ sym, text: stamp(enc.frame(sym), view.seq + j, mode) })), [view, k, enc, mode])
  // Newest snapshot of the replay queue: a tick drains it, a heard request fills it (even while paused).
  const queued = heard.log.at > view.at ? heard.log.queued : view.queued
  // Codes started so far, counted in passes of n: pass 1 is the plain blocks, every later pass n recovery codes.
  const pass = Math.ceil(view.next / n)
  const inPass = view.next - (pass - 1) * n
  const recovery = Math.max(0, view.next - n)
  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      {/* The codes fill the viewport below the top bar; a size container lets them grow to whichever side runs out first. */}
      <div className="flex h-[calc(100dvh-6.5rem)] w-full min-w-0 shrink-0 items-center justify-center p-2 [container-type:size] sm:h-[calc(100dvh-7.5rem)] lg:w-auto lg:flex-1">
        <div
          className={cn(
            'grid gap-3 rounded-3xl bg-white p-2 shadow-[0_20px_60px_-20px_rgb(0_168_107/0.5)] ring-8 ring-brand',
            k === 1 && 'w-[min(100cqw,100cqh)]',
            k === 2 && 'w-[min(100cqw,200cqh)] grid-cols-2',
            k === 4 && 'w-[min(100cqw,100cqh)] grid-cols-2',
          )}
        >
          {/* Keyed by slot, not frame: each canvas stays put and is redrawn, instead of being replaced by a blank one every tick. */}
          {codes.map(({ sym, text }, j) => (
            <Qr key={j} ecl={FRAME_ECL} text={text} label={n === 1 ? 'QR code to scan' : sym < n ? `QR code ${sym + 1} of ${n}` : 'Recovery QR code'} />
          ))}
        </div>
      </div>

      <aside className="flex w-full shrink-0 flex-col gap-4 lg:h-[calc(100dvh-7.5rem)] lg:w-[380px] lg:overflow-y-auto">
        {name && <p className="w-full truncate text-[15px] font-semibold">Sending {name}</p>}
        {n > 1 && (
          <div className="flex w-full flex-col gap-3">
            <div className="flex items-center justify-between gap-3 text-[15px]">
              <span className="font-semibold">
                Pass {pass} · {Math.floor((inPass * 100) / n)}%
              </span>
              <span className="text-muted-foreground">One pass takes about {fmtDuration(Math.ceil(n / k) * ms)}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-brand" style={{ width: `${(inPass / n) * 100}%` }} />
            </div>
            <p className="text-[13px] text-muted-foreground">
              {recovery ? `${recovery.toLocaleString()} recovery code${recovery > 1 ? 's' : ''} sent so far` : 'Plain pass: each block once, then recovery codes'}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" className="h-11 w-11" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying(!playing)}>
                {playing ? <Pause /> : <Play />}
              </Button>
            </div>
            <Controls speed={speed} onAuto={() => heard.state !== 'on' && heard.state !== 'starting' && heard.start()} />
            {speed.auto && <p className="text-[13px] text-muted-foreground">Auto: {describe(speed)}, set by the receiver as its camera allows.</p>}
            <Listen heard={heard} auto={speed.auto} queued={queued} replayed={view.replayed} />
          </div>
        )}

        <p className="w-full rounded-2xl bg-muted p-4 text-[15px]">
          Checksum <code className="font-mono font-semibold">{enc.crc}</code>. The receiver shows the same code once everything has arrived intact.
          Turn your brightness up and hold the sender about 20–30 cm from the receiver's camera.
          {k > 1 && ' Several codes at once need Chrome or Edge on the receiver.'}
        </p>

        <div className="flex w-full flex-wrap gap-2">
          <Button variant="outline" className="h-11 flex-1 px-4 text-[15px]" onClick={onBack}>
            <ArrowLeft /> Edit
          </Button>
          <Button className="h-11 flex-1 px-4 text-[15px]" onClick={onDone}>
            <Check /> Done, clear it
          </Button>
        </div>
      </aside>
    </div>
  )
}

type Heard = ReturnType<typeof useHeard>

// Microphone side of the sound back-channel: queue the codes the receiver says it missed.
function useHeard(id: string, n: number, queue: React.RefObject<number[]>, tune: React.RefObject<(level: number) => void>) {
  const [state, setState] = useState<'off' | 'starting' | 'on' | string>('off')
  const [log, setLog] = useState({ requests: 0, codes: 0, last: [] as number[], queued: [] as number[], tuned: -1, at: 0, fresh: false })
  const stop = useRef<(() => void) | null>(null)
  const run = useRef(0) // bumped on stop, so a start still waiting on the permission prompt drops its stream
  const off = () => {
    run.current++
    stop.current?.()
    stop.current = null
    setState('off')
  }

  const start = async () => {
    const me = ++run.current
    setState('starting')
    try {
      // The browser's voice processing would filter out the tones, so ask for the raw signal.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
      if (me !== run.current) return stream.getTracks().forEach((t) => t.stop())
      const ctx = new AudioContext()
      // Normally allowed to run (the click that started sending, or the mic grant); if not, the first tap starts it.
      if (ctx.state !== 'running') addEventListener('pointerdown', () => ctx.resume().catch(() => {}), { once: true })
      const src = ctx.createMediaStreamSource(stream)
      // ponytail: ScriptProcessorNode is deprecated but runs everywhere with no extra module; move to an AudioWorklet if browsers drop it.
      const proc = ctx.createScriptProcessor(4096, 1, 1)
      const listener = new Listener(ctx.sampleRate)
      const tag = tagOf(id)
      proc.onaudioprocess = (e) => {
        for (const m of listener.push(e.inputBuffer.getChannelData(0))) {
          if (m.tag !== tag) continue
          const t = tuneOf(m.indices), level = t === undefined ? -1 : t - TUNE
          const ask = m.indices.filter((i) => i < n)
          if (level >= 0 && level < LADDER.length) tune.current(level)
          else if (!ask.length) continue
          queue.current.push(...ask.filter((i) => !queue.current.includes(i)))
          const at = Date.now()
          setLog((l) => ({
            requests: l.requests + (ask.length ? 1 : 0), codes: l.codes + ask.length,
            last: ask, queued: [...queue.current], tuned: level < LADDER.length ? level : -1, at, fresh: true,
          }))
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
      if (me !== run.current) return
      setState(
        (e as Error).name === 'NotAllowedError'
          ? 'Microphone blocked. That\'s fine: codes still go across, just without replay requests and Auto. To turn it on, allow the microphone in the browser\'s site settings.'
          : `Couldn't use the microphone: ${e}`,
      )
    }
  }
  // On by default: replay requests and Auto make transfers faster. The browser asks once; blocking is fine.
  useEffect(() => {
    if (window.isSecureContext && n > 1) start() // one code needs no replays
    return off
  }, [])
  return { state, log, start, off }
}

const REPLAYED_SHOWN = 12 // recent replays kept on screen

// Block numbers as chips: yellow while waiting in the replay queue, green once shown again.
function Chips({ title, syms, className }: { title: string; syms: number[]; className: string }) {
  if (!syms.length) return null
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[13px] text-muted-foreground">{title}</span>
      <div className="flex flex-wrap gap-1">
        {syms.map((s, i) => (
          <span key={`${s}-${i}`} className={cn('rounded-md px-1.5 py-0.5 font-mono text-[13px] font-semibold text-black', className)}>
            {s + 1}
          </span>
        ))}
      </div>
    </div>
  )
}

function Listen({ heard, auto, queued, replayed }: { heard: Heard; auto: boolean; queued: number[]; replayed: number[] }) {
  const { state, log, start, off } = heard
  const fresh = log.fresh

  if (!window.isSecureContext)
    return <p className="text-[13px] text-muted-foreground">Replay requests by sound need HTTPS: open the sender from the deployed site.</p>
  if (state !== 'on')
    return (
      <div className="flex flex-col gap-1">
        <Button variant="outline" className="h-11 w-fit px-4 text-[15px]" disabled={state === 'starting'} onClick={start}>
          <Mic /> {state === 'off' || state === 'starting' ? 'Listen for replay requests' : 'Try the microphone again'}
        </Button>
        <p className="text-[13px] text-muted-foreground">
          {state === 'starting'
            ? 'Your browser asks to use the microphone. Pick Allow for faster transfers: the receiver can ask for missed codes and set the speed by near-silent sound. Nothing is recorded. Block is fine too.'
            : state !== 'off'
            ? state
            : auto
              ? 'Auto needs this: the receiver sets the speed by near-silent sound. Uses the microphone; nothing is recorded.'
              : 'When the receiver\'s camera misses a code, it can ask for it again with near-silent sound. Turn this on and its requests show up here, and the sender shows those codes next. Uses the microphone; nothing is recorded.'}
        </p>
      </div>
    )
  return (
    <div className="flex flex-col gap-3">
      <div
        role="status"
        className={cn(
          'flex flex-wrap items-center gap-3 rounded-2xl p-3 text-[15px] transition-colors duration-500',
          fresh ? 'bg-brand text-brand-ink' : 'bg-muted',
        )}
      >
        <Mic className={cn('size-5 shrink-0', !fresh && 'animate-pulse')} />
        <span className="flex-1">
          {fresh && log.tuned >= 0 && !log.last.length
            ? auto
              ? `The receiver set the speed: ${describe(LADDER[log.tuned])}`
              : 'The receiver asked for Auto speed. Pick Auto to let it.'
            : fresh
            ? `The receiver missed code${log.last.length > 1 ? 's' : ''} ${log.last.map((i) => i + 1).join(', ')}: showing ${log.last.length > 1 ? 'them' : 'it'} next`
            : log.requests
              ? `Listening. ${log.codes} missed code${log.codes > 1 ? 's' : ''} asked for so far.`
              : 'Listening. No missed codes asked for yet.'}
        </span>
        <Button variant="ghost" className="h-9 px-3" onClick={off}>
          <MicOff /> Stop
        </Button>
      </div>
      <Chips title={`Waiting to be shown again (${queued.length})`} syms={queued} className="bg-amber-300" />
      <Chips title="Shown again, newest first" syms={replayed} className="bg-emerald-500" />
    </div>
  )
}
