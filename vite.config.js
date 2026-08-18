import { defineConfig } from 'vite'

const API_TARGET = process.env.API_TARGET || 'http://localhost:8787'

export default defineConfig({
  server: {
    port: 5173,
    host: true,
    allowedHosts: true, // accept the live-preview host (sandbox proxies arbitrary hosts)
    proxy: {
      '/api': API_TARGET,
      '/ws': {
        target: API_TARGET.replace(/^http/, 'ws'),
        ws: true,
      },
    },
  },
})
