import dns from 'node:dns/promises'
import os from 'node:os'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// LAN address so the "open Send on the sender" QR works while the receiver runs the dev server on localhost.
const lanIp = Object.values(os.networkInterfaces()).flat()
  .find((i) => i && i.family === 'IPv4' && !i.internal)?.address ?? ''

export default defineConfig({
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    {
      // Dev only: pass on the quick tunnel's random hostname, which cloudflared serves on its metrics port (pinned in `npm run tunnel`).
      // Only once it resolves: Cloudflare sometimes never publishes the name, and then the sender should get the LAN link instead.
      name: 'tunnel-host',
      configureServer(server) {
        server.middlewares.use('/tunnel-host', (_req, res) => {
          fetch('http://127.0.0.1:20241/quicktunnel')
            .then((r) => r.json() as Promise<{ hostname?: string }>)
            .then(async ({ hostname }) => (hostname && (await dns.resolve4(hostname)).length ? { hostname } : {}))
            .catch(() => ({}))
            .then((body) => res.setHeader('content-type', 'application/json').end(JSON.stringify(body)))
        })
      },
    },
  ],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  define: { __LAN_IP__: JSON.stringify(lanIp) },
  server: { host: true, port: 5188, strictPort: true, allowedHosts: ['.trycloudflare.com'] },
  preview: { host: true, port: 5188, strictPort: true },
})
