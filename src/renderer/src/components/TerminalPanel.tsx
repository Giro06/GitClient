import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { onClaudeSend } from '../bridge'
import { useRepo } from '../repo'
import { Icon } from './Icon'
import { ActivityList } from './ActivityList'
import { t } from '../i18n'

type TabId = 'claude' | 'shell'

interface Session {
  term: Terminal
  fit: FitAddon
  ptyId: string
  alive: boolean
  startedAt: number
  el: HTMLDivElement
}

const THEME = {
  background: '#15171c',
  foreground: '#d7dae0',
  cursor: '#18b7d6',
  selectionBackground: '#2f7cf655',
  black: '#1b1d23',
  brightBlack: '#5c6370',
  red: '#f05a4a',
  green: '#8fdc4b',
  yellow: '#f2cc3d',
  blue: '#2f7cf6',
  magenta: '#a24df0',
  cyan: '#18b7d6',
  white: '#d7dae0'
}

export function TerminalPanel({ open, height, setHeight, onClose }: { open: boolean; height: number; setHeight(h: number): void; onClose(): void }) {
  const { repo, active } = useRepo()
  const activeRef = useRef(active)
  activeRef.current = active
  const host = useRef<HTMLDivElement>(null)
  const sessions = useRef(new Map<TabId, Session>())
  const [tab, setTabState] = useState<TabId>('claude')
  const [view, setView] = useState<'term' | 'activity'>('term')
  const setTab = (id: TabId): void => {
    setView('term')
    setTabState(id)
  }
  const [, force] = useState(0)

  const ensure = (id: TabId): Session => {
    let s = sessions.current.get(id)
    if (s && s.alive) return s
    if (s) {
      s.term.dispose()
      s.el.remove()
    }
    const el = document.createElement('div')
    el.className = 'xterm-host'
    host.current!.appendChild(el)
    const term = new Terminal({
      fontFamily: 'Menlo, Consolas, "DejaVu Sans Mono", monospace',
      fontSize: 12.5,
      cursorBlink: true,
      allowProposedApi: true,
      theme: THEME,
      scrollback: 5000
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(el)
    fit.fit()
    const ptyId = `${id}:${repo}`
    s = { term, fit, ptyId, alive: true, startedAt: Date.now(), el }
    sessions.current.set(id, s)
    term.onData((d) => api.pty.write(ptyId, d))
    api.pty.spawn(ptyId, repo, term.cols, term.rows, id === 'claude' ? 'claude' : undefined)
    force((n) => n + 1)
    return s
  }

  // pty output + exits
  useEffect(() => {
    const offData = api.pty.onData((id, data) => {
      for (const s of sessions.current.values()) if (s.ptyId === id) s.term.write(data)
    })
    const offExit = api.pty.onExit((id) => {
      for (const s of sessions.current.values())
        if (s.ptyId === id) {
          s.alive = false
          s.term.write(`\r\n\x1b[90m${t('procEnded')}\x1b[0m\r\n`)
        }
      force((n) => n + 1)
    })
    return () => {
      offData()
      offExit()
    }
  }, [])

  // Kill terminals when the repo changes / panel unmounts.
  useEffect(() => {
    const map = sessions.current
    return () => {
      for (const s of map.values()) {
        api.pty.kill(s.ptyId)
        s.term.dispose()
        s.el.remove()
      }
      map.clear()
    }
  }, [repo])

  // Show active tab, spawn lazily on first open (only for the visible repo tab, so restoring a
  // session with many tabs does not start a Claude Code process in each of them).
  useEffect(() => {
    if (!open || !active || !host.current || view !== 'term') return
    const s = ensure(tab)
    for (const [id, x] of sessions.current) x.el.style.display = id === tab ? 'block' : 'none'
    requestAnimationFrame(() => {
      s.fit.fit()
      api.pty.resize(s.ptyId, s.term.cols, s.term.rows)
      s.term.focus()
    })
  }, [open, tab, height, active, view]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const ro = new ResizeObserver(() => {
      const s = sessions.current.get(tab)
      if (!s || !open) return
      s.fit.fit()
      api.pty.resize(s.ptyId, s.term.cols, s.term.rows)
    })
    if (host.current) ro.observe(host.current)
    return () => ro.disconnect()
  }, [tab, open])

  // Bridge: prompts from the rest of the UI get typed into Claude Code.
  useEffect(
    () =>
      onClaudeSend(({ text, submit }) => {
        if (!activeRef.current) return
        setTab('claude')
        // The host div must exist; panel opening is handled by App. Defer until mounted.
        setTimeout(() => {
          const s = ensure('claude')
          const delay = Math.max(0, 2500 - (Date.now() - s.startedAt))
          setTimeout(() => {
            api.pty.write(s.ptyId, `\x1b[200~${text}\x1b[201~`)
            if (submit) setTimeout(() => api.pty.write(s.ptyId, '\r'), 120)
            s.term.focus()
          }, delay)
        }, 50)
      }),
    [repo] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const startResize = (e: React.MouseEvent): void => {
    const y0 = e.clientY
    const h0 = height
    const move = (ev: MouseEvent): void => setHeight(Math.max(120, Math.min(window.innerHeight - 200, h0 - (ev.clientY - y0))))
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  const restart = (id: TabId): void => {
    const s = sessions.current.get(id)
    if (s) {
      api.pty.kill(s.ptyId)
      s.alive = false
    }
    setTab(id)
    setTimeout(() => {
      ensure(id)
      force((n) => n + 1)
    }, 50)
  }

  return (
    <div className="term-panel" style={{ height: open ? height : 0, display: open ? 'flex' : 'none' }}>
      <div className="term-resize" onMouseDown={startResize} />
      <div className="term-tabs">
        {(['claude', 'shell'] as TabId[]).map((id) => {
          const s = sessions.current.get(id)
          return (
            <div key={id} className={`term-tab${tab === id && view === 'term' ? ' active' : ''}`} onClick={() => setTab(id)} onDoubleClick={() => restart(id)} title={t('dblRestart')}>
              <Icon name={id === 'claude' ? 'claude' : 'terminal'} size={13} />
              {id === 'claude' ? 'Claude Code' : 'Terminal'}
              {s && <span className={`dot${s.alive ? ' on' : ''}`} />}
            </div>
          )
        })}
        <div className={`term-tab${view === 'activity' ? ' active' : ''}`} onClick={() => setView('activity')}>
          <Icon name="list" size={13} />
          {t('activity')}
        </div>
        <div className="term-spacer" />
        <span className="muted small term-cwd">{repo}</span>
        <button className="icon-btn" onClick={() => restart(tab)} title={t('restart')}>
          <Icon name="undo" size={13} />
        </button>
        <button className="icon-btn" onClick={onClose} title={t('close')}>
          <Icon name="close" size={13} />
        </button>
      </div>
      <div className="term-host" ref={host} style={{ display: view === 'term' ? undefined : 'none' }} />
      {view === 'activity' && <ActivityList repo={repo} />}
    </div>
  )
}
