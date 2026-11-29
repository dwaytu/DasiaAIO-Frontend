import { act, renderHook, waitFor } from '@testing-library/react'
import { fetchJsonOrThrow } from '../../utils/api'
import { useOpsSummary } from '../useOpsSummary'

jest.mock('../useAuth', () => ({
  useAuth: () => ({ user: { role: 'admin' } }),
}))

jest.mock('../../config', () => ({
  API_BASE_URL: 'http://localhost:5000',
}))

jest.mock('../../utils/api', () => ({
  fetchJsonOrThrow: jest.fn(),
  getAuthHeaders: jest.fn(() => ({})),
}))

const mockedFetchJsonOrThrow = fetchJsonOrThrow as jest.MockedFunction<typeof fetchJsonOrThrow>

describe('useOpsSummary', () => {
  beforeEach(() => {
    mockedFetchJsonOrThrow.mockImplementation(async (url) => {
      const requestUrl = String(url)
      if (requestUrl.includes('/overdue')) {
        throw new Error('overdue source unavailable')
      }
      if (requestUrl.includes('/pending-approvals')) return { users: [] }
      if (requestUrl.endsWith('/api/guards')) return []
      return []
    })
  })

  afterEach(() => {
    jest.clearAllMocks()
  })

  it('exposes degraded source state when a partial request fails', async () => {
    const { result } = renderHook(() => useOpsSummary())

    await waitFor(() => expect(result.current.loading).toBe(false))

    expect(result.current.degraded).toBe(true)
    expect(result.current.degradedSources).toContain('overdue firearm returns')
    expect(result.current.error).toContain('Operational summary is incomplete')
  })

  it('accepts the backend permit response and clears the warning after a successful retry', async () => {
    let available = false
    mockedFetchJsonOrThrow.mockImplementation(async (url) => {
      if (!String(url).endsWith('/guard-firearm-permits/expiring')) return []
      if (!available) throw new Error('Permits unavailable')
      return { total: 1, expiringPermits: [{ status: 'active' }] }
    })

    const { result } = renderHook(() => useOpsSummary())
    await waitFor(() => expect(result.current.degradedSources).toEqual(['expiring guard permits']))
    available = true
    await act(async () => { await result.current.refresh() })
    expect(result.current.summary.expiringGuardPermits).toBe(1)
    expect(result.current.degradedSources).toEqual([])
  })

  it('keeps the last trip count when a successful HTTP response has an invalid payload', async () => {
    let malformed = false
    mockedFetchJsonOrThrow.mockImplementation(async (url) => {
      const { pathname } = new URL(String(url))
      if (pathname === '/api/trips') return malformed ? { trips: {} } : { trips: [{ status: 'active' }] }
      return []
    })

    const { result } = renderHook(() => useOpsSummary())
    await waitFor(() => expect(result.current.summary.activeArmoredCarTrips).toBe(1))
    malformed = true
    await act(async () => { await result.current.refresh() })
    expect(result.current.summary.activeArmoredCarTrips).toBe(1)
    expect(result.current.degradedSources).toEqual(['active armored car trips'])
  })

  it('counts all pages of the same attendance-aware shifts used in Today’s Shifts', async () => {
    mockedFetchJsonOrThrow.mockImplementation(async (url) => {
      const { pathname, searchParams } = new URL(String(url))
      if (pathname !== '/api/guard-replacement/shifts') return []
      expect(searchParams.get('scope')).toBe('today')
      const shift = searchParams.get('page') === '1'
        ? { id: 'on-duty', status: 'in_progress' }
        : { id: 'absent', status: 'absent' }
      return { total: 2, shifts: [shift] }
    })

    const { result } = renderHook(() => useOpsSummary())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.summary.activeGuardsOnDuty).toBe(1)
    expect(result.current.summary.guardsAbsentToday).toBe(1)
  })
})
