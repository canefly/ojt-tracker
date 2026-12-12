import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: { '/api': 'http://127.0.0.1:8031', '/uploads': 'http://127.0.0.1:8031', '/oauth': 'http://127.0.0.1:8031', '/mcp': 'http://127.0.0.1:8031', '/.well-known': 'http://127.0.0.1:8031' },
  },
})
