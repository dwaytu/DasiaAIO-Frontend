import React, { useState, useEffect } from 'react'
import { CircleCheck, Navigation, Truck, Wrench, X } from 'lucide-react'
import type { User } from '../context/AuthContext'
import { API_BASE_URL } from '../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'
import { logError } from '../utils/logger'
import { Link } from 'react-router'
import { VEHICLE_MAINTENANCE_URL } from '../router/routes'
import OperationalShell from './layout/OperationalShell'
import EmptyState from './shared/EmptyState'
import LoadingSkeleton from './shared/LoadingSkeleton'
import { getSidebarNav } from '../config/navigation'
import OperationalPageHeader from './shared/OperationalPageHeader'
import OperationalSummaryBand from './shared/OperationalSummaryBand'
import CompactRecord from './shared/CompactRecord'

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

const ArmoredCarDashboard: React.FC<ArmoredCarDashboardProps> = ({ user, onLogout, onViewChange, activeView }) => {
  const [activeTab, setActiveTab] = useState<'inventory' | 'trips'>('inventory')
  const [cars, setCars] = useState<ArmoredCar[]>([])
  const [trips, setTrips] = useState<Trip[]>([])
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
      setSuccess('Driver assigned. The guard location will appear as the vehicle on the map.')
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
      setSuccess('Driver unassigned. The guard will appear as a guard again on the map.')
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
      {status.replace(/_/g, ' ')}
    </span>
  )

  const driverControls = (car: ArmoredCar) => {
    if (driverAssignmentsState !== 'ready') return (
      <p className="text-sm text-text-secondary">{driverAssignmentsState === 'loading' ? 'Loading driver assignment...' : 'Driver assignment unavailable'}</p>
    )

    const assignment = driverAssignments.find((item) => item.car_id === car.id)
    const isSaving = driverActionCarId === car.id
    if (assignment) return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="wrap-anywhere">{assignment.guard_name || 'Assigned guard'}</span>
        <button type="button" className="soc-btn-danger min-h-11" onClick={() => void unassignDriver(assignment)} disabled={isSaving}>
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
  const activeTrips = trips.filter((t) => t.status === 'in_transit').length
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

        <div className="flex-1 p-4 md:p-8 overflow-y-auto w-full animate-fade-in">
          {readWarning && !loading && (
            <div className="soc-alert-warning mb-4 flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
              <p role="alert">{readWarning}</p>
              <button type="button" className="soc-btn-secondary" onClick={() => setInventoryRevision((revision) => revision + 1)}>Retry fleet inventory</button>
            </div>
          )}
          <section className="soc-surface mb-6 p-4 md:p-5">
            <OperationalPageHeader
              eyebrow="Fleet command"
              title="Armored Fleet Operations"
              description="Manage fleet readiness and drivers. Assign vehicles through Missions."
              icon={Truck}
              actions={<Link to={VEHICLE_MAINTENANCE_URL} className="soc-btn inline-flex min-h-11 items-center gap-2"><Wrench size={16} aria-hidden="true" /> Vehicle maintenance</Link>}
            />

            <div className="mt-4">
              <OperationalSummaryBand
                items={[
                  { label: 'Fleet total', value: inventoryMetric(cars.length), tone: 'info', icon: Truck },
                  { label: 'Available', value: inventoryMetric(availableCars), tone: 'success', icon: CircleCheck },
                  { label: 'Assigned', value: inventoryMetric(allocatedCars), tone: 'info', icon: Navigation },
                  { label: 'Maintenance', value: inventoryMetric(maintenanceCars), tone: maintenanceCars > 0 ? 'warning' : 'neutral', icon: Wrench },
                  { label: 'Active trips', value: tripsState === 'ready' ? activeTrips : tripsState === 'loading' ? 'Loading' : 'Unavailable', tone: activeTrips > 0 ? 'info' : 'neutral', icon: Navigation },
                ]}
              />
            </div>
          </section>

          {/* Tabs */}
          <div className="mb-6 flex flex-wrap gap-2 rounded border border-border-subtle bg-surface p-2">
            {(['inventory', 'trips'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={activeTab === tab}
                className={`rounded-md px-4 py-2 text-sm font-semibold uppercase tracking-wide whitespace-nowrap transition-all duration-300 ${
                  activeTab === tab
                    ? 'bg-(--color-info-bg) text-(--color-info-text) border border-(--color-info-border)'
                    : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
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
                <h2 className="text-lg md:text-xl font-bold text-text-primary mb-4 md:mb-6 pb-3 border-b border-border">Vehicle Inventory</h2>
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
                    <table className="w-full">
                      <thead className="h-11 border-b border-border-subtle bg-surface-elevated/50 text-xs font-semibold uppercase tracking-wider text-text-tertiary">
                        <tr>
                          <th className="px-4 py-3.5 text-left">A/C number</th>
                          <th className="px-4 py-3.5 text-left">Plate number</th>
                          <th className="px-4 py-3.5 text-left">Driver</th>
                          <th className="px-4 py-3.5 text-left">Status</th>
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
              <h2 className="text-lg md:text-xl font-bold text-text-primary mb-4 md:mb-6 pb-3 border-b border-border">Trip History</h2>
              {tripsState === 'loading' ? <LoadingSkeleton variant="table" /> : tripsState === 'unavailable' ? (
                <div className="soc-alert-error flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <p role="alert">Trip history is unavailable.</p>
                  <button type="button" className="soc-btn-secondary" onClick={() => void fetchTrips()}>Retry trip history</button>
                </div>
              ) : trips.length === 0 ? (
                <div className="text-center py-8 text-text-secondary text-sm md:text-base">No trips recorded</div>
              ) : (
                <>
                <ul className="space-y-2 lg:hidden" aria-label="Trip history">
                  {trips.map((trip) => (
                    <CompactRecord key={trip.id} title={trip.vehicle_number || trip.car_id} status={recordStatus(trip.status)} fields={[
                      { label: 'Assigned bank', value: trip.client_site_name || 'Not recorded' },
                      { label: 'Driver', value: trip.driver_name || 'Not recorded' },
                      { label: 'Dispatch', value: trip.start_time ? new Date(trip.start_time).toLocaleString() : 'Not recorded' },
                      { label: 'Return', value: trip.end_time ? new Date(trip.end_time).toLocaleString() : 'Not recorded' },
                    ]} />
                  ))}
                </ul>
                <div className="hidden overflow-x-auto lg:block">
                  <table className="w-full">
                    <thead className="h-11 border-b border-border-subtle bg-surface-elevated/50 text-xs font-semibold uppercase tracking-wider text-text-tertiary">
                      <tr>
                        <th className="px-4 py-3.5 text-left">Vehicle</th>
                        <th className="hidden px-4 py-3.5 text-left sm:table-cell">Assigned bank</th>
                        <th className="hidden px-4 py-3.5 text-left md:table-cell">Driver</th>
                        <th className="hidden px-4 py-3.5 text-left lg:table-cell">Dispatch</th>
                        <th className="hidden px-4 py-3.5 text-left lg:table-cell">Return</th>
                        <th className="px-4 py-3.5 text-left">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trips.map((trip) => (
                      <tr key={trip.id} className="border-b border-border-subtle/80 transition-colors hover:bg-surface-hover/50">
                        <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{trip.vehicle_number || trip.car_id}</td>
                        <td className="hidden px-4 py-3.5 align-middle text-sm text-text-primary sm:table-cell">{trip.client_site_name || 'Not recorded'}</td>
                        <td className="hidden px-4 py-3.5 align-middle text-sm text-text-primary md:table-cell">{trip.driver_name || 'Not recorded'}</td>
                        <td className="hidden px-4 py-3.5 align-middle text-sm text-text-primary lg:table-cell">{trip.start_time ? new Date(trip.start_time).toLocaleString() : 'Not recorded'}</td>
                        <td className="hidden px-4 py-3.5 align-middle text-sm text-text-primary lg:table-cell">{trip.end_time ? new Date(trip.end_time).toLocaleString() : 'In transit'}</td>
                        <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                          {recordStatus(trip.status)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </div>
          )}
        </div>
    </OperationalShell>
  )
}

export default ArmoredCarDashboard
