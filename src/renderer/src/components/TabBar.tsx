import { useState } from 'react'
import type { Tab } from '../App'
import { lang, setLang, t } from '../i18n'
import { Icon } from './Icon'
import { useUi } from '../ui'
import { density, setDensity, setTheme, theme } from '../appearance'

interface Props {
  tabs: Tab[]
  active: string
  onSelect(id: string): void
  onClose(id: string): void
  onAdd(): void
  onMove(from: number, to: number): void
  onCloseOthers(id: string): void
  onCloseRight(id: string): void
  onReopen(): void
  canReopen: boolean
  hubOpen: boolean
  onToggleHub(): void
}

const TAB_MIME = 'application/x-gitclient-tab'

export function TabBar({ tabs, active, onSelect, onClose, onAdd, onMove, onCloseOthers, onCloseRight, onReopen, canReopen, hubOpen, onToggleHub }: Props) {
  const ui = useUi()
  const [over, setOver] = useState<number | null>(null)
  return (
    <div className="tabbar">
      <button className={`hub-toggle${hubOpen ? ' on' : ''}`} title={t('hubTitle')} onClick={onToggleHub}>
        <Icon name="repos" size={15} />
        <span>{t('hubButton')}</span>
      </button>
      <div className="tabs">
        {tabs.map((tab, i) => {
          const name = tab.repo ? tab.repo.split(/[\\/]/).pop() : t('newTab')
          return (
            <div
              key={tab.id}
              className={`tab${tab.id === active ? ' active' : ''}${over === i ? ' drop' : ''}`}
              title={tab.repo ?? ''}
              onMouseDown={(e) => e.button === 0 && onSelect(tab.id)}
              onAuxClick={(e) => e.button === 1 && onClose(tab.id)}
              onContextMenu={(e) =>
                ui.menu(e, [
                  { label: t('m_closeTab'), onClick: () => onClose(tab.id) },
                  { label: t('m_closeOthers'), disabled: tabs.length < 2, onClick: () => onCloseOthers(tab.id) },
                  { label: t('m_closeRight'), disabled: i === tabs.length - 1, onClick: () => onCloseRight(tab.id) },
                  { separator: true },
                  { label: t('m_reopenTab'), hint: '⌘⇧T', disabled: !canReopen, onClick: onReopen }
                ])
              }
              draggable
              onDragStart={(e) => e.dataTransfer.setData(TAB_MIME, String(i))}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes(TAB_MIME)) {
                  e.preventDefault()
                  setOver(i)
                }
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                setOver(null)
                const from = Number(e.dataTransfer.getData(TAB_MIME))
                if (!Number.isNaN(from) && from !== i) onMove(from, i)
              }}
            >
              <Icon name={tab.repo ? 'repo' : 'plus'} size={13} />
              <span className="tab-name">{name}</span>
              <span
                className="tab-x"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  onClose(tab.id)
                }}
              >
                <Icon name="close" size={10} />
              </span>
            </div>
          )
        })}
        <button className="tab-add" onClick={onAdd} title={t('newTabTip')}>
          <Icon name="plus" size={14} />
        </button>
      </div>
      <button
        className="appearance-btn"
        title={t('appearance')}
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
          const th = theme()
          const de = density()
          ui.menu({ clientX: r.left - 160, clientY: r.bottom + 4 }, [
            { label: t('appearanceTheme'), disabled: true },
            ...(['dark', 'light', 'system'] as const).map((x) => ({ label: `${th === x ? '✓ ' : '   '}${t(`theme_${x}`)}`, onClick: () => setTheme(x) })),
            { separator: true },
            { label: t('appearanceDensity'), disabled: true },
            ...(['compact', 'normal', 'comfortable'] as const).map((x) => ({ label: `${de === x ? '✓ ' : '   '}${t(`density_${x}`)}`, onClick: () => de !== x && setDensity(x) }))
          ])
        }}
      >
        <Icon name="sun" size={14} />
      </button>
      <div className="lang-switch" title={t('language')}>
        {(['en', 'tr'] as const).map((l) => (
          <button key={l} className={lang === l ? 'on' : ''} onClick={() => lang !== l && setLang(l)}>
            {l.toUpperCase()}
          </button>
        ))}
      </div>
    </div>
  )
}
