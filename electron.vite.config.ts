import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {},
  preload: {},
  // A fixed port: a second `npm run dev` fails loudly instead of silently starting another app copy.
  renderer: { plugins: [react()], server: { port: 5173, strictPort: true } }
})
