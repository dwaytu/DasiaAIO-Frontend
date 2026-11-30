import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { API_BASE_URL, ENABLE_TRACKING_WS } from '../config'
import { AUTH_ACCESS_TOKEN_CHANGED_EVENT, fetchJsonOrThrow, getAuthHeaders, getAuthToken, refreshAuthSessionIfNeeded } from '../utils/api'
import { withoutSampleCheckpoints } from '../utils/trackingTimeline'
import {
  canProduceTrackingHeartbeat,
  canManageTrackingSites,
  hasTrackingEndpointAccess,
  normalizeRole,
} from '../types/auth'

export interface MapClientSite {
  id: string
  name: string
  address?: string
  latitude: number
  longitude: number
  isActive: boolean
}

export interface MapTrackingPoint {
  id: string
  entityType: 'guard' | 'vehicle' | string
  entityId: string
  userId?: string
  label?: string
  status?: string
  movementStatus?: 'moving' | 'idle' | 'offline' | string
  latitude: number
  longitude: number
  heading?: number
  speedKph?: number
  accuracyMeters?: number
  source?: string
  approximate?: boolean
  heartbeatStatus?: string
  scheduleStatus?: string
  scheduleShiftId?: string
  scheduleClientSite?: string
  scheduleStartTime?: string
  scheduleEndTime?: string
  ageSeconds?: number
  recordedAt: string
}

export interface GeofenceAlert {
  id: string
  guardId: string
  guardName?: string
  eventType: 'enter' | 'exit' | string
  siteId: string
  siteName: string
  distanceKm?: number
  message?: string
  createdAt: string
}

export interface GeofencePoint {
  latitude: number
  longitude: number
}

export interface GeofenceZone {
  id: string
  siteId: string
  siteName: string
  zoneType: 'radius' | 'polygon' | string
  radiusKm?: number | null
  polygonPoints?: GeofencePoint[] | null
  isActive: boolean
  createdAt?: string
  updatedAt?: string
}

export interface GuardHistoryPoint {
  id?: string
  latitude: number
  longitude: number
  recordedAt: string
  movementStatus?: string
  speedKph?: number
  accuracyMeters?: number | null
  status?: string
  label?: string
}

export interface GuardMovementTrail {
  points: GuardHistoryPoint[]
  roadSegments: Array<Array<[number, number]>> | null
}

export interface ActiveGuard {
  id: string
  guardId: string
  userId?: string
  guardName?: string
  guardRole?: string
  label?: string
  movementStatus: string
  latitude: number
  longitude: number
  heading?: number
  recordedAt: string
  ageSeconds?: number
  speedKph?: number
  accuracyMeters?: number
  source?: string
  approximate?: boolean
  heartbeatStatus?: string
  scheduleStatus?: string
  scheduleShiftId?: string
  scheduleClientSite?: string
  scheduleStartTime?: string
  scheduleEndTime?: string
  status?: string
}

interface MapDataResponse {
  clientSites?: MapClientSite[]
  trackingPoints?: MapTrackingPoint[]
  geofenceAlerts?: GeofenceAlert[]
}

interface GuardHistoryResponse {
  points?: GuardHistoryPoint[]
  roadSegments?: GuardMovementTrail['roadSegments']
}

interface ActiveGuardsResponse {
  guards?: ActiveGuard[]
}

interface GeofenceZonesResponse {
  zones?: GeofenceZone[]
}

type WsConnectionState = 'disabled' | 'connecting' | 'open' | 'backoff' | 'closed'

const WS_AUTH_CLOSE_CODES = new Set([1008, 4001, 4401, 4403])

export interface ClientSiteInput {
  name: string
  address?: string
  latitude: number
  longitude: number
  isActive?: boolean
}

export interface ClientSiteSetupInput extends ClientSiteInput {
  geofenceRadiusKm: number
}

export interface GuardHeartbeatInput {
  latitude: number
  longitude: number
  heading?: number
  speedKph?: number
  accuracyMeters?: number
  status?: string
}

export interface GeofenceZoneInput {
  zoneType: 'radius' | 'polygon'
  radiusKm?: number
  polygonPoints?: GeofencePoint[]
  isActive?: boolean
}

