import { useEffect, useRef } from 'react'
import QRCode from 'qrcode'
import { cn } from '@/lib/utils'

// Always black on white with a quiet zone, whatever the theme: scanners need the contrast.
export function Qr({ text, className, label }: { text: string; className?: string; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    QRCode.toCanvas(ref.current!, text, { errorCorrectionLevel: 'M', margin: 2, width: 720 })
  }, [text])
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

// On localhost the phone can't reach "localhost", so swap in the laptop's LAN address.
export function senderUrl() {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  const host = local && __LAN_IP__ ? `${__LAN_IP__}${location.port ? `:${location.port}` : ''}` : location.host
  return `${location.protocol}//${host}${location.pathname}#send`
}

export function PhoneLink({ className }: { className?: string }) {
  const url = senderUrl()
  return (
    <div className={cn('flex flex-col gap-4 rounded-3xl bg-blush p-6 text-blush-ink', className)}>
      <div>
        <h2 className="text-2xl leading-tight font-extrabold">Open the sender on your phone</h2>
        <p className="mt-1 text-[15px] opacity-80">Point the phone's camera here.</p>
      </div>
      <Qr text={url} label="QR code that opens the sender page" className="mx-auto max-w-56" />
      <p className="text-center text-[13px] break-all opacity-75">{url}</p>
    </div>
  )
}
