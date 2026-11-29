import { useState, useEffect, useCallback, useRef, FC } from 'react'
import { Route as RouteIcon } from 'lucide-react'
import { API_BASE_URL } from '../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'
import { isTripInProgress, saveTripStatus } from '../utils/tripManagement'
import { MANILA_TIME_ZONE } from '../utils/scheduleDateTime'
import EmptyState from './shared/EmptyState'
import SentinelModal from './shared/SentinelModal'
import LoadingSkeleton from './shared/LoadingSkeleton'
import CompactRecord from './shared/CompactRecord'
import StatusBadge from './dashboard/ui/StatusBadge'

function formatTripDateTime(value?: string) {
  return value ? new Date(value).toLocaleString('en-PH', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: MANILA_TIME_ZONE,
  }) : 'N/A'
}

interface Trip {
  id: string
  car_id?: string
  driver_id?: string
  start_time?: string
  end_time?: string
  destination?: string
  status?: string
  vehicle_model?: string
  vehicle_plate?: string
  driver_name?: string
  driver_phone?: string
}

interface TripDetails extends Trip {
  guards: Array<{
    id: string
    name?: string
    username: string
  }>
  firearms: Array<{
    id: string
    name?: string
    model?: string
    serial_number?: string
  }>
  guard_count: number
  firearm_count: number
}

interface TripActionState {
  pending?: 'start' | 'complete' | 'check'
  error?: string
  needsCheck?: boolean
}

