import { Bell, Calendar, ClipboardCheck, LayoutDashboard, MoreHorizontal } from 'lucide-react'
import { getMobileBottomNavViews } from '../../config/navigation'
import type { SidebarItem } from '../Sidebar'
import MobileMoreDrawer from './MobileMoreDrawer'

const tabs = [
  { view: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { view: 'approvals', label: 'Approvals', icon: ClipboardCheck },
  { view: 'schedule', label: 'Schedule', icon: Calendar },
  { view: 'inbox', label: 'Inbox', icon: Bell },
]

const tabClass = 'flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-md px-0.5 py-1 text-[11px] leading-tight font-semibold transition-colors motion-reduce:transition-none'
const activeClass = 'bg-info-bg font-bold text-info-text'
const inactiveClass = 'text-text-secondary hover:bg-surface-hover hover:text-text-primary'

interface MobileBottomNavigationProps {
  items: SidebarItem[]
  activeView: string
  onNavigate: (view: string) => void
  drawerId: string
  drawerOpen: boolean
  onDrawerOpenChange: (open: boolean) => void
  restoreFallbackId?: string
  onLogout: () => void
}

export default function MobileBottomNavigation({
  items,
  activeView,
  onNavigate,
  drawerId,
  drawerOpen,
  onDrawerOpenChange,
  restoreFallbackId,
  onLogout,
}: MobileBottomNavigationProps) {
  const visibleViews = getMobileBottomNavViews(items)
  const moreIsActive = drawerOpen || (!visibleViews.includes(activeView) && items.some((item) => item.view === activeView))

  return (
    <>
      {drawerOpen && (
        <MobileMoreDrawer
          id={drawerId}
          items={items}
          activeView={activeView}
          onNavigate={onNavigate}
          onClose={() => onDrawerOpenChange(false)}
          restoreFallbackId={restoreFallbackId}
          onLogout={onLogout}
        />
      )}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-(--z-mobile-nav) border-t border-border-elevated bg-surface pl-[calc(0.5rem+env(safe-area-inset-left,0px))] pr-[calc(0.5rem+env(safe-area-inset-right,0px))] pb-[calc(0.25rem+env(safe-area-inset-bottom,0px))] pt-1 md:hidden"
      >
        <ul className="grid auto-cols-fr grid-flow-col gap-0.5">
          {tabs.filter((tab) => visibleViews.includes(tab.view)).map(({ view, label, icon: Icon }) => {
            const isActive = activeView === view
            return (
              <li key={view} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onNavigate(view)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`${tabClass} ${isActive ? activeClass : inactiveClass}`}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  {label}
                </button>
              </li>
            )
          })}
          <li className="min-w-0">
            <button
              type="button"
              onClick={() => onDrawerOpenChange(!drawerOpen)}
              aria-haspopup="dialog"
              aria-expanded={drawerOpen}
              aria-controls={drawerOpen ? drawerId : undefined}
              className={`${tabClass} ${moreIsActive ? activeClass : inactiveClass}`}
            >
              <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
              More
            </button>
          </li>
        </ul>
      </nav>
    </>
  )
}
