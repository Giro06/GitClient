import { useState } from 'react'
import type { Tab } from '../App'
import { lang, setLang, t } from '../i18n'
import { Icon } from './Icon'

interface Props {
  tabs: Tab[]
  active: string
  onSelect(id: string): void
  onClose(id: string): void
  onAdd(): void
  onMove(from: number, to: number): void
}

const TAB_MIME = 'application/x-gitclient-tab'

export function TabBar({ tabs, active, onSelect, onClose, onAdd, onMove }: Props) {
  const [over, setOver] = useState<number | null>(null)
  return (
    <div className="tabbar">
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
