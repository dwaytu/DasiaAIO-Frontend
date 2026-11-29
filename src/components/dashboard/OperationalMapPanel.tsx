import { FC, FormEvent, Fragment, useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import { Activity, CalendarClock, Car, ChevronDown, ChevronLeft, ChevronRight, MapPin, Pencil, Shield, Trash2, X } from 'lucide-react'
import { Circle, CircleMarker, MapContainer, Marker, Polygon, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { type ActiveGuard, type ClientSiteInput, type ClientSiteSetupInput, type GeofenceZoneInput, type GuardMovementTrail, type MapTrackingPoint, useOperationalMapData } from '../../hooks/useOperationalMapData'
import { getPersonRecencyMinutes, getTrackingAccuracyMode, getVehicleRecencyMinutes } from '../../utils/trackingPolicy'
import { useTheme } from '../../context/ThemeProvider'
import { useOperationalEvent } from '../../context/OperationalEventContext'
import { getOperationalMapTileUrl } from './mapTileUrls'
import ConfirmationDialog from '../shared/ConfirmationDialog'
import {
  hasCurrentUserTrackingPosition,
  isCurrentUserTrackingPoint,
  type MapPickMode,
} from './operationalMapTruthfulness'

interface OperationalMapPanelProps {
  recentVehicleReports: number
  recentGuardReports: number
}

interface SelectedGuardEventMatch {
  guardId?: string
  userId?: string
  guardName?: string
  latitude: number
  longitude: number
}

type HeartbeatState = 'active' | 'stale' | 'offline'

type ScheduleState = 'scheduled' | 'unscheduled'

type LayerVisibility = {
  guards: boolean
  vehicles: boolean
  clientSites: boolean
  alerts: boolean
}

type TelemetryEntry = {
  point: MapTrackingPoint
  heartbeatState: HeartbeatState
  scheduleState: ScheduleState
  ageSeconds: number
  guardMetadata?: ActiveGuard
}

type AssetInspectorView = 'summary' | 'schedule' | 'activity'

function assetName(entry: TelemetryEntry) {
  return entry.point.label || entry.guardMetadata?.guardName || 'Field unit'
}

const eventTypeBadgeClass: Record<'incident' | 'alert' | 'guard' | 'vehicle', string> = {
  incident: 'border-danger-border bg-danger-bg text-danger-text',
  alert: 'border-warning-border bg-warning-bg text-warning-text',
  guard: 'border-info-border bg-info-bg text-info-text',
  vehicle: 'border-warning-border bg-warning-bg text-warning-text',
}

const eventTypeLabel: Record<'incident' | 'alert' | 'guard' | 'vehicle', string> = {
  incident: 'Incident',
  alert: 'Alert',
  guard: 'Guard',
  vehicle: 'Vehicle',
}

const normalizeEventToken = (value?: string): string => value?.trim().toLowerCase() ?? ''

const TAGUM_CENTER: [number, number] = [7.4478, 125.8078]

const INITIAL_FORM: ClientSiteInput = {
  name: '',
  address: '',
  latitude: TAGUM_CENTER[0],
  longitude: TAGUM_CENTER[1],
  isActive: true,
}

const CHECK_IN_AREA_OPTIONS = [
  { value: 0.1, label: '100 meters' },
  { value: 0.25, label: '250 meters' },
  { value: 0.5, label: '500 meters' },
]

const CLIENT_SITES_PAGE_SIZE = 10

interface MapClickPickerProps {
  enabled: boolean
  onPick: (latitude: number, longitude: number) => void
  onCancel: () => void
}

const MapClickPicker: FC<MapClickPickerProps> = ({ enabled, onPick, onCancel }) => {
  const map = useMapEvents({
    click(event) {
      if (!enabled) return
      onPick(event.latlng.lat, event.latlng.lng)
    },
  })

  useEffect(() => {
    if (!enabled) return
    const container = map.getContainer()
    const handleKey = (event: KeyboardEvent) => {
      if (event.target !== container) return
      if (event.key === 'Escape') {
        event.preventDefault()
        onCancel()
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        const center = map.getCenter()
        onPick(center.lat, center.lng)
      }
    }
    container.addEventListener('keydown', handleKey)
    return () => container.removeEventListener('keydown', handleKey)
  }, [enabled, map, onCancel, onPick])

  return null
}

interface MapViewportSyncProps {
  center: [number, number]
}

const MapViewportSync: FC<MapViewportSyncProps> = ({ center }) => {
  const map = useMap()

  useEffect(() => {
    const [lat, lng] = center
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return

    const currentCenter = map.getCenter()
    const centerChanged = Math.abs(currentCenter.lat - lat) > 0.0001 || Math.abs(currentCenter.lng - lng) > 0.0001
    if (!centerChanged) return

    map.stop()
    map.setView(center, Math.max(map.getZoom(), 13), { animate: false })
  }, [center, map])

  return null
}

interface MapZoomTrackerProps {
  onZoomChange: (zoom: number) => void
}

const MapZoomTracker: FC<MapZoomTrackerProps> = ({ onZoomChange }) => {
  useMapEvents({
    zoomend(event) {
      onZoomChange(event.target.getZoom())
    },
  })

  return null
}

const MapResizeObserver: FC = () => {
  const map = useMap()

  useEffect(() => {
    const mapContainer = map.getContainer()
    const resizeTargets = [mapContainer, mapContainer.parentElement].filter(
      (element): element is HTMLElement => element !== null,
    )
    let frameId: number | null = null

    const invalidateMapSize = () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId)
      frameId = window.requestAnimationFrame(() => {
        map.invalidateSize({ animate: false })
        frameId = null
      })
    }

    invalidateMapSize()
    const observer = typeof ResizeObserver === 'undefined' || resizeTargets.length === 0
      ? null
      : new ResizeObserver(invalidateMapSize)

    resizeTargets.forEach((element) => observer?.observe(element))
    window.addEventListener('resize', invalidateMapSize)
    const settleTimers = [100, 240, 400].map((delay) => window.setTimeout(invalidateMapSize, delay))

    return () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId)
      settleTimers.forEach((timerId) => window.clearTimeout(timerId))
      observer?.disconnect()
      window.removeEventListener('resize', invalidateMapSize)
    }
  }, [map])

  return null
}

interface MapViewCommandControllerProps {
  commandId: number
  commandType: 'fit-all' | 'center-tagum' | 'center-user'
  bounds: [number, number][]
  currentUserPosition: [number, number] | null
}

const MapViewCommandController: FC<MapViewCommandControllerProps> = ({
  commandId,
  commandType,
  bounds,
  currentUserPosition,
}) => {
  const map = useMap()

  useEffect(() => {
    if (commandId === 0) return

    if (commandType === 'center-tagum') {
      map.stop()
      map.setView(TAGUM_CENTER, Math.max(map.getZoom(), 12), { animate: true })
      return
    }

    if (commandType === 'center-user') {
      if (!hasCurrentUserTrackingPosition(currentUserPosition)) {
        return
      }

      map.stop()
      map.setView(currentUserPosition, Math.max(map.getZoom(), 13), { animate: true })
      return
    }

    const safeBounds = bounds.length > 0 ? bounds : [TAGUM_CENTER]
    map.stop()
    map.fitBounds(L.latLngBounds(safeBounds), {
      animate: true,
      maxZoom: 15,
      padding: [36, 36],
    })
  }, [bounds, commandId, commandType, currentUserPosition, map])

  return null
}

const currentUserPin = L.divIcon({
  className: 'current-user-pin',
  html: '<span style="display:block;width:16px;height:16px;border-radius:9999px;background:#dc2626;border:2px solid #ffffff;box-shadow:0 0 0 2px rgba(220,38,38,0.35)"></span>',
  iconSize: [16, 16],
  iconAnchor: [8, 8],
})

const clientSiteDraftPin = L.divIcon({
  className: 'client-site-draft-pin',
  html: '<span style="display:block;width:28px;height:28px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#facc15;border:2px solid #111827;box-shadow:0 1px 5px rgba(0,0,0,0.5)"><span style="display:block;width:9px;height:9px;margin:7px auto 0;border-radius:9999px;background:#111827"></span></span>',
  iconSize: [28, 36],
  iconAnchor: [14, 32],
  popupAnchor: [0, -30],
})

function formatReadingAge(ageSeconds: number): string {
  const minutes = Math.floor(ageSeconds / 60)
  const hours = Math.floor(minutes / 60)
  if (minutes < 1) return 'less than 1m ago'
  return hours > 0 ? `${hours}h ${minutes % 60}m ago` : `${minutes}m ago`
}

function resolvePointAgeSeconds(point: Pick<MapTrackingPoint, 'ageSeconds' | 'recordedAt'>): number {
  if (typeof point.ageSeconds === 'number' && Number.isFinite(point.ageSeconds)) {
    return Math.max(0, Math.round(point.ageSeconds))
  }

  const recordedAtMs = new Date(point.recordedAt).getTime()
  if (Number.isNaN(recordedAtMs)) return 0
  return Math.max(0, Math.floor((Date.now() - recordedAtMs) / 1000))
}

function normalizeHeartbeatState(
  point: Pick<MapTrackingPoint, 'heartbeatStatus' | 'entityType' | 'recordedAt' | 'ageSeconds'>,
  personRecencyMinutes: number,
  vehicleRecencyMinutes: number,
): HeartbeatState {
  const status = point.heartbeatStatus?.trim().toLowerCase()
  if (status === 'active') return 'active'
  if (status === 'stale') return 'stale'
  if (status === 'offline') return 'offline'

  const ageMinutes = resolvePointAgeSeconds(point) / 60
  const recency = point.entityType === 'vehicle' ? vehicleRecencyMinutes : personRecencyMinutes

  if (ageMinutes <= recency) return 'active'
  if (point.entityType === 'vehicle') return 'offline'
  if (ageMinutes <= Math.max(recency * 2, personRecencyMinutes * 2)) return 'stale'
  return 'offline'
}

function normalizeScheduleState(rawStatus?: string): ScheduleState {
  const status = rawStatus?.trim().toLowerCase()
  if (!status || status === 'unscheduled') return 'unscheduled'
  return 'scheduled'
}

