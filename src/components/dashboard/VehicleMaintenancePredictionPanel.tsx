import { useId, useState } from 'react'
import { Link } from 'react-router'
import type { VehicleMaintenancePrediction, VehicleRiskLevel } from '../../hooks/useVehicleMaintenancePrediction'
import { VEHICLE_MAINTENANCE_URL } from '../../router/routes'
import DisclosureArrow from '../shared/DisclosureArrow'
import StatusBadge from './ui/StatusBadge'

interface VehicleMaintenancePredictionPanelProps {
  predictions: VehicleMaintenancePrediction[]
  loading?: boolean
  error?: string
  lastUpdated?: string
  canOpenMaintenance?: boolean
  onRetry?: () => Promise<void>
}

const priorities = {
  HIGH: { label: 'Inspection needed', tone: 'danger' },
  MEDIUM: { label: 'Plan service', tone: 'warning' },
  LOW: { label: 'Routine service', tone: 'success' },
} as const satisfies Record<VehicleRiskLevel, { label: string; tone: string }>

const numberFormat = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 1 })

const formatInput = (value: number, unit: string) => Number.isFinite(value) && value >= 0
  ? `${numberFormat.format(value)} ${unit}`
  : 'Unavailable'

export default function VehicleMaintenancePredictionPanel({
  predictions,
  loading = false,
  error = '',
  lastUpdated,
  canOpenMaintenance = false,
  onRetry,
}: VehicleMaintenancePredictionPanelProps) {
  const headingId = useId()
  const [retrying, setRetrying] = useState(false)

  const retry = async () => {
    if (!onRetry || retrying) return
    setRetrying(true)
    try {
      await onRetry()
    } finally {
      setRetrying(false)
    }
  }

  return (
    <section className="command-panel min-w-0 rounded-lg border border-border bg-surface" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border-subtle px-4 py-3">
        <div>
          <h3 id={headingId} className="text-sm font-semibold text-text-primary">Vehicle maintenance priorities</h3>
          <p className="mt-1 text-xs text-text-secondary">Recommended follow-up based on service age and mileage records.</p>
        </div>
        {canOpenMaintenance && <Link to={VEHICLE_MAINTENANCE_URL} className="soc-btn-utility">Open vehicle maintenance</Link>}
      </div>

      <div className="space-y-3 p-4">
        {loading && <p role="status" className="text-sm text-text-secondary">Loading maintenance priorities…</p>}

        {!loading && error && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning-border bg-warning-bg p-3 text-sm text-warning-text">
            <p role="alert">{predictions.length > 0 ? 'Could not refresh priorities. Showing the last loaded results.' : 'Vehicle maintenance priorities are unavailable.'}</p>
            {onRetry && <button type="button" className="soc-btn-secondary" disabled={retrying} onClick={() => void retry()}>{retrying ? 'Retrying…' : 'Retry priorities'}</button>}
          </div>
        )}

        {!loading && !error && predictions.length === 0 && (
          <p className="text-sm text-text-secondary">No vehicle records are available for this maintenance review.</p>
        )}

        {predictions.length > 0 && (
          <>
            <p className="text-xs tabular-nums text-text-secondary">
              {predictions.length} {predictions.length === 1 ? 'vehicle' : 'vehicles'}
              {lastUpdated ? ` · ${error ? 'Last updated' : 'Updated'} at ${lastUpdated}` : ''}
            </p>
            <ul className="space-y-2 md:max-h-96 md:overflow-y-auto md:pr-1" aria-label="Vehicle maintenance recommendations" tabIndex={predictions.length > 3 ? 0 : undefined}>
              {predictions.map((item) => {
                const priority = priorities[item.riskLevel]
                return (
                  <li key={item.vehicleId} className="rounded-md border border-border-subtle bg-surface-elevated p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h4 className="break-words text-sm font-semibold text-text-primary">Vehicle {item.licensePlate}</h4>
                      <StatusBadge label={priority?.label ?? 'Priority unavailable'} tone={priority?.tone} />
                    </div>
                    <p className="mt-2 text-sm text-text-primary">
                      {priority ? item.recommendedAction : 'Check the vehicle’s maintenance record before scheduling follow-up.'}
                    </p>
                    <dl className="mt-3 grid gap-x-3 gap-y-2 text-xs min-[390px]:grid-cols-3">
                      <div><dt className="text-text-secondary">Service age used</dt><dd className="mt-0.5 font-semibold text-text-primary">{formatInput(item.daysSinceService, item.daysSinceService === 1 ? 'day' : 'days')}</dd></div>
                      <div><dt className="text-text-secondary">Mileage used</dt><dd className="mt-0.5 font-semibold text-text-primary">{formatInput(item.mileageSinceService, 'km')}</dd></div>
                      <div><dt className="text-text-secondary">Completed services</dt><dd className="mt-0.5 font-semibold text-text-primary">{item.maintenanceHistoryCount > 0 ? numberFormat.format(item.maintenanceHistoryCount) : 'None recorded'}</dd></div>
                    </dl>
                  </li>
                )
              })}
            </ul>
            <details className="group border-t border-border-subtle pt-1">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded text-sm font-semibold text-info-text focus-visible:outline-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
                <DisclosureArrow className="group-open:rotate-90" /> How priorities are calculated
              </summary>
              <p className="text-sm text-text-secondary">
                Time and mileage carry equal weight. If a service date is unavailable, the calculation uses the date the vehicle was added.
                Mileage comes from completed trip records or the vehicle’s odometer. The estimate uses zero when neither record supplies mileage.
                Use the maintenance record and an inspection to confirm what the vehicle needs.
              </p>
            </details>
          </>
        )}
      </div>
    </section>
  )
}
