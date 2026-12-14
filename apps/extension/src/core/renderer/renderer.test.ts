import { describe, expect, it, vi } from 'vitest'
import { extractBlocks } from '../dom'
import { FloatingModePill, PageRenderer, renderPartialTranslation } from './index'

describe('PageRenderer & FloatingModePill', () => {
  it('renders bilingual, switches to translation-only and original, and restores DOM on clear', async () => {
    document.body.innerHTML = `
      <article>
        <p id="p1">A clean reading paragraph that is long enough to be translated by LingoFlow.</p>
      </article>
    `
    const [item] = await extractBlocks(document)
    const renderer = new PageRenderer(document)

    renderer.renderSuccess(item.block, item.binding, '一段足够长的干净阅读段落。', 'zh-Hans')
    const translatedNode = document.querySelector<HTMLElement>('[data-lingoflow-translation]')!
    expect(translatedNode).toBeTruthy()
    expect(translatedNode.textContent).toBe('一段足够长的干净阅读段落。')

    renderer.setDisplayMode('translation-only')
    expect(document.getElementById('p1')!.style.display).toBe('none')
    expect(translatedNode.style.display).toBe('')

    renderer.setDisplayMode('original')
    expect(document.getElementById('p1')!.style.display).toBe('')
    expect(translatedNode.style.display).toBe('none')

    renderer.clear()
    expect(document.querySelectorAll('[data-lingoflow-translation]')).toHaveLength(0)
    expect(document.getElementById('p1')!.style.display).toBe('')
  })

  it('mounts and updates the Shadow DOM floating pill without polluting page DOM', () => {
    document.body.innerHTML = `<article><p>Hello world</p></article>`
    const onModeChange = vi.fn()
    const pill = new FloatingModePill(document, { onModeChange })

    pill.update({ mode: 'bilingual', status: 'done', translated: 3, total: 3 })
    const host = document.querySelector<HTMLElement>('[data-lingoflow-floating-pill="true"]')
    expect(host).toBeTruthy()
    expect(host?.dataset.lingoflowGenerated).toBe('true')

    const translatedBtn = host?.shadowRoot?.querySelector<HTMLButtonElement>('button[data-mode="translation-only"]')
    translatedBtn?.click()
    expect(onModeChange).toHaveBeenCalledWith('translation-only')

    pill.unmount()
    expect(document.querySelector('[data-lingoflow-floating-pill="true"]')).toBeNull()
  })

  it('renders partial hover translations inline below the source paragraph', () => {
    document.body.innerHTML = `<article><p id="src">First sentence. Second sentence.</p></article>`
    const src = document.getElementById('src')!
    renderPartialTranslation({
      id: 'partial_1',
      sourceKey: 's1',
      sourceElement: src,
      sourceOrder: 0,
      state: 'success',
      translatedText: '第一句。',
      targetLang: 'zh-Hans',
    })

    const partial = document.querySelector('[data-lingoflow-partial-translation="partial_1"]')
    expect(partial?.textContent).toBe('第一句。')
  })

  it('hides inside-container source via closed ShadowRoot slot in translation-only mode and applies inline-size containment on table cells', async () => {
    document.body.innerHTML = `
      <article>
        <table>
          <tbody>
            <tr>
              <td id="cell1">Table cell sentence long enough to be extracted and translated.</td>
            </tr>
          </tbody>
        </table>
        <ul>
          <li id="li1">Parent list item with enough text to be translated.
            <ul id="nested">
              <li>Nested list item with enough text to be translated.</li>
            </ul>
          </li>
        </ul>
      </article>
    `

    const extracted = await extractBlocks(document)
    const renderer = new PageRenderer(document)

    for (const item of extracted) {
      renderer.renderSuccess(item.block, item.binding, `译:${item.block.sourceText}`, 'zh-Hans')
    }

    const cell = document.getElementById('cell1')!
    const cellTranslation = cell.querySelector<HTMLElement>('[data-lingoflow-translation]')!
    expect(cellTranslation.classList.contains('lingoflow-translation-table-cell')).toBe(true)

    renderer.setDisplayMode('translation-only')
    const cellSlot = cell.querySelector<HTMLElement>('[data-lingoflow-source-slot="true"]')
    expect(cellSlot).toBeTruthy()
    expect(cellSlot?.shadowRoot).toBeNull() // closed ShadowRoot
    expect(document.getElementById('nested')?.parentElement).toBe(document.getElementById('li1'))

    renderer.setDisplayMode('bilingual')
    expect(cell.querySelector('[data-lingoflow-source-slot="true"]')).toBeNull()
    expect(cell.textContent).toContain('Table cell sentence long enough')

    renderer.clear()
    expect(document.querySelectorAll('[data-lingoflow-translation]')).toHaveLength(0)
  })

  it('preserves source text on re-scan in translation-only mode, keeps inline flex display on restore, and suppresses loading in original mode', async () => {
    document.body.innerHTML = `
      <article>
        <ul>
          <li id="flex-li" style="display: flex">List item with inline flex layout that must be preserved.</li>
        </ul>
      </article>
    `

    const [item] = await extractBlocks(document)
    const renderer = new PageRenderer(document)
    renderer.renderSuccess(item.block, item.binding, '必須保留內聯 flex 佈局的列表項。', 'zh-Hans')

    renderer.setDisplayMode('translation-only')
    const rescan = await extractBlocks(document)
    expect(rescan).toHaveLength(1)
    expect(rescan[0].block.sourceText).toContain('List item with inline flex layout')

    renderer.setDisplayMode('original')
    expect(document.getElementById('flex-li')!.style.display).toBe('flex')

    renderer.renderLoading(item.block, item.binding)
    expect(document.querySelectorAll('.lingoflow-loading')).toHaveLength(0)

    renderer.clear()
  })
})
