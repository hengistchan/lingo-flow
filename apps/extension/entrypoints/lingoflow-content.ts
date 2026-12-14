import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script'
import { PageTranslationController } from '../src/core/runtime/controller'
import { HoverTranslationController } from '../src/core/runtime/hover-translation'
import type { ExtensionMessage, MessageResponse } from '../src/core/types'

declare global {
  interface Window {
    __lingoflowContentInitialized?: boolean
  }
}

export default defineUnlistedScript(() => {
  if (window.__lingoflowContentInitialized) return
  window.__lingoflowContentInitialized = true

  const controller = new PageTranslationController()
  const hoverController = new HoverTranslationController({
    getContext: () => controller.getContext(),
  })

  controller.start()
  hoverController.start()

  chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
    if (!rawMessage || typeof rawMessage !== 'object' || !('type' in rawMessage)) return false
    const message = rawMessage as ExtensionMessage
    if (!message.type.startsWith('page/')) return false

    void handlePageMessage(message, controller, hoverController).then(sendResponse)
    return true
  })
})

async function handlePageMessage(
  message: ExtensionMessage,
  controller: PageTranslationController,
  hoverController: HoverTranslationController,
): Promise<MessageResponse> {
  try {
    switch (message.type) {
      case 'page/translate':
        return { ok: true, data: await controller.translatePage(message.payload) }
      case 'page/startTranslation':
        return { ok: true, data: await controller.startTranslation(message.payload) }
      case 'page/cancelTranslation':
        return { ok: true, data: await controller.cancelTranslation() }
      case 'page/retryFailed':
        return { ok: true, data: await controller.retryFailed() }
      case 'page/clear':
        hoverController.dismiss()
        return { ok: true, data: await controller.clear() }
      case 'page/clearCache':
        controller.clearCache()
        return { ok: true, data: { cleared: true } }
      case 'page/status':
        return { ok: true, data: controller.getStatus() }
      case 'page/setDisplayMode':
        return { ok: true, data: controller.setDisplayMode(message.payload.mode) }
      case 'page/setDynamicTranslation':
        return { ok: true, data: controller.setDynamicTranslation(message.payload.enabled) }
      case 'page/translateHoveredText':
        return { ok: true, data: await hoverController.translateHoveredText() }
      default:
        return {
          ok: false,
          error: { code: 'unknown_page_message', message: `Unsupported page message: ${message.type}` },
        }
    }
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'page_error',
        message: error instanceof Error ? error.message : String(error),
      },
    }
  }
}
