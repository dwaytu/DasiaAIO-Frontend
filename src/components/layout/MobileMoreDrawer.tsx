import { useEffect, useId, useRef } from 'react'
import { LogOut, X } from 'lucide-react'
import { groupNavigationItems } from '../../config/navigation'
import { useOverlayFocus } from '../../hooks/useOverlayFocus'
import type { SidebarItem } from '../Sidebar'

interface MobileMoreDrawerProps {
  id: string
  items: SidebarItem[]
  activeView: string
  onNavigate: (view: string) => void
  onClose: () => void
  onLogout: () => void
  restoreFallbackId?: string
}

export default function MobileMoreDrawer({ id, items, activeView, onNavigate, onClose, onLogout, restoreFallbackId }: MobileMoreDrawerProps) {
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  useOverlayFocus(panelRef, closeRef, onClose, { restoreFallbackId })

  useEffect(() => {
    const desktop = window.matchMedia?.('(min-width: 1024px)')
    if (!desktop) return
    const closeOnDesktop = () => { if (desktop.matches) onClose() }
    closeOnDesktop()
    desktop.addEventListener?.('change', closeOnDesktop)
    return () => desktop.removeEventListener?.('change', closeOnDesktop)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-(--z-overlay) lg:hidden" onClick={onClose}>
      <div className="absolute inset-0 bg-(--color-overlay) backdrop-blur-[var(--modal-backdrop-blur)]" />
      <div
        id={id}
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="absolute bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px))] left-2 right-2 flex max-h-[min(72dvh,36rem)] flex-col rounded-xl border border-border-elevated bg-surface-elevated p-3 shadow-lg md:bottom-4 md:left-auto md:right-4 md:w-[min(38rem,calc(100vw-2rem))]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-2 flex shrink-0 items-center justify-between px-1">
          <h2 id={titleId} className="text-base font-bold text-text-primary">Workspace navigation</h2>
          <button ref={closeRef} type="button" onClick={onClose} className="soc-btn-utility min-w-11 p-2" aria-label="Close navigation">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 space-y-3 overflow-y-auto p-1">
          {groupNavigationItems(items).map(({ name, items: group }) => (
            <div key={name}>
              {name && <p className="soc-label mb-1 px-2">{name}</p>}
              <ul className="grid grid-cols-2 gap-1 min-[540px]:grid-cols-3">
                {group.map(({ view, label }) => (
                  <li key={view}>
                    <button type="button" aria-current={view === activeView ? 'page' : undefined}
                      onClick={() => { onNavigate(view); onClose() }}
                      className={`soc-btn-utility w-full justify-start px-2 text-left leading-tight ${view === activeView ? 'bg-info-bg text-info-text' : ''}`}>
                      {label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-2 flex shrink-0 justify-end border-t border-border-subtle pt-2">
          <button type="button" className="soc-btn-utility" onClick={() => { onClose(); onLogout() }}>
            <LogOut className="h-4 w-4" aria-hidden="true" /> Logout
          </button>
        </div>
      </div>
    </div>
  )
}
