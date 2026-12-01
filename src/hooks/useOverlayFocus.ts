import { useEffect, useRef, type RefObject } from 'react'
import { registerBlockingOverlay } from '../utils/blockingOverlay'

const TABBABLE = 'a[href], button, input, select, textarea, [tabindex]'

function isVisible(element: HTMLElement) {
  return element.isConnected && element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility === 'visible' &&
    !element.closest('[inert], [aria-hidden="true"]')
}

export function useOverlayFocus(
  panelRef: RefObject<HTMLElement>,
  initialFocusRef: RefObject<HTMLElement> | undefined,
  onClose: () => void,
  { restoreFallbackId = 'maincontent', enabled = true } = {},
) {
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])

  useEffect(() => {
    const panel = panelRef.current
    if (!enabled || !panel) return
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null

    const tabStops = () => Array.from(panel.querySelectorAll<HTMLElement>(TABBABLE))
      .filter((element) => element.tabIndex >= 0 && !element.matches(':disabled') && isVisible(element))

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !overlay.isTopmost()) return
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return

      const stops = tabStops()
      const index = document.activeElement instanceof HTMLElement ? stops.indexOf(document.activeElement) : -1
      if (index < 0 || (event.shiftKey ? index === 0 : index === stops.length - 1)) {
        event.preventDefault()
        const target = (event.shiftKey ? stops[stops.length - 1] : stops[0]) ?? panel
        target.focus()
      }
    }

    const firstTarget = initialFocusRef?.current ?? tabStops()[0] ?? panel
    firstTarget.focus()
    const overlay = registerBlockingOverlay(panel.parentElement ?? panel)
    panel.addEventListener('keydown', handleKeyDown)
    return () => {
      panel.removeEventListener('keydown', handleKeyDown)
      const wasTopmost = overlay.isTopmost()
      overlay.release()
      if (!wasTopmost) return
      const target = trigger && isVisible(trigger) ? trigger : document.getElementById(restoreFallbackId)
      if (target && isVisible(target)) target.focus()
    }
  }, [enabled, initialFocusRef, panelRef, restoreFallbackId])
}
