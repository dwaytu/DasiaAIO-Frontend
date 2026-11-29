import { startTransition, useEffect, useRef, useState } from 'react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router'
import { LayoutDashboard, ClipboardCheck, Calendar, Bell, MoreHorizontal, X } from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { useUI } from '../../hooks/useUI'
import { useLocationConsent } from '../../hooks/useLocationConsent'
import { usePresenceHeartbeat } from '../../hooks/usePresenceHeartbeat'
import { normalizeRole } from '../../types/auth'
import { APP_VERSION } from '../../config'
import { getMobileBottomNavViews, getSidebarNav } from '../../config/navigation'
import { getLocationConsentStatus } from '../../utils/location'
import { ROUTES, VIEW_TO_ROUTE } from '../../router/routes'
import ToastContainer from '../shared/ToastContainer'
import GuardEmergencyDock from '../guards/GuardEmergencyDock'
import RequiredPasswordChangeModal from '../auth/RequiredPasswordChangeModal'
import SentinelModal from '../shared/SentinelModal'
import ErrorBoundary from '../ErrorBoundary'
import OperationalShell from './OperationalShell'

export default function AppShell() {
  usePresenceHeartbeat()

  const {
    user,
    logout,
    isLoggedIn,
    isLoading,
    hasAcceptedToa,
    toaChecked,
    toaError,
    acceptToa,
    declineToa,
    setToaChecked,
    setToaError,
    updateUser,
  } = useAuth()

  const {
    releasePrompt,
    whatsNewPrompt,
    isNetworkOnline,
    isBackendReachable,
    dismissReleasePrompt,
    dismissWhatsNewPrompt,
    downloadUpdate,
  } = useUI()

  const {
    hasLocationConsent,
    locationConsentChecked: locationConsentPersisted,
    grantLocationConsent,
    denyLocationConsent,
  } = useLocationConsent()

  const navigate = useNavigate()
  const location = useLocation()
  const navigateWithoutFallback = (to: string) => {
    startTransition(() => { void navigate(to) })
  }
  const activeView = location.pathname.replace(/^\//, '') || 'dashboard'

  // Local checkbox state for the ToA location consent check (UI-only, not persisted yet)
  const [localLocationConsent, setLocalLocationConsent] = useState(locationConsentPersisted)
  const [moreDrawerOpen, setMoreDrawerOpen] = useState(false)
  const [recoveryMenuOpen, setRecoveryMenuOpen] = useState(false)
  const moreDrawerRef = useRef<HTMLDivElement | null>(null)
  const previousMoreFocusRef = useRef<HTMLElement | null>(null)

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

  const normalizedRole = normalizeRole(user?.role)

  // ── Loading skeleton ────────────────────────────────────────────────────────
  if (isLoading) {
    return (
      <div className="h-screen overflow-hidden w-full flex items-center justify-center bg-background">
        <div className="w-full max-w-xl px-6">
          <div className="animate-pulse space-y-4">
            <div className="h-10 rounded bg-surface-elevated" />
            <div className="h-24 rounded bg-surface-elevated" />
            <div className="h-24 rounded bg-surface-elevated" />
            <div className="h-24 rounded bg-surface-elevated" />
          </div>
          <p className="mt-4 text-sm text-center text-text-secondary">Loading security operations workspace...</p>
        </div>
      </div>
    )
  }

  // ── Auth gate ───────────────────────────────────────────────────────────────
  if (!isLoggedIn) {
    return <Navigate to="/login" replace />
  }

  // ── Derived state ───────────────────────────────────────────────────────────
  const showLocationConsentUpgrade =
    isLoggedIn && hasAcceptedToa && !hasLocationConsent && getLocationConsentStatus() === ''
  const showConnectivityBanner = isLoggedIn && (!isNetworkOnline || !isBackendReachable)
  const hasBlockingOverlay =
    isLoggedIn &&
    (!hasAcceptedToa ||
      showLocationConsentUpgrade ||
      Boolean(whatsNewPrompt) ||
      Boolean(releasePrompt))

  const isGuard = normalizedRole === 'guard'
  const routeHasGuardDock = [ROUTES.OVERVIEW, ROUTES.INBOX, ROUTES.SUPPORT, ROUTES.REQUESTS]
    .some((route) => route === location.pathname.replace(/\/+$/, ''))
  const guardDock = isGuard && user ? (
    <div className="guard-sticky-region">
      <GuardEmergencyDock userId={user.id} userDisplayName={user.full_name || user.username} />
    </div>
  ) : null

  const isElevatedRole = normalizedRole !== null && normalizedRole !== 'guard'
  const operationalShellViews = new Set([
    'dashboard',
    'approvals',
    'schedule',
    'feedback',
    'feedback-dashboard',
    'inbox',
    'support',
    'requests',
    'notifications',
    'missions',
    'trips',
    'performance',
    'merit',
    'dtr',
    'firearms',
    'documents',
    'allocation',
    'permits',
    'maintenance',
    'armored-cars',
    'analytics',
    'audit',
    'calendar',
    'operations-map',
    'manage',
    'profile',
    'settings',
    'mdr-import',
  ])
  const isOperationalShellRoute =
    operationalShellViews.has(activeView) ||
    activeView.startsWith('mdr-import/') ||
    activeView.startsWith('firearms/') ||
    activeView.startsWith('guards/')
  const showAppShellMobileNav = isElevatedRole && !isOperationalShellRoute

  const availableNavItems = normalizedRole ? getSidebarNav(normalizedRole) : []
  const mobileBottomTabs = (() => {
    const tabs = [
      { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { key: 'approvals', label: 'Approvals', icon: ClipboardCheck },
      { key: 'schedule', label: 'Schedule', icon: Calendar },
      { key: 'inbox', label: 'Alerts', icon: Bell },
    ]

    const visibleViews = getMobileBottomNavViews(availableNavItems)
    return tabs.filter((tab) => visibleViews.includes(tab.key))
  })()

  const bottomTabKeys = new Set(mobileBottomTabs.map((tab) => tab.key))
  const moreNavItems = isElevatedRole
    ? availableNavItems.filter(item => !bottomTabKeys.has(item.view))
    : []

  const handleToaAccept = async () => {
    if (!toaChecked) {
      setToaError('Please confirm that you have read and agree to the Terms of Agreement.')
      return
    }
    if (!localLocationConsent) {
      setToaError('Please provide location consent so live tracking can operate in the field.')
      return
    }
    await acceptToa()
    grantLocationConsent()
  }

  const workspace = (
      <ErrorBoundary
        key={location.pathname}
        sectionLabel="Workspace"
        renderRecovery={(recovery) => user && isElevatedRole && isOperationalShellRoute ? (
          <OperationalShell
            user={user}
            title={availableNavItems.find((item) => VIEW_TO_ROUTE[item.view] === location.pathname)?.label || 'Workspace'}
            navItems={availableNavItems}
            activeView={activeView}
            onNavigate={(view) => {
              setRecoveryMenuOpen(false)
              navigateWithoutFallback(VIEW_TO_ROUTE[view] || `/${view}`)
            }}
            onLogout={logout}
            mobileMenuOpen={recoveryMenuOpen}
            onMenuOpen={() => setRecoveryMenuOpen(true)}
            onMenuClose={() => setRecoveryMenuOpen(false)}
            onLogoClick={() => navigateWithoutFallback(ROUTES.DASHBOARD)}
          >
            {recovery}
          </OperationalShell>
        ) : isGuard ? (
          <div className="flex h-full min-h-0 flex-col">
            <main id="maincontent" className="mx-auto min-h-0 w-full max-w-lg flex-1 space-y-3 overflow-y-auto p-4" tabIndex={-1}>
              {recovery}
              <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3" onClick={() => navigateWithoutFallback(ROUTES.OVERVIEW)}>
                Go to home
              </button>
            </main>
            {routeHasGuardDock && guardDock}
          </div>
        ) : (
          <main id="maincontent" className="mx-auto max-w-lg space-y-3 p-4" tabIndex={-1}>
            {recovery}
            <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3" onClick={() => navigateWithoutFallback(ROUTES.DASHBOARD)}>
              Go to home
            </button>
          </main>
        )}
      >
        <Outlet />
      </ErrorBoundary>
  )

  return (
    <div
      className={`h-[100dvh] w-full overflow-hidden bg-background ${isGuard ? 'flex flex-col' : showAppShellMobileNav ? 'pb-24 md:pb-0' : 'pb-4 md:pb-0'}`}
    >
      {isGuard ? (
        <>
          {showConnectivityBanner && !hasBlockingOverlay && (!routeHasGuardDock || isNetworkOnline) && (
            <p className="shrink-0 bg-warning-bg px-3 py-2 text-xs font-semibold text-warning-text" role="status">
              {isNetworkOnline ? 'SENTINEL is unreachable. Retrying automatically.' : 'Offline. Reconnect to sync SENTINEL data.'}
            </p>
          )}
          <div className="guard-auxiliary-workspace min-h-0 flex-1 overflow-hidden">{workspace}</div>
          {!routeHasGuardDock && guardDock}
          <ToastContainer inline />
        </>
      ) : workspace}

      {user?.mustChangePassword === true && hasAcceptedToa ? (
        <RequiredPasswordChangeModal
          userId={user.id}
          onComplete={() => updateUser({ mustChangePassword: false })}
          onLogout={logout}
        />
      ) : null}

      {/* ── Connectivity banner ──────────────────────────────────────────── */}
      {!isGuard && showConnectivityBanner && !hasBlockingOverlay ? (
        <div
          className="pointer-events-none fixed left-[calc(1rem+env(safe-area-inset-left,0px))] right-[calc(1rem+env(safe-area-inset-right,0px))] top-[calc(1rem+env(safe-area-inset-top,0px))] z-(--z-toast) rounded border border-danger-border bg-danger-bg p-3 text-sm text-danger-text shadow-lg lg:left-[calc(18rem+1rem)] lg:right-auto lg:top-auto lg:bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] lg:w-[min(24rem,calc(100vw-20rem))]"
          role="status"
          aria-live="polite"
        >
          <p className="font-semibold">Disconnected</p>
          <p className="mt-1">
            {!isNetworkOnline
              ? 'Network connection is offline. Reconnect to continue syncing SENTINEL data.'
              : 'Backend is unreachable right now. Retrying automatically in the background.'}
          </p>
        </div>
      ) : null}

      {/* ── ToA modal (full-screen blocking) ────────────────────────────── */}
      {isLoggedIn && !hasAcceptedToa ? (
        <SentinelModal
          open
          onClose={declineToa}
          title="Terms of Agreement"
          subtitle="Before using SENTINEL on Web, Desktop, or Mobile, you must agree to these terms. This prompt is shown once per app install/browser profile."
          size="lg"
          dismissible={false}
        >
            <p className="text-sm text-text-secondary">
              Review the legal documents:{' '}
              <a
                href="https://github.com/dwaytu/Capstone-Main/blob/main/TermsOfAgreement.md"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-info underline"
              >
                Terms of Agreement
              </a>
              ,{' '}
              <a
                href="https://github.com/dwaytu/Capstone-Main/blob/main/PrivacyPolicy.md"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-info underline"
              >
                Privacy Policy
              </a>
              , and{' '}
              <a
                href="https://github.com/dwaytu/Capstone-Main/blob/main/AcceptableUsePolicy.md"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-info underline"
              >
                Acceptable Use Policy
              </a>
              .
            </p>

            <div className="mt-4 max-h-64 space-y-3 overflow-y-auto rounded border border-border-subtle bg-surface-elevated p-4 text-sm text-text-secondary">
              <p>You agree to use SENTINEL only for authorized security operations.</p>
              <p>
                You agree to protect credentials and not share access with unauthorized individuals.
              </p>
              <p>
                You acknowledge that operational actions, tracking events, and key system updates may
                be logged for audit, compliance, and safety purposes.
              </p>
              <p>
                You agree that location-based features require device and browser permission and
                should only be enabled for legitimate operational duties.
              </p>
              <p>
                You understand that violating policy or applicable law may result in account
                suspension and administrative review.
              </p>
            </div>

            <div className="mt-4 rounded border border-border-subtle bg-surface-elevated p-3">
              <label
                htmlFor="toa-agree"
                className="flex cursor-pointer items-start gap-3 text-sm text-text-primary"
              >
                <input
                  id="toa-agree"
                  type="checkbox"
                  checked={toaChecked}
                  onChange={(event) => {
                    setToaChecked(event.target.checked)
                    if (event.target.checked) setToaError('')
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-border-elevated"
                />
                <span>I have read and agree to the Terms of Agreement.</span>
              </label>
              <label
                htmlFor="location-consent"
                className="mt-3 flex cursor-pointer items-start gap-3 text-sm text-text-primary"
              >
                <input
                  id="location-consent"
                  type="checkbox"
                  checked={localLocationConsent}
                  onChange={(event) => {
                    setLocalLocationConsent(event.target.checked)
                    if (event.target.checked) setToaError('')
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-border-elevated"
                />
                <span>I consent to location processing for live guard and mission tracking.</span>
              </label>
            </div>

            {toaError ? (
              <p
                className="mt-3 rounded-md border border-danger-border bg-danger-bg p-2 text-sm text-danger-text"
                role="alert"
              >
                {toaError}
              </p>
            ) : null}

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={declineToa}
                className="soc-btn-neutral"
              >
                Decline
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleToaAccept()
                }}
                className="soc-btn-primary disabled:cursor-not-allowed"
                disabled={!toaChecked || !localLocationConsent}
              >
                Agree and Continue
              </button>
            </div>
        </SentinelModal>
      ) : null}

      {/* ── Location consent upgrade modal (legacy users) ────────────────── */}
      {showLocationConsentUpgrade ? (
        <SentinelModal
          open
          onClose={denyLocationConsent}
          title="Location Tracking Consent"
          subtitle="SENTINEL can use device location for live guard tracking and operational safety. If you decline, location heartbeat updates remain disabled."
        >
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={denyLocationConsent}
                className="soc-btn-neutral"
              >
                Decline
              </button>
              <button
                type="button"
                onClick={grantLocationConsent}
                className="soc-btn-primary"
              >
                Allow tracking
              </button>
            </div>
        </SentinelModal>
      ) : null}

      {/* ── What's new modal ─────────────────────────────────────────────── */}
      {whatsNewPrompt && !releasePrompt ? (
        <SentinelModal
          open
          onClose={dismissWhatsNewPrompt}
          title={`What's New in ${whatsNewPrompt.version}`}
          subtitle="Highlights from your current release."
        >
            <p className="whitespace-pre-line text-sm text-text-primary">
              {whatsNewPrompt.notes}
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={dismissWhatsNewPrompt}
                className="soc-btn-primary"
              >
                Continue
              </button>
            </div>
        </SentinelModal>
      ) : null}

      {/* ── Release update modal ─────────────────────────────────────────── */}
      {releasePrompt ? (
        <SentinelModal
          open
          onClose={dismissReleasePrompt}
          title={releasePrompt.platform === 'tauri' ? 'New update available' : 'New release available'}
          subtitle={releasePrompt.platform === 'tauri'
            ? `Version ${releasePrompt.tag} is available. You are currently using ${APP_VERSION}. Download the latest update to continue with new fixes and features.`
            : `Version ${releasePrompt.tag} is available. You are currently using ${APP_VERSION}. Open the release page to review release notes and download the latest build.`}
        >
            {releasePrompt.changelog ? (
              <p className="mt-2 text-xs text-text-secondary">{releasePrompt.changelog}</p>
            ) : null}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={dismissReleasePrompt}
                className="soc-btn-neutral"
              >
                Later
              </button>
              <button
                type="button"
                onClick={() => {
                  void downloadUpdate()
                }}
                className="soc-btn-primary"
              >
                {releasePrompt.platform === 'tauri' ? 'Update now' : 'Open release page'}
              </button>
            </div>
        </SentinelModal>
      ) : null}

      {/* ── Mobile bottom nav (elevated roles only) ──────────────────────── */}
      {showAppShellMobileNav ? (
        <>
          {/* More overlay */}
          {moreDrawerOpen ? (
            <div className="fixed inset-0 z-(--z-overlay) md:hidden" onClick={() => setMoreDrawerOpen(false)}>
              <div className="absolute inset-0 bg-(--color-overlay) backdrop-blur-[2px]" />
              <div
                id="appshell-more-drawer"
                ref={moreDrawerRef}
                className="absolute bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px))] left-2 right-2 max-h-[min(72dvh,36rem)] overflow-y-auto rounded border border-border-elevated bg-surface-elevated p-3 shadow-lg"
                onClick={e => e.stopPropagation()}
              >
                <div className="sticky top-0 z-10 mb-2 flex items-center justify-between bg-surface-elevated px-1 py-1">
                  <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">More</span>
                  <button type="button" onClick={() => setMoreDrawerOpen(false)} className="soc-btn-neutral min-h-11 min-w-11 p-2" aria-label="Close more menu">
                    <X className="h-4 w-4" aria-hidden="true" />
                    <span className="sr-only">Close menu</span>
                  </button>
                </div>
                <ul className="grid grid-cols-2 gap-2 min-[480px]:grid-cols-3">
                  {moreNavItems.map(item => {
                    const itemRoute = VIEW_TO_ROUTE[item.view] || `/${item.view}`
                    return (
                      <li key={item.view}>
                        <button
                          type="button"
                          onClick={() => { navigateWithoutFallback(itemRoute); setMoreDrawerOpen(false) }}
                          className="soc-btn-neutral min-h-11 w-full px-3 py-2 text-xs"
                        >
                          {item.label}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            </div>
          ) : null}

          {/* Bottom tab bar */}
          <nav
            aria-label="Mobile navigation"
            className="fixed bottom-0 left-0 right-0 z-(--z-mobile-nav) border-t border-border-elevated bg-surface/95 backdrop-blur-md px-2 pb-[calc(0.25rem+env(safe-area-inset-bottom,0px))] pt-1 md:hidden"
          >
            <ul className="grid grid-cols-5 gap-0.5">
              {mobileBottomTabs.map(tab => {
                const tabRoute = VIEW_TO_ROUTE[tab.key] || `/${tab.key}`
                const isActive = location.pathname === tabRoute
                const Icon = tab.icon
                return (
                  <li key={tab.key}>
                    <button
                      type="button"
                      onClick={() => navigateWithoutFallback(tabRoute)}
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
              {/* More tab */}
              <li>
                <button
                  type="button"
                  onClick={() => setMoreDrawerOpen(prev => !prev)}
                  aria-expanded={moreDrawerOpen}
                  aria-controls="appshell-more-drawer"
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

      {/* ── Toast notifications ──────────────────────────────────────────── */}
      {!isGuard && <ToastContainer />}
    </div>
  )
}
