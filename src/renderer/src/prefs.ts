// Persisted UI preferences. Loaded synchronously once at startup from the main process, so the
// first render already has them; writes go back asynchronously.
import { api } from './api'

const cache: Record<string, unknown> = { ...api.prefs.all() }

// One-time migration from the old localStorage keys (they were lost whenever the dev server port changed).
if (!Object.keys(cache).length) {
  try {
    const tabs = localStorage.getItem('tabs')
    if (tabs) setPref('tabs', JSON.parse(tabs))
    for (const k of ['lang', 'cloneDir', 'cloneAccount']) {
      const v = localStorage.getItem(k)
      if (v) setPref(k, v)
    }
    const w = Number(localStorage.getItem('refsW'))
    if (w) setPref('refsW', w)
  } catch {
    /* nothing to migrate */
  }
}

export function getPref<T>(key: string, fallback: T): T {
  return key in cache ? (cache[key] as T) : fallback
}

export function setPref(key: string, value: unknown): void {
  cache[key] = value
  api.prefs.set(key, value)
}
