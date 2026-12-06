import { act, renderHook, waitFor } from '@testing-library/react'
import { useContext } from 'react'
import { LocationContext, LocationProvider } from '../LocationContext'
import { detectRuntimePlatform } from '../../config'
import { AUTH_ACCESS_TOKEN_CHANGED_EVENT, getAuthToken, refreshAuthSessionIfNeeded } from '../../utils/api'
import {
  getNativeBackgroundLocationStatus,
  requestNativeTrackingNotificationPermission,
  requestRuntimeLocationPermission,
  startNativeBackgroundLocationTracking,
  type BackgroundLocationStatus,
} from '../../utils/location'
import { sendLocationHeartbeat } from '../../utils/locationHeartbeat'

const mockUser = { id: 'guard-1', role: 'guard', username: 'guard' }
const mockStatusListeners = new Map<string, (status: BackgroundLocationStatus) => void>()

jest.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({ user: mockUser, isLoggedIn: true, hasAcceptedToa: true }),
}))
jest.mock('../../config', () => ({ API_BASE_URL: 'http://localhost:5000', detectRuntimePlatform: jest.fn() }))
jest.mock('../../utils/trackingPolicy', () => ({ getRequiredAccuracyMeters: () => 35, getTrackingAccuracyMode: () => 'balanced' }))
jest.mock('../../utils/api', () => ({
  AUTH_ACCESS_TOKEN_CHANGED_EVENT: 'auth:access-token-changed',
  getAuthToken: jest.fn(),
  refreshAuthSessionIfNeeded: jest.fn(async () => true),
}))
jest.mock('../../utils/trackingConsent', () => ({
  fetchTrackingConsentStatus: jest.fn(async () => ({ locationTrackingConsent: true })),
}))
jest.mock('../../utils/location', () => ({
  hasAcceptedLocationConsent: () => false,
  setLocationConsentStatus: jest.fn(),
  getLocationPermissionState: jest.fn(async () => 'granted'),
  requestRuntimeLocationPermission: jest.fn(async () => 'granted'),
  requestNativeTrackingNotificationPermission: jest.fn(async () => 'granted'),
  resolveDeviceLocation: jest.fn(async () => ({
    latitude: 7.44, longitude: 125.80, accuracyMeters: 12, heading: null, speedKph: null, source: 'gps',
  })),
  startResolvedLocationWatch: jest.fn(async () => () => undefined),
  getNativeBackgroundLocationStatus: jest.fn(),
  startNativeBackgroundLocationTracking: jest.fn(),
  stopNativeBackgroundLocationTracking: jest.fn(async () => undefined),
  addNativeBackgroundLocationListener: async (name: string, listener: (status: BackgroundLocationStatus) => void) => {
    mockStatusListeners.set(name, listener)
    return async () => { mockStatusListeners.delete(name) }
  },
}))
jest.mock('../../utils/locationHeartbeat', () => ({
  sendLocationHeartbeat: jest.fn(),
  heartbeatRejectionMessage: () => 'Server requires improved location accuracy.',
}))

function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value })
}

describe('guard location recovery', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockStatusListeners.clear()
    setOnline(true)
    jest.mocked(getAuthToken).mockReturnValue('session-1')
  })

  it('uses the server receipt time to restore foreground tracking immediately after reconnect', async () => {
    jest.mocked(detectRuntimePlatform).mockReturnValue('web')
    jest.mocked(sendLocationHeartbeat).mockRejectedValueOnce(new Error('SENTINEL could not be reached. Check your connection.'))
      .mockResolvedValueOnce({ accepted: true, recordedAt: '2026-11-28T03:42:00Z' })
    const { result } = renderHook(() => useContext(LocationContext), { wrapper: LocationProvider })
    await waitFor(() => expect(result.current?.geoNotice).toContain('Check your connection'))

    act(() => {
      setOnline(false)
      window.dispatchEvent(new Event('offline'))
    })
    expect(result.current?.locationHeartbeatStatus).toBe('paused')
    act(() => {
      setOnline(true)
      window.dispatchEvent(new Event('online'))
    })
    await waitFor(() => expect(result.current?.lastHeartbeatAt).toBe('2026-11-28T03:42:00Z'))
    expect(result.current?.locationHeartbeatStatus).toBe('active')
  })

  it('resynchronizes the Android service when the access token changes', async () => {
    jest.mocked(detectRuntimePlatform).mockReturnValue('capacitor')
    jest.mocked(getNativeBackgroundLocationStatus).mockResolvedValue({ running: true, state: 'error', code: 'authentication_required' })
    const start = jest.mocked(startNativeBackgroundLocationTracking)
    start.mockResolvedValue({ running: true, state: 'starting' })
    const { result } = renderHook(() => useContext(LocationContext), { wrapper: LocationProvider })
    await waitFor(() => expect(start).toHaveBeenCalledWith(expect.objectContaining({ token: 'session-1' })))
    await waitFor(() => expect(refreshAuthSessionIfNeeded).toHaveBeenCalledWith(true))

    jest.mocked(getAuthToken).mockReturnValue('session-2')
    act(() => window.dispatchEvent(new Event(AUTH_ACCESS_TOKEN_CHANGED_EVENT)))
    await waitFor(() => expect(start).toHaveBeenCalledWith(expect.objectContaining({ token: 'session-2' })))
    act(() => mockStatusListeners.get('heartbeat')?.({ userId: 'guard-1', state: 'active', lastHeartbeatAt: '2026-11-28T03:43:00Z' }))
    expect(result.current?.locationHeartbeatStatus).toBe('active')
  })

  it('recovers after Android location is enabled and starts tracking before optional permission UI', async () => {
    jest.mocked(detectRuntimePlatform).mockReturnValue('capacitor')
    jest.mocked(getNativeBackgroundLocationStatus).mockResolvedValue(null)
    jest.mocked(requestRuntimeLocationPermission).mockResolvedValueOnce('disabled')
      .mockResolvedValue('granted')
    const start = jest.mocked(startNativeBackgroundLocationTracking)
    start.mockResolvedValue({ state: 'waiting', running: true })
    const { result } = renderHook(() => useContext(LocationContext), { wrapper: LocationProvider })
    await waitFor(() => expect(result.current?.geoPermissionState).toBe('disabled'))
    expect(result.current?.geoNotice).toContain('Turn on device location')
    expect(start).not.toHaveBeenCalled()

    await act(async () => { await result.current?.requestGeoPermission() })
    expect(start).toHaveBeenCalledTimes(1)
    expect(start.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(requestNativeTrackingNotificationPermission).mock.invocationCallOrder[0],
    )
    expect(result.current?.geoPermissionState).toBe('granted')
  })
})
