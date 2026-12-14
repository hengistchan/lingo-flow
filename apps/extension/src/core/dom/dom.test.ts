import { describe, expect, it } from 'vitest'
import { extractBlocks } from './index'

describe('DOM block extraction', () => {
  it('extracts article paragraphs and headings while skipping nav, code, and buttons', async () => {
    document.body.innerHTML = `
      <nav><a href="/">Home</a><a href="/docs">Documentation</a></nav>
      <article>
        <h1>Quiet Reading</h1>
        <p>This paragraph explains how inline code like <code>pnpm test</code> stays protected.</p>
        <pre><code>const ignored = true;</code></pre>
        <button>Click me now for more details</button>
      </article>
    `

    const extracted = await extractBlocks(document)
    expect(extracted).toHaveLength(2)
    expect(extracted[0].block.meta.blockType).toBe('heading')
    expect(extracted[0].block.sourceText).toBe('Quiet Reading')
    expect(extracted[1].block.meta.blockType).toBe('paragraph')
    expect(extracted[1].block.inlineTokens).toHaveLength(1)
    expect(extracted[1].block.inlineTokens[0].text).toBe('pnpm test')
    expect(extracted[1].block.requestText).toContain('⟦LF:0⟧')
  })

  it('extracts nested list items individually without duplicating nested child text', async () => {
    document.body.innerHTML = `
      <article>
        <ul>
          <li>First parent list item with enough text to be translated.
            <ul>
              <li>Nested child list item with enough text to be translated.</li>
            </ul>
          </li>
        </ul>
      </article>
    `

    const extracted = await extractBlocks(document)
    expect(extracted).toHaveLength(2)
    expect(extracted[0].block.sourceText).toBe('First parent list item with enough text to be translated.')
    expect(extracted[0].block.meta.insertion).toBe('before-nested-structure')
    expect(extracted[1].block.sourceText).toBe('Nested child list item with enough text to be translated.')
    expect(extracted[1].block.meta.insertion).toBe('inside-container')
  })

  it('traverses open Shadow DOM trees', async () => {
    document.body.innerHTML = `<div id="host"></div>`
    const host = document.getElementById('host')!
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = `<p>Shadow DOM paragraph content that should be extracted and translated cleanly.</p>`

    const extracted = await extractBlocks(document)
    expect(extracted.some(item => item.block.sourceText.includes('Shadow DOM paragraph'))).toBe(true)
  })
})
