import { execSync } from 'node:child_process'

// E2E runs against the production bundle in out/, so build it once per run.
export default function globalSetup(): void {
  execSync('npx electron-vite build', { stdio: 'inherit' })
}