function movementTone(entityType: string, heartbeatState: HeartbeatState) {
  if (entityType === 'vehicle') {
    return { color: '#2563eb', fillColor: '#2563eb', ring: 'status-light-info' }
  }

  if (heartbeatState === 'active') {
    return { color: '#16a34a', fillColor: '#16a34a', ring: 'status-light-success' }
  }

  if (heartbeatState === 'stale') {
    return { color: '#f59e0b', fillColor: '#f59e0b', ring: 'status-light-warning' }
  }

  return { color: '#dc2626', fillColor: '#dc2626', ring: 'status-light-danger' }
}

const OperationalMapPanel: FC<OperationalMapPanelProps> = ({ recentVehicleReports, recentGuardReports }) => {
  const { theme } = useTheme()
  const { selectedEvent, clearSelection } = useOperationalEvent()
  const {
    clientSites,
    trackingPoints,
    geofenceAlerts,
    geofenceZones,
    loading,
    error,
    lastUpdated,
    createClientSiteWithGeofence,
    updateClientSite,
    deleteClientSite,
    createGeofenceZone,
    updateGeofenceZone,
    fetchGuardPath,
    fetchActiveGuards,
    isElevatedUser,
    hasTrackingAccess,
    refresh,
  } = useOperationalMapData()

  const [siteForm, setSiteForm] = useState<ClientSiteInput>(INITIAL_FORM)
  const [editingSiteId, setEditingSiteId] = useState<string>('')
  const [siteCheckInRadiusKm, setSiteCheckInRadiusKm] = useState<number>(0.25)
  const [locationSelected, setLocationSelected] = useState<boolean>(false)
  const [mapPickMode, setMapPickMode] = useState<MapPickMode>('idle')
  const [mapZoom, setMapZoom] = useState<number>(12)
  const [focusCenter, setFocusCenter] = useState<[number, number] | null>(null)
  const [selectedGuardId, setSelectedGuardId] = useState<string>('')
  const [loadedTrail, setLoadedTrail] = useState<(GuardMovementTrail & { guardId: string }) | null>(null)
  const [trailErrorGuardId, setTrailErrorGuardId] = useState('')
  const selectedTrail = loadedTrail?.guardId === selectedGuardId ? loadedTrail : null
  const selectedGuardPath = selectedTrail?.points ?? []
  const [activeGuardsIntel, setActiveGuardsIntel] = useState<ActiveGuard[]>([])
  const [playbackEnabled, setPlaybackEnabled] = useState<boolean>(false)
  const [playbackIndex, setPlaybackIndex] = useState<number | null>(null)
  const [followSelectedGuard, setFollowSelectedGuard] = useState<boolean>(true)
  const [layerVisibility, setLayerVisibility] = useState<LayerVisibility>({
    guards: true,
    vehicles: true,
    clientSites: true,
    alerts: true,
  })
  const [mapViewCommand, setMapViewCommand] = useState<{ id: number; type: 'fit-all' | 'center-tagum' | 'center-user' }>({
    id: 0,
    type: 'fit-all',
  })
  const [saving, setSaving] = useState<boolean>(false)
  const [formError, setFormError] = useState<string>('')
  const [siteActionMessage, setSiteActionMessage] = useState<string>('')
  const [deletingSiteId, setDeletingSiteId] = useState<string>('')
  const [sitePendingDeletionId, setSitePendingDeletionId] = useState<string>('')
  const [clientSitesPage, setClientSitesPage] = useState<number>(1)
  const [dismissedDegradedError, setDismissedDegradedError] = useState<string>('')
  const [selectedTelemetry, setSelectedTelemetry] = useState<TelemetryEntry | null>(null)
  const [assetInspectorView, setAssetInspectorView] = useState<AssetInspectorView>('summary')

  const selectedEventPanelRef = useRef<HTMLElement | null>(null)
  const assetInspectorRef = useRef<HTMLElement | null>(null)
  const siteManagerRef = useRef<HTMLDetailsElement | null>(null)
  const siteSettingsSummaryRef = useRef<HTMLElement | null>(null)
  const siteNameInputRef = useRef<HTMLInputElement | null>(null)
  const mapRegionRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const mapLocationButtonRef = useRef<HTMLButtonElement | null>(null)
  const assetInspectionOriginRef = useRef<HTMLElement | null>(null)
  const trackingMode = getTrackingAccuracyMode()
  const personRecencyMinutes = getPersonRecencyMinutes(trackingMode)
  const vehicleRecencyMinutes = getVehicleRecencyMinutes(trackingMode)

  const currentUserId = useMemo(() => {
    try {
      const raw = localStorage.getItem('user')
      if (!raw) return ''
      const parsed = JSON.parse(raw)
      return typeof parsed?.id === 'string' ? parsed.id.trim() : ''
    } catch {
      return ''
    }
  }, [])

  const checkInAreaOptions = useMemo(() => {
    if (CHECK_IN_AREA_OPTIONS.some((option) => option.value === siteCheckInRadiusKm)) {
      return CHECK_IN_AREA_OPTIONS
    }

    if (siteCheckInRadiusKm > 0) {
      return [
        { value: siteCheckInRadiusKm, label: `Current: ${Math.round(siteCheckInRadiusKm * 1000)} meters` },
        ...CHECK_IN_AREA_OPTIONS,
      ]
    }

    return CHECK_IN_AREA_OPTIONS
  }, [siteCheckInRadiusKm])

  const clientSitesPageCount = Math.max(1, Math.ceil(clientSites.length / CLIENT_SITES_PAGE_SIZE))

  useEffect(() => {
    setClientSitesPage((currentPage) => Math.min(currentPage, clientSitesPageCount))
  }, [clientSitesPageCount])

  const visibleClientSites = useMemo(() => {
    const startIndex = (clientSitesPage - 1) * CLIENT_SITES_PAGE_SIZE
    return clientSites.slice(startIndex, startIndex + CLIENT_SITES_PAGE_SIZE)
  }, [clientSites, clientSitesPage])

  const guardMetadataById = useMemo(() => {
    const metadata = new Map<string, ActiveGuard>()

    for (const guard of activeGuardsIntel) {
      const guardId = guard.guardId?.trim().toLowerCase()
      const userId = guard.userId?.trim().toLowerCase()
      if (guardId) metadata.set(guardId, guard)
      if (userId) metadata.set(userId, guard)
    }

    return metadata
  }, [activeGuardsIntel])

  const pointTelemetry = useMemo<TelemetryEntry[]>(() => {
    return trackingPoints.map((point) => {
      const guardMetadata =
        guardMetadataById.get(point.entityId.trim().toLowerCase()) ||
        (point.userId ? guardMetadataById.get(point.userId.trim().toLowerCase()) : undefined)

      const heartbeatState = normalizeHeartbeatState(point, personRecencyMinutes, vehicleRecencyMinutes)
      const scheduleState = point.entityType === 'vehicle'
        ? 'scheduled'
        : normalizeScheduleState(point.scheduleStatus || guardMetadata?.scheduleStatus)

      return {
        point,
        heartbeatState,
        scheduleState,
        ageSeconds: resolvePointAgeSeconds(point),
        guardMetadata,
      }
    })
  }, [guardMetadataById, personRecencyMinutes, trackingPoints, vehicleRecencyMinutes])

  const guardTelemetry = useMemo(
    () => pointTelemetry.filter((entry) => entry.point.entityType !== 'vehicle'),
    [pointTelemetry],
  )

  const vehicleTelemetry = useMemo(
    () => pointTelemetry.filter((entry) => entry.point.entityType === 'vehicle'),
    [pointTelemetry],
  )

  const visibleTelemetry = useMemo(
    () => pointTelemetry.filter((entry) => {
      if (entry.point.entityType === 'vehicle') {
        return layerVisibility.vehicles
      }
      return layerVisibility.guards
    }),
    [layerVisibility.guards, layerVisibility.vehicles, pointTelemetry],
  )

  const currentUserEntry = useMemo(() => {
    if (!currentUserId) return null

    return (
      pointTelemetry
        .filter((entry) => isCurrentUserTrackingPoint(currentUserId, entry.point.entityId, entry.point.userId))
        .sort((left, right) => {
          return new Date(right.point.recordedAt).getTime() - new Date(left.point.recordedAt).getTime()
        })[0] || null
    )
  }, [pointTelemetry, currentUserId])

  const showClientSiteDraftMarker = isElevatedUser && locationSelected

  const currentUserPosition = useMemo<[number, number] | null>(() => {
    if (!currentUserEntry) return null
    return [currentUserEntry.point.latitude, currentUserEntry.point.longitude]
  }, [currentUserEntry])

  const canCenterOnCurrentUser = hasCurrentUserTrackingPosition(currentUserPosition)

  const geofenceZonesBySite = useMemo(() => {
    const grouped = new Map<string, typeof geofenceZones>()
    for (const zone of geofenceZones) {
      const existing = grouped.get(zone.siteId) ?? []
      existing.push(zone)
      grouped.set(zone.siteId, existing)
    }
    return grouped
  }, [geofenceZones])

  const mapCenter = useMemo<[number, number]>(() => {
    if (focusCenter) return focusCenter
    if (!currentUserEntry) return TAGUM_CENTER
    return [currentUserEntry.point.latitude, currentUserEntry.point.longitude]
  }, [focusCenter, currentUserEntry])

  useEffect(() => {
    const focusIncident = (event: Event) => {
      const detail = (event as CustomEvent<{ latitude?: number; longitude?: number }>).detail
      if (typeof detail?.latitude === 'number' && typeof detail?.longitude === 'number') {
        setFocusCenter([detail.latitude, detail.longitude])
      }
    }

    try {
      const pendingFocus = sessionStorage.getItem('sentinel:pending-map-focus')
      if (pendingFocus) {
        const detail = JSON.parse(pendingFocus) as { latitude?: number; longitude?: number }
        if (typeof detail.latitude === 'number' && typeof detail.longitude === 'number') {
          setFocusCenter([detail.latitude, detail.longitude])
        }
        sessionStorage.removeItem('sentinel:pending-map-focus')
      }
    } catch {
      try {
        sessionStorage.removeItem('sentinel:pending-map-focus')
      } catch {
        // Storage can be unavailable in privacy-restricted runtimes.
      }
    }

    window.addEventListener('sentinel:focus-map', focusIncident)
    return () => window.removeEventListener('sentinel:focus-map', focusIncident)
  }, [])

  const alertMarkers = useMemo(() => {
    const siteById = new Map(clientSites.map((site) => [site.id, site]))

    return geofenceAlerts
      .map((alert) => {
        const site = siteById.get(alert.siteId)
        if (!site) return null

        return {
          alert,
          latitude: site.latitude,
          longitude: site.longitude,
        }
      })
      .filter(
        (marker): marker is { alert: (typeof geofenceAlerts)[number]; latitude: number; longitude: number } => marker != null,
      )
  }, [clientSites, geofenceAlerts])

  const mapBounds = useMemo(() => {
    const positions: [number, number][] = []

    if (layerVisibility.clientSites) {
      for (const site of clientSites) {
        positions.push([site.latitude, site.longitude])
      }
    }

    for (const entry of visibleTelemetry) {
      positions.push([entry.point.latitude, entry.point.longitude])
    }

    if (layerVisibility.alerts) {
      for (const marker of alertMarkers) {
        positions.push([marker.latitude, marker.longitude])
      }
    }

    if (currentUserEntry) {
      positions.push([currentUserEntry.point.latitude, currentUserEntry.point.longitude])
    }

    return positions.length > 0 ? positions : [TAGUM_CENTER]
  }, [alertMarkers, clientSites, currentUserEntry, layerVisibility.alerts, layerVisibility.clientSites, visibleTelemetry])

  const selectedGuardEventMatch = useMemo<SelectedGuardEventMatch | null>(() => {
    if (!selectedEvent || selectedEvent.type !== 'guard') {
      return null
    }

    const selectedIdToken = normalizeEventToken(selectedEvent.id)
    const selectedTitleToken = normalizeEventToken(selectedEvent.title)

    const identityMatch = activeGuardsIntel.find((guard) => {
      const guardIdToken = normalizeEventToken(guard.guardId)
      const userIdToken = normalizeEventToken(guard.userId)

      if (!selectedIdToken) return false
      return guardIdToken === selectedIdToken || userIdToken === selectedIdToken
    })

    if (identityMatch) {
      return {
        guardId: identityMatch.guardId,
        userId: identityMatch.userId,
        guardName: identityMatch.guardName,
        latitude: identityMatch.latitude,
        longitude: identityMatch.longitude,
      }
    }

    const titleMatch = activeGuardsIntel.find((guard) => {
      const guardNameToken = normalizeEventToken(guard.guardName)
      return Boolean(guardNameToken) && selectedTitleToken.includes(guardNameToken)
    })

    if (titleMatch) {
      return {
        guardId: titleMatch.guardId,
        userId: titleMatch.userId,
        guardName: titleMatch.guardName,
        latitude: titleMatch.latitude,
        longitude: titleMatch.longitude,
      }
    }

    const trackingMatch = pointTelemetry.map((entry) => entry.point).find((point) => {
      if (point.entityType === 'vehicle') return false

      const entityIdToken = normalizeEventToken(point.entityId)
      const userIdToken = normalizeEventToken(point.userId)

      if (!selectedIdToken) return false
      return entityIdToken === selectedIdToken || userIdToken === selectedIdToken
    })

    if (!trackingMatch) {
      return null
    }

    return {
      guardId: trackingMatch.entityId,
      userId: trackingMatch.userId,
      guardName: trackingMatch.label,
      latitude: trackingMatch.latitude,
      longitude: trackingMatch.longitude,
    }
  }, [activeGuardsIntel, pointTelemetry, selectedEvent])

  const selectedGuardMarkerTokens = useMemo(() => {
    if (!selectedEvent || selectedEvent.type !== 'guard' || !selectedGuardEventMatch) {
      return [] as string[]
    }

    return [selectedEvent.id, selectedGuardEventMatch.guardId, selectedGuardEventMatch.userId]
      .map((value) => normalizeEventToken(value))
      .filter((value) => value.length > 0)
  }, [selectedEvent, selectedGuardEventMatch])

  const isSelectedGuardTrackingPoint = (point: Pick<MapTrackingPoint, 'entityType' | 'entityId' | 'userId' | 'latitude' | 'longitude'>) => {
    if (selectedEvent?.type !== 'guard' || point.entityType === 'vehicle') {
      return false
    }

    const entityIdToken = normalizeEventToken(point.entityId)
    const userIdToken = normalizeEventToken(point.userId)
    if (selectedGuardMarkerTokens.includes(entityIdToken) || selectedGuardMarkerTokens.includes(userIdToken)) {
      return true
    }

    if (!selectedGuardEventMatch) {
      return false
    }

    const latClose = Math.abs(point.latitude - selectedGuardEventMatch.latitude) < 0.0002
    const lngClose = Math.abs(point.longitude - selectedGuardEventMatch.longitude) < 0.0002
    return latClose && lngClose
  }

  useEffect(() => {
    if (!selectedEvent) return

    selectedEventPanelRef.current?.focus()

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      clearSelection()
    }

    window.addEventListener('keydown', handleEscape)
    return () => {
      window.removeEventListener('keydown', handleEscape)
    }
  }, [clearSelection, selectedEvent])

  useEffect(() => {
    if (!selectedTelemetry) {
      setAssetInspectorView('summary')
      return
    }

    setAssetInspectorView('summary')
    requestAnimationFrame(() => assetInspectorRef.current?.focus())

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setSelectedTelemetry(null)
    }

    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [selectedTelemetry])

  useEffect(() => {
    if (!followSelectedGuard || selectedEvent?.type !== 'guard' || !selectedGuardEventMatch) {
      return
    }

    setFocusCenter((previous) => {
      const next: [number, number] = [selectedGuardEventMatch.latitude, selectedGuardEventMatch.longitude]
      if (
        previous &&
        Math.abs(previous[0] - next[0]) < 0.0001 &&
        Math.abs(previous[1] - next[1]) < 0.0001
      ) {
        return previous
      }

      return next
    })

    if (selectedGuardEventMatch.guardId) {
      setSelectedGuardId((previous) => {
        return previous === selectedGuardEventMatch.guardId ? previous : selectedGuardEventMatch.guardId || previous
      })
    }
  }, [followSelectedGuard, selectedEvent?.type, selectedGuardEventMatch])

  useEffect(() => {
    let disposed = false

    const loadActiveGuards = async () => {
      try {
        const guards = await fetchActiveGuards(20)
        if (disposed) return
        setActiveGuardsIntel(guards)
      } catch {
        if (!disposed) {
          setActiveGuardsIntel([])
        }
      }
    }

    void loadActiveGuards()
    const intervalId = window.setInterval(() => {
      void loadActiveGuards()
    }, 30000)

    return () => {
      disposed = true
      window.clearInterval(intervalId)
    }
  }, [fetchActiveGuards])

  useEffect(() => {
    setPlaybackEnabled(false)
    setPlaybackIndex(null)
    setTrailErrorGuardId('')
  }, [selectedGuardId])

  const selectedGuardReadingAt = trackingPoints.find((point) =>
    point.entityType === 'guard' && point.entityId === selectedGuardId,
  )?.recordedAt

  useEffect(() => {
    if (!selectedGuardId) {
      setLoadedTrail(null)
      return
    }

    const controller = new AbortController()
    const loadSelectedGuardPath = async () => {
      try {
        const trail = await fetchGuardPath(selectedGuardId, 1200, controller.signal)
        if (controller.signal.aborted) return

        const points = trail.points.filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
        setLoadedTrail({ ...trail, guardId: selectedGuardId, points })
        setTrailErrorGuardId('')
      } catch {
        if (!controller.signal.aborted) {
          setLoadedTrail(null)
          setTrailErrorGuardId(selectedGuardId)
        }
      }
    }

    void loadSelectedGuardPath()

    return () => {
      controller.abort()
    }
  }, [fetchGuardPath, selectedGuardId, selectedGuardReadingAt])

  useEffect(() => {
    if (!playbackEnabled || selectedGuardPath.length < 2) return

    const intervalId = window.setInterval(() => {
      setPlaybackIndex((previous) => {
        if (previous === null || previous >= selectedGuardPath.length - 1) {
          return 0
        }
        return previous + 1
      })
    }, 1200)

    return () => {
      window.clearInterval(intervalId)
    }
  }, [playbackEnabled, selectedGuardPath.length])

  useEffect(() => {
    if (!error) {
      setDismissedDegradedError('')
    }
  }, [error])

  const clusteredTelemetry = useMemo(() => {
    if (mapZoom >= 11) return []

    const gridSize = mapZoom <= 8 ? 0.16 : 0.08
    const buckets = new Map<string, { latitude: number; longitude: number; entries: TelemetryEntry[] }>()

    for (const entry of visibleTelemetry) {
      const point = entry.point
      const latBucket = Math.round(point.latitude / gridSize)
      const lngBucket = Math.round(point.longitude / gridSize)
      const key = `${latBucket}:${lngBucket}`

      const existing = buckets.get(key)
      if (!existing) {
        buckets.set(key, {
          latitude: point.latitude,
          longitude: point.longitude,
          entries: [entry],
        })
        continue
      }

      existing.entries.push(entry)
      existing.latitude = (existing.latitude * (existing.entries.length - 1) + point.latitude) / existing.entries.length
      existing.longitude = (existing.longitude * (existing.entries.length - 1) + point.longitude) / existing.entries.length
    }

    return Array.from(buckets.values())
  }, [mapZoom, visibleTelemetry])

  const lastTrailIndex = Math.max(0, selectedGuardPath.length - 1)
  const visibleTrailIndex = Math.min(playbackIndex ?? lastTrailIndex, lastTrailIndex)
  const playbackPoint = selectedGuardPath[visibleTrailIndex]
  const roadSegments = selectedTrail?.roadSegments ?? []
  const hasRoadMatch = roadSegments.length > 0

  const geofenceFeed = useMemo(() => geofenceAlerts.slice(0, 6), [geofenceAlerts])
  const showNoTrackingAccessOverlay = !loading && !hasTrackingAccess
  const showNoPersonnelOverlay = !loading && hasTrackingAccess && !error && visibleTelemetry.length === 0
  const showDegradedBanner = Boolean(error) && hasTrackingAccess && dismissedDegradedError !== error
  const shouldPromptClientSiteSetup = showNoPersonnelOverlay && clientSites.length === 0

  const staleGuardCount = useMemo(
    () => guardTelemetry.filter((entry) => entry.heartbeatState === 'stale').length,
    [guardTelemetry],
  )

  const offlineGuardCount = useMemo(
    () => guardTelemetry.filter((entry) => entry.heartbeatState === 'offline').length,
    [guardTelemetry],
  )

  const unscheduledGuardCount = useMemo(
    () => guardTelemetry.filter((entry) => entry.scheduleState === 'unscheduled').length,
    [guardTelemetry],
  )

  const scheduledGuardCount = useMemo(
    () => guardTelemetry.filter((entry) => entry.scheduleState === 'scheduled').length,
    [guardTelemetry],
  )

  const activeClientSites = useMemo(
    () => clientSites.filter((site) => site.isActive),
    [clientSites],
  )

  const reportingSitesCount = useMemo(() => {
    const activeSiteNames = new Set(activeClientSites.map((site) => site.name.trim().toLocaleLowerCase()))
    const reportingSiteNames = new Set(
      guardTelemetry
        .filter((entry) => entry.heartbeatState === 'active' && entry.scheduleState === 'scheduled')
        .map((entry) => entry.point.scheduleClientSite || entry.guardMetadata?.scheduleClientSite || '')
        .map((siteName) => siteName.trim().toLocaleLowerCase())
        .filter((siteName) => activeSiteNames.has(siteName)),
    )
    return reportingSiteNames.size
  }, [activeClientSites, guardTelemetry])

  const activeGuardCount = useMemo(
    () => guardTelemetry.filter((entry) => entry.heartbeatState === 'active').length,
    [guardTelemetry],
  )

  const coverageStatus = loading
    ? 'Updating coverage'
    : (!hasTrackingAccess || Boolean(error) ? 'Coverage unavailable' : 'Live coverage')

  const issueMapCommand = (type: 'fit-all' | 'center-tagum' | 'center-user') => {
    setMapViewCommand((previous) => ({
      id: previous.id + 1,
      type,
    }))
  }

  const openSiteSettings = () => {
    const settings = siteManagerRef.current
    if (!settings) return
    settings.open = true
    settings.scrollIntoView({ block: 'start' })
    siteSettingsSummaryRef.current?.focus({ preventScroll: true })
  }

  const beginMapPick = () => {
    setMapPickMode(editingSiteId ? 'edit' : 'add')
    mapRegionRef.current?.scrollIntoView({ block: 'center' })
    mapRef.current?.getContainer().focus({ preventScroll: true })
  }

  const returnToSiteForm = () => {
    if (siteManagerRef.current) siteManagerRef.current.open = true
    requestAnimationFrame(() => mapLocationButtonRef.current?.focus())
  }

  const cancelMapPick = () => {
    setMapPickMode('idle')
    returnToSiteForm()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError('')
    setSiteActionMessage('')

    if (!siteForm.name.trim()) {
      setFormError('Site name is required.')
      siteNameInputRef.current?.focus()
      return
    }

    if (!Number.isFinite(siteForm.latitude) || !Number.isFinite(siteForm.longitude)) {
      setFormError('Choose the site location on the map before saving.')
      siteManagerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }

    if (!editingSiteId && !locationSelected) {
      setFormError('Choose the site location on the map before saving.')
      siteManagerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }

    const checkInArea: GeofenceZoneInput = {
      zoneType: 'radius',
      radiusKm: siteCheckInRadiusKm,
      isActive: true,
    }

    try {
      setSaving(true)
      if (editingSiteId) {
        await updateClientSite(editingSiteId, siteForm)
        const existingRadiusZone = geofenceZones.find(
          (zone) => zone.siteId === editingSiteId && zone.zoneType === 'radius',
        )
        if (existingRadiusZone) {
          await updateGeofenceZone(existingRadiusZone.id, checkInArea)
        } else {
          await createGeofenceZone(editingSiteId, checkInArea)
        }
      } else {
        const setupInput: ClientSiteSetupInput = {
          ...siteForm,
          geofenceRadiusKm: siteCheckInRadiusKm,
        }
        await createClientSiteWithGeofence(setupInput)
      }
      setSiteForm(INITIAL_FORM)
      setEditingSiteId('')
      setLocationSelected(false)
      setSiteCheckInRadiusKm(0.25)
      setMapPickMode('idle')
      setSiteActionMessage(editingSiteId ? 'Client site updated.' : 'Client site and check-in area added.')
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save site')
    } finally {
      setSaving(false)
    }
  }

  const handleEdit = (siteId: string) => {
    const site = clientSites.find((entry) => entry.id === siteId)
    if (!site) return

    setSiteForm({
      name: site.name,
      address: site.address || '',
      latitude: site.latitude,
      longitude: site.longitude,
      isActive: site.isActive,
    })
    const radiusZone = geofenceZones.find(
      (zone) => zone.siteId === site.id && zone.zoneType === 'radius',
    )
    setSiteCheckInRadiusKm(radiusZone?.radiusKm ?? 0.25)
    setLocationSelected(true)
    setEditingSiteId(site.id)
    setFormError('')
    setSiteActionMessage('')
    if (siteManagerRef.current) siteManagerRef.current.open = true
    requestAnimationFrame(() => {
      siteManagerRef.current?.scrollIntoView({ block: 'start' })
      siteNameInputRef.current?.focus()
    })
  }

  const handleDelete = async (siteId: string) => {
    setFormError('')
    setSiteActionMessage('')
    setDeletingSiteId(siteId)
    try {
      await deleteClientSite(siteId)
      setSiteActionMessage('Client site deleted.')
      if (editingSiteId === siteId) {
        setEditingSiteId('')
        setSiteForm(INITIAL_FORM)
        setLocationSelected(false)
        setSiteCheckInRadiusKm(0.25)
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to delete site')
    } finally {
      setDeletingSiteId('')
    }
  }

  const handleMapPick = (latitude: number, longitude: number) => {
    setSiteForm((prev) => ({
      ...prev,
      latitude: Number(latitude.toFixed(6)),
      longitude: Number(longitude.toFixed(6)),
    }))
    setLocationSelected(true)
    setMapPickMode('idle')
    setFormError('')
    returnToSiteForm()
  }

  const focusGuard = (guardId: string, latitude: number, longitude: number) => {
    setSelectedGuardId(guardId)
    setFocusCenter([latitude, longitude])
    setFollowSelectedGuard(true)
  }

  const openAssetInspector = (entry: TelemetryEntry) => {
    if (mapPickMode !== 'idle') return
    const activeElement = document.activeElement
    assetInspectionOriginRef.current = activeElement instanceof HTMLElement ? activeElement : null
    setSelectedTelemetry(entry)
    setFocusCenter([entry.point.latitude, entry.point.longitude])
  }

  const closeAssetInspector = () => {
    setSelectedTelemetry(null)
    const origin = assetInspectionOriginRef.current
    if (origin && origin !== document.body && origin.isConnected) {
      origin.focus()
    } else {
      mapRef.current?.getContainer().focus()
    }
  }

  const inspectAssetActivity = () => {
    if (!selectedTelemetry) return

    setAssetInspectorView('activity')
    setFocusCenter([selectedTelemetry.point.latitude, selectedTelemetry.point.longitude])
    if (selectedTelemetry.point.entityType !== 'vehicle') {
      setSelectedGuardId(selectedTelemetry.point.entityId)
      setFollowSelectedGuard(true)
    }
  }

  const selectedAssetName = selectedTelemetry
    ? assetName(selectedTelemetry)
    : ''
  const selectedAssetSite = selectedTelemetry
    ? selectedTelemetry.point.scheduleClientSite || selectedTelemetry.guardMetadata?.scheduleClientSite
    : undefined
  const selectedAssetScheduleStatus = selectedTelemetry
    ? selectedTelemetry.point.scheduleStatus || selectedTelemetry.guardMetadata?.scheduleStatus
    : undefined
  const selectedAssetScheduleStart = selectedTelemetry
    ? selectedTelemetry.point.scheduleStartTime || selectedTelemetry.guardMetadata?.scheduleStartTime
    : undefined
  const selectedAssetScheduleEnd = selectedTelemetry
    ? selectedTelemetry.point.scheduleEndTime || selectedTelemetry.guardMetadata?.scheduleEndTime
    : undefined

  return (
    <section className="command-panel soc-panel-pad" aria-label="Operational map">
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2 border-b border-border-subtle pb-2">
        <div>
          <h3 className="soc-section-title">Operational Map</h3>
          <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-text-secondary">
            <span>{coverageStatus}</span>
            <span className="tabular-nums">{lastUpdated ? `Updated ${lastUpdated}` : 'Waiting for first sync'}</span>
          </p>
        </div>
        <div className="grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:flex-wrap" role="group" aria-label="Map controls">
          <button
            type="button"
            onClick={() => issueMapCommand('fit-all')}
            className="soc-btn-secondary min-h-11 px-2 sm:px-3"
          >
            Fit all
          </button>
          <button
            type="button"
            onClick={() => issueMapCommand('center-tagum')}
            className="soc-btn-neutral min-h-11 px-2 sm:px-3"
          >
            Center Tagum
          </button>
          <button
            type="button"
            onClick={() => issueMapCommand('center-user')}
            disabled={!canCenterOnCurrentUser}
            aria-label={canCenterOnCurrentUser ? 'Center map on your live location' : 'Center Me unavailable because no current self-location is available'}
            title={canCenterOnCurrentUser ? 'Center map on your live location' : 'Center Me unavailable until a current tracking point exists for your account'}
            className="soc-btn-neutral min-h-11 px-2 sm:px-3"
          >
            Center Me
          </button>
          {isElevatedUser ? (
            <button
              type="button"
              onClick={openSiteSettings}
              className="soc-btn-neutral min-h-11 px-2 sm:px-3"
            >
              Site settings
            </button>
          ) : null}
        </div>
      </div>

      {selectedGuardId || selectedEvent?.type === 'guard' ? (
        <div className="mb-3 flex justify-end">
        <button
          type="button"
          onClick={() => setFollowSelectedGuard((previous) => !previous)}
          aria-pressed={followSelectedGuard}
          className={`min-h-11 rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-wide focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${followSelectedGuard ? 'border-info-border bg-info-bg text-info-text' : 'border-border-subtle bg-surface-elevated text-text-secondary'}`}
        >
          Follow Selected Guard: {followSelectedGuard ? 'On' : 'Off'}
        </button>
        </div>
      ) : null}

      {showDegradedBanner && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2 rounded border border-warning-border bg-warning-bg p-3">
          <div role="status" className="min-w-0 text-sm text-warning-text">
            <p className="font-semibold">Map refresh needs attention</p>
            <p>{error.startsWith('Geofence zones could not refresh') ? error : lastUpdated
              ? 'A refresh failed. Check the timestamp on each position before acting.'
              : 'Map data is unavailable. Retry the connection.'}</p>
          </div>
          <div className="flex flex-wrap gap-1">
            <button type="button" onClick={() => { void refresh() }} className="soc-btn soc-btn-neutral min-h-11 px-3 text-xs">Retry map refresh</button>
            <button type="button" onClick={() => setDismissedDegradedError(error)} className="soc-btn soc-btn-neutral min-h-11 px-3 text-xs" aria-label="Dismiss live tracking degraded state notice">Dismiss</button>
          </div>
        </div>
      )}

      <div
        className="mb-2 grid grid-cols-2 gap-1.5 min-[440px]:flex min-[440px]:flex-wrap"
        role="group"
        aria-label="Map layer visibility"
      >
        {([
          ['guards', `Guards (${guardTelemetry.length})`, 'bg-success'],
          ['vehicles', `Vehicles (${vehicleTelemetry.length})`, 'bg-info'],
          ['clientSites', `Sites (${clientSites.length})`, 'bg-warning'],
          ['alerts', `Alerts (${alertMarkers.length})`, 'bg-danger'],
        ] as const).map(([layer, label, dot]) => (
          <button
            key={layer}
            type="button"
            aria-pressed={layerVisibility[layer]}
            aria-label={`${label} layer ${layerVisibility[layer] ? 'visible' : 'hidden'}`}
            onClick={() => setLayerVisibility((current) => ({ ...current, [layer]: !current[layer] }))}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border-subtle px-3 py-1 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${layerVisibility[layer] ? 'bg-surface/90 text-text-primary shadow-sm' : 'bg-surface-elevated text-text-secondary'}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${layerVisibility[layer] ? dot : 'bg-text-tertiary'}`} aria-hidden="true" />
            {label}
            <span className="sr-only">{layerVisibility[layer] ? 'On' : 'Off'}</span>
          </button>
        ))}
      </div>

      {mapPickMode !== 'idle' && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded border border-info-border bg-info-bg px-3 py-2">
          <p role="status" className="text-xs text-info-text">Select a point on the map, or pan with the arrow keys and press Enter to use the center.</p>
          <button type="button" className="soc-btn soc-btn-secondary min-h-11 px-3 text-xs" onClick={() => {
            const center = mapRef.current?.getCenter()
            if (center) handleMapPick(center.lat, center.lng)
          }}>Use map center</button>
          <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3 text-xs" onClick={cancelMapPick}>Cancel location selection</button>
        </div>
      )}
      <div ref={mapRegionRef} className="relative isolate h-80 overflow-hidden rounded border border-border-elevated bg-surface md:h-96" role="region" aria-label="Live operations map with guard, vehicle, and client site markers">
        <MapContainer
          ref={mapRef}
          center={mapCenter}
          zoom={12}
          className="h-full w-full"
          scrollWheelZoom={false}
          bounds={mapBounds}
        >
          <MapViewportSync center={mapCenter} />
          <MapViewCommandController
            commandId={mapViewCommand.id}
            commandType={mapViewCommand.type}
            bounds={mapBounds}
            currentUserPosition={currentUserPosition}
          />
          <MapZoomTracker onZoomChange={setMapZoom} />
          <MapResizeObserver />
          <MapClickPicker enabled={isElevatedUser && mapPickMode !== 'idle'} onPick={handleMapPick} onCancel={cancelMapPick} />

          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url={getOperationalMapTileUrl(theme)}
          />

          {layerVisibility.clientSites
            ? clientSites.map((site) => (
                <Fragment key={`site-group-${site.id}`}>
                  {(geofenceZonesBySite.get(site.id) ?? [])
                    .filter((zone) => zone.isActive)
                    .map((zone) => {
                      if (zone.zoneType === 'polygon' && Array.isArray(zone.polygonPoints) && zone.polygonPoints.length >= 3) {
                        const points = zone.polygonPoints.map((point) => [point.latitude, point.longitude] as [number, number])
                        return (
                          <Polygon
                            key={`zone-polygon-${zone.id}`}
                            positions={points}
                            pathOptions={{ color: '#f97316', fillColor: '#f97316', fillOpacity: 0.08, weight: 1 }}
                          />
                        )
                      }

                      const radiusKm = Number(zone.radiusKm ?? 1)
                      const radiusMeters = Number.isFinite(radiusKm) && radiusKm > 0 ? radiusKm * 1000 : 1000
                      return (
                        <Circle
                          key={`zone-radius-${zone.id}`}
                          center={[site.latitude, site.longitude]}
                          radius={radiusMeters}
                          pathOptions={{ color: '#facc15', fillColor: '#facc15', fillOpacity: 0.1, weight: 1 }}
                        />
                      )
                    })}
                  <CircleMarker
                    key={`site-${site.id}`}
                    center={[site.latitude, site.longitude]}
                    radius={10}
                    pathOptions={{ color: '#facc15', fillColor: '#facc15', fillOpacity: 0.75 }}
                  >
                    <Popup>
                      <strong>Client Site</strong>
                      <div>{site.name}</div>
                      {site.address ? <div>{site.address}</div> : null}
                      <div>Active zones: {(geofenceZonesBySite.get(site.id) ?? []).filter((zone) => zone.isActive).length}</div>
                    </Popup>
                  </CircleMarker>
                </Fragment>
              ))
            : null}

          {layerVisibility.alerts
            ? alertMarkers.map((marker) => (
                <CircleMarker
                  key={`alert-${marker.alert.id}`}
                  center={[marker.latitude, marker.longitude]}
                  radius={7}
                  pathOptions={{
                    color: marker.alert.eventType === 'enter' ? '#16a34a' : '#dc2626',
                    fillColor: marker.alert.eventType === 'enter' ? '#16a34a' : '#dc2626',
                    fillOpacity: 0.4,
                    weight: 2,
                  }}
                >
                  <Popup>
                    <strong>{marker.alert.eventType === 'enter' ? 'Geofence Enter' : 'Geofence Exit'}</strong>
                    <div>{marker.alert.guardName || marker.alert.guardId}</div>
                    <div>{marker.alert.siteName}</div>
                    <div>{new Date(marker.alert.createdAt).toLocaleString()}</div>
                  </Popup>
                </CircleMarker>
              ))
            : null}

          {hasRoadMatch ? (
            <Polyline
              positions={roadSegments}
              smoothFactor={0.5}
              pathOptions={{ color: 'var(--color-success-text)', weight: 4, opacity: 0.9, className: 'guard-road-trail' }}
            />
          ) : null}

          {!hasRoadMatch && selectedGuardPath.slice(-80).map((point) => (
            <CircleMarker
              key={point.id ?? point.recordedAt}
              center={[point.latitude, point.longitude]}
              radius={3}
              pathOptions={{ color: 'var(--color-success-text)', fillOpacity: 0.7, weight: 1 }}
            >
              <Popup>
                <strong>Recorded location</strong>
                <div>{new Date(point.recordedAt).toLocaleString()}</div>
                {point.accuracyMeters != null ? <div>Accuracy {Math.round(point.accuracyMeters)} m</div> : null}
              </Popup>
            </CircleMarker>
          ))}

          {selectedEvent?.type === 'guard' && selectedGuardEventMatch ? (
            <CircleMarker
              center={[selectedGuardEventMatch.latitude, selectedGuardEventMatch.longitude]}
              radius={12}
              pathOptions={{ color: 'var(--color-info)', fillColor: 'var(--color-info)', fillOpacity: 0.15, weight: 2 }}
            >
              <Popup>
                <strong>Selected Guard</strong>
                <div>{selectedGuardEventMatch.guardName || selectedGuardEventMatch.guardId?.slice(0, 8) || 'N/A'}</div>
                <div>Focused from operational event stream.</div>
              </Popup>
            </CircleMarker>
          ) : null}

          {playbackPoint ? (
            <CircleMarker
              center={[playbackPoint.latitude, playbackPoint.longitude]}
              radius={8}
              pathOptions={{ color: '#22c55e', fillColor: '#22c55e', fillOpacity: 0.35, weight: 2 }}
            >
              <Popup>
                <strong>Recorded location</strong>
                <div>{new Date(playbackPoint.recordedAt).toLocaleString()}</div>
                {playbackPoint.accuracyMeters != null ? <div>Accuracy {Math.round(playbackPoint.accuracyMeters)} m</div> : null}
              </Popup>
            </CircleMarker>
          ) : null}

          {mapZoom < 11
            ? clusteredTelemetry.map((cluster, index) => (
                <CircleMarker
                  key={`cluster-${index}`}
                  center={[cluster.latitude, cluster.longitude]}
                  radius={Math.min(24, 8 + cluster.entries.length)}
                  pathOptions={{ color: '#7c3aed', fillColor: '#7c3aed', fillOpacity: 0.3 }}
                >
                  <Popup>
                    <strong>{cluster.entries.length} units in this area</strong>
                    <div>Zoom in for individual guard status, schedule state, and heartbeat age.</div>
                  </Popup>
                </CircleMarker>
              ))
            : visibleTelemetry.map((entry) => {
                const point = entry.point
              const isCurrentUser = isCurrentUserTrackingPoint(currentUserId, point.entityId, point.userId)
                const isSelectedGuardPoint = isSelectedGuardTrackingPoint(point)
                const tone = movementTone(point.entityType, entry.heartbeatState)
                const markerColor = isSelectedGuardPoint ? 'var(--color-info)' : tone.color
                const sourceLabel = point.source || (point.entityType === 'vehicle' ? 'vehicle-telemetry' : 'unknown')
                const scheduleLabel = point.entityType === 'vehicle'
                  ? 'scheduled'
                  : (point.scheduleStatus || entry.guardMetadata?.scheduleStatus || entry.scheduleState)

                if (isCurrentUser) {
                  return (
                    <Fragment key={`track-user-group-${point.id}`}>
                      {point.accuracyMeters != null ? (
                        <Circle
                          center={[point.latitude, point.longitude]}
                          radius={Math.min(Math.max(point.accuracyMeters, 20), 2500)}
                          pathOptions={{ color: markerColor, fillColor: markerColor, fillOpacity: 0.04, opacity: 0.3, weight: 1 }}
                        />
                      ) : null}
                      <Marker
                        position={[point.latitude, point.longitude]}
                        icon={currentUserPin}
                        eventHandlers={{ click: () => openAssetInspector(entry) }}
                      >
                        <Popup>
                          <strong>Your Location</strong>
                          <div>{point.label || 'Entity'}</div>
                          <div>Heartbeat: {entry.heartbeatState}</div>
                          <div>Schedule: {scheduleLabel}</div>
                          <div>Source: {sourceLabel}</div>
                          {point.accuracyMeters != null ? <div>Accuracy: {Math.round(point.accuracyMeters)} m</div> : null}
                          <div>Updated: {formatReadingAge(entry.ageSeconds)}</div>
                          <div>{new Date(point.recordedAt).toLocaleString()}</div>
                        </Popup>
                      </Marker>
                    </Fragment>
                  )
                }

                return (
                  <Fragment key={`track-${point.id}`}>
                    {point.accuracyMeters != null ? (
                      <Circle
                        center={[point.latitude, point.longitude]}
                        radius={Math.min(Math.max(point.accuracyMeters, 20), 2500)}
                        pathOptions={{ color: markerColor, fillColor: markerColor, fillOpacity: 0.05, opacity: 0.35, weight: 1 }}
                      />
                    ) : null}
                    <CircleMarker
                      center={[point.latitude, point.longitude]}
                      radius={isSelectedGuardPoint ? 8 : 6}
                      pathOptions={{
                        color: markerColor,
                        fillColor: markerColor,
                        fillOpacity: isSelectedGuardPoint ? 0.95 : 0.8,
                        weight: isSelectedGuardPoint ? 3 : 1,
                        dashArray: point.entityType !== 'vehicle' && entry.scheduleState === 'unscheduled' ? '4 3' : undefined,
                      }}
                      eventHandlers={{ click: () => openAssetInspector(entry) }}
                    >
                      <Popup>
                        <strong>{point.entityType === 'vehicle' ? 'Armored Vehicle' : 'Guard'}</strong>
                        <div>{point.label || entry.guardMetadata?.guardName || 'Entity'}</div>
                        {isSelectedGuardPoint ? <div>Linked to selected operational event</div> : null}
                        {point.status ? <div>Status: {point.status}</div> : null}
                        {point.movementStatus ? <div>Movement: {point.movementStatus}</div> : null}
                        <div>Heartbeat: {entry.heartbeatState}</div>
                        <div>Schedule: {scheduleLabel}</div>
                        <div>Source: {sourceLabel}{point.approximate ? ' (approximate)' : ''}</div>
                        {point.speedKph != null ? <div>Speed: {point.speedKph.toFixed(1)} km/h</div> : null}
                        {point.accuracyMeters != null ? <div>Accuracy: {Math.round(point.accuracyMeters)} m</div> : null}
                        <div>Updated: {formatReadingAge(entry.ageSeconds)}</div>
                        <div>{new Date(point.recordedAt).toLocaleString()}</div>
                      </Popup>
                    </CircleMarker>
                  </Fragment>
                )
              })}

          {showClientSiteDraftMarker ? (
            <Marker
              position={[siteForm.latitude, siteForm.longitude]}
              icon={clientSiteDraftPin}
            >
              <Popup>
                <strong>Selected site location</strong>
                <div>Review this pin before adding the client site.</div>
              </Popup>
            </Marker>
          ) : null}
        </MapContainer>

        <details className="absolute bottom-3 left-3 z-[410] max-w-[calc(100%-1.5rem)] rounded-lg border border-border-subtle bg-surface/95 px-3 py-2 shadow-sm backdrop-blur-md sm:hidden">
          <summary className="cursor-pointer list-none text-xs font-semibold text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
            Coverage: {coverageStatus}
          </summary>
          <div className="mt-2 space-y-1 border-t border-border-subtle pt-2 text-xs text-text-secondary" aria-label="Territorial coverage">
            <p>Sites with Reporting Guards: {reportingSitesCount} / {activeClientSites.length} active sites</p>
            <p>Guards: {activeGuardCount} active · {staleGuardCount} stale · {offlineGuardCount} offline</p>
            <p className="text-text-tertiary">Reporting is based on active, scheduled guard heartbeats and named site assignments.</p>
          </div>
        </details>

        <div className="absolute bottom-3 left-3 z-[410] hidden max-w-xs rounded-lg border border-border-subtle bg-surface/95 p-3 shadow-sm backdrop-blur-md sm:block" aria-label="Territorial coverage">
          <p className="text-xs font-bold uppercase tracking-wider text-text-tertiary">Territorial Coverage</p>
          <p className="mt-1 text-sm font-semibold text-text-primary">{coverageStatus}</p>
          <p className="mt-2 text-xs text-text-secondary">Sites with Reporting Guards: <span className="font-semibold text-text-primary">{reportingSitesCount} / {activeClientSites.length}</span> active sites</p>
          <p className="mt-1 text-xs text-text-secondary">Guards: <span className="font-semibold text-text-primary">{activeGuardCount}</span> active · {staleGuardCount} stale · {offlineGuardCount} offline</p>
          <p className="mt-2 text-[11px] leading-4 text-text-tertiary">Reporting is based on active, scheduled guard heartbeats and named site assignments.</p>
        </div>

        {loading ? (
          <div className="pointer-events-none absolute inset-0 z-[360] grid place-items-center bg-surface/70 backdrop-blur-[1px]">
            <div className="rounded-md border border-border-subtle bg-surface-elevated px-4 py-3 text-center shadow-sm">
              <p className="text-sm font-semibold text-text-primary">Loading live map data</p>
              <p className="mt-1 text-xs text-text-secondary">Synchronizing guard, vehicle, and client site positions.</p>
            </div>
          </div>
        ) : null}

        {showNoTrackingAccessOverlay ? (
          <div className="pointer-events-none absolute inset-0 z-[330] flex items-center justify-center p-4">
            <div className="max-w-md rounded border border-border bg-surface-elevated px-4 py-3 text-center shadow-sm">
              <p className="text-sm font-semibold text-text-primary">Live tracking unavailable for this account</p>
              <p className="mt-1 text-xs text-text-secondary">This account cannot view live positions.</p>
            </div>
          </div>
        ) : null}

        {showNoPersonnelOverlay ? (
          <div className="pointer-events-none absolute inset-0 z-[320] flex items-center justify-center p-4">
            <div className="max-w-md rounded border border-border bg-surface-elevated px-4 py-3 text-center shadow-sm">
              <p className="text-sm font-semibold text-text-primary">No tracked field units yet</p>
              <p className="mt-1 text-xs text-text-secondary">Tracked guards appear here as soon as heartbeat updates arrive, even when unscheduled.</p>
              <p className="mt-1 text-xs text-text-secondary">
                {shouldPromptClientSiteSetup
                  ? 'No client sites are configured yet. Open Site settings to add one if your role permits it.'
                  : 'Client sites are configured and waiting for incoming guard location updates.'}
              </p>
            </div>
          </div>
        ) : null}

        {selectedEvent ? (
          <aside
            ref={selectedEventPanelRef}
            tabIndex={0}
            aria-label="Selected operational event details"
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return
              event.preventDefault()
              clearSelection()
            }}
            className="soc-modal-surface absolute right-3 top-3 z-[500] w-full max-w-[280px] rounded border border-border bg-surface-elevated p-3 outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <div className="flex items-start justify-between gap-2">
              <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.16em] ${eventTypeBadgeClass[selectedEvent.type]}`}>
                {eventTypeLabel[selectedEvent.type]}
              </span>
              <button
                type="button"
                onClick={clearSelection}
                className="min-h-11 rounded-md border border-border-subtle px-2 py-1 text-xs font-semibold uppercase tracking-wide text-text-secondary"
                aria-label="Dismiss selected event details"
              >
                X
              </button>
            </div>

            <p className="mt-2 text-sm font-semibold text-text-primary">{selectedEvent.title}</p>
            <p className="mt-1 text-[11px] uppercase tracking-wider text-text-tertiary">
              Ref: <span className="font-semibold normal-case tracking-normal text-text-secondary">{selectedEvent.id?.slice(0, 8)?.toUpperCase() || '-'}</span>
            </p>

            {selectedEvent.type === 'guard' ? (
              <p className="mt-2 text-xs text-text-secondary">
                {selectedGuardEventMatch
                  ? `Matched telemetry. ${followSelectedGuard ? 'Follow mode is active.' : 'Follow mode is disabled.'}`
                  : 'Guard event selected, but no active telemetry match is currently available.'}
              </p>
            ) : null}
          </aside>
        ) : null}

        {selectedTelemetry ? (
          <aside
            ref={assetInspectorRef}
            tabIndex={-1}
            aria-labelledby="asset-inspector-title"
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return
              event.preventDefault()
              closeAssetInspector()
            }}
            className="absolute inset-y-0 right-0 z-[500] flex w-[min(22rem,calc(100%-1rem))] flex-col overflow-y-auto border-l border-border-subtle bg-surface/95 p-4 shadow-xl outline-none backdrop-blur-md focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
          >
            <div className="flex items-start justify-between gap-3 border-b border-border-subtle pb-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border-subtle bg-surface-elevated text-text-primary" aria-hidden="true">
                  {selectedTelemetry.point.entityType === 'vehicle' ? <Car size={20} /> : <Shield size={20} />}
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-tertiary">
                    {selectedTelemetry.point.entityType === 'vehicle' ? 'Vehicle' : 'Guard'}
                  </p>
                  <h4 id="asset-inspector-title" className="break-words text-sm font-bold text-text-primary">
                    {selectedTelemetry.point.entityType === 'vehicle' ? 'Vehicle' : 'Guard'}: {selectedAssetName}
                  </h4>
                  <p className={`mt-1 text-xs font-semibold ${selectedTelemetry.heartbeatState === 'active' ? 'text-success-text' : selectedTelemetry.heartbeatState === 'stale' ? 'text-warning-text' : 'text-danger-text'}`}>
                    {selectedTelemetry.heartbeatState === 'active' ? 'Live' : selectedTelemetry.heartbeatState === 'stale' ? 'Stale' : 'Offline'} • {formatReadingAge(selectedTelemetry.ageSeconds)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeAssetInspector}
                className="grid min-h-11 min-w-11 place-items-center rounded-md border border-border-subtle text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                aria-label="Close asset inspection"
              >
                <X size={17} aria-hidden="true" />
              </button>
            </div>

            <dl className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 text-xs">
              <dt className="text-text-tertiary">Current post</dt>
              <dd className="max-w-44 text-right font-semibold text-text-primary">{selectedAssetSite || 'Not assigned'}</dd>
              <dt className="text-text-tertiary">GPS accuracy</dt>
              <dd className="font-semibold text-text-primary">{selectedTelemetry.point.accuracyMeters != null ? `±${Math.round(selectedTelemetry.point.accuracyMeters)} m` : 'Unavailable'}</dd>
              <dt className="text-text-tertiary">Movement</dt>
              <dd className="font-semibold capitalize text-text-primary">{selectedTelemetry.point.movementStatus || 'Unavailable'}</dd>
              <dt className="text-text-tertiary">Last report</dt>
              <dd className="text-right font-semibold text-text-primary">{new Date(selectedTelemetry.point.recordedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</dd>
            </dl>

            {assetInspectorView === 'schedule' ? (
              <section className="mt-4 rounded-md border border-border-subtle bg-surface-elevated p-3" aria-label="Asset schedule details">
                <div className="flex items-center gap-2 text-text-primary">
                  <CalendarClock size={16} aria-hidden="true" />
                  <h5 className="text-xs font-bold uppercase tracking-wide">Schedule</h5>
                </div>
                <p className="mt-2 text-xs text-text-secondary">Status: <span className="font-semibold capitalize text-text-primary">{selectedAssetScheduleStatus || selectedTelemetry.scheduleState}</span></p>
                <p className="mt-1 text-xs text-text-secondary">Shift: <span className="font-semibold text-text-primary">{selectedAssetScheduleStart && selectedAssetScheduleEnd ? `${selectedAssetScheduleStart} – ${selectedAssetScheduleEnd}` : 'No shift window reported'}</span></p>
              </section>
            ) : null}

            {assetInspectorView === 'activity' ? (
              <section className="mt-4 rounded-md border border-border-subtle bg-surface-elevated p-3" aria-label="Asset activity details">
                <div className="flex items-center gap-2 text-text-primary">
                  <Activity size={16} aria-hidden="true" />
                  <h5 className="text-xs font-bold uppercase tracking-wide">Recent Activity</h5>
                </div>
                <p className="mt-2 text-xs text-text-secondary">Source: <span className="font-semibold text-text-primary">{selectedTelemetry.point.source || 'Not reported'}</span></p>
                <p className="mt-1 text-xs text-text-secondary">Speed: <span className="font-semibold text-text-primary">{selectedTelemetry.point.speedKph != null ? `${selectedTelemetry.point.speedKph.toFixed(1)} km/h` : 'Not reported'}</span></p>
                <p className="mt-1 text-xs text-text-secondary">The map is centered on this asset.{selectedTelemetry.point.entityType !== 'vehicle' ? ' Its available movement trail is loading below.' : ''}</p>
              </section>
            ) : null}

            <div className="mt-auto grid grid-cols-1 gap-2 pt-4 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setAssetInspectorView((current) => current === 'schedule' ? 'summary' : 'schedule')}
                aria-pressed={assetInspectorView === 'schedule'}
                className="soc-btn soc-btn-secondary min-h-11 px-3 text-xs"
              >
                <CalendarClock size={15} aria-hidden="true" />
                View Schedule
              </button>
              <button
                type="button"
                onClick={inspectAssetActivity}
                aria-pressed={assetInspectorView === 'activity'}
                className="soc-btn soc-btn-secondary min-h-11 px-3 text-xs"
              >
                <Activity size={15} aria-hidden="true" />
                Inspect Activity
              </button>
            </div>
          </aside>
        ) : null}
      </div>

      {visibleTelemetry.length > 0 && (
        <details className="mt-3 rounded border border-border-subtle bg-surface-elevated px-3">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-text-primary">Inspect tracked assets</summary>
          <ul className="grid max-h-64 gap-1 overflow-y-auto pb-3 sm:grid-cols-2 lg:grid-cols-3">
            {visibleTelemetry.map((entry) => (
              <li key={entry.point.id}>
                <button type="button" onClick={() => openAssetInspector(entry)} className="soc-btn soc-btn-neutral min-h-11 w-full justify-start px-3 text-left text-xs">
                  <span className="wrap-anywhere">{assetName(entry)} · {entry.heartbeatState === 'active' ? 'Live' : entry.heartbeatState === 'stale' ? 'Stale' : 'Offline'}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-md border border-info-border bg-info-bg px-3 py-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-text-tertiary">Vehicles Reporting</p>
          <p className="text-xl font-black text-text-primary">{recentVehicleReports}</p>
          <p className="text-[11px] text-text-tertiary">Reports within the current tracking window</p>
        </div>
        <div className="rounded-md border border-success-border bg-success-bg px-3 py-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-text-tertiary">Guards Reporting</p>
          <p className="text-xl font-black text-text-primary">{recentGuardReports}</p>
          <p className="text-[11px] text-text-tertiary">Reports within the current tracking window</p>
        </div>
        <div className="rounded-md border border-warning-border bg-warning-bg px-3 py-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-text-tertiary">Tracked Units</p>
          <p className="text-xl font-black text-text-primary">{pointTelemetry.length}</p>
          <p className="text-[11px] text-text-tertiary">Latest guard and vehicle reports</p>
        </div>
        <div className="rounded-md border border-info-border bg-info-bg px-3 py-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-text-tertiary">Scheduled Guard Tracking</p>
          <p className="text-xl font-black text-text-primary">{scheduledGuardCount}</p>
          <p className="text-[11px] text-text-tertiary">Tracked guards with a schedule</p>
        </div>
        <div className="rounded-md border border-warning-border bg-warning-bg px-3 py-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-text-tertiary">Unscheduled Guard Tracking</p>
          <p className="text-xl font-black text-text-primary">{unscheduledGuardCount}</p>
          <p className="text-[11px] text-text-tertiary">Tracked guards without a schedule</p>
        </div>
        <div className="rounded-md border border-danger-border bg-danger-bg px-3 py-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-text-tertiary">Stale / Offline Guards</p>
          <p className="text-xl font-black text-text-primary">{staleGuardCount}/{offlineGuardCount}</p>
          <p className="text-[11px] text-text-tertiary">Stale / offline guard reports</p>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-[1.2fr_1fr]">
        <section className="rounded-md border border-border-subtle bg-surface-elevated p-3" aria-label="Guard movement controls">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-text-primary">Guard Movement Intelligence</h4>
            <span className="text-[11px] text-text-tertiary">{activeGuardsIntel.length} tracked in last 20 minutes</span>
          </div>

          <div className="mb-2 flex flex-wrap gap-2">
            {activeGuardsIntel.slice(0, 8).map((guard) => {
              const scheduleState = normalizeScheduleState(guard.scheduleStatus)
              const heartbeatState = (guard.heartbeatStatus || 'offline').toLowerCase()

              return (
                <button
                  key={guard.guardId}
                  type="button"
                  onClick={() => focusGuard(guard.guardId, guard.latitude, guard.longitude)}
                  className={`min-h-11 rounded-md border px-2.5 py-1.5 text-xs font-semibold uppercase tracking-wide ${selectedGuardId === guard.guardId ? 'border-success-border bg-success-bg text-success-text' : 'border-border-subtle bg-background text-text-secondary'}`}
                >
                  {guard.guardName || guard.guardId.slice(0, 8)} ({heartbeatState}/{scheduleState})
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (!playbackEnabled && visibleTrailIndex >= lastTrailIndex) setPlaybackIndex(0)
                setPlaybackEnabled(!playbackEnabled)
              }}
              disabled={selectedGuardPath.length < 2}
              className="min-h-11 rounded-md border border-border-subtle bg-background px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-text-secondary disabled:opacity-50"
            >
              {playbackEnabled ? 'Stop Playback' : 'Start Playback'}
            </button>
            <label className="flex items-center gap-2 text-xs text-text-secondary" htmlFor="trail-frame-index">
              Trail Frame
              <input
                id="trail-frame-index"
                type="range"
                min={0}
                max={lastTrailIndex}
                value={visibleTrailIndex}
                onChange={(event) => {
                  setPlaybackEnabled(false)
                  setPlaybackIndex(Number(event.target.value))
                }}
                className="w-44"
              />
            </label>
            <span className="text-xs text-text-tertiary">
              {selectedGuardPath.length > 0
                ? `${selectedGuardPath.length} recorded points`
                : selectedGuardId
                  ? trailErrorGuardId === selectedGuardId
                    ? 'Movement trail could not be loaded'
                    : selectedTrail ? 'No recorded locations' : 'Loading movement trail…'
                  : 'Select a guard to load movement trail'}
            </span>
          </div>
          {selectedGuardPath.length > 0 ? (
            <p className="text-xs text-text-secondary" role="status">
              {hasRoadMatch
                ? 'Green line shows an estimated path along roads. Use Trail Frame to inspect recorded locations.'
                : selectedTrail?.roadSegments === null
                  ? 'Road matching is unavailable. Showing recorded locations.'
                  : 'No reliable road match. Showing recorded locations.'}
            </p>
          ) : null}
        </section>

        <section className="rounded-md border border-border-subtle bg-surface-elevated p-3" aria-label="Geofence transition feed">
          <h4 className="text-xs font-bold uppercase tracking-[0.14em] text-text-primary">Geofence Alerts</h4>
          <ul className="mt-2 space-y-1 text-[11px] text-text-secondary">
            {geofenceFeed.length === 0 ? (
              <li className="text-text-tertiary">No recent enter or exit alerts.</li>
            ) : (
              geofenceFeed.map((alert) => (
                <li key={alert.id} className="rounded-md border border-border-subtle bg-background px-2 py-1">
                  <div className="font-semibold text-text-primary">{alert.guardName || alert.guardId} {alert.eventType === 'enter' ? 'entered' : 'exited'} {alert.siteName}</div>
                  <div className="text-text-tertiary">{new Date(alert.createdAt).toLocaleString()}</div>
                </li>
              ))
            )}
          </ul>
        </section>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-border-subtle bg-surface-elevated px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-text-secondary">
        <span className="inline-flex items-center gap-1"><span className="status-light status-light-success" aria-hidden="true" /> Guards</span>
        <span className="inline-flex items-center gap-1"><span className="status-light status-light-info" aria-hidden="true" /> Vehicles</span>
        <span className="inline-flex items-center gap-1"><span className="status-light status-light-warning" aria-hidden="true" /> Client sites / check-in areas</span>
        <span className="inline-flex items-center gap-1"><span className="status-light status-light-danger" aria-hidden="true" /> Alerts / your location</span>
        <span className="w-full text-text-tertiary normal-case tracking-normal">Guard colors: green active, yellow stale, red offline. Purple markers group nearby units.</span>
      </div>

      {isElevatedUser ? (
        <details ref={siteManagerRef} className="group/site mt-4 scroll-mt-4 rounded border border-border-subtle bg-surface-elevated px-3">
          <summary ref={siteSettingsSummaryRef} className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-focus">
            Site settings
            <ChevronDown size={17} className="group-open/site:rotate-180" aria-hidden="true" />
          </summary>
          <div className="border-t border-border-subtle pb-3 pt-2">
          <p className="mt-1 text-xs text-text-tertiary">Add a site and its automatic guard check-in area in one step.</p>

          <form onSubmit={handleSubmit} className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="client-site-name" className="mb-1 block text-xs font-semibold text-text-secondary">
                Site name <span className="text-danger-text" aria-hidden="true">*</span>
              </label>
              <input
                id="client-site-name"
                name="clientSiteName"
                type="text"
                required
                ref={siteNameInputRef}
                value={siteForm.name}
                onChange={(e) => setSiteForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="Example: Main Branch"
                className="soc-field h-11 min-h-11 w-full"
              />
            </div>
            <div>
              <label htmlFor="client-site-address" className="mb-1 block text-xs font-semibold text-text-secondary">
                Address or landmark
              </label>
              <input
                id="client-site-address"
                name="clientSiteAddress"
                type="text"
                value={siteForm.address || ''}
                onChange={(e) => setSiteForm((prev) => ({ ...prev, address: e.target.value }))}
                placeholder="Example: J.P. Laurel Avenue"
                className="soc-field h-11 min-h-11 w-full"
              />
            </div>

            <div className="md:col-span-2 rounded-md border border-border-subtle bg-background p-3">
              <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                ref={mapLocationButtonRef}
                onClick={beginMapPick}
                className="soc-btn soc-btn-secondary min-h-11 px-3 text-xs"
              >
                <MapPin size={15} aria-hidden="true" />
                {editingSiteId ? 'Change map location' : 'Choose location on map'}
              </button>
              <span className={`text-xs font-semibold ${locationSelected ? 'text-success-text' : 'text-text-secondary'}`}>
                {locationSelected ? 'Location selected' : 'Required before saving'}
              </span>
              </div>
              <p className="mt-2 text-xs text-text-tertiary">
                {mapPickMode !== 'idle' ? 'Click the exact site location on the map.' : 'Use the map to place the site pin. Coordinates are stored automatically.'}
              </p>
            </div>

            <div className="md:col-span-2">
              <label htmlFor="client-site-check-in-area" className="mb-1 block text-xs font-semibold text-text-secondary">
                Guard check-in area
              </label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <select
                  id="client-site-check-in-area"
                  value={siteCheckInRadiusKm}
                  onChange={(event) => setSiteCheckInRadiusKm(Number(event.target.value))}
                  className="soc-field h-11 min-h-11 w-full flex-1"
                >
                  {checkInAreaOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="soc-btn soc-btn-primary min-h-11 px-3 text-xs"
                  >
                    {saving ? 'Saving...' : editingSiteId ? 'Save changes' : 'Add site'}
                  </button>
                  {editingSiteId ? (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSiteId('')
                        setMapPickMode('idle')
                        setSiteForm(INITIAL_FORM)
                        setLocationSelected(false)
                        setSiteCheckInRadiusKm(0.25)
                        setFormError('')
                      }}
                      className="min-h-11 rounded-md border border-border-subtle px-3 py-2 text-xs font-semibold uppercase tracking-wide text-text-secondary"
                    >
                      Cancel
                    </button>
                  ) : null}
                </div>
              </div>
              <p className="mt-1 text-xs text-text-tertiary">A guard inside this area can be checked in automatically.</p>
            </div>
          </form>

          {formError ? <p className="mt-2 text-xs text-danger-text" role="alert">{formError}</p> : null}
          {siteActionMessage ? <p className="mt-2 text-xs text-success-text" role="status">{siteActionMessage}</p> : null}

          <div className="mt-3">
            <table role="table" aria-label="Client site register" className="block w-full text-xs xl:table">
              <thead role="rowgroup" className="sr-only xl:not-sr-only">
                <tr className="border-b border-border-subtle text-text-tertiary">
                  <th className="px-2 py-2 text-left">Site</th>
                  <th className="px-2 py-2 text-left">Address</th>
                  <th className="px-2 py-2 text-left">Check-in area</th>
                  <th className="px-2 py-2 text-left">Status</th>
                  <th className="px-2 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody role="rowgroup" className="block space-y-2 xl:table-row-group">
                {visibleClientSites.map((site) => (
                  <tr key={site.id} role="row" className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-md border border-border bg-surface p-3 text-text-primary xl:table-row xl:rounded-none xl:border-0 xl:border-b xl:border-border-subtle">
                    <td role="cell" className="col-span-2 wrap-anywhere font-semibold xl:px-2 xl:py-2" title={site.address || site.name}>{site.name}</td>
                    <td role="cell" className="col-span-2 wrap-anywhere text-text-secondary xl:px-2 xl:py-2">{site.address || 'Map location saved'}</td>
                    <td role="cell" className="xl:px-2 xl:py-2">
                      <span aria-hidden="true" className="block text-text-secondary xl:hidden">Check-in area</span>
                      {(() => {
                        const zone = geofenceZones.find((entry) => entry.siteId === site.id && entry.zoneType === 'radius' && entry.isActive)
                        return zone?.radiusKm ? `${Math.round(zone.radiusKm * 1000)} m` : 'Not configured'
                      })()}
                    </td>
                    <td role="cell" className="xl:px-2 xl:py-2">
                      <span className={site.isActive ? 'text-success-text' : 'text-text-tertiary'}>
                        {site.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td role="cell" className="col-span-2 border-t border-border-subtle pt-2 xl:border-0 xl:px-2 xl:py-2 xl:text-right">
                      <div className="flex flex-wrap gap-2 xl:justify-end">
                      <button
                        type="button"
                        onClick={() => handleEdit(site.id)}
                        aria-label={`Edit client site ${site.name}`}
                        className="soc-btn-secondary min-h-11 px-3 text-xs"
                      >
                        <Pencil size={14} aria-hidden="true" />
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={deletingSiteId === site.id}
                        onClick={() => setSitePendingDeletionId(site.id)}
                        aria-label={`Delete client site ${site.name}`}
                        className="soc-btn-danger min-h-11 px-3 text-xs disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        {deletingSiteId === site.id ? 'Deleting...' : 'Delete'}
                      </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {clientSites.length > CLIENT_SITES_PAGE_SIZE ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-3">
              <p className="text-xs text-text-tertiary">
                Showing {((clientSitesPage - 1) * CLIENT_SITES_PAGE_SIZE) + 1}-{Math.min(clientSitesPage * CLIENT_SITES_PAGE_SIZE, clientSites.length)} of {clientSites.length} client sites
              </p>
              <div className="flex items-center gap-2" aria-label="Client site pages">
                <button
                  type="button"
                  onClick={() => setClientSitesPage((currentPage) => Math.max(1, currentPage - 1))}
                  disabled={clientSitesPage === 1}
                  className="soc-btn soc-btn-secondary min-h-11 px-3 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ChevronLeft size={14} aria-hidden="true" />
                  Previous
                </button>
                <span className="min-w-20 text-center text-xs font-semibold text-text-secondary">
                  Page {clientSitesPage} of {clientSitesPageCount}
                </span>
                <button
                  type="button"
                  onClick={() => setClientSitesPage((currentPage) => Math.min(clientSitesPageCount, currentPage + 1))}
                  disabled={clientSitesPage === clientSitesPageCount}
                  className="soc-btn soc-btn-secondary min-h-11 px-3 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Next
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}
          </div>
        </details>
      ) : null}
      <ConfirmationDialog
        open={Boolean(sitePendingDeletionId)}
        onClose={() => setSitePendingDeletionId('')}
        onConfirm={() => sitePendingDeletionId ? handleDelete(sitePendingDeletionId) : undefined}
        title="Delete client site?"
        description={(() => {
          const site = clientSites.find((entry) => entry.id === sitePendingDeletionId)
          return site ? `${site.name} will be removed from active client-site management and its check-in area will no longer be used.` : ''
        })()}
        confirmLabel="Delete client site"
        confirmingLabel="Deleting client site..."
      />
    </section>
  )
}

export default OperationalMapPanel
