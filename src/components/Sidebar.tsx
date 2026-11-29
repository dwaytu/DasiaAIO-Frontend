import { CSSProperties, FC, useEffect, useRef, useState } from 'react'
import {
  Award,
  BarChart3,
  BadgeCheck,
  CalendarClock,
  CalendarDays,
  CarFront,
  ClipboardCheck,
  ChevronDown,
  FileSearch,
  FileUp,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Map,
  MapPinned,
  MessageSquareText,
  PackageCheck,
  Route,
  Settings,
  Target,
  TrendingUp,
  UsersRound,
  Wrench,
  createLucideIcon,
  type LucideIcon,
} from 'lucide-react'
import SidebarBrand from './SidebarBrand'
import { useServiceHealth } from '../hooks/useServiceHealth'
import { groupNavigationItems } from '../config/navigation'

export interface SidebarItem {
  view: string
  label: string
  group?: string
}

interface SidebarProps {
  items: SidebarItem[]
  activeView: string
  onNavigate: (view: string) => void
  onLogout: () => void
  onLogoClick?: () => void
  collapsed?: boolean
}

const FirearmIcon = createLucideIcon('Firearm', [
  ['path', { d: 'M3 5h18v5h-9l-3 8H4l3-8H3z', key: 'outline' }],
  ['path', { d: 'M15 10v2a2 2 0 0 1-2 2h-2', key: 'guard' }],
])

const navIcons: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard,
  overview: LayoutDashboard,
  feedback: MessageSquareText,
  'feedback-dashboard': MessageSquareText,
  approvals: ClipboardCheck,
  calendar: CalendarDays,
  analytics: BarChart3,
  audit: FileSearch,
  'audit-log': FileSearch,
  trips: Route,
  schedule: CalendarClock,
  missions: Target,
  performance: TrendingUp,
  merit: Award,
  manage: UsersRound,
  'operations-map': Map,
  firearms: FirearmIcon,
  documents: BadgeCheck,
  allocation: PackageCheck,
  permits: KeyRound,
  maintenance: Wrench,
  'armored-cars': CarFront,
  settings: Settings,
  support: LifeBuoy,
  'mdr-import': FileUp,
}

