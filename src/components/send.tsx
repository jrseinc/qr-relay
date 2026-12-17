import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, FileUp, Pause, Play, QrCode, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Qr } from '@/components/qr'
import { encode } from '@/lib/protocol'
import { cn } from '@/lib/utils'

// Frame interval knob: slower suits weak laptop webcams, faster suits good ones.
const SPEEDS = [
  { label: 'Slow', ms: 600 },
  { label: 'Normal', ms: 300 },
  { label: 'Fast', ms: 150 },
]

type Encoded = ReturnType<typeof encode>

export function Send() {
  const [text, setText] = useState('')
  const [showing, setShowing] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const enc = useMemo(() => (text ? encode(text) : null), [text])

  if (showing && enc)
    return <Display enc={enc} onBack={() => setShowing(false)} onDone={() => { setText(''); setShowing(false) }} />

  const n = enc?.frames.length ?? 0
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="flex flex-col gap-3">
        <label htmlFor="send-text" className="text-[15px] font-semibold">What do you want to send?</label>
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
        <div className="flex flex-wrap gap-2">
          <input
            ref={file}
            id="send-file"
            type="file"
            hidden
            accept="text/*,.json,.md,.csv,.txt,.xml,.yaml,.yml,.env,.log"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (f) setText(await f.text())
              e.target.value = ''
            }}
          />
          <Button variant="outline" className="h-11 px-4 text-[15px]" onClick={() => file.current?.click()}>
            <FileUp /> Load a text file
          </Button>
          {text && (
            <Button variant="ghost" className="h-11 px-4 text-[15px]" onClick={() => setText('')}>
              <X /> Clear
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-col justify-between gap-6 rounded-3xl bg-brand p-6 text-brand-ink">
        <div>
          <p className="text-[15px] font-semibold opacity-80">{enc ? `${enc.bytes.toLocaleString()} bytes` : 'Nothing yet'}</p>
          <p className="mt-1 text-4xl leading-[1.05] font-extrabold">
            {!enc ? 'Type to begin' : n === 1 ? 'Fits in one QR code' : `${n} QR codes, looped`}
          </p>
          {n > 1 && (
            <p className="mt-2 text-[15px]">Too long for one code, so it plays as a short loop. The receiver picks frames up in any order.</p>
          )}
          {enc && (
            <p className="mt-4 text-[15px]">
              Checksum <code className="rounded bg-brand-ink/10 px-1.5 py-0.5 font-mono font-semibold">{enc.crc}</code>
            </p>
          )}
        </div>
        <Button
          disabled={!enc}
          onClick={() => setShowing(true)}
          className="h-12 bg-brand-ink text-base text-white hover:bg-brand-ink/85 dark:text-brand"
        >
          <QrCode /> Show QR code
        </Button>
      </div>
    </div>
  )
}

function Display({ enc, onBack, onDone }: { enc: Encoded; onBack: () => void; onDone: () => void }) {
  const n = enc.frames.length
  const [i, setI] = useState(0)
  const [ms, setMs] = useState(300)
  const [playing, setPlaying] = useState(true)

  useEffect(() => {
    if (n < 2 || !playing) return
    const t = setInterval(() => setI((x) => (x + 1) % n), ms)
    return () => clearInterval(t)
  }, [n, ms, playing])

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-5">
      <div className="w-full max-w-[min(100%,68vh)] rounded-3xl bg-white p-2 shadow-[0_20px_60px_-20px_rgb(0_168_107/0.5)] ring-8 ring-brand">
        <Qr text={enc.frames[i]} label={n > 1 ? `QR code, frame ${i + 1} of ${n}` : 'QR code to scan'} />
      </div>

      {n > 1 && (
        <div className="flex w-full flex-col gap-3">
          <div className="flex items-center justify-between text-[15px]">
            <span className="font-semibold">Frame {i + 1} of {n}</span>
            <span className="text-muted-foreground">Loops until you stop</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-brand" style={{ width: `${((i + 1) / n) * 100}%` }} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" className="h-11 w-11" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying(!playing)}>
              {playing ? <Pause /> : <Play />}
            </Button>
            <div role="group" aria-label="Speed" className="flex rounded-lg border p-0.5">
              {SPEEDS.map((s) => (
                <button
                  key={s.ms}
                  onClick={() => setMs(s.ms)}
                  aria-pressed={ms === s.ms}
                  className={cn(
                    'h-10 rounded-md px-3 text-[15px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                    ms === s.ms ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>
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
