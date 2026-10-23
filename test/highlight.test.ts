import { describe, expect, it } from 'vitest'
import { highlightLine, languageFor } from '../src/renderer/src/highlight'

describe('syntax highlighting', () => {
  it('maps Unity and code file types to languages', () => {
    expect(languageFor('Assets/Scripts/Player.cs')).toBe('csharp')
    expect(languageFor('Assets/Scenes/Main.unity')).toBe('yaml')
    expect(languageFor('Assets/Shaders/Water.shader')).toBe('glsl')
    expect(languageFor('Packages/manifest.json')).toBe('json')
    expect(languageFor('.gitignore')).toBe('bash')
    expect(languageFor('LICENSE')).toBeNull()
  })

  it('highlights keywords and always escapes html', () => {
    expect(highlightLine('public class Player : MonoBehaviour {', 'csharp')).toContain('<span class="hljs-keyword">public</span>')
    expect(highlightLine('<b>not html</b>', null)).toBe('&lt;b&gt;not html&lt;/b&gt;')
    expect(highlightLine('a < b && c > d', 'csharp')).not.toContain('< b')
  })
})