const Sidebar: FC<SidebarProps> = ({
  items,
  activeView,
  onNavigate,
  onLogout,
  onLogoClick,
  collapsed = false,
}) => {
  const SIDEBAR_GROUPS_STORAGE_KEY = 'dasi.sidebar.task-groups'
  const asideRef = useRef<HTMLElement | null>(null)
  const navRef = useRef<HTMLElement | null>(null)
  const previousActiveGroupRef = useRef<string | undefined>(undefined)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    const defaultGroups = { 'Fleet & equipment': true, Reports: true, 'Settings & support': true }

    if (typeof window === 'undefined') {
      return defaultGroups
    }

    try {
      const saved = window.localStorage.getItem(SIDEBAR_GROUPS_STORAGE_KEY)
      return saved ? { ...defaultGroups, ...JSON.parse(saved) } : defaultGroups
    } catch {
      return defaultGroups
    }
  })
  const scrollStorageKey = 'dasi.sidebar.scrollTop'
  const { services } = useServiceHealth(activeView !== 'dashboard')
  const desktopSidebarWidth = collapsed ? 'var(--sidebar-width-collapsed)' : 'var(--sidebar-width-expanded)'
  const sidebarStyle: CSSProperties & Record<string, string> = {
    paddingTop: 'env(safe-area-inset-top, 0px)',
    '--sidebar-width': desktopSidebarWidth,
  }

  const offlineCount = [services.database, services.apiGateway, services.monitoringNodes].filter((status) => status === 'offline').length
  const systemStatus = services.checkedAt == null ? undefined : offlineCount >= 2 ? 'critical' : offlineCount === 1 ? 'degraded' : 'operational'

  useEffect(() => {
    const savedScroll = window.sessionStorage.getItem(scrollStorageKey)
    const target = navRef.current || asideRef.current
    if (!target || !savedScroll) return

    target.scrollTop = Number(savedScroll) || 0
  }, [])

  useEffect(() => {
    const el = navRef.current || asideRef.current
    if (!el) return

    const handleScroll = () => {
      window.sessionStorage.setItem(scrollStorageKey, String(el.scrollTop))
    }

    el.addEventListener('scroll', handleScroll)
    return () => {
      el.removeEventListener('scroll', handleScroll)
    }
  }, [])

  const handleNavigate = (view: string) => {
    const target = navRef.current || asideRef.current
    if (target) {
      window.sessionStorage.setItem(scrollStorageKey, String(target.scrollTop))
    }
    onNavigate(view)
  }

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_GROUPS_STORAGE_KEY, JSON.stringify(collapsedGroups))
    } catch {
      // Ignore storage failures and keep the navigation state in memory.
    }
  }, [collapsedGroups])

  const activeGroup = items.find((item) => item.view === activeView)?.group
  useEffect(() => {
    if (activeGroup) setCollapsedGroups((previous) => previous[activeGroup] ? { ...previous, [activeGroup]: false } : previous)
  }, [activeView, activeGroup])

  useEffect(() => {
    const activeGroup = items.find((item) => item.view === activeView)?.group
    const previousActiveGroup = previousActiveGroupRef.current
    const shouldOpenActiveGroup = activeGroup != null && previousActiveGroup !== activeGroup

    previousActiveGroupRef.current = activeGroup

    if (!shouldOpenActiveGroup) return

    setCollapsedGroups((previous) => (
      previous[activeGroup] ? { ...previous, [activeGroup]: false } : previous
    ))
  }, [activeView, items])

  return (
      <aside className="
        fixed inset-y-0 left-0 z-(--z-drawer)
        hidden w-[var(--sidebar-width)] flex-col overflow-y-auto lg:flex soc-sidebar-width-transition soc-sidebar-shell
      " ref={asideRef} style={sidebarStyle}>
        {/* Top accent line */}
        <div className="h-1 w-full soc-sidebar-accent" />

        <div className={`flex flex-1 flex-col overflow-hidden p-4 md:p-6 ${collapsed ? 'lg:px-2 lg:py-4' : 'lg:px-6 lg:py-6'}`}>
          <div className={`mb-4 flex shrink-0 items-center gap-2 border-b border-border-subtle pb-4 ${collapsed ? 'lg:justify-center' : ''}`}>
            <SidebarBrand
              onClick={onLogoClick}
              compact={collapsed}
              status={systemStatus}
            />
          </div>

          <nav aria-label="Workspace routes" className="flex min-h-0 flex-1 flex-col overflow-y-auto" ref={navRef}>
            {(() => {
              const visibleGroups = groupNavigationItems(items)
              return visibleGroups.map(({ name: groupName, items: groupItems }, index) => (
                <div key={groupName || 'other'} className={`mb-3 ${collapsed ? 'lg:mb-2' : ''}`}>
                  {groupName && (
                    <button
                      type="button"
                      className={`flex min-h-11 w-full items-center justify-between px-3 py-2 text-left soc-sidebar-heading text-[11px] font-bold uppercase tracking-[0.2em] ${collapsed ? 'lg:hidden' : ''}`}
                      onClick={() => setCollapsedGroups((previous) => ({ ...previous, [groupName]: !previous[groupName] }))}
                      aria-expanded={collapsed ? true : !collapsedGroups[groupName]}
                      aria-controls={`sidebar-group-${groupName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                    >
                      <span>{groupName}</span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${collapsedGroups[groupName] && !collapsed ? '-rotate-90' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  )}
                  <div
                    id={groupName ? `sidebar-group-${groupName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined}
                    className={`flex flex-col gap-1 ${collapsedGroups[groupName] && !collapsed ? 'hidden' : ''}`}
                  >
                    {groupItems.map(({ view, label }) => {
                      const Icon = navIcons[view] || MapPinned
                      return (
                        <button
                          key={view}
                          className={`soc-sidebar-nav-item cursor-pointer select-none px-3 py-2.5 text-left text-sm font-semibold tracking-normal ${
                            view === activeView ? 'soc-sidebar-nav-item-active' : ''
                          } ${collapsed ? 'lg:px-2 lg:py-2' : ''}`}
                          onClick={() => handleNavigate(view)}
                          type="button"
                          title={collapsed ? label : undefined}
                          aria-label={collapsed ? label : undefined}
                          aria-current={view === activeView ? 'page' : undefined}
                        >
                          <span className={`flex items-center gap-2 ${collapsed ? 'lg:justify-center' : ''}`}>
                            <Icon className="h-5 w-5 shrink-0 text-text-tertiary" aria-hidden="true" />
                            <span className={collapsed ? 'lg:hidden' : ''}>{label}</span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  {index < visibleGroups.length - 1 && (
                    <div className={`mt-2 border-t border-border-subtle ${collapsed ? 'lg:hidden' : ''}`} aria-hidden="true" />
                  )}
                </div>
              ))
            })()}
          </nav>

          <button 
            type="button"
            onClick={onLogout} 
            className={`soc-sidebar-logout mt-3 flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded px-3 py-2 text-sm font-semibold tracking-normal ${collapsed ? 'lg:justify-center lg:px-2' : ''}`}
            title={collapsed ? 'Logout' : undefined}
            aria-label="Logout"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span className={collapsed ? 'lg:hidden' : ''}>Logout</span>
          </button>
        </div>
      </aside>
  )
}

export default Sidebar
