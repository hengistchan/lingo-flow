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

  it('skips icon font elements while extracting normal prose', async () => {
    document.body.innerHTML = `
      <article>
        <p style="font-family: 'Material Symbols Outlined', sans-serif">arrow_forward_ios check_circle</p>
        <p>Normal editorial paragraph that should definitely be extracted for translation.</p>
      </article>
    `

    const extracted = await extractBlocks(document)
    expect(extracted).toHaveLength(1)
    expect(extracted[0].block.sourceText).toContain('Normal editorial paragraph')
  })

  it('ignores root body/html notranslate shells while respecting nested notranslate blocks', async () => {
    document.body.className = 'notranslate'
    document.body.innerHTML = `
      <article>
        <p>Visible article paragraph inside a body with notranslate shell class.</p>
        <p class="notranslate">Explicitly protected brand slogan that must stay skipped.</p>
      </article>
    `

    try {
      const extracted = await extractBlocks(document)
      expect(extracted).toHaveLength(1)
      expect(extracted[0].block.sourceText).toContain('Visible article paragraph')
    } finally {
      document.body.className = ''
    }
  })

  it('honors translate="yes" overrides inside translate="no" ancestors and strips inline icon spans without false-positiving Feather Bold prose', async () => {
    document.body.innerHTML = `
      <article>
        <div translate="no">
          <p translate="yes" style="font-family: 'Feather Bold', sans-serif">
            <span style="font-family: 'Material Symbols Outlined'">check_circle</span>
            Explicitly translatable heading inside a protected wrapper.
          </p>
        </div>
      </article>
    `

    const extracted = await extractBlocks(document)
    expect(extracted).toHaveLength(1)
    expect(extracted[0].block.sourceText).toBe('Explicitly translatable heading inside a protected wrapper.')
    expect(extracted[0].block.sourceText).not.toContain('check_circle')
  })
})
