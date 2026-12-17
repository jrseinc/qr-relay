import { useEffect, useState } from 'react'
import { ArrowRight, Camera, Smartphone } from 'lucide-react'
import { PhoneLink } from '@/components/qr'
import { Receive } from '@/components/receive'
import { Send } from '@/components/send'
import { cn } from '@/lib/utils'

const STEPS = [
  'Open Receive on the laptop.',
  'Scan the pink code with your phone to open Send.',
  'Type or paste, tap Show QR code, hold it to the camera.',
]

export default function App() {
  const [route, setRoute] = useState(location.hash.slice(1))
  useEffect(() => {
    const on = () => setRoute(location.hash.slice(1))
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])

  return (
    <div className="mx-auto flex min-h-dvh max-w-[1240px] flex-col gap-6 px-4 py-4 sm:px-8 sm:py-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <a href="#" className="flex items-center gap-2.5 rounded-lg text-xl font-extrabold outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <img src="./favicon.svg" alt="" className="size-8" /> QR Relay
        </a>
        <nav className="flex rounded-xl bg-muted p-1" aria-label="Role">
          {(['send', 'receive'] as const).map((r) => (
            <a
              key={r}
              href={`#${r}`}
              aria-current={route === r ? 'page' : undefined}
              className={cn(
                'flex h-10 items-center rounded-lg px-4 text-[15px] font-semibold capitalize outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                route === r ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {r}
            </a>
          ))}
        </nav>
      </header>

      <main className="flex-1">
        {route === 'send' ? <Send /> : route === 'receive' ? <Receive /> : <Home />}
      </main>

      <footer className="text-[13px] text-muted-foreground">
        Runs entirely in your browser. Nothing is uploaded or stored; data travels from screen to camera.
      </footer>
    </div>
  )
}

function Home() {
  return (
    <div className="flex flex-col gap-6">
      <div className="max-w-3xl">
        <h1 className="text-[clamp(2rem,5vw,3.25rem)] leading-[1.05] font-extrabold tracking-tight">
          Phone to laptop by camera. No server in between.
        </h1>
        <p className="mt-3 max-w-[60ch] text-[17px] text-muted-foreground">
          Send a password, a link or a text file as QR codes. Short text fits in one code; longer text plays as a loop, checked end to end with a checksum.
        </p>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <Role href="#send" icon={<Smartphone className="size-8" />} title="Send" body="This device shows the QR codes. Pick this on your phone." className="bg-brand text-brand-ink" />
        <Role href="#receive" icon={<Camera className="size-8" />} title="Receive" body="This device scans with its camera. Pick this on your laptop." className="bg-foreground text-background" />
        <PhoneLink />
      </div>

      <ol className="grid gap-3 sm:grid-cols-3">
        {STEPS.map((s, i) => (
          <li key={s} className="flex gap-3 rounded-2xl border p-4 text-[15px]">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground text-[13px] font-bold text-background">{i + 1}</span>
            {s}
          </li>
        ))}
      </ol>
    </div>
  )
}

function Role({ href, icon, title, body, className }: { href: string; icon: React.ReactNode; title: string; body: string; className: string }) {
  return (
    <a
      href={href}
      className={cn(
        'group flex min-h-64 flex-col justify-between gap-6 rounded-3xl p-6 outline-none transition-transform hover:-translate-y-0.5 focus-visible:ring-4 focus-visible:ring-ring/60',
        className,
      )}
    >
      {icon}
      <div>
        <h2 className="text-[clamp(2rem,4vw,3rem)] leading-[1.05] font-extrabold">{title}</h2>
        <p className="mt-2 text-[15px] opacity-85">{body}</p>
      </div>
      <ArrowRight className="size-6 transition-transform group-hover:translate-x-1" />
    </a>
  )
}
