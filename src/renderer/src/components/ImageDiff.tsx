import { useEffect, useState } from 'react'
import type { DiffSource } from '../../../shared/types'
import { api } from '../api'
import { t } from '../i18n'

export const isImage = (path: string): boolean => /\.(png|jpe?g|gif|webp|bmp|svg|ico)$/i.test(path)

/** Which two revisions a diff compares, as (before, after) for api.blob. */
export function sides(src: DiffSource): [string | null | undefined, string | null | undefined] {
  // undefined = "no such side" (the image is new / deleted)
  switch (src.kind) {
    case 'unstaged':
      return [src.untracked ? undefined : ':', null]
    case 'staged':
      return ['HEAD', ':']
    case 'commit':
      return [src.parent ?? undefined, src.hash]
    case 'worktree':
      return [src.hash, null]
    case 'range':
      return [src.from, src.to]
  }
}

interface Img {
  url: string | null
  w: number
  h: number
  bytes: number
}

function load(url: string | null): Promise<Img> {
  return new Promise((res) => {
    if (!url) return res({ url: null, w: 0, h: 0, bytes: 0 })
    const bytes = Math.round(((url.length - url.indexOf(',') - 1) * 3) / 4)
    const im = new Image()
    im.onload = () => res({ url, w: im.naturalWidth, h: im.naturalHeight, bytes })
    im.onerror = () => res({ url, w: 0, h: 0, bytes })
    im.src = url
  })
}

const kb = (n: number): string => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

/** Textures and sprites: side by side, or one over the other with a slider (GitKraken shows only "binary"). */
export function ImageDiff({ repo, src }: { repo: string; src: DiffSource }) {
  const [imgs, setImgs] = useState<[Img, Img] | null>(null)
  const [mode, setMode] = useState<'side' | 'swipe'>('side')
  const [split, setSplit] = useState(50)
  useEffect(() => {
    const [a, b] = sides(src)
    Promise.all([a === undefined ? null : api.blob(repo, a, src.path), b === undefined ? null : api.blob(repo, b, src.path)])
      .then(([x, y]) => Promise.all([load(x), load(y)]))
      .then((r) => setImgs(r as [Img, Img]))
  }, [repo, src])
  if (!imgs) return <div className="muted pad">{t('loading')}</div>
  const [before, after] = imgs
  const caption = (im: Img, label: string) => (
    <div className="img-cap">
      <b>{label}</b> {im.url ? `${im.w}×${im.h} · ${kb(im.bytes)}` : t('imgNone')}
    </div>
  )
  return (
    <div className="img-diff">
      <div className="img-modes seg-tabs">
        <button className={mode === 'side' ? 'on' : ''} onClick={() => setMode('side')}>{t('imgSide')}</button>
        <button className={mode === 'swipe' ? 'on' : ''} disabled={!before.url || !after.url} onClick={() => setMode('swipe')}>{t('imgSwipe')}</button>
      </div>
      {mode === 'side' || !before.url || !after.url ? (
        <div className="img-side">
          <div className="img-pane before">
            {caption(before, t('imgBefore'))}
            <div className="checker">{before.url && <img src={before.url} alt="before" />}</div>
          </div>
          <div className="img-pane after">
            {caption(after, t('imgAfter'))}
            <div className="checker">{after.url && <img src={after.url} alt="after" />}</div>
          </div>
        </div>
      ) : (
        <div className="img-swipe">
          <div className="checker swipe-stage">
            <img src={after.url!} alt="after" />
            <div className="swipe-before" style={{ width: `${split}%` }}>
              <img src={before.url!} alt="before" />
            </div>
            <div className="swipe-line" style={{ left: `${split}%` }} />
          </div>
          <input type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))} aria-label={t('imgSwipe')} />
        </div>
      )}
    </div>
  )
}
