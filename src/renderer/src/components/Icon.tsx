const PATHS: Record<string, string> = {
  repo: 'M4 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4.5A1.5 1.5 0 0 1 3 12.5v-9A1.5 1.5 0 0 1 4.5 2zM3 11.5A1.5 1.5 0 0 1 4.5 10H14',
  branch: 'M5 3v10M5 9c0-3 6-2 6-5M5 3a1.5 1.5 0 1 0 0 .01M11 4a1.5 1.5 0 1 0 0 .01M5 13a1.5 1.5 0 1 0 0 .01',
  chevron: 'M4 6l4 4 4-4',
  fetch: 'M8 2v8M5 7l3 3 3-3M3 13h10',
  pull: 'M8 2v9M4.5 7.5L8 11l3.5-3.5M3 14h10',
  push: 'M8 14V5M4.5 8.5L8 5l3.5 3.5M3 2h10',
  stash: 'M2.5 5.5h11v7a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1zM2 3h12v2.5H2zM6.5 8.5h3',
  pop: 'M2.5 7.5h11v5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1zM8 1.5v4M6 3.5l2-2 2 2',
  terminal: 'M2 3h12v10H2zM4.5 6l2 2-2 2M8 10.5h3.5',
  claude: 'M8 1.5l1.4 4.1 4.1 1.4-4.1 1.4L8 12.5 6.6 8.4 2.5 7l4.1-1.4zM12.5 11l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z',
  cloud: 'M4.5 12.5a3 3 0 0 1-.4-6 4 4 0 0 1 7.7 1 2.5 2.5 0 0 1 .2 5z',
  tag: 'M2 2.5h5.5L14 9l-5 5-6.5-6.5zM5 5a.5.5 0 1 0 0 .01',
  folder: 'M2 4a1 1 0 0 1 1-1h3.5l1.5 1.5h5a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z',
  close: 'M4 4l8 8M12 4l-8 8',
  check: 'M3 8.5l3 3 7-7',
  plus: 'M8 3v10M3 8h10',
  minus: 'M3 8h10',
  undo: 'M5 5L2.5 7.5 5 10M3 7.5h7a3 3 0 0 1 0 6H8',
  search: 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM10.5 10.5L14 14',
  file: 'M4 1.5h5.5L12.5 4.5V14a.5.5 0 0 1-.5.5H4a.5.5 0 0 1-.5-.5V2a.5.5 0 0 1 .5-.5zM9.5 1.5v3h3',
  head: 'M3 8.5l3 3 7-7',
  warn: 'M8 2l6.5 11.5h-13zM8 6.5v3.5M8 12v.01',
  redo: 'M11 5l2.5 2.5L11 10M13 7.5H6a3 3 0 0 0 0 6h2',
  eyeoff: 'M2 8s2.2-4.5 6-4.5S14 8 14 8s-2.2 4.5-6 4.5S2 8 2 8zM3 3l10 10',
  columns: 'M2.5 3h11v10h-11zM6.2 3v10M9.8 3v10',
  list: 'M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01',
  repos: 'M2.5 3.5h4l1.5 1.5h5.5v7.5h-11zM2.5 7h11',
  refresh: 'M13 8a5 5 0 1 1-1.5-3.55M13 2.5v3h-3',
  tree: 'M4 2.5v11M4 6h4.5a2 2 0 0 1 2 2v5.5M4 2.5h.01M10.5 13.5h.01',
  sun: 'M8 10.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6zM8 1.5v1.3M8 13.2v1.3M1.5 8h1.3M13.2 8h1.3M3.4 3.4l.9.9M11.7 11.7l.9.9M3.4 12.6l.9-.9M11.7 4.3l.9-.9',
  lock: 'M4 7.5h8v6H4zM5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5'
}

export function Icon({ name, size = 15 }: { name: string; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name] ?? ''} />
    </svg>
  )
}
