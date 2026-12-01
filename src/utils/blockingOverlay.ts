const openOverlays: HTMLElement[] = []
const isolated = new Set<Element>()
let originalBodyOverflow = ''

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
