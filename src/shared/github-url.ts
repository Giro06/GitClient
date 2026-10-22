/** owner/repo of a github.com remote (https or ssh), else null. */
export function parseGitHubRemote(url: string): { owner: string; repo: string } | null {
  const m = /github\.com[:/]+([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(url.trim())
  return m ? { owner: m[1], repo: m[2] } : null
}
