import React, { useState, useEffect } from 'react'
import { Truck, Wrench, X } from 'lucide-react'
import type { User } from '../context/AuthContext'
import { API_BASE_URL } from '../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'
import { logError } from '../utils/logger'
import { isTripInProgress } from '../utils/tripManagement'
import { Link } from 'react-router'
import { ROUTES, VEHICLE_MAINTENANCE_URL } from '../router/routes'
import OperationalShell from './layout/OperationalShell'
import EmptyState from './shared/EmptyState'
import LoadingSkeleton from './shared/LoadingSkeleton'
import { getSidebarNav } from '../config/navigation'
import OperationalPageHeader from './shared/OperationalPageHeader'
import RegisterMetrics from './shared/RegisterMetrics'
import CompactRecord from './shared/CompactRecord'
import Pagination from './shared/Pagination'

interface ArmoredCar {
  id: string
  license_plate: string
  plate_number?: string | null
  vin: string
  model: string
  manufacturer: string
  status: string
  registration_expiry?: string
  insurance_expiry?: string
  last_maintenance_date?: string
  mileage: number
  created_at: string
  updated_at: string
}

interface GuardOption {
  id: string
  full_name: string
}

interface DriverAssignment {
  id: string
  car_id: string
  vehicle_number: string
  guard_id: string
  guard_name?: string
  guard_number?: number
  assignment_date: string
  end_date?: string
  status: string
}

interface Trip {
  id: string
  car_id: string
  driver_id: string
  allocation_id?: string
  start_location: string
  end_location?: string
  start_time: string
  end_time?: string
  distance_km?: string
  status: string
  mission_details?: string
  created_at: string
  updated_at: string
  vehicle_number?: string | null
  driver_name?: string | null
  client_site_name?: string | null
}

interface ArmoredCarDashboardProps {
  user: User
  onLogout: () => void
  onViewChange: (view: string) => void
  activeView?: string
}

const TRIPS_PAGE_SIZE = 20

