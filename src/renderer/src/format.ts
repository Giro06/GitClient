import { lang, t } from './i18n'
export function relTime(unix: number): string {
  const s = Date.now() / 1000 - unix
  if (s < 60) return t('justNow')
  if (s < 3600) return t('minAgo', { n: Math.floor(s / 60) })
  if (s < 86400) return t('hourAgo', { n: Math.floor(s / 3600) })
  if (s < 86400 * 30) return t('dayAgo', { n: Math.floor(s / 86400) })
  if (s < 86400 * 365) return t('monthAgo', { n: Math.floor(s / 86400 / 30) })
  return t('yearAgo', { n: Math.floor(s / 86400 / 365) })
}

export function fullTime(unix: number): string {
  return new Date(unix * 1000).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US')
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

export function shortHash(h: string): string {
  return h.slice(0, 7)
}

/** Author name -> stable hue, so the same person's avatar color matches across graph, panels and blame. */
export function authorHue(name: string): number {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h % 360
}