const TripManagement: FC = () => {
  const [trips, setTrips] = useState<Trip[]>([])
  const [openedTrip, setOpenedTrip] = useState<Trip | null>(null)
  const [selectedTrip, setSelectedTrip] = useState<TripDetails | null>(null)
  const [loading, setLoading] = useState(true)
  const [listPending, setListPending] = useState(false)
  const [listError, setListError] = useState('')
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [detailError, setDetailError] = useState('')
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailRevision, setDetailRevision] = useState(0)
  const [actions, setActions] = useState<Record<string, TripActionState>>({})
  const pendingActions = useRef(new Set<string>())
  const listRequest = useRef<AbortController | null>(null)
  const mounted = useRef(false)
  const openedTripId = openedTrip?.id

  const fetchActiveTrips = useCallback(async (supersede = false) => {
    if (listRequest.current && !supersede) return
    listRequest.current?.abort()
    const controller = new AbortController()
    listRequest.current = controller
    const { signal } = controller
    setListPending(true)
    try {
      const data = await fetchJsonOrThrow<{ trips?: Trip[] }>(`${API_BASE_URL}/api/trip-management/active`, {
        headers: getAuthHeaders(),
        signal,
      }, 'Failed to fetch trips')

      if (signal.aborted) return
      if (!Array.isArray(data?.trips)) throw new Error('Active trips are temporarily unavailable.')
      setTrips(data.trips)
      setLastUpdated(new Date())
      setListError('')
    } catch (err) {
      if (!signal.aborted) setListError(err instanceof Error ? err.message : 'Failed to load trips')
    } finally {
      if (listRequest.current === controller) {
        listRequest.current = null
        setListPending(false)
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    const refreshTrips = () => { if (!document.hidden) void fetchActiveTrips() }
    void fetchActiveTrips()
    const interval = window.setInterval(refreshTrips, 30000)
    document.addEventListener('visibilitychange', refreshTrips)
    window.addEventListener('online', refreshTrips)

    return () => {
      mounted.current = false
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refreshTrips)
      window.removeEventListener('online', refreshTrips)
      listRequest.current?.abort()
      listRequest.current = null
    }
  }, [fetchActiveTrips])

  const fetchTripDetails = useCallback(async (tripId: string, signal?: AbortSignal): Promise<TripDetails> => {
    const data = await fetchJsonOrThrow<{ trip?: Trip; guards?: TripDetails['guards']; firearms?: TripDetails['firearms']; guard_count?: number; firearm_count?: number }>(
      `${API_BASE_URL}/api/trip-management/${encodeURIComponent(tripId)}`,
      { headers: getAuthHeaders(), signal }, 'Failed to fetch trip details',
    )
    if (data?.trip?.id !== tripId) throw new Error('Trip details are temporarily unavailable.')
    return {
      ...data.trip,
      guards: Array.isArray(data.guards) ? data.guards : [],
      firearms: Array.isArray(data.firearms) ? data.firearms : [],
      guard_count: data.guard_count ?? 0,
      firearm_count: data.firearm_count ?? 0,
    }
  }, [])

  useEffect(() => {
    if (!openedTripId) return
    const controller = new AbortController()
    setDetailLoading(true)
    setDetailError('')
    void fetchTripDetails(openedTripId, controller.signal).then((trip) => {
      if (!controller.signal.aborted) setSelectedTrip(trip)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setDetailError(error instanceof Error ? error.message : 'Failed to load trip details')
    }).finally(() => {
      if (!controller.signal.aborted) setDetailLoading(false)
    })
    return () => controller.abort()
  }, [detailRevision, fetchTripDetails, openedTripId])

  const updateAction = (tripId: string, state: TripActionState) => {
    if (mounted.current) setActions((previous) => ({ ...previous, [tripId]: state }))
  }

  const updateTripStatus = async (tripId: string, status: 'in_progress' | 'completed', expectedStatus: string) => {
    if (pendingActions.current.has(tripId) || actions[tripId]?.needsCheck) return
    pendingActions.current.add(tripId)
    updateAction(tripId, { pending: status === 'completed' ? 'complete' : 'start' })
    try {
      await saveTripStatus(tripId, status, expectedStatus)
      if (!mounted.current) return
      setSelectedTrip((previous) => previous?.id === tripId ? { ...previous, status } : previous)
      setTrips((previous) => status === 'completed'
        ? previous.filter((trip) => trip.id !== tripId)
        : previous.map((trip) => trip.id === tripId ? { ...trip, status } : trip))
      await fetchActiveTrips(true)
      updateAction(tripId, {})
    } catch (err) {
      updateAction(tripId, { error: err instanceof Error ? err.message : 'Failed to update trip status', needsCheck: true })
    } finally {
      pendingActions.current.delete(tripId)
    }
  }

  const checkTripStatus = async (tripId: string) => {
    if (pendingActions.current.has(tripId)) return
    pendingActions.current.add(tripId)
    updateAction(tripId, { ...actions[tripId], pending: 'check' })
    try {
      const latest = await fetchTripDetails(tripId)
      if (!mounted.current) return
      if (!latest.status) throw new Error('Trip status is unavailable.')
      setSelectedTrip((previous) => previous?.id === tripId ? latest : previous)
      setTrips((previous) => previous.map((trip) => trip.id === tripId ? { ...trip, ...latest } : trip))
      updateAction(tripId, {})
      void fetchActiveTrips(true)
    } catch (error) {
      updateAction(tripId, { error: error instanceof Error ? error.message : 'Could not check trip status', needsCheck: true })
    } finally {
      pendingActions.current.delete(tripId)
    }
  }

  const getStatusTone = (status?: string) => {
    switch (status) {
      case 'completed':
        return 'success'
      case 'in_progress':
      case 'in_transit':
      case 'active':
        return 'mission'
      case 'scheduled':
        return 'warning'
      default:
        return 'default'
    }
  }

  const tripActions = (trip: Trip, inDialog = false) => {
    const action = actions[trip.id]
    const mayStart = trip.status === 'scheduled'
    const mayComplete = isTripInProgress(trip.status)

    return (
      <div className="space-y-2">
        {action?.error && <p role="alert" className="text-sm text-danger-text">{action.error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {!inDialog && <button type="button" onClick={() => {
            setSelectedTrip(null)
            setDetailError('')
            setDetailLoading(true)
            setOpenedTrip(trip)
          }} className="soc-btn-secondary" aria-haspopup="dialog">Details</button>}
          {action?.needsCheck ? (
            <button type="button" disabled={Boolean(action.pending)} onClick={() => void checkTripStatus(trip.id)} className="soc-btn-secondary">
              {action.pending === 'check' ? 'Checking trip status…' : 'Check current trip status'}
            </button>
          ) : (mayStart || mayComplete) && (
            <button type="button" disabled={Boolean(action?.pending) || (inDialog && detailLoading)} className="soc-btn-primary" onClick={() => {
              void updateTripStatus(trip.id, mayStart ? 'in_progress' : 'completed', trip.status!)
            }}>
              {action?.pending === 'start' ? 'Starting trip…' : action?.pending === 'complete' ? 'Completing trip…' : mayStart ? (inDialog ? 'Start Trip' : 'Start') : (inDialog ? 'Complete Trip' : 'Complete')}
            </button>
          )}
        </div>
      </div>
    )
  }

  const tripStatus = (status?: string) => <StatusBadge label={status?.replace(/_/g, ' ') || 'Status unavailable'} tone={getStatusTone(status)} />

  return (
    <div className="space-y-6">
      {/* Active Trips */}
      <section className="command-panel soc-panel-pad" aria-labelledby="active-trips-title">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="active-trips-title" className="soc-section-title">Active Trips</h2>
          {lastUpdated && <p className="text-sm tabular-nums text-text-secondary">
            {trips.length} {trips.length === 1 ? 'trip' : 'trips'} · Last updated {lastUpdated.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: MANILA_TIME_ZONE })}
          </p>}
        </div>
        {listError && <div className="soc-alert-error mb-3 flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
          <p role="alert">{listError}{lastUpdated ? ' Showing the last available trip list.' : ''}</p>
          <button type="button" disabled={listPending} onClick={() => void fetchActiveTrips()} className="soc-btn-secondary">Retry active trips</button>
        </div>}
        {Object.entries(actions).map(([tripId, action]) => action.needsCheck && !trips.some((trip) => trip.id === tripId) && openedTripId !== tripId ? (
          <div key={tripId} className="soc-alert-error mb-3 flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
            <p role="alert">{action.error}</p>
            <button type="button" disabled={Boolean(action.pending)} onClick={() => void checkTripStatus(tripId)} className="soc-btn-secondary">Check current trip status</button>
          </div>
        ) : null)}
        {loading ? <LoadingSkeleton variant="table" /> : trips.length > 0 ? (
          <>
          <ul className="space-y-2 lg:hidden">
            {trips.map((trip) => (
              <CompactRecord key={trip.id}
                title={trip.destination || 'Destination not recorded'}
                status={tripStatus(trip.status)}
                fields={[
                  { label: 'Start time (Manila)', value: <span className="tabular-nums">{formatTripDateTime(trip.start_time)}</span> },
                  { label: 'Vehicle', value: [trip.vehicle_model, trip.vehicle_plate].filter(Boolean).join(' · ') || 'Not recorded' },
                  { label: 'Driver', value: [trip.driver_name, trip.driver_phone].filter(Boolean).join(' · ') || 'Not recorded' },
                ]}
                actions={tripActions(trip)}
              />
            ))}
          </ul>
          <div className="hidden overflow-x-auto lg:block">
            <table className="soc-register-table">
              <caption className="sr-only">Active trips</caption>
              <thead className="thead-glass">
                <tr>
                  <th scope="col">Destination</th>
                  <th scope="col">Vehicle</th>
                  <th scope="col">Driver</th>
                  <th scope="col">Start time (Manila)</th>
                  <th scope="col">Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {trips.map((trip) => (
                  <tr key={trip.id} className="border-b border-border hover:bg-surface-hover">
                    <td className="px-4 py-3 text-text-primary font-medium">{trip.destination || 'N/A'}</td>
                    <td className="px-4 py-3 text-text-primary">
                      <div>{trip.vehicle_model || 'N/A'}</div>
                      <div className="text-xs text-text-tertiary">{trip.vehicle_plate}</div>
                    </td>
                    <td className="px-4 py-3 text-text-primary">
                      <div>{trip.driver_name || 'N/A'}</div>
                      <div className="text-xs text-text-tertiary">{trip.driver_phone}</div>
                    </td>
                    <td className="px-4 py-3 tabular-nums text-text-primary">
                      {formatTripDateTime(trip.start_time)}
                    </td>
                    <td className="px-4 py-3">
                      {tripStatus(trip.status)}
                    </td>
                    <td className="px-4 py-3">{tripActions(trip)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        ) : !listError && <EmptyState icon={RouteIcon} title="No active trips" subtitle="Scheduled and in-progress trips will appear here." />}
      </section>

      {/* Trip Details Modal */}
      <SentinelModal open={openedTrip !== null} onClose={() => setOpenedTrip(null)} title="Trip Details" size="lg">
      {detailLoading && !selectedTrip && <LoadingSkeleton variant="card" />}
      {detailError && <div className="soc-alert-error mb-3 space-y-2 p-3 text-sm">
        <p role="alert">{detailError}</p>
        <button type="button" disabled={detailLoading} className="soc-btn-secondary" onClick={() => setDetailRevision((revision) => revision + 1)}>Retry trip details</button>
      </div>}
      {selectedTrip && (
            <div className="space-y-4">
              {/* Trip Information */}
              <div className="bento-card">
                <h3 className="font-bold text-text-primary mb-3">Trip Information</h3>
                <div className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                  <div>
                    <p className="text-text-secondary">Destination:</p>
                    <p className="font-medium text-text-primary">{selectedTrip.destination || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-text-secondary">Status:</p>
                    {tripStatus(selectedTrip.status)}
                  </div>
                  <div>
                    <p className="text-text-secondary">Start Time (Manila)</p>
                    <p className="font-medium text-text-primary">
                      {formatTripDateTime(selectedTrip.start_time)}
                    </p>
                  </div>
                  <div>
                    <p className="text-text-secondary">End Time (Manila)</p>
                    <p className="font-medium text-text-primary">
                      {formatTripDateTime(selectedTrip.end_time)}
                    </p>
                  </div>
                  <div>
                    <p className="text-text-secondary">Vehicle:</p>
                    <p className="font-medium text-text-primary">{selectedTrip.vehicle_model || 'N/A'}</p>
                    <p className="text-xs text-text-tertiary">{selectedTrip.vehicle_plate}</p>
                  </div>
                  <div>
                    <p className="text-text-secondary">Driver:</p>
                    <p className="font-medium text-text-primary">{selectedTrip.driver_name || 'N/A'}</p>
                    <p className="text-xs text-text-tertiary">{selectedTrip.driver_phone}</p>
                  </div>
                </div>
              </div>

              {/* Assigned Guards */}
              <div>
                <h3 className="font-bold text-text-primary mb-3">Recorded guard assignments{selectedTrip.guard_count ? ` (${selectedTrip.guard_count})` : ''}</h3>
                {selectedTrip.guards.length > 0 ? (
                  <div className="space-y-2">
                    {selectedTrip.guards.map((guard) => (
                      <div key={guard.id} className="flex items-center justify-between bg-info-bg p-3 rounded border border-info-border">
                        <div>
                          <p className="font-medium text-text-primary">{guard.name || guard.username}</p>
                          <p className="text-xs text-text-secondary">@{guard.username}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-text-secondary text-sm">No trip-specific guard assignments on record.</p>
                )}
              </div>

              {/* Allocated Firearms */}
              <div>
                <h3 className="font-bold text-text-primary mb-3">Recorded firearm allocations{selectedTrip.firearm_count ? ` (${selectedTrip.firearm_count})` : ''}</h3>
                {selectedTrip.firearms.length > 0 ? (
                  <div className="space-y-2">
                    {selectedTrip.firearms.map((firearm) => (
                      <div key={firearm.id} className="flex items-center justify-between bg-warning-bg p-3 rounded border border-warning-border">
                        <div>
                          <p className="font-medium text-text-primary">{firearm.model || 'Unknown Model'} - {firearm.name}</p>
                          <p className="text-xs text-text-secondary">SN: {firearm.serial_number || 'N/A'}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-text-secondary text-sm">No trip-specific firearm allocations on record.</p>
                )}
              </div>

              {/* Actions */}
              <div className="flex flex-wrap gap-3 border-t border-border pt-4">
                {tripActions(selectedTrip, true)}
                <button
                  type="button"
                  onClick={() => setOpenedTrip(null)}
                  className="soc-btn-secondary"
                >
                  Close
                </button>
              </div>
            </div>
      )}
      </SentinelModal>
    </div>
  )
}

export default TripManagement

