import { FC } from 'react'
import { Check, CheckCircle2, Siren } from 'lucide-react'
import { OpsAlert } from './OpsAlertFeed'
import { useOperationalEvent } from '../../context/OperationalEventContext'
import EventTimestamp from './EventTimestamp'
import EmptyState from '../shared/EmptyState'
import LoadingSkeleton from '../shared/LoadingSkeleton'
import StatusBadge from './ui/StatusBadge'

interface IncidentAlertFeedProps {
  alerts: OpsAlert[]
  loading?: boolean
  error?: string
  onUpdateStatus?: (incidentId: string, status: 'investigating' | 'resolved') => Promise<void>
}

const severityTone = {
  critical: 'danger',
  warning: 'warning',
  info: 'analytics',
} as const

const severityBorder: Record<OpsAlert['severity'], string> = {
  critical: 'border-l-danger',
  warning: 'border-l-warning',
  info: 'border-l-info',
}

const IncidentAlertFeed: FC<IncidentAlertFeedProps> = ({ alerts, loading = false, error, onUpdateStatus }) => {
  const { selectedEventId, selectEvent } = useOperationalEvent()
  const criticalCount = alerts.filter((a) => a.severity === 'critical').length

  return (
    <section className="command-panel soc-panel-pad" aria-label="Incident alert feed">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
        <h3 className="soc-section-title">{criticalCount > 0 ? 'Urgent incidents and alerts' : 'Incident Alert Feed'}</h3>
        {criticalCount > 0 && <StatusBadge label={`${criticalCount} critical`} tone="danger" />}
      </div>

      {error && (
        <p className="mb-3 rounded-lg border border-warning-border bg-warning-bg p-3 text-sm text-warning-text" role="status">
          Incidents could not be refreshed.{alerts.length > 0 ? ' Showing the last loaded alerts.' : ''}
        </p>
      )}
      <div className="max-h-[26rem] min-h-0 space-y-2 overflow-y-auto pr-1">
        {alerts.length === 0 ? (
          error ? null : loading ? <LoadingSkeleton variant="table" /> : (
            <EmptyState icon={Siren} title="No active incidents" subtitle="Incidents will appear here when reported." />
          )
        ) : (
          alerts.map((alert) => {
            const ageMinutes = alert.createdAt
              ? (Date.now() - new Date(alert.createdAt).getTime()) / 60000
              : 0
            const isOverdue = ageMinutes > 15
            const investigating = alert.incidentStatus === 'investigating'

            return (
              <article
                key={alert.id}
                className={`rounded-lg border border-l-4 border-border bg-surface p-3 ${severityBorder[alert.severity]} ${selectedEventId === (alert.incidentId ?? alert.id) ? 'ring-2 ring-info' : ''}`}
              >
                <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                  <StatusBadge label={`Severity: ${alert.severity}`} tone={severityTone[alert.severity]} />
                  {investigating && <StatusBadge label="Investigating" tone="analytics" />}
                  {isOverdue && <StatusBadge label="Reported over 15 min ago" tone="warning" />}
                  <EventTimestamp timestamp={alert.createdAt} label="Reported" showSeconds />
                </div>
                <button
                  type="button"
                  className="mt-1 min-h-11 w-full wrap-anywhere text-left text-sm font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  onClick={() => selectEvent({ id: alert.incidentId ?? alert.id, type: alert.incidentId ? 'incident' : 'alert', title: alert.title })}
                  aria-pressed={selectedEventId === (alert.incidentId ?? alert.id)}
                >
                  {alert.title}
                </button>
                <p className="wrap-anywhere text-sm text-text-secondary">{alert.detail}</p>

                {alert.incidentId && onUpdateStatus && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void onUpdateStatus(alert.incidentId!, 'investigating')
                      }}
                      className="soc-btn-primary min-h-11 px-3"
                      disabled={investigating}
                      aria-label={`Acknowledge ${alert.title}`}
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      {investigating ? 'Acknowledged' : 'Acknowledge'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void onUpdateStatus(alert.incidentId!, 'resolved')
                      }}
                      className={`${investigating ? 'soc-btn-primary' : 'soc-btn-secondary'} min-h-11 px-3`}
                      aria-label={`Resolve ${alert.title}`}
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      Resolve
                    </button>
                  </div>
                )}
              </article>
            )
          })
        )}
      </div>
    </section>
  )
}

export default IncidentAlertFeed
