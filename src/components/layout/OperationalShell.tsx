import { CSSProperties, FC, ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Bell, Calendar, ClipboardCheck, Command, LayoutDashboard, MoreHorizontal, X } from 'lucide-react'
import Sidebar, { SidebarItem } from '../Sidebar'
import Header from '../shared/Header'
import CommandPalette from '../shared/CommandPalette'
import KeyboardShortcutsDialog, { type KeyboardShortcut } from '../shared/KeyboardShortcutsDialog'
import type { User } from '../../context/AuthContext'
import { getMobileBottomNavViews } from '../../config/navigation'
import ErrorBoundary from '../ErrorBoundary'

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'dasi.sidebar.collapsed'

interface OperationalShellProps {
  user: User
  title: string
  badgeLabel?: string
  navItems: SidebarItem[]
  activeView: string
  onNavigate: (view: string) => void
  onLogout: () => void
  mobileMenuOpen: boolean
  onMenuOpen: () => void
  onMenuClose: () => void
  onLogoClick: () => void
  rightSlot?: ReactNode
  error?: string
  children: ReactNode
}

const OperationalShell: FC<OperationalShellProps> = ({
  user,
  title,
  badgeLabel,
  navItems,
  activeView,
  onNavigate,
  onLogout,
  mobileMenuOpen,
  onMenuOpen,
  onMenuClose,
  onLogoClick,
  rightSlot,
  error,
  children,
}) => {
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') {
      return false
    }

    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true'
    } catch {
      return false
    }
  })
  const [moreDrawerOpen, setMoreDrawerOpen] = useState(false)
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)
  const [keyboardHelpOpen, setKeyboardHelpOpen] = useState(false)
  const [tacticalAlertActive, setTacticalAlertActive] = useState(false)
  const moreDrawerRef = useRef<HTMLDivElement | null>(null)
  const previousMoreFocusRef = useRef<HTMLElement | null>(null)
  const pendingGoSequenceRef = useRef<number | null>(null)
  const shortcutProcessingRef = useRef(false)
  const isElevatedRole = user.role !== 'guard'
  const mobileBottomTabs = useMemo(() => {
    const tabs = [
      { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { key: 'approvals', label: 'Approvals', icon: ClipboardCheck },
      { key: 'schedule', label: 'Schedule', icon: Calendar },
      { key: 'inbox', label: 'Alerts', icon: Bell },
    ]

    const visibleViews = getMobileBottomNavViews(navItems)
    return tabs.filter((tab) => visibleViews.includes(tab.key))
  }, [navItems])

  const moreNavItems = useMemo(() => {
    const bottomTabKeys = new Set(mobileBottomTabs.map((tab) => tab.key))
    return navItems.filter((item) => !bottomTabKeys.has(item.view))
  }, [mobileBottomTabs, navItems])

  const keyboardShortcuts = useMemo<KeyboardShortcut[]>(() => {
    const preferredRoutes = [
      { key: 'd', views: ['dashboard'], label: 'Dashboard' },
      { key: 's', views: ['schedule'], label: 'Schedule' },
      { key: 'm', views: ['operations-map'], label: 'Operations Map' },
      { key: 'f', views: ['firearms'], label: 'Firearms' },
      { key: 'a', views: ['approvals'], label: 'Approvals' },
      { key: 'i', views: ['inbox', 'alerts'], label: 'Inbox / Alerts' },
    ]

    return preferredRoutes.flatMap(({ key, views, label }) => {
      const allowedItem = views.map((view) => navItems.find((item) => item.view === view)).find(Boolean)
      return allowedItem ? [{ keys: ['g', key], label: allowedItem.label || label, view: allowedItem.view }] : []
    })
  }, [navItems])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(sidebarCollapsed))
    } catch {
      // Ignore storage failures (private mode, restricted context) and keep in-memory behavior.
    }
  }, [sidebarCollapsed])

  useEffect(() => {
    if (!moreDrawerOpen) {
      if (previousMoreFocusRef.current?.isConnected) {
        previousMoreFocusRef.current.focus()
        previousMoreFocusRef.current = null
      }
      return
    }

    previousMoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const firstAction = moreDrawerRef.current?.querySelector<HTMLElement>('button:not([disabled])')
    firstAction?.focus()

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreDrawerOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [moreDrawerOpen])

  useEffect(() => {
    const clearPendingSequence = () => {
      if (pendingGoSequenceRef.current !== null) window.clearTimeout(pendingGoSequenceRef.current)
      pendingGoSequenceRef.current = null
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      const isTyping = target?.matches('input, textarea, select, [contenteditable="true"]')
      const insideDialog = Boolean(target?.closest('[role="dialog"], [role="alertdialog"]'))
      const key = event.key.toLowerCase()
      const commandPaletteShortcut = (event.metaKey || event.ctrlKey) && key === 'k'

      if (commandPaletteShortcut && !event.altKey && !commandPaletteOpen && !keyboardHelpOpen && !moreDrawerOpen && !mobileMenuOpen && !insideDialog) {
        event.preventDefault()
        clearPendingSequence()
        setCommandPaletteOpen(true)
        return
      }

      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || isTyping || insideDialog || commandPaletteOpen || keyboardHelpOpen || moreDrawerOpen || mobileMenuOpen || shortcutProcessingRef.current) return

      if (event.key === '?') {
        event.preventDefault()
        clearPendingSequence()
        setKeyboardHelpOpen(true)
        return
      }
      if (event.key === '/') {
        event.preventDefault()
        clearPendingSequence()
        setCommandPaletteOpen(true)
        return
      }
      if (key === 'g') {
        event.preventDefault()
        clearPendingSequence()
        pendingGoSequenceRef.current = window.setTimeout(clearPendingSequence, 1000)
        return
      }
      if (pendingGoSequenceRef.current !== null) {
        clearPendingSequence()
        const shortcut = keyboardShortcuts.find((entry) => entry.keys[1] === key)
        if (shortcut?.view) {
          event.preventDefault()
          shortcutProcessingRef.current = true
          onNavigate(shortcut.view)
          window.setTimeout(() => { shortcutProcessingRef.current = false }, 0)
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      clearPendingSequence()
    }
  }, [commandPaletteOpen, keyboardHelpOpen, keyboardShortcuts, mobileMenuOpen, moreDrawerOpen, onNavigate])

  useEffect(() => {
    const handleTacticalAlert = (event: Event) => {
      setTacticalAlertActive(Boolean((event as CustomEvent<{ active?: boolean }>).detail?.active))
    }
    window.addEventListener('sentinel:tactical-alert', handleTacticalAlert)
    return () => window.removeEventListener('sentinel:tactical-alert', handleTacticalAlert)
  }, [])

  const desktopSidebarWidth = sidebarCollapsed
    ? 'var(--sidebar-width-collapsed)'
    : 'var(--sidebar-width-expanded)'

  const sidebarSpacerStyle: CSSProperties & Record<string, string> = {
    '--sidebar-width': desktopSidebarWidth,
  }

  const handleMenuClick = () => {
    if (window.matchMedia('(min-width: 1024px)').matches) {
      setSidebarCollapsed((prev) => !prev)
    } else {
      onMenuOpen()
    }
  }

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-background font-sans">
      <a href="#maincontent" className="skip-link">Skip to main content</a>
      {navItems.length > 0 && (
        <Sidebar
          items={navItems}
          activeView={activeView}
          onNavigate={onNavigate}
          onLogoClick={onLogoClick}
          onLogout={onLogout}
          isOpen={mobileMenuOpen}
          onClose={onMenuClose}
          collapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed((prev) => !prev)}
        />
      )}

      {navItems.length > 0 && (
        <div
          className="hidden w-72 shrink-0 lg:block lg:w-[var(--sidebar-width)] soc-sidebar-width-transition"
          style={sidebarSpacerStyle}
          aria-hidden="true"
        />
      )}

      <main id="maincontent" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <Header
          title={title}
          badgeLabel={badgeLabel}
          onLogout={onLogout}
          onMenuClick={handleMenuClick}
          user={user}
          onNavigateToInbox={() => onNavigate('inbox')}
          onNavigateToProfile={() => onNavigate('profile')}
          onNavigateToSettings={() => onNavigate('settings')}
          rightSlot={rightSlot}
          commandPaletteTrigger={
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="hidden min-h-9 items-center gap-1.5 rounded-md border border-border-subtle bg-surface px-2 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary lg:inline-flex"
              aria-label="Open command palette"
            >
              <Command className="h-3.5 w-3.5" aria-hidden="true" />
              <kbd className="font-sans text-[10px]">Ctrl K</kbd>
            </button>
          }
          tacticalAlertActive={tacticalAlertActive}
          onNavigateToTacticalAlert={() => onNavigate('operations-map')}
        />

        <div
          className={`soc-scroll-area flex-1 min-h-0 overflow-y-auto p-4 ${
            isElevatedRole
              ? 'pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] md:pb-6'
              : 'pb-[calc(2rem+env(safe-area-inset-bottom,0px))]'
          } md:p-6`}
        >
          {error && (
            <div className="mb-4 rounded border border-danger-border bg-danger-bg p-3 text-sm font-medium text-danger-text">{error}</div>
          )}
          <ErrorBoundary key={activeView} sectionLabel={title} inline>{children}</ErrorBoundary>
        </div>
      </main>

      {commandPaletteOpen ? <CommandPalette navItems={navItems} onNavigate={onNavigate} onClose={() => setCommandPaletteOpen(false)} /> : null}
      {keyboardHelpOpen ? <KeyboardShortcutsDialog shortcuts={keyboardShortcuts} onClose={() => setKeyboardHelpOpen(false)} /> : null}

      {isElevatedRole ? (
        <>
          {moreDrawerOpen ? (
            <div className="fixed inset-0 z-(--z-overlay) md:hidden" onClick={() => setMoreDrawerOpen(false)}>
              <div className="absolute inset-0 bg-(--color-overlay) backdrop-blur-[2px]" />
              <div
                id="operational-more-drawer"
                ref={moreDrawerRef}
                className="absolute bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px))] left-2 right-2 max-h-[min(72dvh,36rem)] overflow-y-auto rounded border border-border-elevated bg-surface-elevated p-3 shadow-lg"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="sticky top-0 z-10 mb-2 flex items-center justify-between bg-surface-elevated px-1 py-1">
                  <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">More</span>
                  <button
                    type="button"
                    onClick={() => setMoreDrawerOpen(false)}
                    className="soc-btn-neutral min-h-11 min-w-11 p-2"
                    aria-label="Close more menu"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                    <span className="sr-only">Close menu</span>
                  </button>
                </div>
                <ul className="grid grid-cols-2 gap-2 min-[480px]:grid-cols-3">
                  {moreNavItems.map((item) => (
                    <li key={item.view}>
                      <button
                        type="button"
                        onClick={() => {
                          onNavigate(item.view)
                          setMoreDrawerOpen(false)
                        }}
                        className="soc-btn-neutral min-h-11 w-full px-3 py-2 text-xs"
                      >
                        {item.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}

          <nav
            aria-label="Mobile navigation"
            className="fixed bottom-0 left-0 right-0 z-(--z-mobile-nav) border-t border-border-elevated bg-surface/95 px-2 pb-[calc(0.25rem+env(safe-area-inset-bottom,0px))] pt-1 backdrop-blur-md md:hidden"
          >
            <ul className="grid grid-cols-5 gap-0.5">
              {mobileBottomTabs.map((tab) => {
                const Icon = tab.icon
                const isActive = activeView === tab.key
                return (
                  <li key={tab.key}>
                    <button
                      type="button"
                      onClick={() => onNavigate(tab.key)}
                      aria-current={isActive ? 'page' : undefined}
                      className={`flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-md py-1 text-[10px] font-semibold transition-colors ${
                        isActive ? 'text-[var(--color-info)]' : 'text-text-secondary'
                      }`}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                      {tab.label}
                    </button>
                  </li>
                )
              })}
              <li>
                <button
                  type="button"
                  onClick={() => setMoreDrawerOpen((prev) => !prev)}
                  aria-expanded={moreDrawerOpen}
                  aria-controls="operational-more-drawer"
                  className={`flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-md py-1 text-[10px] font-semibold transition-colors ${
                    moreDrawerOpen ? 'text-[var(--color-info)]' : 'text-text-secondary'
                  }`}
                >
                  <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
                  More
                </button>
              </li>
            </ul>
          </nav>
        </>
      ) : null}
    </div>
  )
}

export default OperationalShell
