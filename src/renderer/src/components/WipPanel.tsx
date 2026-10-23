import { useState } from 'react'
import type { StatusFile } from '../../../shared/types'
import { api } from '../api'
import { sendToClaude } from '../bridge'
import { useCommit } from '../commit'
import { rowPaths } from '../unity'
import { useActions, useRepo } from '../repo'
import { useUi } from '../ui'
import { useMenus } from '../menus'
import { FILE_MIME, FileRow } from './CommitPanel'
import { FileList, ListModeToggle } from './FileList'
import { Icon } from './Icon'
import { t } from '../i18n'

const OP_LABEL = { merge: 'Merge', rebase: 'Rebase', 'cherry-pick': 'Cherry-pick', revert: 'Revert' } as const

export function WipPanel() {
  const { repo, snap, run, diff, openDiff, mergeFile, openMerge, openFile } = useRepo()
  const a = useActions()
  const ui = useUi()
  const menus = useMenus()
  const st = snap.status
  const { draft, setDraft, commit, generate, toggleAmend } = useCommit()
  const { subject, body, amend, generating } = draft
  const setSubj = (v: string): void => setDraft({ subject: v })
  const setBody = (v: string): void => setDraft({ body: v })

  const unborn = st.head === null
  const stage = (paths: string[]): Promise<unknown> => run('Stage', ['add', '-A', '--', ...paths])
  const unstage = (paths: string[]): Promise<unknown> =>
    unborn ? run('Unstage', ['rm', '--cached', '-r', '-q', '--', ...paths]) : run('Unstage', ['restore', '--staged', '--', ...paths])

  const isActive = (kind: 'staged' | 'unstaged', p: string): boolean => diff?.kind === kind && diff.path === p

  const unstagedMenu = (f: StatusFile) => (e: React.MouseEvent) =>
    ui.menu(e, [
      { label: t('stage'), onClick: () => stage(rowPaths(f)) },
      { label: t('discardChanges'), danger: true, onClick: () => a.discardFile(f) },
      { separator: true },
      { label: t('claudeReviewChange'), onClick: () => sendToClaude(`Review my uncommitted changes in ${f.path} (\`git diff -- ${f.path}\`). Point out bugs and risky parts.`) },
      { label: t('copyPath'), onClick: () => navigator.clipboard.writeText(f.path) },
      ...(f.state !== '?' ? [{ separator: true }, ...menus.file(f.path, null, f.state === 'D')] : [{ label: t('m_openInFm'), onClick: () => api.showInFolder(repo, f.path) }]),
      ...(f.state === '?' ? [{ label: t('addIgnore'), onClick: () => addIgnore(f.path) }] : [])
    ])

  const addIgnore = async (p: string): Promise<void> => {
    await api.appendIgnore(repo, '/' + p)
    ui.toast(t('ignored', { p: '/' + p }), 'success')
  }

  return (
    <div className="panel wip">
      {st.op && (
        <div className="op-banner">
          <Icon name="warn" size={14} />
          <span>
            <b>{OP_LABEL[st.op]}</b> {t('inProgress')}{st.conflicted.length ? ` — ${t('conflicts', { n: st.conflicted.length })}` : ''}
          </span>
          <div className="op-actions">
            <button className="small-btn" onClick={() => run('Abort', [st.op!, '--abort'])}>Abort</button>
            <button
              className="small-btn primary"
              disabled={st.conflicted.length > 0}
              onClick={() => run('Continue', st.op === 'merge' ? ['commit', '--no-edit'] : ['-c', 'core.editor=true', st.op!, '--continue'], {})}
            >
              Continue
            </button>
          </div>
        </div>
      )}

      {st.conflicted.length > 0 && (
        <>
          <div className="panel-section-title conflict">
            {t('conflict', { n: st.conflicted.length })}
            <button className="small-btn claude" onClick={() => sendToClaude(`Resolve the ${st.op ?? 'merge'} conflicts in: ${st.conflicted.map((f) => f.path).join(', ')}. Keep both sides' intent where possible, then \`git add\` each resolved file. Do not commit.`)}>
              <Icon name="claude" size={12} /> {t('resolveWithClaude')}
            </button>
          </div>
          <div className="file-list">
            {st.conflicted.map((f) => (
              <FileRow
                key={f.path}
                f={f}
                active={mergeFile === f.path}
                onClick={() => openMerge(f.path)}
                onContextMenu={(e) =>
                  ui.menu(e, [
                    { label: t('openInMergeTool'), onClick: () => openMerge(f.path) },
                    { label: t('markResolved'), onClick: () => stage(rowPaths(f)) },
                    { label: t('takeOurs'), onClick: async () => (await run('Ours', ['checkout', '--ours', '--', f.path])).ok && stage([f.path]) },
                    { label: t('takeTheirs'), onClick: async () => (await run('Theirs', ['checkout', '--theirs', '--', f.path])).ok && stage([f.path]) },
                    { separator: true },
                    { label: t('claudeResolveFile'), onClick: () => sendToClaude(`Resolve the merge conflict markers in ${f.path}, then \`git add ${f.path}\`. Do not commit.`) }
                  ])
                }
                actions={<button className="icon-btn" title={t('resolved')} onClick={() => stage(rowPaths(f))}><Icon name="check" size={12} /></button>}
              />
            ))}
          </div>
        </>
      )}

      <DropZone accept="staged" hint={t('dropToUnstage')} onDrop={(p) => unstage(p)}>
      <div className="panel-section-title">
        {t('unstaged', { n: st.unstaged.length })}
        <ListModeToggle files={[...st.unstaged, ...st.staged]} />
        {st.unstaged.length > 0 && (
          <button className="small-btn" onClick={() => stage(['.'])}>{t('stageAll')}</button>
        )}
      </div>
      <FileList
        className="grow"
        files={st.unstaged}
        render={(f, o) => (
          <FileRow
            key={f.path}
            depth={o.depth}
            dragFrom="unstaged"
            f={f}
            active={isActive('unstaged', f.path)}
            onClick={() => openDiff({ kind: 'unstaged', path: f.path, untracked: f.state === '?' })}
            onMetaClick={(m) => openDiff({ kind: 'unstaged', path: m.path, untracked: m.state === '?' })}
            onContextMenu={unstagedMenu(f)}
            actions={
              <>
                <button className="icon-btn" title={t('discardChanges')} onClick={() => a.discardFile(f)}><Icon name="undo" size={12} /></button>
                <button className="icon-btn stage" title={t('stage')} onClick={() => stage(rowPaths(f))}><Icon name="plus" size={12} /></button>
              </>
            }
          />
        )}
      />
      </DropZone>

      <DropZone accept="unstaged" hint={t('dropToStage')} onDrop={(p) => stage(p)}>
      <div className="panel-section-title">
        {t('staged', { n: st.staged.length })}
        {st.staged.length > 0 && (
          <button className="small-btn" onClick={() => unstage(st.staged.map((f) => f.path))}>{t('unstageAll')}</button>
        )}
      </div>
      <FileList
        className="grow"
        files={st.staged}
        render={(f, o) => (
          <FileRow
            key={f.path}
            depth={o.depth}
            dragFrom="staged"
            f={f}
            active={isActive('staged', f.path)}
            onClick={() => openDiff({ kind: 'staged', path: f.path })}
            onMetaClick={(m) => openDiff({ kind: 'staged', path: m.path })}
            onContextMenu={(e) => ui.menu(e, [{ label: t('unstage'), onClick: () => unstage(rowPaths(f)) }])}
            actions={<button className="icon-btn unstage" title={t('unstage')} onClick={() => unstage(rowPaths(f))}><Icon name="minus" size={12} /></button>}
          />
        )}
      />
      </DropZone>

      <div className="commit-box">
        <div className="commit-subject-row">
          <input
            className="commit-subject"
            placeholder={t('summaryPh')}
            value={subject}
            maxLength={200}
            onChange={(e) => setSubj(e.target.value)}
            onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && commit(e.shiftKey)}
          />
          <span className={`subj-len${subject.length > 72 ? ' over' : ''}`}>{subject.length}</span>
        </div>
        <textarea
          className="commit-body"
          placeholder={t('descriptionPh')}
          rows={4}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && commit(e.shiftKey)}
        />
        <div className="commit-opts">
          <label>
            <input type="checkbox" checked={amend} disabled={unborn} onChange={(e) => toggleAmend(e.target.checked)} /> {t('amend')}
          </label>
          <button className="small-btn claude" onClick={generate} disabled={generating} title={t('writeMessageTip')}>
            <Icon name="claude" size={12} /> {generating ? t('writing') : t('writeMessage')}
          </button>
        </div>
        <button className="commit-btn" onClick={() => commit()} disabled={!subject.trim() || (!st.staged.length && !amend)}>
          {amend ? t('amend') : st.staged.length ? t('commitN', { n: st.staged.length }) : t('stageToCommit')}
        </button>
      </div>
    </div>
  )
}

/** Drag a file from one list onto the other to stage / unstage it. */
function DropZone({ accept, hint, onDrop, children }: { accept: 'staged' | 'unstaged'; hint: string; onDrop(paths: string[]): void; children: React.ReactNode }) {
  const [over, setOver] = useState(false)
  const read = (e: React.DragEvent): { paths: string[]; from: string } | null => {
    try {
      return JSON.parse(e.dataTransfer.getData(FILE_MIME))
    } catch {
      return null
    }
  }
  return (
    <div
      className={`wip-zone${over ? ' file-drop' : ''}`}
      data-hint={hint}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(FILE_MIME)) {
          e.preventDefault()
          setOver(true)
        }
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => {
        setOver(false)
        const d = read(e)
        if (d && d.from === accept) onDrop(d.paths)
      }}
    >
      {children}
    </div>
  )
}