interface UseOperationalMapDataResult {
  clientSites: MapClientSite[]
  trackingPoints: MapTrackingPoint[]
  geofenceAlerts: GeofenceAlert[]
  geofenceZones: GeofenceZone[]
  wsConnectionState: WsConnectionState
  loading: boolean
  error: string
  hasTrackingAccess: boolean
  refresh: () => Promise<void>
  lastUpdated: string
  createClientSite: (input: ClientSiteInput) => Promise<void>
  createClientSiteWithGeofence: (input: ClientSiteSetupInput) => Promise<void>
  updateClientSite: (siteId: string, input: ClientSiteInput) => Promise<void>
  deleteClientSite: (siteId: string) => Promise<void>
  createGeofenceZone: (siteId: string, input: GeofenceZoneInput) => Promise<void>
  updateGeofenceZone: (zoneId: string, input: GeofenceZoneInput) => Promise<void>
  deleteGeofenceZone: (zoneId: string) => Promise<void>
  sendGuardHeartbeat: (input: GuardHeartbeatInput) => Promise<void>
  fetchGuardHistory: (guardId: string, limit?: number) => Promise<GuardHistoryPoint[]>
  fetchGuardPath: (guardId: string, limit?: number, signal?: AbortSignal) => Promise<GuardMovementTrail>
  fetchActiveGuards: (windowMinutes?: number) => Promise<ActiveGuard[]>
  isElevatedUser: boolean
}

function normalizePolygonPoints(value: unknown): GeofencePoint[] {
  if (!Array.isArray(value)) return []

  return value
    .map((point) => {
      if (!point || typeof point !== 'object') return null
      const candidate = point as Record<string, unknown>
      const latitude = Number(candidate.latitude)
      const longitude = Number(candidate.longitude)
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
      return { latitude, longitude }
    })
    .filter((point): point is GeofencePoint => point !== null)
}

function normalizeGeofenceZone(raw: GeofenceZone): GeofenceZone {
  return {
    ...raw,
    polygonPoints: normalizePolygonPoints(raw.polygonPoints),
  }
}

