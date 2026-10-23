// Syntax highlighting for diff lines (highlight.js core + the languages game/app repos actually contain).
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import css from 'highlight.js/lib/languages/css'
import glsl from 'highlight.js/lib/languages/glsl'
import go from 'highlight.js/lib/languages/go'
import ini from 'highlight.js/lib/languages/ini'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import kotlin from 'highlight.js/lib/languages/kotlin'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import swift from 'highlight.js/lib/languages/swift'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

const LANGS = { bash, cpp, csharp, css, glsl, go, ini, java, javascript, json, kotlin, markdown, python, rust, sql, swift, typescript, xml, yaml }
for (const [name, def] of Object.entries(LANGS)) hljs.registerLanguage(name, def)

const BY_EXT: Record<string, string> = {
  cs: 'csharp', ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  json: 'json', asmdef: 'json', yml: 'yaml', yaml: 'yaml', unity: 'yaml', prefab: 'yaml', asset: 'yaml', mat: 'yaml', meta: 'yaml', anim: 'yaml', controller: 'yaml',
  xml: 'xml', html: 'xml', uxml: 'xml', svg: 'xml', csproj: 'xml', plist: 'xml', css: 'css', uss: 'css', scss: 'css',
  sh: 'bash', zsh: 'bash', bash: 'bash', py: 'python', md: 'markdown', c: 'cpp', h: 'cpp', cpp: 'cpp', hpp: 'cpp', mm: 'cpp', m: 'cpp',
  shader: 'glsl', hlsl: 'glsl', cginc: 'glsl', glsl: 'glsl', compute: 'glsl', java: 'java', kt: 'kotlin', gradle: 'kotlin', swift: 'swift',
  go: 'go', rs: 'rust', sql: 'sql', ini: 'ini', toml: 'ini', cfg: 'ini', gitignore: 'bash', gitattributes: 'bash'
}

export function languageFor(path: string): string | null {
  const name = path.split('/').pop() ?? path
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : name.toLowerCase().replace(/^\./, '')
  return BY_EXT[ext] ?? null
}

const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** HTML for one line of code (escaped when the language is unknown or the line is huge). */
export function highlightLine(text: string, lang: string | null): string {
  if (!lang || text.length > 2000) return escape(text)
  try {
    return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value
  } catch {
    return escape(text)
  }
}
