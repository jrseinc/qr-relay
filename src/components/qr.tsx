import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { cn } from '@/lib/utils'

// Always black on white with a quiet zone, whatever the theme: scanners need the contrast.
export function Qr({ text, className, label, ecl = 'M' }: { text: string; className?: string; label: string; ecl?: 'L' | 'M' }) {
  const ref = useRef<HTMLCanvasElement>(null)
  // Layout effect: draw before the browser paints, so a new code never shows as a blank canvas.
  useLayoutEffect(() => {
    QRCode.toCanvas(ref.current!, text, { errorCorrectionLevel: ecl, margin: 2, scale: 8 }) // whole pixels per square, at any version
  }, [text, ecl])
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={label}
      className={cn('block aspect-square h-auto! w-full! rounded-xl bg-white [image-rendering:pixelated]', className)}
    />
  )
}

declare const __LAN_IP__: string

// On localhost the sender can't reach "localhost": prefer the Cloudflare tunnel if one is running, else the receiver's LAN address.
export function senderUrl(tunnel = '') {
  if (tunnel) return `https://${tunnel}${location.pathname}#send`
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  const host = local && __LAN_IP__ ? `${__LAN_IP__}${location.port ? `:${location.port}` : ''}` : location.host
  return `${location.protocol}//${host}${location.pathname}#send`
}

// Dev server only: ask for the tunnel hostname, retrying until cloudflared has one (it takes a few seconds to start).
function useTunnel() {
  const [host, setHost] = useState('')
  useEffect(() => {
    if (!import.meta.env.DEV || location.hostname.endsWith('.trycloudflare.com')) return
    let live = true
    const poll = () =>
      fetch('/tunnel-host')
        .then((r) => r.json())
        .then((j: { hostname?: string }) => (j.hostname ? live && setHost(j.hostname) : Promise.reject()))
        .catch(() => live && setTimeout(poll, 3000))
    poll()
    return () => { live = false }
  }, [])
  return host
}

export function SenderLink({ className }: { className?: string }) {
  const url = senderUrl(useTunnel())
  return (
    <div className={cn('flex flex-col gap-4 rounded-3xl bg-blush p-6 text-blush-ink', className)}>
      <div>
        <h2 className="text-2xl leading-tight font-extrabold">Open Send on the sender</h2>
        <p className="mt-1 text-[15px] opacity-80">Point the sender's camera here.</p>
      </div>
      <Qr text={url} label="QR code that opens the sender page" className="mx-auto max-w-56" />
      <p className="text-center text-[13px] break-all opacity-75">{url}</p>
    </div>
  )
}
