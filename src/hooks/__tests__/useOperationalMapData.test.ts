import { act, renderHook, waitFor } from '@testing-library/react'
import { fetchJsonOrThrow } from '../../utils/api'
import { useOperationalMapData } from '../useOperationalMapData'

jest.mock('../../config', () => ({ API_BASE_URL: 'http://localhost:5000', ENABLE_TRACKING_WS: false }))
jest.mock('../../utils/api', () => ({
  AUTH_ACCESS_TOKEN_CHANGED_EVENT: 'auth:access-token-changed',
  fetchJsonOrThrow: jest.fn(),
  getAuthToken: () => 'fixture',
  getAuthHeaders: () => ({}),
}))

const request = jest.mocked(fetchJsonOrThrow)

describe('Operations Map reconnect', () => {
  afterEach(() => {
    localStorage.clear()
    jest.resetAllMocks()
  })

  it.each(['admin', 'superadmin'])('shows fresh guard locations for %s even when geofence loading fails', async (role) => {
    localStorage.setItem('user', JSON.stringify({ role }))
    const reading = { entityType: 'guard', entityId: 'guard-1', latitude: 7.44, longitude: 125.80 }
    request.mockImplementation(async (url) => {
      if (String(url).endsWith('/geofences')) throw new Error('Geofences temporarily unavailable')
      return { trackingPoints: [{ ...reading }, { ...reading, entityType: 'vehicle', entityId: 'vehicle-1' }] }
    })
    const { result } = renderHook(useOperationalMapData)
    await waitFor(() => expect(result.current.trackingPoints).toEqual([reading]))
    expect(result.current.error).toContain('Guard locations are still updating')

    reading.latitude = 7.47
    act(() => window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(result.current.trackingPoints[0]?.latitude).toBe(7.47))
  })
})
