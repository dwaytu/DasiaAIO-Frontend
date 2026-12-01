import ControlTooltip from '../shared/ControlTooltip'
import { CSSProperties, FC, ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Keyboard, Search } from 'lucide-react'
import Sidebar, { SidebarItem } from '../Sidebar'
import Header from '../shared/Header'
import CommandPalette from '../shared/CommandPalette'
import KeyboardShortcutsDialog, { type KeyboardShortcut } from '../shared/KeyboardShortcutsDialog'
import type { User } from '../../context/AuthContext'
import ErrorBoundary from '../ErrorBoundary'
import MobileBottomNavigation from './MobileBottomNavigation'
import { ServiceHealthContext, useServiceHealth } from '../../hooks/useServiceHealth'

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'dasi.sidebar.collapsed'
const CHARACTER_SHORTCUTS_STORAGE_KEY = 'dasi.shortcuts.character.enabled'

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
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)
  const [keyboardHelpOpen, setKeyboardHelpOpen] = useState(false)
  const [characterShortcuts, setCharacterShortcuts] = useState(() => {
    try {
      return window.localStorage.getItem(CHARACTER_SHORTCUTS_STORAGE_KEY) === 'true'
    } catch {
      return false
    }
  })
  const [tacticalAlertActive, setTacticalAlertActive] = useState(false)
  const pendingGoSequenceRef = useRef<number | null>(null)
  const shortcutProcessingRef = useRef(false)
  const isElevatedRole = user.role !== 'guard'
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
    try {
      window.localStorage.setItem(CHARACTER_SHORTCUTS_STORAGE_KEY, String(characterShortcuts))
    } catch {
      // The preference remains usable when storage is unavailable.
    }
  }, [characterShortcuts])

  useEffect(() => {
    const clearPendingSequence = () => {
      if (pendingGoSequenceRef.current !== null) window.clearTimeout(pendingGoSequenceRef.current)
      pendingGoSequenceRef.current = null
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      const isTyping = target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
      const insideDialog = Boolean(target?.closest('[role="dialog"], [role="alertdialog"]'))
      const key = event.key.toLowerCase()
      const commandPaletteShortcut = (event.metaKey || event.ctrlKey) && key === 'k'

      if (commandPaletteShortcut && !event.altKey && !commandPaletteOpen && !keyboardHelpOpen && !mobileMenuOpen && !insideDialog) {
        event.preventDefault()
        clearPendingSequence()
        setCommandPaletteOpen(true)
        return
      }

      if (!characterShortcuts || event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.ctrlKey || event.metaKey || isTyping || insideDialog || commandPaletteOpen || keyboardHelpOpen || mobileMenuOpen || shortcutProcessingRef.current) return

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
  }, [characterShortcuts, commandPaletteOpen, keyboardHelpOpen, keyboardShortcuts, mobileMenuOpen, onNavigate])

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

  const serviceHealth = useServiceHealth(navItems.length > 0)

  const workspace = (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-background font-sans">
      <a href="#maincontent" className="skip-link">Skip to main content</a>
      {navItems.length > 0 && (
        <Sidebar
          items={navItems}
          activeView={activeView}
          onNavigate={onNavigate}
          onLogoClick={onLogoClick}
          onLogout={onLogout}
          collapsed={sidebarCollapsed}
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
          onMenuClick={navItems.length > 0 ? handleMenuClick : undefined}
          navigationDrawerId={isElevatedRole ? 'operational-navigation-drawer' : undefined}
          navigationDrawerOpen={mobileMenuOpen}
          user={user}
          onNavigateToInbox={() => onNavigate('inbox')}
          onNavigateToProfile={() => onNavigate('profile')}
          onNavigateToSettings={() => onNavigate('settings')}
          rightSlot={
            <>
              {rightSlot}
              {isElevatedRole && (
                <ControlTooltip text="Keyboard shortcuts">
                  <button type="button" className="soc-header-control" aria-label="Keyboard shortcuts" aria-haspopup="dialog" onClick={() => setKeyboardHelpOpen(true)}>
                    <Keyboard className="h-4 w-4" aria-hidden="true" />
                  </button>
                </ControlTooltip>
              )}
            </>
          }
          commandPaletteTrigger={isElevatedRole ? (
            <ControlTooltip text="Search workspace">
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                className="soc-header-control border border-border-subtle text-xs font-medium transition-colors motion-reduce:transition-none xl:w-[clamp(8rem,14vw,14rem)] xl:justify-start xl:px-3"
                aria-haspopup="dialog"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only">Open command palette</span>
                <span className="hidden xl:inline" aria-hidden="true">Search</span>
                <kbd className="ml-auto hidden font-sans text-[11px] xl:inline" aria-hidden="true">Ctrl K</kbd>
              </button>
            </ControlTooltip>
          ) : null}
          tacticalAlertActive={tacticalAlertActive}
          onNavigateToTacticalAlert={() => onNavigate('operations-map')}
        />

        <div
          className={`soc-scroll-area flex-1 min-h-0 overflow-y-auto p-4 ${
            isElevatedRole
              ? 'pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] scroll-pb-[calc(4rem+env(safe-area-inset-bottom,0px))] md:pb-6 md:scroll-pb-6'
              : 'pb-[calc(2rem+env(safe-area-inset-bottom,0px))]'
          } md:p-6 xl:px-(--space-8)`}
        >
          {error && (
            <div role="alert" className="mb-4 rounded border border-danger-border bg-danger-bg p-3 text-sm font-medium text-danger-text">{error}</div>
          )}
          <ErrorBoundary key={activeView} sectionLabel={title} inline>{children}</ErrorBoundary>
        </div>
      </main>

      {commandPaletteOpen ? <CommandPalette navItems={navItems} onNavigate={onNavigate} onClose={() => setCommandPaletteOpen(false)} /> : null}
      {keyboardHelpOpen ? (
        <KeyboardShortcutsDialog shortcuts={keyboardShortcuts} characterShortcuts={characterShortcuts} onCharacterShortcutsChange={setCharacterShortcuts} onClose={() => setKeyboardHelpOpen(false)} />
      ) : null}

      {isElevatedRole ? (
        <MobileBottomNavigation
          items={navItems}
          activeView={activeView}
          onNavigate={onNavigate}
          drawerId="operational-navigation-drawer"
          drawerOpen={mobileMenuOpen}
          onDrawerOpenChange={(open) => { if (open) onMenuOpen(); else onMenuClose() }}
          onLogout={onLogout}
        />
      ) : null}
    </div>
  )

  return <ServiceHealthContext.Provider value={serviceHealth}>{workspace}</ServiceHealthContext.Provider>
}

export default OperationalShell
