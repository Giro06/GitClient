// Claude Code bridge: anything in the UI can hand a prompt to the embedded `claude` terminal.

export interface ClaudeRequest {
  text: string
  submit: boolean // press Enter after typing
}

export function sendToClaude(text: string, submit = true): void {
  window.dispatchEvent(new CustomEvent<ClaudeRequest>('claude-send', { detail: { text, submit } }))
}

export function onClaudeSend(cb: (r: ClaudeRequest) => void): () => void {
  const h = (e: Event): void => cb((e as CustomEvent<ClaudeRequest>).detail)
  window.addEventListener('claude-send', h)
  return () => window.removeEventListener('claude-send', h)
}
