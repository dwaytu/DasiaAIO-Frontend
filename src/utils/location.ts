import { RuntimePlatform } from '../config'

export const LOCATION_CONSENT_KEY = 'dasi.locationConsent.v1'
export const LOCATION_CONSENT_ACCEPTED = 'accepted'
export const LOCATION_CONSENT_DECLINED = 'declined'
export const LOCATION_TRACKING_TOGGLE_KEY = 'dasi.guardLocationTrackingEnabled'

export type LocationPermissionState = 'unknown' | 'prompt' | 'granted' | 'denied' | 'disabled' | 'unsupported'

export interface ResolvedLocation {
  latitude: number
  longitude: number
  accuracyMeters: number | null
  heading: number | null
  speedKph: number | null
  source: 'gps' | 'capacitor' | 'ip'
}

export type StopLocationWatch = () => void | Promise<void>

type BrowserPosition = {
  timestamp?: number
  coords: {
    latitude: number
    longitude: number
    accuracy: number
    heading: number | null
    speed: number | null
  }
}

type NativeLocationPermissions = { location?: string; coarseLocation?: string }

type CapacitorGeolocationPlugin = {
  checkPermissions?: () => Promise<NativeLocationPermissions>
  requestPermissions?: () => Promise<NativeLocationPermissions>
  getCurrentPosition: (options?: {
    enableHighAccuracy?: boolean
    timeout?: number
    maximumAge?: number
  }) => Promise<BrowserPosition>
  watchPosition?: (
    options: {
      enableHighAccuracy?: boolean
      timeout?: number
      maximumAge?: number
    },
    callback: (position: BrowserPosition | null, err?: unknown) => void,
  ) => Promise<string | number> | string | number
  clearWatch?: (options: { id: string | number }) => Promise<void>
}

export type BackgroundLocationStatus = {
  running?: boolean
  userId?: string | null
  lastHeartbeatAt?: string | null
  lastLatitude?: number | null
  lastLongitude?: number | null
  lastAccuracyMeters?: number | null
  state?: string
  code?: string | null
  message?: string | null
}

type BackgroundLocationPlugin = {
  start: (options: {
    apiBaseUrl: string
    token: string
    userId: string
    label: string
    requiredAccuracyMeters: number
    intervalMs: number
  }) => Promise<BackgroundLocationStatus>
  stop: () => Promise<void>
  getStatus: () => Promise<BackgroundLocationStatus>
  requestNotificationPermission?: () => Promise<{ status?: string }>
  addListener?: (
    eventName: 'location' | 'heartbeat' | 'error' | 'state',
    listenerFunc: (payload: BackgroundLocationStatus) => void,
  ) => Promise<{ remove: () => Promise<void> | void }>
}

type RuntimeWindow = Window & {
  Capacitor?: {
    isNativePlatform?: () => boolean
    Plugins?: {
      Geolocation?: CapacitorGeolocationPlugin
      BackgroundLocation?: BackgroundLocationPlugin
    }
  }
}

const IP_LOCATION_CACHE_TTL_MS = 5 * 60 * 1000
let cachedIpLocation: { value: ResolvedLocation; fetchedAt: number } | null = null

function getCapacitorGeolocationPlugin(): CapacitorGeolocationPlugin | null {
  if (typeof window === 'undefined') return null
  const runtimeWindow = window as RuntimeWindow
  if (!runtimeWindow.Capacitor?.isNativePlatform?.()) return null
  return runtimeWindow.Capacitor?.Plugins?.Geolocation || null
}

function nativeLocationErrorCode(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
}

const ANDROID_LOCATION_DISABLED = 'Turn on device location, then retry in SENTINEL.'
const ANDROID_PRECISE_LOCATION_REQUIRED = 'Allow Precise Location in Android app settings, then retry in SENTINEL.'

