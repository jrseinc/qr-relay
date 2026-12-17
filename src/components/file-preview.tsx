import { useEffect, useState, type ReactNode } from 'react'
import { Download, FileIcon } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { cn, fmtBytes } from '@/lib/utils'

export function FilePreview({ file, download, children }: { file: File; download?: boolean; children?: ReactNode }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const u = URL.createObjectURL(file)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [file])
  const kind = file.type.split('/')[0]

  return (
    <div className="overflow-hidden rounded-2xl border">
      {url && kind === 'image' && <img src={url} alt={file.name} className="max-h-[45vh] w-full bg-muted object-contain" />}
      {url && kind === 'video' && <video src={url} controls playsInline className="max-h-[45vh] w-full bg-black" />}
      <div className="flex flex-wrap items-center gap-3 p-4">
        <FileIcon className="size-6 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{file.name}</p>
          <p className="text-[13px] text-muted-foreground">{fmtBytes(file.size)} · {file.type || 'unknown type'}</p>
        </div>
        {download && url && (
          <a href={url} download={file.name} className={cn(buttonVariants(), 'h-11 px-4 text-[15px]')}>
            <Download /> Download
          </a>
        )}
        {children}
      </div>
    </div>
  )
}
