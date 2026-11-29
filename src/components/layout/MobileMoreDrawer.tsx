import { useEffect, useId, useRef } from 'react'
import { X } from 'lucide-react'
import { useOverlayFocus } from '../../hooks/useOverlayFocus'
import type { SidebarItem } from '../Sidebar'

interface MobileMoreDrawerProps {
  id: string
  items: SidebarItem[]
  onNavigate: (view: string) => void
  onClose: () => void
  restoreFallbackId?: string
}

export default function MobileMoreDrawer({ id, items, onNavigate, onClose, restoreFallbackId }: MobileMoreDrawerProps) {
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  useOverlayFocus(panelRef, closeRef, onClose, { restoreFallbackId })

  useEffect(() => {
    const desktop = window.matchMedia?.('(min-width: 768px)')
    if (!desktop) return
    const closeOnDesktop = () => { if (desktop.matches) onClose() }
    closeOnDesktop()
    desktop.addEventListener?.('change', closeOnDesktop)
    return () => desktop.removeEventListener?.('change', closeOnDesktop)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-(--z-overlay) md:hidden" onClick={onClose}>
      <div className="absolute inset-0 bg-(--color-overlay) backdrop-blur-[2px]" />
      <div
        id={id}
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="absolute bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px))] left-2 right-2 flex max-h-[min(72dvh,36rem)] flex-col rounded border border-border-elevated bg-surface-elevated p-3 shadow-lg"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-2 flex shrink-0 items-center justify-between px-1">
          <h2 id={titleId} className="text-xs font-semibold uppercase tracking-wider text-text-secondary">More</h2>
          <button ref={closeRef} type="button" onClick={onClose} className="soc-btn-neutral min-h-11 min-w-11 p-2" aria-label="Close more menu">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <ul className="grid min-h-0 grid-cols-2 gap-2 overflow-y-auto p-1 min-[480px]:grid-cols-3">
          {items.map((item) => (
            <li key={item.view}>
              <button
                type="button"
                onClick={() => { onNavigate(item.view); onClose() }}
                className="soc-btn-neutral min-h-11 w-full px-3 py-2 text-xs"
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
