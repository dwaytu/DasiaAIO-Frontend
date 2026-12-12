const openOverlays: HTMLElement[] = []
const isolated = new Set<Element>()
let originalBodyOverflow = ''

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

function isVisible(element: HTMLElement) {
  return !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
    (element.checkVisibility?.({ visibilityProperty: true }) ?? true)
}

export function getOverlayFocusables(panel: HTMLElement) {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isVisible)
}

export function trapOverlayTab(event: KeyboardEvent, panel: HTMLElement) {
  if (event.key !== 'Tab' || event.defaultPrevented) return

  const focusables = getOverlayFocusables(panel)
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  const active = document.activeElement
  if (!(active instanceof HTMLElement && focusables.includes(active)) || active === (event.shiftKey ? first : last)) {
    event.preventDefault()
    const next = (event.shiftKey ? last : first) ?? panel
    next.focus()
  }
}

export function restoreOverlayFocus(trigger: Element | null) {
  const target = trigger instanceof HTMLElement && trigger !== document.body && trigger.isConnected && isVisible(trigger)
    ? trigger
    : document.getElementById('maincontent')
  if (!target?.closest('[inert]')) target?.focus()
}

function updateIsolation() {
  for (const element of isolated) element.removeAttribute('inert')
  isolated.clear()

  const current = openOverlays[openOverlays.length - 1]
  if (!current) return

  // A blocking overlay can live in a portal or inside a shell. Keep only its DOM
  // branch interactive, while preserving any inert attributes owned by callers.
  for (let branch: HTMLElement | null = current; branch && branch !== document.body; branch = branch.parentElement) {
    const siblings: HTMLCollection | undefined = branch.parentElement?.children
    if (!siblings) break
    for (const sibling of Array.from(siblings)) {
      if (sibling === branch || sibling.hasAttribute('inert') || sibling.matches('script, style, link')) continue
      sibling.setAttribute('inert', '')
      isolated.add(sibling)
    }
  }
}

export function registerBlockingOverlay(backdrop: HTMLElement) {
  if (openOverlays.length === 0) originalBodyOverflow = document.body.style.overflow
  openOverlays.push(backdrop)
  document.body.style.overflow = 'hidden'
  updateIsolation()

  return {
    isTopmost: () => openOverlays[openOverlays.length - 1] === backdrop,
    release() {
      const index = openOverlays.lastIndexOf(backdrop)
      if (index < 0) return
      openOverlays.splice(index, 1)
      updateIsolation()
      if (openOverlays.length === 0) document.body.style.overflow = originalBodyOverflow
    },
  }
}
