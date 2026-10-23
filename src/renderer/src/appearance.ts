// Theme (dark / light / follow the system) and density (graph row height). Both are read at startup;
// density changes reload the window like language does, theme switches live.
import { getPref, setPref } from './prefs'

export type ThemeChoice = 'dark' | 'light' | 'system'
export type Density = 'compact' | 'normal' | 'comfortable'

export const ROW_HEIGHTS: Record<Density, number> = { compact: 25, normal: 30, comfortable: 35 }

export const theme = (): ThemeChoice => getPref<ThemeChoice>('theme', 'dark')
export const density = (): Density => getPref<Density>('density', 'normal')

const media = window.matchMedia('(prefers-color-scheme: light)')

export function applyTheme(choice: ThemeChoice = theme()): void {
  const light = choice === 'light' || (choice === 'system' && media.matches)
  document.documentElement.dataset.theme = light ? 'light' : 'dark'
}
media.addEventListener('change', () => theme() === 'system' && applyTheme())

export function setTheme(choice: ThemeChoice): void {
  setPref('theme', choice)
  applyTheme(choice)
}

export function setDensity(d: Density): void {
  setPref('density', d)
  location.reload()
}

/** Author avatar colors, readable in both themes (lightness comes from CSS variables). */
export const avatarStyle = (hue: number): { background: string; color: string } => ({
  background: `hsl(${hue} var(--av-bg-s) var(--av-bg-l))`,
  color: `hsl(${hue} var(--av-fg-s) var(--av-fg-l))`
})