const ArmoredCarDashboard: React.FC<ArmoredCarDashboardProps> = ({ user, onLogout, onViewChange, activeView }) => {
  const [activeTab, setActiveTab] = useState<'inventory' | 'trips'>('inventory')
  const [cars, setCars] = useState<ArmoredCar[]>([])
  const [trips, setTrips] = useState<Trip[]>([])
  const [tripPage, setTripPage] = useState(1)
  const [tripsState, setTripsState] = useState<'loading' | 'unavailable' | 'ready'>('loading')
  const [guards, setGuards] = useState<GuardOption[]>([])
  const [driverAssignments, setDriverAssignments] = useState<DriverAssignment[]>([])
  const [driverAssignmentsState, setDriverAssignmentsState] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>('')
  const [success, setSuccess] = useState<string>('')
  const [readWarning, setReadWarning] = useState<string>('')
  const [inventoryRevision, setInventoryRevision] = useState(0)
  const [selectedDriverByCar, setSelectedDriverByCar] = useState<Record<string, string>>({})
  const [driverActionCarId, setDriverActionCarId] = useState<string>('')
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false)

  const tripPageCount = Math.ceil(trips.length / TRIPS_PAGE_SIZE)
  const tripPageStart = (tripPage - 1) * TRIPS_PAGE_SIZE
  const visibleTrips = trips.slice(tripPageStart, tripPageStart + TRIPS_PAGE_SIZE)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function loadInventory() {
      setLoading(true)
      try {
        const inventory = await fetchJsonOrThrow<ArmoredCar[]>(
          `${API_BASE_URL}/api/armored-cars`,
          { headers: getAuthHeaders(), signal },
          'Failed to fetch cars',
        )
        if (!signal.aborted) {
          if (!Array.isArray(inventory)) throw new Error('Invalid fleet inventory response')
          setCars(inventory)
          setReadWarning('')
        }
      } catch (err) {
        if (signal.aborted) return
        logError('Failed to fetch cars:', err)
        setReadWarning('Armored-car inventory is currently unavailable.')
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }

    void loadInventory()
    return () => controller.abort()
  }, [inventoryRevision])

  useEffect(() => {
    const controller = new AbortController()
    void fetchTrips(controller.signal)
    void fetchGuards(controller.signal)
    void fetchDriverAssignments(controller.signal)
    return () => controller.abort()
  }, [])

  const fetchGuards = async (signal?: AbortSignal) => {
    try {
      const data = await fetchJsonOrThrow<GuardOption[]>(
        `${API_BASE_URL}/api/guards`,
        { headers: getAuthHeaders(), signal },
        'Failed to fetch guards',
      )
      if (!signal?.aborted) setGuards(data)
    } catch (err) {
      if (!signal?.aborted) logError('Failed to fetch guards:', err)
    }
  }

  const fetchDriverAssignments = async (signal?: AbortSignal) => {
    try {
      const data = await fetchJsonOrThrow<DriverAssignment[]>(
        `${API_BASE_URL}/api/driver-assignments`,
        { headers: getAuthHeaders(), signal },
        'Failed to fetch vehicle drivers',
      )
      if (!signal?.aborted) {
        setDriverAssignments(data)
        setDriverAssignmentsState('ready')
      }
    } catch (err) {
      if (!signal?.aborted) {
        setDriverAssignmentsState('unavailable')
        logError('Failed to fetch vehicle drivers:', err)
      }
    }
  }

  const assignDriver = async (carId: string) => {
    const guardId = selectedDriverByCar[carId]
    if (!guardId) {
      setError('Choose a guard before assigning a driver.')
      return
    }

    setDriverActionCarId(carId)
    setError('')
    try {
      await fetchJsonOrThrow<{ message: string }>(
        `${API_BASE_URL}/api/driver-assignment/assign`,
        {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ carId, guardId }),
        },
        'Failed to assign driver',
      )
      setSuccess('Driver assigned.')
      setSelectedDriverByCar((previous) => ({ ...previous, [carId]: '' }))
      await fetchDriverAssignments()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to assign driver'
      setError(message)
    } finally {
      setDriverActionCarId('')
    }
  }

  const unassignDriver = async (assignment: DriverAssignment) => {
    setDriverActionCarId(assignment.car_id)
    setError('')
    try {
      await fetchJsonOrThrow<{ message: string }>(
        `${API_BASE_URL}/api/driver-assignment/${assignment.id}/unassign`,
        {
          method: 'POST',
          headers: getAuthHeaders(),
        },
        'Failed to unassign driver',
      )
      setSuccess('Driver unassigned.')
      await fetchDriverAssignments()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to unassign driver'
      setError(message)
    } finally {
      setDriverActionCarId('')
    }
  }

  const fetchTrips = async (signal?: AbortSignal) => {
    setTripsState('loading')
    try {
      const data = await fetchJsonOrThrow<Trip[]>(
        `${API_BASE_URL}/api/trips`,
        { headers: getAuthHeaders(), signal },
        'Failed to fetch trips'
      )
      if (!signal?.aborted) {
        setTrips(data)
        setTripPage(page => Math.min(page, Math.max(1, Math.ceil(data.length / TRIPS_PAGE_SIZE))))
        setTripsState('ready')
      }
    } catch (err) {
      if (!signal?.aborted) {
        setTripsState('unavailable')
        logError('Failed to fetch trips:', err)
      }
    }
  }

  const getStatusColor = (status: string) => {
    switch (status.toLowerCase()) {
      case 'available':
      case 'completed':
        return 'bg-success-bg text-success-text border-success-border'
      case 'allocated':
        return 'bg-info-bg text-info-text border-info-border'
      case 'maintenance':
        return 'bg-warning-bg text-warning-text border-warning-border'
      default:
        return 'bg-surface-elevated text-text-secondary border-border-elevated'
    }
  }

  const recordStatus = (status: string) => (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${getStatusColor(status)}`}>
      {status.toLowerCase() === 'completed' ? 'Completed' : status.replace(/_/g, ' ')}
    </span>
  )

  const driverControls = (car: ArmoredCar) => {
    if (driverAssignmentsState !== 'ready') return (
      <p className="text-sm text-text-secondary">{driverAssignmentsState === 'loading' ? 'Loading driver assignment...' : 'Driver assignment unavailable'}</p>
    )

    const assignment = driverAssignments.find((item) => item.car_id === car.id)
    const isSaving = driverActionCarId === car.id
    if (assignment) return (
      <div className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <span className="min-w-0 wrap-anywhere">{assignment.guard_name || 'Assigned guard'}</span>
        <button type="button" className="soc-btn-danger min-h-11 w-24" onClick={() => void unassignDriver(assignment)} disabled={isSaving}>
          {isSaving ? 'Saving...' : 'Unassign'}
        </button>
      </div>
    )

    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <select aria-label={`Choose driver for ${car.license_plate}`} value={selectedDriverByCar[car.id] || ''}
          onChange={(event) => setSelectedDriverByCar((previous) => ({ ...previous, [car.id]: event.target.value }))}
          className="soc-form-control min-h-11 min-w-0 max-w-full flex-1" disabled={isSaving || guards.length === 0}>
          <option value="">{guards.length ? 'Choose guard' : 'No guards available'}</option>
          {guards.map((guard) => <option key={guard.id} value={guard.id}>{guard.full_name}</option>)}
        </select>
        <button type="button" className="soc-btn-secondary min-h-11" onClick={() => void assignDriver(car.id)} disabled={isSaving || !selectedDriverByCar[car.id]}>
          {isSaving ? 'Saving...' : 'Assign'}
        </button>
      </div>
    )
  }


  const availableCars = cars.filter((c) => c.status === 'available').length
  const allocatedCars = cars.filter((c) => c.status === 'allocated').length
  const maintenanceCars = cars.filter((c) => c.status === 'maintenance').length
  const activeTrips = trips.filter((trip) => isTripInProgress(trip.status)).length
  const inventoryMetric = (value: number) => loading ? 'Loading' : readWarning ? 'Unavailable' : value

  return (
    <OperationalShell
      user={user}
      title="ARMORED CARS"
      navItems={getSidebarNav(user.role)}
      activeView={activeView || 'armored-cars'}
      onNavigate={(view) => onViewChange?.(view)}
      onLogout={onLogout}
      mobileMenuOpen={mobileMenuOpen}
      onMenuOpen={() => setMobileMenuOpen(true)}
      onMenuClose={() => setMobileMenuOpen(false)}
      onLogoClick={() => onViewChange?.('dashboard')}
    >

        {error && (
          <div className="soc-alert-error mx-4 my-3 flex items-center justify-between gap-2 p-3 text-sm">
            <p role="alert">{error}</p>
            <button
              type="button" className="soc-btn-neutral min-w-11" aria-label="Dismiss fleet error"
              onClick={() => setError('')}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
        {success && (
          <div className="soc-alert-success mx-4 my-3 flex items-center justify-between gap-2 p-3 text-sm">
            <p role="status">{success}</p>
            <button
              type="button" className="soc-btn-neutral min-w-11" aria-label="Dismiss fleet notice"
              onClick={() => setSuccess('')}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="min-w-0 flex-1 w-full">
          {readWarning && !loading && (
            <div className="soc-alert-warning mb-4 flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
              <p role="alert">{readWarning}</p>
              <button type="button" disabled={loading} className="soc-btn-secondary" onClick={() => setInventoryRevision((revision) => revision + 1)}>Retry fleet inventory</button>
            </div>
          )}
          <section className="soc-surface mb-6 p-4 md:p-5">
            <OperationalPageHeader
              title="Fleet readiness"
              description="Review vehicles, driver assignments, and trip history."
              icon={Truck}
              actions={<Link to={VEHICLE_MAINTENANCE_URL} className="soc-btn-secondary"><Wrench size={16} aria-hidden="true" /> Vehicle maintenance</Link>}
            />

            <div className="mt-4">
              <RegisterMetrics
                name="Fleet summary"
                metrics={[
                  { label: 'Fleet total', value: inventoryMetric(cars.length) },
                  { label: 'Available', value: inventoryMetric(availableCars) },
                  { label: 'Assigned', value: inventoryMetric(allocatedCars) },
                  { label: 'Maintenance', value: inventoryMetric(maintenanceCars) },
                  { label: 'Active trips', value: tripsState === 'ready' ? activeTrips : tripsState === 'loading' ? 'Loading' : 'Unavailable' },
                ]}
              />
            </div>
          </section>

          {/* Tabs */}
          <div role="group" aria-label="Fleet records" className="mb-3 flex flex-wrap gap-1 border-b border-border-subtle pb-2">
            {(['inventory', 'trips'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={activeTab === tab}
                className={`whitespace-nowrap ${
                  activeTab === tab
                    ? 'soc-btn-secondary bg-info-bg text-info-text border-info-border'
                    : 'soc-btn-utility'
                }`}
                onClick={() => setActiveTab(tab)}
              >
                {tab === 'inventory' && 'Vehicle Inventory'}
                {tab === 'trips' && 'Trips'}
              </button>
            ))}
          </div>

          {/* Inventory Tab */}
          {activeTab === 'inventory' && (
            <div>
              {/* Vehicle Inventory */}
              <div className="table-glass rounded p-4 md:p-6">
                <h2 className="soc-section-title mb-4 border-b border-border-subtle pb-3">Vehicle inventory</h2>
                {loading ? (
                  <LoadingSkeleton variant="table" />
                ) : readWarning ? null : cars.length === 0 ? (
                  <EmptyState icon={Truck} title="No vehicles in fleet" subtitle="Use the Management panel to register vehicles" />
                ) : (
                  <>
                  {driverAssignmentsState === 'unavailable' && <button type="button" className="soc-btn-secondary mb-3" onClick={() => {
                    setDriverAssignmentsState('loading')
                    void fetchDriverAssignments()
                  }}>Retry driver assignments</button>}
                  <ul className="space-y-2 lg:hidden" aria-label="Vehicle inventory">
                    {cars.map((car) => (
                      <CompactRecord key={car.id} title={`A/C ${car.license_plate}`} status={recordStatus(car.status)} fields={[
                        { label: 'Plate number', value: car.plate_number || 'Not provided' },
                      ]} actions={driverControls(car)} />
                    ))}
                  </ul>
                  <div className="hidden overflow-x-auto lg:block">
                    <table className="soc-register-table">
                      <caption className="sr-only">Vehicle inventory</caption>
                      <thead>
                        <tr>
                          <th scope="col">A/C number</th>
                          <th scope="col">Plate number</th>
                          <th scope="col">Driver</th>
                          <th scope="col">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cars.map((car) => (
                          <tr key={car.id} className="border-b border-border-subtle/80 transition-colors hover:bg-surface-hover/50">
                            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{car.license_plate}</td>
                            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{car.plate_number || 'Not provided'}</td>
                            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                              {driverControls(car)}
                            </td>
                            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                              {recordStatus(car.status)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Trips Tab */}
          {activeTab === 'trips' && (
            <div className="table-glass rounded p-4 md:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
                <h2 className="soc-section-title">Trip history</h2>
                <Link to={ROUTES.TRIPS} className="soc-btn-secondary">Open active trips</Link>
              </div>
              {tripsState === 'loading' ? <LoadingSkeleton variant="table" /> : tripsState === 'unavailable' ? (
                <div className="soc-alert-error flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <p role="alert">Trip history is unavailable.</p>
                  <button type="button" className="soc-btn-secondary" onClick={() => void fetchTrips()}>Retry trip history</button>
                </div>
              ) : trips.length === 0 ? (
                <EmptyState icon={Truck} title="No trips recorded" subtitle="Vehicle trip records will appear here." />
              ) : (
                <>
                <ul className="space-y-2 lg:hidden" aria-label="Trip history">
                  {visibleTrips.map((trip) => (
                    <CompactRecord key={trip.id} title={trip.vehicle_number || trip.car_id} status={recordStatus(trip.status)} fields={[
                      { label: 'Assigned bank', value: trip.client_site_name || 'Not recorded' },
                      { label: 'Driver', value: trip.driver_name || 'Not recorded' },
                      { label: 'Dispatch', value: trip.start_time ? new Date(trip.start_time).toLocaleString() : 'Not recorded' },
                      { label: 'Return', value: trip.end_time ? new Date(trip.end_time).toLocaleString() : 'Not recorded' },
                    ]} />
                  ))}
                </ul>
                <div className="hidden overflow-x-auto lg:block">
                  <table className="soc-register-table">
                    <caption className="sr-only">Trip history</caption>
                    <thead>
                      <tr>
                        <th scope="col">Vehicle</th>
                        <th scope="col">Assigned bank</th>
                        <th scope="col">Driver</th>
                        <th scope="col">Dispatch</th>
                        <th scope="col">Return</th>
                        <th scope="col">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleTrips.map((trip) => (
                      <tr key={trip.id} className="border-b border-border-subtle/80 transition-colors hover:bg-surface-hover/50">
                        <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{trip.vehicle_number || trip.car_id}</td>
                        <td className="hidden px-4 py-3.5 align-middle text-sm text-text-primary sm:table-cell">{trip.client_site_name || 'Not recorded'}</td>
                        <td className="hidden px-4 py-3.5 align-middle text-sm text-text-primary md:table-cell">{trip.driver_name || 'Not recorded'}</td>
                        <td className="hidden px-4 py-3.5 align-middle text-sm text-text-primary lg:table-cell">{trip.start_time ? new Date(trip.start_time).toLocaleString() : 'Not recorded'}</td>
                        <td className="hidden px-4 py-3.5 align-middle text-sm text-text-primary lg:table-cell">{trip.end_time ? new Date(trip.end_time).toLocaleString() : 'Not recorded'}</td>
                        <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                          {recordStatus(trip.status)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {tripPageCount > 1 && (
                  <Pagination
                    label="Trip history pages"
                    className="mt-3 border-t border-border-subtle pt-3"
                    page={tripPage}
                    pageCount={tripPageCount}
                    onPageChange={setTripPage}
                    summary={`Showing ${tripPageStart + 1}–${tripPageStart + visibleTrips.length} of ${trips.length} trips`}
                  />
                )}
                </>
              )}
            </div>
          )}
        </div>
    </OperationalShell>
  )
}

export default ArmoredCarDashboard