export function useOperationalMapData(): UseOperationalMapDataResult {
  const WS_RECONNECT_BASE_MS = 1500
  const WS_RECONNECT_MAX_MS = 30000
  const WS_RECONNECT_MAX_ATTEMPTS = 8

  const [clientSites, setClientSites] = useState<MapClientSite[]>([])
  const [trackingPoints, setTrackingPoints] = useState<MapTrackingPoint[]>([])
  const [geofenceAlerts, setGeofenceAlerts] = useState<GeofenceAlert[]>([])
  const [geofenceZones, setGeofenceZones] = useState<GeofenceZone[]>([])
  const [wsConnectionState, setWsConnectionState] = useState<WsConnectionState>('disabled')
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string>('')
  const [lastUpdated, setLastUpdated] = useState<string>('')
  const [isElevatedUser, setIsElevatedUser] = useState<boolean>(false)
  const [hasTrackingAccess, setHasTrackingAccess] = useState<boolean>(false)
  const [hasHeartbeatProducerAccess, setHasHeartbeatProducerAccess] = useState<boolean>(false)
  const wsRef = useRef<WebSocket | null>(null)
  const wsReconnectTimerRef = useRef<number | null>(null)
  const wsReconnectAttemptsRef = useRef<number>(0)
  const [currentToken, setCurrentToken] = useState(() => getAuthToken().trim())
  const pendingMapRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    const updateToken = () => setCurrentToken(getAuthToken().trim())
    window.addEventListener(AUTH_ACCESS_TOKEN_CHANGED_EVENT, updateToken)
    window.addEventListener('storage', updateToken)
    return () => {
      window.removeEventListener(AUTH_ACCESS_TOKEN_CHANGED_EVENT, updateToken)
      window.removeEventListener('storage', updateToken)
    }
  }, [])

  useEffect(() => {
    const storedUser = localStorage.getItem('user')
    if (!storedUser) {
      setIsElevatedUser(false)
      setHasTrackingAccess(false)
      setHasHeartbeatProducerAccess(false)
      return
    }

    try {
      const user = JSON.parse(storedUser)
      const role = normalizeRole(user?.role)
      setIsElevatedUser(canManageTrackingSites(role))
      setHasTrackingAccess(hasTrackingEndpointAccess(role))
      setHasHeartbeatProducerAccess(canProduceTrackingHeartbeat(role))
    } catch {
      setIsElevatedUser(false)
      setHasTrackingAccess(false)
      setHasHeartbeatProducerAccess(false)
    }
  }, [])

  const applySnapshot = useCallback((data: MapDataResponse) => {
    setClientSites(Array.isArray(data.clientSites) ? data.clientSites : [])
    const personPoints = Array.isArray(data.trackingPoints)
      ? data.trackingPoints.filter((point) => {
          const entityType = point.entityType?.trim().toLowerCase()
          return entityType === 'guard' || entityType === 'user'
        })
      : []
    setTrackingPoints(withoutSampleCheckpoints(personPoints))
    setGeofenceAlerts(Array.isArray(data.geofenceAlerts) ? data.geofenceAlerts : [])
    setLastUpdated(new Date().toLocaleTimeString())
  }, [])

  const load = useCallback(async () => {
    pendingMapRequest.current?.abort()
    if (!hasTrackingAccess) {
      setClientSites([])
      setTrackingPoints([])
      setGeofenceAlerts([])
      setGeofenceZones([])
      setError('')
      setLoading(false)
      return
    }

    const token = getAuthToken().trim()
    if (!token) {
      setLoading(false)
      setError('Session expired. Please log in again.')
      return
    }

    const request = new AbortController()
    pendingMapRequest.current = request
    try {
      const headers = getAuthHeaders()
      const mapDataPromise = fetchJsonOrThrow<MapDataResponse>(
        `${API_BASE_URL}/api/tracking/map-data`,
        { headers, signal: request.signal },
        'Failed to load operational map data',
      ).then((data) => {
        if (!request.signal.aborted) {
          applySnapshot(data)
          setLoading(false)
        }
      })
      const geofenceZonesPromise = isElevatedUser
        ? fetchJsonOrThrow<GeofenceZonesResponse>(
            `${API_BASE_URL}/api/tracking/geofences`,
            { headers, signal: request.signal },
            'Failed to load geofence zones',
          )
        : Promise.resolve<GeofenceZonesResponse>({ zones: [] })

      const [mapResult, zoneResult] = await Promise.allSettled([mapDataPromise, geofenceZonesPromise])
      if (request.signal.aborted) return
      if (zoneResult.status === 'fulfilled') {
        const zones = zoneResult.value.zones
        setGeofenceZones(Array.isArray(zones) ? zones.map(normalizeGeofenceZone) : [])
      }
      if (mapResult.status === 'rejected') throw mapResult.reason
      setError(zoneResult.status === 'rejected' ? 'Geofence zones could not refresh. Guard locations are still updating.' : '')
    } catch (err) {
      if (!request.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Failed to load operational map data')
      }
    } finally {
      if (!request.signal.aborted) setLoading(false)
      if (pendingMapRequest.current === request) pendingMapRequest.current = null
    }
  }, [applySnapshot, hasTrackingAccess, isElevatedUser])

  const createClientSite = useCallback(async (input: ClientSiteInput) => {
    if (!isElevatedUser) return

    await fetchJsonOrThrow<any>(
      `${API_BASE_URL}/api/tracking/client-sites`,
      {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(input),
      },
      'Failed to create client site',
    )
    await load()
  }, [isElevatedUser, load])

  const updateClientSite = useCallback(async (siteId: string, input: ClientSiteInput) => {
    if (!isElevatedUser) return

    await fetchJsonOrThrow<any>(
      `${API_BASE_URL}/api/tracking/client-sites/${siteId}`,
      {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(input),
      },
      'Failed to update client site',
    )
    await load()
  }, [isElevatedUser, load])

  const deleteClientSite = useCallback(async (siteId: string) => {
    if (!isElevatedUser) return

    await fetchJsonOrThrow<any>(
      `${API_BASE_URL}/api/tracking/client-sites/${siteId}`,
      {
        method: 'DELETE',
        headers: getAuthHeaders(),
      },
      'Failed to delete client site',
    )
    await load()
  }, [isElevatedUser, load])

  const createClientSiteWithGeofence = useCallback(async (input: ClientSiteSetupInput) => {
    if (!isElevatedUser) return

    await fetchJsonOrThrow<any>(
      `${API_BASE_URL}/api/tracking/client-sites/with-geofence`,
      {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(input),
      },
      'Failed to create client site and check-in area',
    )
    await load()
  }, [isElevatedUser, load])

  const createGeofenceZone = useCallback(async (siteId: string, input: GeofenceZoneInput) => {
    if (!isElevatedUser) return

    await fetchJsonOrThrow<any>(
      `${API_BASE_URL}/api/tracking/client-sites/${siteId}/geofences`,
      {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(input),
      },
      'Failed to create geofence zone',
    )
    await load()
  }, [isElevatedUser, load])

  const updateGeofenceZone = useCallback(async (zoneId: string, input: GeofenceZoneInput) => {
    if (!isElevatedUser) return

    await fetchJsonOrThrow<any>(
      `${API_BASE_URL}/api/tracking/geofences/${zoneId}`,
      {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(input),
      },
      'Failed to update geofence zone',
    )
    await load()
  }, [isElevatedUser, load])

  const deleteGeofenceZone = useCallback(async (zoneId: string) => {
    if (!isElevatedUser) return

    await fetchJsonOrThrow<any>(
      `${API_BASE_URL}/api/tracking/geofences/${zoneId}`,
      {
        method: 'DELETE',
        headers: getAuthHeaders(),
      },
      'Failed to delete geofence zone',
    )
    await load()
  }, [isElevatedUser, load])

  const sendGuardHeartbeat = useCallback(async (input: GuardHeartbeatInput) => {
    if (!hasHeartbeatProducerAccess) return

    await fetchJsonOrThrow<any>(
      `${API_BASE_URL}/api/tracking/heartbeat`,
      {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          entityType: 'guard',
          entityId: '',
          label: 'Guard Session',
          status: input.status || 'active',
          latitude: input.latitude,
          longitude: input.longitude,
          heading: input.heading,
          speedKph: input.speedKph,
          accuracyMeters: input.accuracyMeters,
        }),
      },
      'Failed to send guard heartbeat',
    )
  }, [hasHeartbeatProducerAccess])

  const fetchGuardHistory = useCallback(async (guardId: string, limit = 600) => {
    if (!hasTrackingAccess) return []

    const data = await fetchJsonOrThrow<GuardHistoryResponse>(
      `${API_BASE_URL}/api/tracking/guard-history/${encodeURIComponent(guardId)}?limit=${Math.max(20, Math.min(limit, 1500))}`,
      { headers: getAuthHeaders() },
      'Failed to load guard movement history',
    )

    return Array.isArray(data.points) ? withoutSampleCheckpoints(data.points) : []
  }, [hasTrackingAccess])

  const fetchGuardPath = useCallback(async (guardId: string, limit = 1000, signal?: AbortSignal): Promise<GuardMovementTrail> => {
    if (!hasTrackingAccess) return { points: [], roadSegments: null }

    const url = `${API_BASE_URL}/api/tracking/guard-history/${encodeURIComponent(guardId)}?limit=${Math.max(30, Math.min(limit, 1500))}`
    const options = { headers: getAuthHeaders(), signal }
    const failureMessage = 'Failed to load guard movement history'
    let data: GuardHistoryResponse
    try {
      data = await fetchJsonOrThrow<GuardHistoryResponse>(`${url}&roadMatch=true`, options, failureMessage)
    } catch (error) {
      if (signal?.aborted) throw error
      // Older servers do not accept the roadMatch query parameter.
      data = await fetchJsonOrThrow<GuardHistoryResponse>(url, options, failureMessage)
    }
    return {
      points: Array.isArray(data.points) ? withoutSampleCheckpoints(data.points) : [],
      roadSegments: data.roadSegments ?? null,
    }
  }, [hasTrackingAccess])

  const fetchActiveGuards = useCallback(async (windowMinutes = 15) => {
    if (!hasTrackingAccess) return []

    const data = await fetchJsonOrThrow<ActiveGuardsResponse>(
      `${API_BASE_URL}/api/tracking/active-guards?windowMinutes=${Math.max(3, Math.min(windowMinutes, 120))}`,
      { headers: getAuthHeaders() },
      'Failed to load active guards intelligence',
    )

    return Array.isArray(data.guards) ? data.guards : []
  }, [hasTrackingAccess])

  useEffect(() => {
    void load()

    const refreshVisibleMap = () => {
      if (!document.hidden && navigator.onLine) void load()
    }
    window.addEventListener('online', refreshVisibleMap)
    document.addEventListener('visibilitychange', refreshVisibleMap)
    const fallbackInterval = window.setInterval(() => {
      refreshVisibleMap()
    }, 30000)
    const cleanupRefresh = () => {
      pendingMapRequest.current?.abort()
      window.clearInterval(fallbackInterval)
      window.removeEventListener('online', refreshVisibleMap)
      document.removeEventListener('visibilitychange', refreshVisibleMap)
    }

    const clearReconnectTimer = () => {
      if (wsReconnectTimerRef.current !== null) {
        window.clearTimeout(wsReconnectTimerRef.current)
        wsReconnectTimerRef.current = null
      }
    }

    const closeSocket = () => {
      if (wsRef.current) {
        wsRef.current.onopen = null
        wsRef.current.onmessage = null
        wsRef.current.onerror = null
        wsRef.current.onclose = null
        wsRef.current.close()
        wsRef.current = null
      }
    }

    let disposed = false

    const token = currentToken
    if (!token || !ENABLE_TRACKING_WS || !hasTrackingAccess) {
      setWsConnectionState('disabled')
      return () => {
        disposed = true
        cleanupRefresh()
        clearReconnectTimer()
        closeSocket()
      }
    }

    const wsBase = API_BASE_URL.replace(/^http/, 'ws')
    const wsUrl = `${wsBase}/api/tracking/ws`
    wsReconnectAttemptsRef.current = 0

    const scheduleReconnect = (reason: string) => {
      if (disposed) return

      if (wsReconnectAttemptsRef.current >= WS_RECONNECT_MAX_ATTEMPTS) {
        setWsConnectionState('closed')
        setError('Live map socket unavailable. Using periodic refresh.')
        return
      }

      wsReconnectAttemptsRef.current += 1
      const delay = Math.min(
        WS_RECONNECT_BASE_MS * Math.pow(2, wsReconnectAttemptsRef.current - 1),
        WS_RECONNECT_MAX_MS,
      )

      setWsConnectionState('backoff')
      setError(`${reason} Retrying live map in ${Math.round(delay / 1000)}s.`)

      clearReconnectTimer()
      wsReconnectTimerRef.current = window.setTimeout(() => {
        wsReconnectTimerRef.current = null
        connectWebSocket()
      }, delay)
    }

    const connectWebSocket = () => {
      if (disposed) return
      const socketToken = getAuthToken().trim()
      if (!socketToken) return
      closeSocket()

      let socket: WebSocket

      try {
        setWsConnectionState('connecting')
        socket = new WebSocket(wsUrl, ['sentinel-tracking-v1', `bearer.${socketToken}`])
      } catch {
        scheduleReconnect('Live map socket initialization failed.')
        return
      }

      wsRef.current = socket

      socket.onopen = () => {
        if (disposed) return
        wsReconnectAttemptsRef.current = 0
        setWsConnectionState('open')
        setError('')
      }

      socket.onmessage = (event) => {
        if (disposed) return

        try {
          const payload = JSON.parse(event.data)
          if (payload?.type === 'snapshot' && payload?.data) {
            const data = payload.data as MapDataResponse
            applySnapshot(data)
            setLoading(false)
            setError('')
          }
        } catch {
          // Ignore malformed websocket payloads.
        }
      }

      socket.onerror = () => {
        if (disposed) return
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.close()
        }
      }

      socket.onclose = (event) => {
        if (disposed) return
        wsRef.current = null

        if (WS_AUTH_CLOSE_CODES.has(event.code)) {
          // Socket rejection alone cannot establish whether the HTTP session is expired.
          // The shared refresh path and periodic map requests continue to authenticate.
          void refreshAuthSessionIfNeeded().finally(() => {
            if (!disposed) scheduleReconnect('Live map authentication was interrupted.')
          })
          return
        }

        if (!getAuthToken().trim()) {
          setWsConnectionState('closed')
          setError('Session expired. Please log in again.')
          return
        }

        scheduleReconnect(event.wasClean ? 'Live map socket closed.' : 'Live map socket disconnected.')
      }
    }

    wsReconnectTimerRef.current = window.setTimeout(() => {
      wsReconnectTimerRef.current = null
      connectWebSocket()
    }, 0)

    return () => {
      disposed = true
      cleanupRefresh()
      clearReconnectTimer()
      closeSocket()
      setWsConnectionState('disabled')
    }
  }, [applySnapshot, currentToken, hasTrackingAccess, load])

  return useMemo(
    () => ({
      clientSites,
      trackingPoints,
      geofenceAlerts,
      geofenceZones,
      wsConnectionState,
      loading,
      error,
      hasTrackingAccess,
      refresh: load,
      lastUpdated,
      createClientSite,
      createClientSiteWithGeofence,
      updateClientSite,
      deleteClientSite,
      createGeofenceZone,
      updateGeofenceZone,
      deleteGeofenceZone,
      sendGuardHeartbeat,
      fetchGuardHistory,
      fetchGuardPath,
      fetchActiveGuards,
      isElevatedUser,
    }),
    [
      clientSites,
      trackingPoints,
      geofenceAlerts,
      geofenceZones,
      wsConnectionState,
      loading,
      error,
      hasTrackingAccess,
      load,
      lastUpdated,
      createClientSite,
      createClientSiteWithGeofence,
      updateClientSite,
      deleteClientSite,
      createGeofenceZone,
      updateGeofenceZone,
      deleteGeofenceZone,
      sendGuardHeartbeat,
      fetchGuardHistory,
      fetchGuardPath,
      fetchActiveGuards,
      isElevatedUser,
    ],
  )
}
