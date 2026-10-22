import { t } from '../i18n'

const mod = navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl+'

export const SHORTCUTS: [string, string][] = [
  [`${mod}⇧P`, 'scCommandPalette'],
  [`${mod}L`, 'scFetch'],
  [`${mod}B`, 'scBranch'],
  [`${mod}F`, 'scSearch'],
  [`${mod}Z / ${mod}⇧Z`, 'scUndoRedo'],
  [`${mod}⇧S`, 'scStageAll'],
  [`${mod}⇧U`, 'scUnstageAll'],
  [`${mod}⇧M`, 'scCommitMessage'],
  [`${mod}⏎`, 'scCommit'],
  [`${mod}⇧⏎`, 'scStageAllCommit'],
  [`${mod}J`, 'scToggleLeft'],
  [`${mod}K`, 'scToggleRight'],
  [`${mod}T / ${mod}W`, 'scTabs'],
  [`${mod}⇧T`, 'scReopenTab'],
  ['J / K, ↓ / ↑', 'scMoveSelection'],
  [`${mod}= / ${mod}- / ${mod}0`, 'scZoom'],
  [`${mod}/`, 'scShortcuts'],
  ['Esc', 'scClose']
]

export function ShortcutsModal({ onClose }: { onClose(): void }) {
  return (
    <div className="modal-backdrop" onMouseDown={onClose} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="modal shortcuts" onMouseDown={(e) => e.stopPropagation()} tabIndex={-1} ref={(el) => el?.focus()}>
        <h3>{t('scTitle')}</h3>
        <table>
          <tbody>
            {SHORTCUTS.map(([k, label]) => (
              <tr key={label}>
                <td>{t(label as never)}</td>
                <td>
                  <kbd>{k}</kbd>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="modal-actions">
          <button onClick={onClose}>{t('close')}</button>
        </div>
      </div>
    </div>
  )
}
