import { useState, useEffect, useCallback, FC } from 'react'
import { Route as RouteIcon } from 'lucide-react'
import { API_BASE_URL } from '../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'
import { isTripInProgress, saveTripStatus } from '../utils/tripManagement'
import { MANILA_TIME_ZONE } from '../utils/scheduleDateTime'
import EmptyState from './shared/EmptyState'
import SentinelModal from './shared/SentinelModal'
import LoadingSkeleton from './shared/LoadingSkeleton'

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

const TripManagement: FC = () => {
  const [trips, setTrips] = useState<Trip[]>([])
  const [selectedTrip, setSelectedTrip] = useState<TripDetails | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const fetchActiveTrips = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await fetchJsonOrThrow<{ trips?: Trip[] }>(`${API_BASE_URL}/api/trip-management/active`, {
        headers: getAuthHeaders(),
        signal,
      }, 'Failed to fetch trips')

      if (signal?.aborted) {
        return
      }
      setTrips(data.trips || [])
      setError('')
    } catch (err) {
      if (signal?.aborted) {
        return
      }
      setError(err instanceof Error ? err.message : 'Failed to load trips')
    } finally {
      if (!signal?.aborted) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    let controller: AbortController | null = null

    const refreshTrips = () => {
      controller?.abort()
      controller = new AbortController()
      void fetchActiveTrips(controller.signal)
    }

    refreshTrips()
    const interval = window.setInterval(refreshTrips, 30000)

    return () => {
      window.clearInterval(interval)
      controller?.abort()
    }
  }, [fetchActiveTrips])

  const fetchTripDetails = async (tripId: string) => {
    try {
      const data = await fetchJsonOrThrow<any>(`${API_BASE_URL}/api/trip-management/${tripId}`, {
        headers: getAuthHeaders()
      }, 'Failed to fetch trip details')

      setSelectedTrip({
        ...data.trip,
        guards: data.guards,
        firearms: data.firearms,
        guard_count: data.guard_count,
        firearm_count: data.firearm_count
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load trip details')
    }
  }

  const updateTripStatus = async (tripId: string, status: 'in_progress' | 'completed', expectedStatus: string) => {
    try {
      await saveTripStatus(tripId, status, expectedStatus)
      
      await fetchActiveTrips()
      if (selectedTrip && selectedTrip.id === tripId) {
        await fetchTripDetails(tripId)
      }
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update trip status')
    }
  }

  const completeTrip = (trip: Trip) => {
    if (isTripInProgress(trip.status)) void updateTripStatus(trip.id, 'completed', trip.status)
  }

  const getStatusColor = (status?: string) => {
    switch (status) {
      case 'completed':
        return 'soc-status-success'
      case 'in_progress':
      case 'in_transit':
      case 'active':
        return 'soc-status-info'
      case 'scheduled':
        return 'soc-status-warning'
      default:
        return 'bg-surface-hover text-text-primary'
    }
  }

  const tripActions = (trip: Trip) => (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => void fetchTripDetails(trip.id)} className="soc-btn-secondary">Details</button>
      {trip.status === 'scheduled' && (
        <button type="button" onClick={() => void updateTripStatus(trip.id, 'in_progress', 'scheduled')} className="soc-btn-primary">Start</button>
      )}
      {isTripInProgress(trip.status) && (
        <button type="button" onClick={() => completeTrip(trip)} className="soc-btn-primary">Complete</button>
      )}
    </div>
  )

  const tripStatus = (status?: string) => (
    <span className={`rounded-full px-3 py-1 text-xs font-semibold ${getStatusColor(status)}`}>
      {status?.replace(/_/g, ' ') || 'unknown'}
    </span>
  )

  return (
    <div className="space-y-6">
      {error && (
        <div className="soc-alert-error p-3 text-sm">
          <div role="alert">
            <p className="font-semibold">Trip management needs attention</p>
            <p>{error}</p>
          </div>
          <button 
            onClick={() => fetchActiveTrips()}
            className="soc-btn-secondary mt-3"
          >
            Retry
          </button>
        </div>
      )}

      {/* Active Trips */}
      <section className="command-panel soc-panel-pad" aria-labelledby="active-trips-title">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="active-trips-title" className="soc-section-title">Active Trips</h2>
          {!loading && !error && <p className="text-sm tabular-nums text-text-secondary">{trips.length} {trips.length === 1 ? 'trip' : 'trips'}</p>}
        </div>
        {loading ? <LoadingSkeleton variant="table" /> : trips.length > 0 ? (
          <>
          <ul className="space-y-2 lg:hidden">
            {trips.map((trip) => (
              <li key={trip.id} className="space-y-3 rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="min-w-0 break-words font-semibold text-text-primary">{trip.destination || 'Destination not recorded'}</h3>
                  {tripStatus(trip.status)}
                </div>
                <dl className="grid grid-cols-2 gap-2 text-sm text-text-secondary">
                  <div className="min-w-0"><dt>Vehicle</dt><dd className="break-words text-text-primary">{trip.vehicle_model || 'N/A'}{trip.vehicle_plate && ` · ${trip.vehicle_plate}`}</dd></div>
                  <div className="min-w-0"><dt>Driver</dt><dd className="break-words text-text-primary">{trip.driver_name || 'N/A'}</dd></div>
                  <div className="col-span-2"><dt>Start time (Manila)</dt><dd className="tabular-nums text-text-primary">{formatTripDateTime(trip.start_time)}</dd></div>
                </dl>
                {tripActions(trip)}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full border-collapse min-w-full">
              <thead className="thead-glass">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold text-text-primary border-b-2 border-border text-sm uppercase tracking-wider">Destination</th>
                  <th className="px-4 py-3 text-left font-semibold text-text-primary border-b-2 border-border text-sm uppercase tracking-wider">Vehicle</th>
                  <th className="px-4 py-3 text-left font-semibold text-text-primary border-b-2 border-border text-sm uppercase tracking-wider">Driver</th>
                  <th className="px-4 py-3 text-left font-semibold text-text-primary border-b-2 border-border text-sm uppercase tracking-wider">Start Time (Manila)</th>
                  <th className="px-4 py-3 text-left font-semibold text-text-primary border-b-2 border-border text-sm uppercase tracking-wider">Status</th>
                  <th className="px-4 py-3 text-left font-semibold text-text-primary border-b-2 border-border text-sm uppercase tracking-wider">Actions</th>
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
        ) : !error && <EmptyState icon={RouteIcon} title="No active trips" subtitle="Scheduled and in-progress trips will appear here." />}
      </section>

      {/* Trip Details Modal */}
      <SentinelModal open={selectedTrip !== null} onClose={() => setSelectedTrip(null)} title="Trip Details" size="lg">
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
                {selectedTrip.status === 'scheduled' && (
                  <button
                    onClick={() => {
                      updateTripStatus(selectedTrip.id, 'in_progress', 'scheduled')
                      setSelectedTrip(null)
                    }}
                    className="soc-btn-primary flex-1"
                  >
                    Start Trip
                  </button>
                )}
                {isTripInProgress(selectedTrip.status) && (
                  <button
                    onClick={() => {
                      completeTrip(selectedTrip)
                      setSelectedTrip(null)
                    }}
                    className="soc-btn-primary flex-1"
                  >
                    Complete Trip
                  </button>
                )}
                <button
                  onClick={() => setSelectedTrip(null)}
                  className="soc-btn soc-btn-neutral flex-1"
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

