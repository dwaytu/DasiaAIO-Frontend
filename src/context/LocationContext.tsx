import { createContext, useState, useEffect, useCallback, useMemo, useRef, ReactNode } from 'react'
import { detectRuntimePlatform } from '../config'
import { API_BASE_URL } from '../config'
import {
  getLocationPermissionState,
  hasAcceptedLocationConsent,
  requestRuntimeLocationPermission,
  requestNativeTrackingNotificationPermission,
  startNativeBackgroundLocationTracking,
  stopNativeBackgroundLocationTracking,
  getNativeBackgroundLocationStatus,
  addNativeBackgroundLocationListener,
  type BackgroundLocationStatus,
  type LocationPermissionState,
  type ResolvedLocation,
  resolveDeviceLocation,
  startResolvedLocationWatch,
  setLocationConsentStatus,
} from '../utils/location'
import { getRequiredAccuracyMeters, getTrackingAccuracyMode } from '../utils/trackingPolicy'
import { AUTH_ACCESS_TOKEN_CHANGED_EVENT, getAuthToken, refreshAuthSessionIfNeeded } from '../utils/api'
import { heartbeatRejectionMessage, sendLocationHeartbeat } from '../utils/locationHeartbeat'
import { enqueueOfflineAction } from '../utils/offlineQueue'
import {
  fetchTrackingConsentStatus,
  grantTrackingConsent,
  revokeTrackingConsent,
} from '../utils/trackingConsent'
import { canProduceTrackingHeartbeat } from '../types/auth'
import { useAuth } from '../hooks/useAuth'

// ---------------------------------------------------------------------------
// Context value interface
// ---------------------------------------------------------------------------

export type { LocationPermissionState } from '../utils/location'
export type LocationHeartbeatStatus = 'active' | 'no-consent' | 'no-permission' | 'no-toa' | 'paused'

export interface LocationContextValue {
  hasLocationConsent: boolean
  locationConsentChecked: boolean
  consentActionPending: boolean
  consentSyncError: string
  geoPermissionState: LocationPermissionState
  locationHeartbeatStatus: LocationHeartbeatStatus
  geoNotice: string
  lastResolvedLocation: ResolvedLocation | null
  lastHeartbeatAt: string | null
  lastHeartbeatApproximate: boolean
  locationBannerDismissed: boolean
  grantLocationConsent: () => Promise<boolean>
  denyLocationConsent: () => Promise<boolean>
  refreshTrackingConsent: () => Promise<void>
  dismissLocationBanner: () => void
  requestGeoPermission: () => Promise<void>
  retryLocationHeartbeat: () => Promise<void>
}

export const LocationContext = createContext<LocationContextValue | null>(null)

function androidPermissionNotice(state: LocationPermissionState): string {
  if (state === 'disabled') return 'Turn on device location, then retry in SENTINEL.'
  if (state === 'prompt' || state === 'denied') return 'Allow Precise Location in Android app settings, then retry in SENTINEL.'
  return 'SENTINEL could not check Android location access. Reopen the app and retry.'
}

