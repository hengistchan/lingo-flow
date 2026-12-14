import type { PageDisplayMode, PageTranslationStatusValue } from '../types'

const HOST_ATTR = 'data-lingoflow-floating-pill'

export type FloatingPillCallbacks = {
  onModeChange: (mode: PageDisplayMode) => void
  onStop?: () => void
}

export type FloatingPillState = {
  mode: PageDisplayMode
  status: PageTranslationStatusValue
  translated: number
  total: number
}

const PILL_STYLES = `
:host {
  all: initial;
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 2147483640;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
.pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 6px;
  border-radius: 999px;
  background: rgba(24, 24, 27, 0.92);
  color: #f4f4f5;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.12);
  font-size: 12px;
  line-height: 1;
}
@media (prefers-color-scheme: light) {
  .pill {
    background: rgba(255, 255, 255, 0.95);
    color: #18181b;
    border-color: rgba(24, 24, 27, 0.12);
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14);
  }
}
.progress {
  padding: 0 8px;
  font-variant-numeric: tabular-nums;
  opacity: 0.8;
  white-space: nowrap;
}
button {
  appearance: none;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  padding: 6px 10px;
  border-radius: 999px;
  cursor: pointer;
  transition: background 140ms ease, color 140ms ease;
}
button:hover {
  background: rgba(127, 127, 127, 0.18);
}
button[aria-pressed="true"] {
  background: #2563eb;
  color: #ffffff;
  font-weight: 600;
}
.close {
  padding: 6px 8px;
  opacity: 0.7;
}
.close:hover {
  opacity: 1;
}
`

export class FloatingModePill {
  private host: HTMLElement | null = null
  private shadow: ShadowRoot | null = null
  private dismissed = false
  private state: FloatingPillState = {
    mode: 'bilingual',
    status: 'idle',
    translated: 0,
    total: 0,
  }

  constructor(
    private readonly doc: Document,
    private readonly callbacks: FloatingPillCallbacks,
  ) {}

  update(next: FloatingPillState): void {
    this.state = next
    if (next.status === 'idle') {
      this.dismissed = false
      this.unmount()
      return
    }
    if (this.dismissed) return
    this.ensureMounted()
    this.render()
  }

  resetDismissal(): void {
    this.dismissed = false
  }

  unmount(): void {
    this.host?.remove()
    this.host = null
    this.shadow = null
  }

  private ensureMounted(): void {
    if (this.host?.isConnected && this.shadow) return
    const existing = this.doc.querySelector(`[${HOST_ATTR}="true"]`)
    if (existing instanceof HTMLElement) existing.remove()

    const host = this.doc.createElement('div')
    host.setAttribute(HOST_ATTR, 'true')
    host.dataset.lingoflowGenerated = 'true'
    host.setAttribute('translate', 'no')
    host.className = 'notranslate'

    const shadow = host.attachShadow({ mode: 'open' })
    const style = this.doc.createElement('style')
    style.textContent = PILL_STYLES
    shadow.appendChild(style)

    const container = this.doc.createElement('div')
    container.className = 'pill'
    container.setAttribute('role', 'toolbar')
    container.setAttribute('aria-label', 'LingoFlow display mode')
    shadow.appendChild(container)

    ;(this.doc.body ?? this.doc.documentElement)?.appendChild(host)
    this.host = host
    this.shadow = shadow
  }

  private render(): void {
    const container = this.shadow?.querySelector('.pill')
    if (!container) return
    container.textContent = ''

    const zh = /^zh\b/i.test(this.doc.defaultView?.navigator.language ?? '')

    if (this.state.status === 'translating') {
      const progress = this.doc.createElement('span')
      progress.className = 'progress'
      progress.textContent = `${this.state.translated}/${this.state.total}`
      container.appendChild(progress)

      if (this.callbacks.onStop) {
        const stopBtn = this.doc.createElement('button')
        stopBtn.type = 'button'
        stopBtn.dataset.action = 'stop'
        stopBtn.textContent = zh ? '停止' : 'Stop'
        stopBtn.addEventListener('click', () => this.callbacks.onStop?.())
        container.appendChild(stopBtn)
      }
    }

    const modes: Array<{ value: PageDisplayMode; label: string }> = [
      { value: 'bilingual', label: zh ? '双语' : 'Bilingual' },
      { value: 'translation-only', label: zh ? '译文' : 'Translated' },
      { value: 'original', label: zh ? '原文' : 'Original' },
    ]

    for (const item of modes) {
      const btn = this.doc.createElement('button')
      btn.type = 'button'
      btn.textContent = item.label
      btn.dataset.mode = item.value
      btn.setAttribute('aria-pressed', String(this.state.mode === item.value))
      btn.addEventListener('click', () => this.callbacks.onModeChange(item.value))
      container.appendChild(btn)
    }

    const closeBtn = this.doc.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'close'
    closeBtn.textContent = '×'
    closeBtn.setAttribute('aria-label', zh ? '隐藏悬浮栏' : 'Hide toolbar')
    closeBtn.addEventListener('click', () => {
      this.dismissed = true
      this.unmount()
    })
    container.appendChild(closeBtn)
  }
}