function nativeLocationError(error: unknown): Error {
  switch (nativeLocationErrorCode(error)) {
    case 'OS-PLUG-GLOC-0003':
      return new Error(ANDROID_PRECISE_LOCATION_REQUIRED)
    case 'OS-PLUG-GLOC-0007':
    case 'OS-PLUG-GLOC-0009':
      return new Error(ANDROID_LOCATION_DISABLED)
    case 'OS-PLUG-GLOC-0010':
      return new Error('Waiting for a fresh GPS fix. Move to an open area and retry.')
    default:
      return new Error('Could not read device location. Keep location enabled and retry in SENTINEL.')
  }
}

function precisePermissionState(permission: NativeLocationPermissions): LocationPermissionState {
  if (permission.location === 'granted') return 'granted'
  if (permission.coarseLocation === 'granted' || permission.location === 'denied') return 'denied'
  return 'prompt'
}

let pendingNativePermission: Promise<NativeLocationPermissions> | null = null

async function getNativePermission(plugin: CapacitorGeolocationPlugin, request: boolean): Promise<LocationPermissionState> {
  if (pendingNativePermission) return precisePermissionState(await pendingNativePermission)
  const current = plugin.checkPermissions ? precisePermissionState(await plugin.checkPermissions()) : 'unknown'
  if (current === 'granted' || !request || !plugin.requestPermissions) return current
  pendingNativePermission ??= plugin.requestPermissions().finally(() => { pendingNativePermission = null })
  return precisePermissionState(await pendingNativePermission)
}

function getCapacitorBackgroundLocationPlugin(): BackgroundLocationPlugin | null {
  if (typeof window === 'undefined') return null
  const runtimeWindow = window as RuntimeWindow
  if (!runtimeWindow.Capacitor?.isNativePlatform?.()) return null
  return runtimeWindow.Capacitor?.Plugins?.BackgroundLocation || null
}

function toResolvedLocation(position: BrowserPosition, source: ResolvedLocation['source']): ResolvedLocation {
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracyMeters: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null,
    heading: Number.isFinite(position.coords.heading) ? position.coords.heading : null,
    speedKph: Number.isFinite(position.coords.speed) ? (position.coords.speed as number) * 3.6 : null,
    source,
  }
}

function getBrowserPosition(timeoutMs = 20000): Promise<BrowserPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Geolocation is not supported on this platform.'))
      return
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve(position as unknown as BrowserPosition)
      },
      (error) => {
        if (error.code === 1) {
          reject(new Error('Allow Precise Location in your browser and device settings.'))
        } else if (error.code === 3) {
          reject(new Error('Waiting for a fresh GPS fix. Move to an open area and retry.'))
        } else {
          reject(new Error('Device location is unavailable. Turn on location services and try again.'))
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: timeoutMs,
      },
    )
  })
}

async function getCapacitorPosition(timeoutMs = 20000): Promise<ResolvedLocation> {
  const plugin = getCapacitorGeolocationPlugin()
  if (!plugin) {
    throw new Error('Capacitor geolocation plugin is unavailable.')
  }

  const permission = await getNativePermission(plugin, true).catch((error) => { throw nativeLocationError(error) })
  if (permission === 'denied') throw new Error(ANDROID_PRECISE_LOCATION_REQUIRED)

  const position = await plugin.getCurrentPosition({
    enableHighAccuracy: true,
    maximumAge: 0,
    timeout: timeoutMs,
  }).catch((error) => { throw nativeLocationError(error) })

  return toFreshResolvedLocation(position, 'capacitor')
}

function toFreshResolvedLocation(position: BrowserPosition, source: 'gps' | 'capacitor'): ResolvedLocation {
  if (typeof position.timestamp === 'number' && Date.now() - position.timestamp > 45_000) {
    throw new Error('The GPS reading is stale. Move to an open area and retry location.')
  }
  return toResolvedLocation(position, source)
}