function isOfflineRequestError(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase()
  return (
    !navigator.onLine ||
    message.includes('offline') ||
    message.includes('network') ||
    message.includes('failed to fetch') ||
    message.includes('timed out')
  )
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

interface LocationProviderProps {
  children: ReactNode
}

export function LocationProvider({ children }: LocationProviderProps) {
  const { user, isLoggedIn, hasAcceptedToa } = useAuth()

  const [hasLocationConsent, setHasLocationConsent] = useState(() => hasAcceptedLocationConsent())
  const [locationConsentChecked, setLocationConsentChecked] = useState(false)
  const [consentActionPending, setConsentActionPending] = useState(false)
  const [consentSyncError, setConsentSyncError] = useState('')
  const [geoPermissionState, setGeoPermissionState] = useState<LocationPermissionState>('unknown')
  const [heartbeatPaused, setHeartbeatPaused] = useState(false)
  const [geoNotice, setGeoNotice] = useState('')
  const [lastResolvedLocation, setLastResolvedLocation] = useState<ResolvedLocation | null>(null)
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<string | null>(null)
  const [lastHeartbeatApproximate, setLastHeartbeatApproximate] = useState(false)
  const [locationBannerDismissed, setLocationBannerDismissed] = useState(() => {
    try {
      const dismissed = localStorage.getItem('sentinel_location_banner_dismissed')
      if (dismissed) {
        const timestamp = parseInt(dismissed, 10)
        return Date.now() - timestamp < 24 * 60 * 60 * 1000
      }
    } catch {
      // localStorage unavailable
    }
    return false
  })
  const sendHeartbeatRef = useRef<((force?: boolean) => Promise<void>) | null>(null)

  useEffect(() => {
    setLastHeartbeatAt(null)
    setLastResolvedLocation(null)
    setLastHeartbeatApproximate(false)
  }, [user?.id, isLoggedIn])

  // ---------------------------------------------------------------------------
  // Initialization — sync consent status from API, fallback to local cache
  // ---------------------------------------------------------------------------

  useEffect(() => {
    if (!isLoggedIn || !user) {
      setHasLocationConsent(false)
      setLocationConsentChecked(false)
      setConsentSyncError('')
      return
    }

    let cancelled = false

    const syncConsent = async () => {
      try {
        const status = await fetchTrackingConsentStatus()
        if (cancelled) return

        const serverConsent = status.locationTrackingConsent
        setHasLocationConsent(serverConsent)
        setLocationConsentChecked(true)
        setLocationConsentStatus(serverConsent)
        setConsentSyncError('')
      } catch {
        if (cancelled) return

        const localConsent = hasAcceptedLocationConsent()
        setHasLocationConsent(localConsent)
        setLocationConsentChecked(true)
        setConsentSyncError('Could not verify tracking consent with server.')
      }
    }

    void syncConsent()

    return () => {
      cancelled = true
    }
  }, [isLoggedIn, user?.id])

  // ---------------------------------------------------------------------------
  // Geo permission check — runs when auth/consent state changes
  // ---------------------------------------------------------------------------

  useEffect(() => {
    if (!isLoggedIn || !user) return

    if (!hasAcceptedToa) {
      setGeoPermissionState('unknown')
      setGeoNotice('Complete legal confirmation to enable location tracking.')
      return
    }

    if (!hasLocationConsent) {
      setGeoPermissionState('unknown')
      setGeoNotice('Location tracking is disabled until consent is accepted.')
      return
    }

    // Capacitor permissions are owned by the native plugin. The browser
    // Permissions API can report a stale or unsupported state inside WebView
    // and overwrite the native result during startup.
    if (detectRuntimePlatform() === 'capacitor') return

    void getLocationPermissionState().then((state) => {
      setGeoPermissionState(state)
      if (state === 'denied') {
        setGeoNotice(
          'Precise location is denied. Live tracking requires device GPS permission to be granted.',
        )
      }
    })
  }, [hasAcceptedToa, hasLocationConsent, isLoggedIn, user?.id])

  useEffect(() => {
    if (!isLoggedIn || !user || !hasAcceptedToa || !hasLocationConsent) return

    const canSendTrackingHeartbeat = canProduceTrackingHeartbeat(user.role)
    if (!canSendTrackingHeartbeat) return

    const platform = detectRuntimePlatform()
    if (platform === 'capacitor') return

    let disposed = false
    let stopWatch: (() => void | Promise<void>) | null = null

    const startWatch = async () => {
      try {
        const stop = await startResolvedLocationWatch(
          platform,
          (location) => {
            if (disposed) return
            setLastResolvedLocation(location)
            if (location.source !== 'ip') {
              setGeoPermissionState('granted')
            }
          },
          () => {
            // Heartbeat fallback path remains responsible for user-facing notices.
          },
        )

        if (disposed) {
          await stop()
          return
        }

        stopWatch = stop
      } catch {
        // Watch mode is optional; heartbeat resolver continues with one-shot location samples.
      }
    }

    void startWatch()

    return () => {
      disposed = true
      if (stopWatch) {
        void stopWatch()
      }
    }
  }, [hasAcceptedToa, hasLocationConsent, isLoggedIn, user?.id, user?.role])

  // Android uses a foreground service so consented tracking can continue in the background.
  useEffect(() => {
    if (!isLoggedIn || !user || !hasAcceptedToa || !hasLocationConsent || !locationConsentChecked) return
    if (!canProduceTrackingHeartbeat(user.role) || detectRuntimePlatform() !== 'capacitor') return

    let disposed = false
    let starting = false
    let promptedForLocation = false
    let startedToken: string | null = null
    let lastAuthRecoveryToken: string | null = null
    let forceAuthRefresh = false
    const removeListeners: Array<() => Promise<void>> = []
    setHeartbeatPaused(true)

    const applyServiceStatus = (status: BackgroundLocationStatus) => {
      if (disposed || (status.userId && status.userId !== user.id)) return

      if (typeof status.lastLatitude === 'number' && typeof status.lastLongitude === 'number') {
        setLastResolvedLocation({
          latitude: status.lastLatitude,
          longitude: status.lastLongitude,
          accuracyMeters: status.lastAccuracyMeters ?? null,
          heading: null,
          speedKph: null,
          source: 'capacitor',
        })
      }
      if (status.lastHeartbeatAt) {
        setLastHeartbeatAt(status.lastHeartbeatAt)
        setLastHeartbeatApproximate(false)
      }

      const active = navigator.onLine && status.state === 'active' && Boolean(status.lastHeartbeatAt)
      setHeartbeatPaused(!active)
      if (active) {
        setGeoPermissionState('granted')
        setGeoNotice('Location access active. Live tracking is operational.')
      } else if (!navigator.onLine) {
        setGeoNotice('No connection to send location. Tracking will retry when you reconnect.')
      } else if (status.message) {
        setGeoNotice(status.message)
      } else if (status.state === 'running' || status.state === 'waiting') {
        setGeoNotice('Waiting for a fresh GPS fix. Keep location enabled and move to an open area.')
      }

      if (status.code === 'tracking_consent_required') {
        setHasLocationConsent(false)
        setLocationConsentStatus(false)
      } else if (status.code === 'permission_required') {
        setGeoPermissionState('denied')
      } else if (status.code === 'location_disabled') {
        setGeoPermissionState('disabled')
      } else if (status.code === 'authentication_required' && !document.hidden) {
        const token = getAuthToken()
        if (token && lastAuthRecoveryToken !== token) {
          lastAuthRecoveryToken = token
          forceAuthRefresh = true
          if (!starting) void startService()
        }
      }
    }

    const startService = async (force = false) => {
      if (disposed || starting || document.hidden) return
      if (!navigator.onLine) {
        setHeartbeatPaused(true)
        setGeoNotice('No connection to send location. Tracking will retry when you reconnect.')
        return
      }
      starting = true
      try {
        const nativePermission = await requestRuntimeLocationPermission('capacitor', !promptedForLocation)
        if (disposed) return
        if (nativePermission === 'granted' || nativePermission === 'denied' || nativePermission === 'prompt') {
          promptedForLocation = true
        }
        if (nativePermission !== 'granted') {
          setGeoPermissionState(nativePermission)
          setHeartbeatPaused(true)
          setGeoNotice(androidPermissionNotice(nativePermission))
          return
        }

        setGeoPermissionState('granted')
        const forceRefresh = forceAuthRefresh
        forceAuthRefresh = false
        const sessionReady = await refreshAuthSessionIfNeeded(forceRefresh)
        if (disposed) return
        const token = getAuthToken()
        if (!sessionReady || !token) {
          setHeartbeatPaused(true)
          setGeoNotice('Your tracking session expired. Sign in again to resume location updates.')
          return
        }

        const existing = await getNativeBackgroundLocationStatus()
        if (disposed) return
        if (existing) applyServiceStatus(existing)
        if (!force && existing?.running && token === startedToken) return
        if (document.hidden) return

        const started = await startNativeBackgroundLocationTracking({
          apiBaseUrl: API_BASE_URL,
          token,
          userId: user.id,
          label: user.fullName || user.full_name || user.username,
          requiredAccuracyMeters: getRequiredAccuracyMeters(true, getTrackingAccuracyMode()),
          intervalMs: 20000,
        })
        if (disposed) return
        startedToken = token
        applyServiceStatus(started)
      } catch (error) {
        if (!disposed) {
          setHeartbeatPaused(true)
          setGeoNotice(error instanceof Error ? error.message : 'Open SENTINEL and retry location to restart Android tracking.')
        }
      } finally {
        starting = false
        if (forceAuthRefresh && !disposed && !document.hidden && navigator.onLine) void startService()
      }
    }

    const connect = async () => {
      const eventNames = ['location', 'heartbeat', 'error', 'state'] as const
      for (const eventName of eventNames) {
        if (disposed) return
        const remove = await addNativeBackgroundLocationListener(eventName, applyServiceStatus)
        if (remove && disposed) {
          await remove()
          return
        }
        if (remove) removeListeners.push(remove)
      }
      await startService()
    }

    const resume = () => {
      if (!document.hidden) void startService()
    }
    const disconnect = () => {
      setHeartbeatPaused(true)
      setGeoNotice('No connection to send location. Tracking will retry when you reconnect.')
    }
    sendHeartbeatRef.current = startService
    void connect().catch(() => {
      if (!disposed) {
        setHeartbeatPaused(true)
        setGeoNotice('Could not connect to Android tracking. Reopen SENTINEL and retry location.')
      }
    })
    window.addEventListener('online', resume)
    window.addEventListener('offline', disconnect)
    window.addEventListener(AUTH_ACCESS_TOKEN_CHANGED_EVENT, resume)
    document.addEventListener('visibilitychange', resume)
    const interval = window.setInterval(resume, 20_000)

    return () => {
      disposed = true
      sendHeartbeatRef.current = null
      window.removeEventListener('online', resume)
      window.removeEventListener('offline', disconnect)
      window.removeEventListener(AUTH_ACCESS_TOKEN_CHANGED_EVENT, resume)
      document.removeEventListener('visibilitychange', resume)
      window.clearInterval(interval)
      for (const remove of removeListeners) void remove()
      void stopNativeBackgroundLocationTracking()
    }
  }, [hasAcceptedToa, hasLocationConsent, locationConsentChecked, isLoggedIn, user?.id, user?.role, user?.username, user?.fullName, user?.full_name])

  // Web and desktop report foreground location. The server applies its current accuracy policy.
  useEffect(() => {
    if (!isLoggedIn || !user || !hasAcceptedToa || !hasLocationConsent || !locationConsentChecked) return
    if (!canProduceTrackingHeartbeat(user.role)) return

    const platform = detectRuntimePlatform()
    if (platform === 'capacitor') return

    let lastAttemptAt = 0
    let inFlight = false
    let sendAfterCurrent = false
    const request = new AbortController()

    const pause = (message: string) => {
      if (request.signal.aborted) return
      setHeartbeatPaused(true)
      setGeoNotice(message)
    }

    const sendHeartbeat = async (force = false) => {
      if (request.signal.aborted) return
      if (inFlight) {
        sendAfterCurrent ||= force
        return
      }
      if (!navigator.onLine) {
        pause('No connection to send location. Tracking will retry when you reconnect.')
        return
      }
      if (!force && Date.now() - lastAttemptAt < 12_000) return
      if (!getAuthToken()) {
        pause('Sign in to resume location updates.')
        return
      }
      lastAttemptAt = Date.now()
      inFlight = true

      try {
        const location = await resolveDeviceLocation(platform)
        if (request.signal.aborted) return
        setLastResolvedLocation(location)
        const receipt = await sendLocationHeartbeat(location, {
          id: user.id,
          label: user.fullName || user.full_name || user.username,
          role: user.role,
        }, request.signal)
        if (request.signal.aborted) return
        if (!navigator.onLine) {
          pause('No connection to send location. Tracking will retry when you reconnect.')
          return
        }

        if (receipt.accepted === false || receipt.approximate) {
          pause(heartbeatRejectionMessage(receipt))
          return
        }

        setHeartbeatPaused(false)
        setLastHeartbeatAt(receipt.recordedAt || new Date().toISOString())
        setLastHeartbeatApproximate(false)
        setGeoPermissionState('granted')
        setGeoNotice('Location access active. Live tracking is operational.')
      } catch (error) {
        if (request.signal.aborted) return
        const message = error instanceof Error ? error.message : 'Could not send your location. Check your connection and retry.'
        if (/location tracking consent is required/i.test(message)) {
          setHasLocationConsent(false)
          setLocationConsentStatus(false)
        }
        pause(message)
      } finally {
        inFlight = false
        if (sendAfterCurrent && !request.signal.aborted && navigator.onLine) {
          sendAfterCurrent = false
          void sendHeartbeat(true)
        }
      }
    }

    const resume = () => {
      if (!document.hidden) void sendHeartbeat(true)
    }
    const disconnect = () => pause('No connection to send location. Tracking will retry when you reconnect.')
    sendHeartbeatRef.current = sendHeartbeat
    pause('Waiting for a fresh GPS fix. Keep location enabled and move to an open area.')
    void sendHeartbeat()
    const intervalId = window.setInterval(() => { if (!document.hidden) void sendHeartbeat() }, 20_000)
    window.addEventListener('online', resume)
    window.addEventListener('offline', disconnect)
    document.addEventListener('visibilitychange', resume)

    return () => {
      request.abort()
      sendHeartbeatRef.current = null
      window.removeEventListener('online', resume)
      window.removeEventListener('offline', disconnect)
      document.removeEventListener('visibilitychange', resume)
      window.clearInterval(intervalId)
    }
  }, [hasAcceptedToa, hasLocationConsent, locationConsentChecked, isLoggedIn, user?.id, user?.role, user?.username, user?.fullName, user?.full_name])

  const locationHeartbeatStatus = useMemo<LocationHeartbeatStatus>(() => {
    if (!isLoggedIn || !user) return 'paused'
    if (!hasAcceptedToa) return 'no-toa'
    if (!hasLocationConsent) return 'no-consent'

    const canSendTrackingHeartbeat = canProduceTrackingHeartbeat(user.role)
    if (!canSendTrackingHeartbeat) return 'paused'

    if (heartbeatPaused) return 'paused'
    if ((geoPermissionState === 'denied' || geoPermissionState === 'prompt') && !lastHeartbeatAt) {
      return 'no-permission'
    }

    return 'active'
  }, [geoPermissionState, hasAcceptedToa, hasLocationConsent, heartbeatPaused, isLoggedIn, lastHeartbeatAt, user])

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  const grantLocationConsent = useCallback(async (): Promise<boolean> => {
    setConsentActionPending(true)
    setConsentSyncError('')

    try {
      const result = await grantTrackingConsent()
      setLocationConsentStatus(true)
      setHasLocationConsent(result.locationTrackingConsent)
      setLocationConsentChecked(true)
      setGeoNotice('Location consent enabled. Live tracking can now run.')
      return true
    } catch (error) {
      if (isOfflineRequestError(error)) {
        const token = getAuthToken().trim()
        await enqueueOfflineAction({
          url: `${API_BASE_URL}/api/tracking/consent/grant`,
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          actionType: 'tracking_consent',
        })
        setConsentSyncError('Consent update queued offline. It will sync when connectivity returns.')
        setGeoNotice('Location consent update queued. Live tracking resumes after server sync.')
        return true
      }

      setConsentSyncError('Could not save tracking consent. Please try again.')
      return false
    } finally {
      setConsentActionPending(false)
    }
  }, [])

  const denyLocationConsent = useCallback(async (): Promise<boolean> => {
    setConsentActionPending(true)
    setConsentSyncError('')

    try {
      const result = await revokeTrackingConsent()
      setLocationConsentStatus(false)
      setHasLocationConsent(result.locationTrackingConsent)
      setLocationConsentChecked(false)
      setGeoPermissionState('unknown')
      setGeoNotice('Location tracking remains disabled until consent is accepted.')
      return true
    } catch (error) {
      if (isOfflineRequestError(error)) {
        const token = getAuthToken().trim()
        await enqueueOfflineAction({
          url: `${API_BASE_URL}/api/tracking/consent/revoke`,
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          actionType: 'tracking_consent',
        })
        setLocationConsentStatus(false)
        setHasLocationConsent(false)
        setLocationConsentChecked(false)
        setGeoPermissionState('unknown')
        setConsentSyncError('Consent revoke queued offline. It will sync when connectivity returns.')
        setGeoNotice('Location tracking stays paused while revoke syncs to server.')
        return true
      }

      setConsentSyncError('Could not save consent change. Please try again.')
      return false
    } finally {
      setConsentActionPending(false)
    }
  }, [])

  const refreshTrackingConsent = useCallback(async () => {
    try {
      const status = await fetchTrackingConsentStatus()
      const serverConsent = status.locationTrackingConsent
      setHasLocationConsent(serverConsent)
      setLocationConsentChecked(true)
      setLocationConsentStatus(serverConsent)
      setConsentSyncError('')
    } catch {
      setConsentSyncError('Could not refresh tracking consent status.')
    }
  }, [])

  const dismissLocationBanner = useCallback(() => {
    try {
      localStorage.setItem('sentinel_location_banner_dismissed', String(Date.now()))
    } catch {
      // localStorage unavailable
    }
    setLocationBannerDismissed(true)
  }, [])

  const requestGeoPermission = useCallback(async () => {
    const platform = detectRuntimePlatform()
    const permissionState = await requestRuntimeLocationPermission(platform)
    setGeoPermissionState(permissionState)

    if (permissionState === 'granted') {
      setGeoNotice('Location access granted.')
      if (platform === 'capacitor') {
        // Start while the application is visible, before optional OS permission UI.
        await sendHeartbeatRef.current?.(true)
        if (!document.hidden) await requestNativeTrackingNotificationPermission()
      }
      return
    }

    if (platform === 'capacitor') {
      setGeoNotice(androidPermissionNotice(permissionState))
      return
    }

    if (permissionState === 'unsupported') {
      setGeoNotice(
        'Location permission is unavailable on this runtime. Live tracking cannot start until device location support is available.',
      )
      return
    }

    setGeoNotice(
      'Location permission is blocked. Live tracking stays paused until precise location permission is granted.',
    )
  }, [])

  const retryLocationHeartbeat = useCallback(async () => {
    const sendHeartbeat = sendHeartbeatRef.current

    if (!sendHeartbeat) {
      setGeoNotice('Location heartbeat cannot retry until login, consent, and terms confirmation are active.')
      return
    }

    await sendHeartbeat(true)
  }, [])

  // ---------------------------------------------------------------------------
  // Context value
  // ---------------------------------------------------------------------------

  const value: LocationContextValue = {
    hasLocationConsent,
    locationConsentChecked,
    consentActionPending,
    consentSyncError,
    geoPermissionState,
    locationHeartbeatStatus,
    geoNotice,
    lastResolvedLocation,
    lastHeartbeatAt,
    lastHeartbeatApproximate,
    locationBannerDismissed,
    grantLocationConsent,
    denyLocationConsent,
    refreshTrackingConsent,
    dismissLocationBanner,
    requestGeoPermission,
    retryLocationHeartbeat,
  }

  return <LocationContext.Provider value={value}>{children}</LocationContext.Provider>
}
