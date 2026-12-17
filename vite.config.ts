import os from 'node:os'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// LAN address so the "open on your phone" QR works while the laptop runs the dev server on localhost.
const lanIp = Object.values(os.networkInterfaces()).flat()
  .find((i) => i && i.family === 'IPv4' && !i.internal)?.address ?? ''

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  define: { __LAN_IP__: JSON.stringify(lanIp) },
  server: { host: true, port: 5188, strictPort: true, allowedHosts: ['.trycloudflare.com'] },
  preview: { host: true, port: 5188, strictPort: true },
})