async function fetchIpLocation(timeoutMs = 8000): Promise<ResolvedLocation> {
  const now = Date.now()
  if (cachedIpLocation && now - cachedIpLocation.fetchedAt < IP_LOCATION_CACHE_TTL_MS) {
    return cachedIpLocation.value
  }

  const providers = [
    {
      url: 'https://ipinfo.io/json',
      parse: (payload: Record<string, unknown>) => {
        const loc = typeof payload.loc === 'string' ? payload.loc : ''
        const [latText, lonText] = loc.split(',')
        return {
          latitude: Number(latText),
          longitude: Number(lonText),
        }
      },
    },
    {
      url: 'https://geolocation-db.com/json/',
      parse: (payload: Record<string, unknown>) => ({
        latitude: Number(payload.latitude),
        longitude: Number(payload.longitude),
      }),
    },
  ]

  for (const provider of providers) {
    const abortController = new AbortController()
    const timeout = setTimeout(() => abortController.abort(), timeoutMs)

    try {
      const response = await fetch(provider.url, {
        signal: abortController.signal,
        headers: { Accept: 'application/json' },
      })

      if (!response.ok) {
        continue
      }

      const payload = (await response.json()) as Record<string, unknown>
      const { latitude, longitude } = provider.parse(payload)

      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        continue
      }

      const resolved: ResolvedLocation = {
        latitude,
        longitude,
        accuracyMeters: 20000,
        heading: null,
        speedKph: null,
        source: 'ip',
      }

      cachedIpLocation = {
        value: resolved,
        fetchedAt: Date.now(),
      }

      return resolved
    } catch {
      continue
    } finally {
      clearTimeout(timeout)
    }
  }

  throw new Error('IP-based location fallback is currently unavailable.')
}

export function hasAcceptedLocationConsent(): boolean {
  if (typeof window === 'undefined') return false
  return localStorage.getItem(LOCATION_CONSENT_KEY) === LOCATION_CONSENT_ACCEPTED
}

export function getLocationConsentStatus(): string {
  if (typeof window === 'undefined') return ''
  return localStorage.getItem(LOCATION_CONSENT_KEY) || ''
}

export function setLocationConsentStatus(accepted: boolean): void {
  if (typeof window === 'undefined') return
  localStorage.setItem(
    LOCATION_CONSENT_KEY,
    accepted ? LOCATION_CONSENT_ACCEPTED : LOCATION_CONSENT_DECLINED,
  )
}

export async function requestRuntimeLocationPermission(platform: RuntimePlatform, request = true): Promise<LocationPermissionState> {
  if (platform === 'capacitor') {
    const plugin = getCapacitorGeolocationPlugin()
    if (!plugin) return 'unsupported'

    try {
      return await getNativePermission(plugin, request)
    } catch (error) {
      switch (nativeLocationErrorCode(error)) {
        case 'OS-PLUG-GLOC-0007':
        case 'OS-PLUG-GLOC-0009':
          return 'disabled'
        case 'OS-PLUG-GLOC-0003':
          return 'denied'
        default:
          return 'unknown'
      }
    }
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return 'unsupported'
  }

  try {
    await getBrowserPosition(15000)
    return 'granted'
  } catch {
    return 'denied'
  }
}

export async function requestNativeTrackingNotificationPermission(): Promise<string> {
  const plugin = getCapacitorBackgroundLocationPlugin()
  if (!plugin?.requestNotificationPermission) return 'unsupported'

  try {
    const result = await plugin.requestNotificationPermission()
    return result.status || 'unknown'
  } catch {
    return 'denied'
  }
}

export async function startNativeBackgroundLocationTracking(options: {
  apiBaseUrl: string
  token: string
  userId: string
  label: string
  requiredAccuracyMeters: number
  intervalMs?: number
}): Promise<BackgroundLocationStatus> {
  const plugin = getCapacitorBackgroundLocationPlugin()
  if (!plugin) throw new Error('Native background location service is unavailable.')

  return plugin.start({
    ...options,
    intervalMs: options.intervalMs || 20000,
  })
}

export async function stopNativeBackgroundLocationTracking(): Promise<void> {
  const plugin = getCapacitorBackgroundLocationPlugin()
  if (!plugin) return
  await plugin.stop()
}

