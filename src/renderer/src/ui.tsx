// Context menus, modal prompts and toasts, available anywhere through useUi().
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { t } from './i18n'

export interface MenuItem {
  label?: string
  onClick?: () => void
  danger?: boolean
  disabled?: boolean
  separator?: boolean
  hint?: string
}

export interface PromptField {
  name: string
  label: string
  value?: string
  placeholder?: string
  type?: 'text' | 'checkbox' | 'select' | 'textarea'
  options?: { value: string; label: string }[]
}

interface PromptOpts {
  title: string
  message?: string
  fields?: PromptField[]
  okLabel?: string
  danger?: boolean
}

type Values = Record<string, string | boolean>

interface Toast {
  id: number
  text: string
  kind: 'info' | 'error' | 'success'
  actions?: ToastAction[]
  detail?: string
}

export interface ToastAction {
  label: string
  onClick: () => void
}

interface Ui {
  menu(e: { clientX: number; clientY: number; preventDefault?: () => void }, items: MenuItem[]): void
  prompt(opts: PromptOpts): Promise<Values | null>
  confirm(title: string, message?: string, danger?: boolean): Promise<boolean>
  toast(text: string, kind?: Toast['kind'], opts?: { actions?: ToastAction[]; detail?: string }): void
}

const Ctx = createContext<Ui>(null as unknown as Ui)
export const useUi = (): Ui => useContext(Ctx)

export function UiProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [modal, setModal] = useState<(PromptOpts & { resolve: (v: Values | null) => void }) | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const toastId = useRef(0)

  const ui: Ui = {
    menu: useCallback((e, items) => {
      e.preventDefault?.()
      setMenu({ x: e.clientX, y: e.clientY, items })
    }, []),
    prompt: useCallback((opts) => new Promise((resolve) => setModal({ ...opts, resolve })), []),
    confirm: useCallback(
      (title, message, danger) =>
        new Promise((resolve) => setModal({ title, message, danger, okLabel: t('yes'), resolve: (v) => resolve(!!v) })),
      []
    ),
    toast: useCallback((text, kind = 'info', opts) => {
      const id = ++toastId.current
      setToasts((t) => [...t, { id, text, kind, ...opts }])
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), opts?.actions ? 15000 : kind === 'error' ? 9000 : 3500)
    }, [])
  }

  return (
    <Ctx.Provider value={ui}>
      {children}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {modal && (
        <Modal
          opts={modal}
          onDone={(v) => {
            modal.resolve(v)
            setModal(null)
          }}
        />
      )}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}>
            <div>{t.text}</div>
            {t.detail && <pre className="toast-detail">{t.detail}</pre>}
            {t.actions && (
              <div className="toast-actions">
                {t.actions.map((a) => (
                  <button key={a.label} className="small-btn primary" onClick={a.onClick}>
                    {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}

function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  useEffect(() => {
    const el = ref.current
    if (el) {
      const r = el.getBoundingClientRect()
      setPos({ x: Math.min(x, window.innerWidth - r.width - 8), y: Math.min(y, window.innerHeight - r.height - 8) })
    }
    const close = (): void => onClose()
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('blur', close)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', key)
    }
  }, [x, y, onClose])
  return (
    <div className="menu-backdrop" onMouseDown={onClose} onContextMenu={(e) => (e.preventDefault(), onClose())}>
      <div ref={ref} className="menu" style={{ left: pos.x, top: pos.y }} onMouseDown={(e) => e.stopPropagation()}>
        {items.map((it, i) =>
          it.separator ? (
            <div key={i} className="menu-sep" />
          ) : (
            <div
              key={i}
              className={`menu-item${it.danger ? ' danger' : ''}${it.disabled ? ' disabled' : ''}`}
              onClick={() => {
                if (it.disabled) return
                onClose()
                it.onClick?.()
              }}
            >
              <span>{it.label}</span>
              {it.hint && <span className="menu-hint">{it.hint}</span>}
            </div>
          )
        )}
      </div>
    </div>
  )
}

function Modal({ opts, onDone }: { opts: PromptOpts; onDone: (v: Values | null) => void }) {
  const [vals, setVals] = useState<Values>(() => {
    const v: Values = {}
    for (const f of opts.fields ?? []) v[f.name] = f.type === 'checkbox' ? f.value === 'true' : f.value ?? ''
    return v
  })
  const submit = (): void => onDone(opts.fields?.length ? vals : { ok: true })
  return (
    <div className="modal-backdrop" onMouseDown={() => onDone(null)}>
      <form
        className="modal"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
        onKeyDown={(e) => e.key === 'Escape' && onDone(null)}
      >
        <h3>{opts.title}</h3>
        {opts.message && <p className="modal-msg">{opts.message}</p>}
        {opts.fields?.map((f, i) => (
          <label key={f.name} className={`field ${f.type ?? 'text'}`}>
            {f.type === 'checkbox' ? (
              <>
                <input type="checkbox" checked={!!vals[f.name]} onChange={(e) => setVals({ ...vals, [f.name]: e.target.checked })} />
                <span>{f.label}</span>
              </>
            ) : (
              <>
                <span>{f.label}</span>
                {f.type === 'select' ? (
                  <select value={String(vals[f.name])} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })}>
                    {f.options?.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : f.type === 'textarea' ? (
                  <textarea
                    autoFocus={i === 0}
                    rows={4}
                    value={String(vals[f.name])}
                    placeholder={f.placeholder}
                    onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })}
                  />
                ) : (
                  <input
                    autoFocus={i === 0}
                    value={String(vals[f.name])}
                    placeholder={f.placeholder}
                    onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })}
                  />
                )}
              </>
            )}
          </label>
        ))}
        <div className="modal-actions">
          <button type="button" onClick={() => onDone(null)}>
            {t('cancel')}
          </button>
          <button type="submit" className={opts.danger ? 'danger' : 'primary'} autoFocus={!opts.fields?.length}>
            {opts.okLabel ?? t('ok')}
          </button>
        </div>
      </form>
    </div>
  )
}
