import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PropsWithChildren } from 'react'
import OperationalMapPanel from '../OperationalMapPanel'
import { consumeMapFocus, queueMapFocus } from '../pendingMapFocus'
import { useOperationalMapData } from '../../../hooks/useOperationalMapData'
import type { User } from '../../../context/AuthContext'

const mockSetView = jest.fn()
const mockMapUser: User = {
  id: 'supervisor-1',
  username: 'supervisor',
  email: 'supervisor@example.test',
  role: 'supervisor',
}

jest.mock('leaflet', () => ({
  __esModule: true,
  default: {
    divIcon: jest.fn(() => ({})),
    latLngBounds: jest.fn(() => ({})),
  },
}))

jest.mock('react-leaflet', () => {
  const container = document.createElement('div')
  const map = {
    getCenter: () => ({ lat: 7.4478, lng: 125.8078 }),
    getZoom: () => 12,
    getContainer: () => container,
    stop: jest.fn(),
    setView: (...args: unknown[]) => mockSetView(...args),
    fitBounds: jest.fn(),
    invalidateSize: jest.fn(),
  }

  return {
    MapContainer: ({ children, 'aria-label': ariaLabel, role }: PropsWithChildren<{ 'aria-label'?: string; role?: string }>) => <div aria-label={ariaLabel} role={role}>{children}</div>,
    TileLayer: () => null,
    Popup: ({ children }: PropsWithChildren) => <span>{children}</span>,
    Circle: ({ children }: PropsWithChildren) => <div>{children}</div>,
    Polygon: () => null,
    Polyline: () => null,
    CircleMarker: ({ children, eventHandlers }: PropsWithChildren<{ eventHandlers?: { click?: () => void } }>) => (
      <button type="button" onClick={eventHandlers?.click}>{children}</button>
    ),
    Marker: ({ children, eventHandlers }: PropsWithChildren<{ eventHandlers?: { click?: () => void } }>) => (
      <button type="button" onClick={eventHandlers?.click}>{children}</button>
    ),
    useMap: () => map,
    useMapEvents: () => map,
  }
})

jest.mock('../../../hooks/useOperationalMapData', () => ({
  useOperationalMapData: jest.fn(),
}))

jest.mock('../../../hooks/useAuth', () => ({
  useAuth: () => ({ user: mockMapUser }),
}))

jest.mock('../../../utils/trackingPolicy', () => ({
  getTrackingAccuracyMode: () => 'balanced',
  getPersonRecencyMinutes: () => 5,
}))

jest.mock('../mapTileUrls', () => ({
  getOperationalMapTileUrl: () => 'https://example.test/{z}/{x}/{y}.png',
}))

jest.mock('../../../context/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'dark' }),
}))

jest.mock('../../../context/OperationalEventContext', () => ({
  useOperationalEvent: () => ({ selectedEvent: null, clearSelection: jest.fn() }),
}))

const mockOperationalMapData = useOperationalMapData as jest.MockedFunction<typeof useOperationalMapData>
const saveSiteSettings = jest.fn()