export async function getNativeBackgroundLocationStatus(): Promise<BackgroundLocationStatus | null> {
  const plugin = getCapacitorBackgroundLocationPlugin()
  if (!plugin?.getStatus) return null
  return plugin.getStatus()
}

export async function addNativeBackgroundLocationListener(
  eventName: 'location' | 'heartbeat' | 'error' | 'state',
  listener: (payload: BackgroundLocationStatus) => void,
): Promise<(() => Promise<void>) | null> {
  const plugin = getCapacitorBackgroundLocationPlugin()
  if (!plugin?.addListener) return null

  const handle = await plugin.addListener(eventName, listener)
  return async () => {
    await handle.remove()
  }
}

export async function getLocationPermissionState(): Promise<LocationPermissionState> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return 'unsupported'
  }

  if (!('permissions' in navigator)) {
    return 'unknown'
  }

  try {
    const permission = await navigator.permissions.query({ name: 'geolocation' as PermissionName })
    if (permission.state === 'granted') return 'granted'
    if (permission.state === 'denied') return 'denied'
    return 'prompt'
  } catch {
    return 'unknown'
  }
}

/**
 * Resolve location using device geolocation only (GPS / Capacitor native).
 * Throws if device geolocation is unavailable or denied — never falls back to
 * IP-based approximation.  Use this for any path that claims "live GPS" or
 * "live tracking" so that an IP result can never satisfy those claims.
 */
export async function resolveDeviceLocation(platform: RuntimePlatform): Promise<ResolvedLocation> {
  if (platform === 'capacitor') {
    return await getCapacitorPosition()
  }

  if (typeof window !== 'undefined' && window.isSecureContext) {
    const browserPosition = await getBrowserPosition()
    return toFreshResolvedLocation(browserPosition, 'gps')
  }

  throw new Error('Device geolocation is not available on this platform.')
}

/**
 * Best-effort location resolver that falls back to IP geolocation when device
 * GPS is unavailable.  The returned `source` field distinguishes "gps" /
 * "capacitor" from "ip".  Use ONLY for safety-critical paths (e.g. PanicButton
 * SOS) where *some* location is better than none.  Never use this to claim
 * "live GPS tracking."
 */
export async function resolveLocationWithFallback(platform: RuntimePlatform): Promise<ResolvedLocation> {
  try {
    return await resolveDeviceLocation(platform)
  } catch {
    // Device geolocation failed — fall back to IP-based approximation.
  }

  return fetchIpLocation()
}

export async function startResolvedLocationWatch(
  platform: RuntimePlatform,
  onLocation: (location: ResolvedLocation) => void,
  onError?: (error: Error) => void,
  timeoutMs = 20000,
): Promise<StopLocationWatch> {
  if (platform === 'capacitor') {
    const plugin = getCapacitorGeolocationPlugin()
    if (!plugin?.watchPosition || !plugin.clearWatch) {
      throw new Error('Capacitor watchPosition API is unavailable.')
    }

    const permission = await getNativePermission(plugin, true).catch((error) => { throw nativeLocationError(error) })
    if (permission === 'denied') throw new Error(ANDROID_PRECISE_LOCATION_REQUIRED)

    const watchId = await Promise.resolve(
      plugin.watchPosition(
        {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: timeoutMs,
        },
        (position, err) => {
          if (err || !position) {
            onError?.(nativeLocationError(err))
            return
          }

          onLocation(toResolvedLocation(position, 'capacitor'))
        },
      ),
    )

    return () => plugin.clearWatch?.({ id: watchId })
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Geolocation is not supported on this platform.')
  }

  const watchId = navigator.geolocation.watchPosition(
    (position) => {
      onLocation(toResolvedLocation(position as unknown as BrowserPosition, 'gps'))
    },
    (error) => {
      const message = error?.message || 'Live location watch is unavailable in this browser.'
      onError?.(new Error(message))
    },
    {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: timeoutMs,
    },
  )

  return () => {
    navigator.geolocation.clearWatch(watchId)
  }
}
