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
})