describe('OperationalMapPanel tactical layers and asset inspector', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    mockSetView.mockClear()
    saveSiteSettings.mockReset()
    mockOperationalMapData.mockReturnValue({
      clientSites: [
        { id: 'site-1', name: 'Central Post', latitude: 7.44, longitude: 125.8, isActive: true },
        { id: 'site-2', name: 'North Post', latitude: 7.45, longitude: 125.81, isActive: true },
      ],
      trackingPoints: [
        {
          id: 'guard-point',
          entityType: 'guard',
          entityId: 'guard-1',
          label: 'Reysan Cabanag',
          latitude: 7.44,
          longitude: 125.8,
          accuracyMeters: 8,
          movementStatus: 'idle',
          heartbeatStatus: 'active',
          scheduleStatus: 'on-duty',
          scheduleClientSite: 'Central Post',
          scheduleStartTime: '08:00',
          scheduleEndTime: '20:00',
          recordedAt: new Date().toISOString(),
        },
      ],
      geofenceAlerts: [
        { id: 'alert-1', guardId: 'guard-1', eventType: 'exit', siteId: 'site-1', siteName: 'Central Post', createdAt: new Date().toISOString() },
      ],
      geofenceZones: [],
      loading: false,
      error: '',
      lastUpdated: 'just now',
      createClientSiteWithGeofence: jest.fn(),
      updateClientSite: saveSiteSettings,
      deleteClientSite: jest.fn(),
      fetchGuardPath: jest.fn().mockResolvedValue({ points: [], roadSegments: null }),
      fetchActiveGuards: jest.fn(() => new Promise(() => undefined)),
      isElevatedUser: true,
      hasTrackingAccess: true,
    } as unknown as ReturnType<typeof useOperationalMapData>)
  })

  it('centers on a one-time map handoff scoped to the active sign-in', () => {
    const legacyKey = 'sentinel:pending-map-focus'
    sessionStorage.setItem(legacyKey, '{"latitude":1,"longitude":2}')
    queueMapFocus(mockMapUser, 7.12, 125.67)

    expect(sessionStorage.getItem(legacyKey)).toBe('{"latitude":1,"longitude":2}')
    expect(consumeMapFocus({ ...mockMapUser })).toBeUndefined()

    render(<OperationalMapPanel />)

    expect(mockSetView).toHaveBeenCalledWith([7.12, 125.67], 13, { animate: false })
    expect(mockSetView).not.toHaveBeenCalledWith([1, 2], expect.anything(), expect.anything())
    expect(consumeMapFocus(mockMapUser)).toBeUndefined()
    expect(sessionStorage.getItem(legacyKey)).toBeNull()
  })

  it('sends site details and radius together and keeps the draft if the combined save fails', async () => {
    const user = userEvent.setup()
    saveSiteSettings.mockRejectedValueOnce(new Error('Site settings unavailable.')).mockResolvedValueOnce(undefined)
    render(<OperationalMapPanel />)
    const settings = screen.getByText('Site settings', { exact: true })
    Object.assign(settings.closest('details')!, { scrollIntoView: jest.fn() })
    await user.click(settings)
    await user.click(screen.getByRole('button', { name: 'Edit client site Central Post' }))
    const address = screen.getByLabelText('Address or landmark')
    const area = screen.getByLabelText('Guard check-in area')
    await user.type(address, 'Fictional landmark')
    await user.selectOptions(area, '0.5')
    const save = screen.getByRole('button', { name: 'Save changes' })
    await user.click(save)
    expect(await screen.findByText('Site settings unavailable.')).toBeVisible()
    expect(address).toHaveValue('Fictional landmark')
    expect(area).toHaveValue('0.5')
    expect(saveSiteSettings).toHaveBeenCalledTimes(1)

    await user.click(save)
    expect(await screen.findByText('Client site updated.')).toBeVisible()
    expect(saveSiteSettings.mock.calls).toEqual(Array.from({ length: 2 }, () => ['site-1', {
      name: 'Central Post', address: 'Fictional landmark', latitude: 7.44,
      longitude: 125.8, isActive: true, geofenceRadiusKm: 0.5,
    }]))
  })

  it('centers the open map in response to a focus event', () => {
    render(<OperationalMapPanel />)

    act(() => {
      window.dispatchEvent(new CustomEvent('sentinel:focus-map', {
        detail: { latitude: 7.13, longitude: 125.68 },
      }))
    })

    expect(mockSetView).toHaveBeenCalledWith([7.13, 125.68], 13, { animate: false })
  })

  it('keeps real layer counts visible when operators hide a layer', async () => {
    const user = userEvent.setup()
    render(<OperationalMapPanel />)

    expect(screen.getByRole('region', { name: 'Live operations map with guard and client site markers' })).toBeInTheDocument()

    const guardsLayer = screen.getByRole('button', { name: 'Guards (1) layer visible' })
    expect(guardsLayer).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: /vehicle.*layer/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Map controls' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sites (2) layer visible' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Alerts (1) layer visible' })).toBeInTheDocument()

    await user.click(guardsLayer)

    expect(screen.getByRole('button', { name: 'Guards (1) layer hidden' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getAllByText(/Sites with Reporting Guards: 1 \/ 2/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Guards: 1 active · 0 stale · 0 offline/i).length).toBeGreaterThan(0)
    expect(screen.queryByText(/On-Site Verified/i)).not.toBeInTheDocument()
  })

  it('does not report coverage as available when live tracking access is unavailable', () => {
    mockOperationalMapData.mockReturnValue({
      clientSites: [], trackingPoints: [], geofenceAlerts: [], geofenceZones: [], loading: false, error: '', lastUpdated: '',
      createClientSiteWithGeofence: jest.fn(), updateClientSite: jest.fn(), deleteClientSite: jest.fn(),
      fetchGuardPath: jest.fn().mockResolvedValue([]), fetchActiveGuards: jest.fn(() => new Promise(() => undefined)), isElevatedUser: false, hasTrackingAccess: false,
    } as unknown as ReturnType<typeof useOperationalMapData>)

    render(<OperationalMapPanel />)

    expect(screen.getByLabelText('Operational map')).toHaveTextContent('Coverage unavailable')
  })

  it('opens a truthful asset drawer and reveals schedule and activity details', async () => {
    const user = userEvent.setup()
    render(<OperationalMapPanel />)

    await user.click(screen.getByRole('button', { name: /Guard Reysan Cabanag/i }))

    expect(screen.getByRole('heading', { name: 'Guard: Reysan Cabanag' })).toBeInTheDocument()
    const inspector = screen.getByRole('complementary', { name: 'Guard: Reysan Cabanag' })
    expect(within(inspector).getByText(/Live/)).toBeInTheDocument()
    expect(within(inspector).getByText('Central Post')).toBeInTheDocument()
    expect(within(inspector).getByText('±8 m')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'View Schedule' }))
    expect(screen.getByRole('region', { name: 'Asset schedule details' })).toHaveTextContent('08:00 – 20:00')

    await user.click(screen.getByRole('button', { name: 'Inspect Activity' }))
    expect(screen.getByRole('region', { name: 'Asset activity details' })).toHaveTextContent('Speed: Not reported')
  })

  it('places degraded-data recovery before the map controls so it cannot cover them', () => {
    mockOperationalMapData.mockReturnValue({
      clientSites: [],
      trackingPoints: [],
      geofenceAlerts: [],
      geofenceZones: [],
      loading: false,
      error: 'Tracking service is unavailable',
      lastUpdated: 'just now',
      createClientSiteWithGeofence: jest.fn(),
      updateClientSite: jest.fn(),
      deleteClientSite: jest.fn(),
      fetchGuardPath: jest.fn().mockResolvedValue([]),
      fetchActiveGuards: jest.fn(() => new Promise(() => undefined)),
      isElevatedUser: true,
      hasTrackingAccess: true,
    } as unknown as ReturnType<typeof useOperationalMapData>)

    render(<OperationalMapPanel />)

    const notice = screen.getByRole('status')
    const controls = screen.getByLabelText('Map layer visibility')
    expect(notice.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Dismiss live tracking degraded state notice' })).toBeInTheDocument()
  })
})
