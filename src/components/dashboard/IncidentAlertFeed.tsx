import { FC } from 'react'
import { Check, CheckCircle2 } from 'lucide-react'
import { OpsAlert } from './OpsAlertFeed'
import { useOperationalEvent } from '../../context/OperationalEventContext'
import EventTimestamp from './EventTimestamp'

interface IncidentAlertFeedProps {
  alerts: OpsAlert[]
  loading?: boolean
  error?: string
  onUpdateStatus?: (incidentId: string, status: 'investigating' | 'resolved') => Promise<void>
}

const toneClass: Record<OpsAlert['severity'], string> = {
  critical: 'critical-glow border-danger-border bg-danger-bg text-danger-text',
  warning: 'status-bar-warning border-warning-border bg-warning-bg text-warning-text',
  info: 'status-bar-info border-info-border bg-info-bg text-info-text',
}

const IncidentAlertFeed: FC<IncidentAlertFeedProps> = ({ alerts, loading = false, error, onUpdateStatus }) => {
  const { selectedEventId, selectEvent } = useOperationalEvent()
  const criticalCount = alerts.filter((a) => a.severity === 'critical').length

  return (
    <section className="command-panel soc-panel-pad" aria-label="Incident alert feed">
      <div className="mb-4 border-b border-border-subtle pb-3">
        {criticalCount > 0 ? (
          <>
            <h3 className="text-base font-bold uppercase tracking-wide text-danger-text">
              Urgent incidents and alerts
            </h3>
            <p className="text-xs uppercase tracking-[0.16em] text-danger-text/80">
              {criticalCount} critical alert{criticalCount !== 1 ? 's' : ''} active
            </p>
          </>
        ) : (
          <>
            <h3 className="text-base font-bold uppercase tracking-wide text-text-primary">Incident Alert Feed</h3>
            <p className="text-xs uppercase tracking-[0.16em] text-text-tertiary">
              {error ? 'Incident feed unavailable' : loading ? 'Checking incidents' : 'No critical alerts'}
            </p>
          </>
        )}
      </div>

      <div className="max-h-[26rem] min-h-0 space-y-2 overflow-y-auto pr-1">
        {alerts.length === 0 ? (
          <p className="rounded border border-border-subtle bg-surface-elevated p-3 text-sm text-text-secondary" role="status">
            {error ? 'Incidents could not be refreshed.' : loading ? 'Loading incidents…' : 'No active incidents.'}
          </p>
        ) : (
          alerts.map((alert, index) => {
            const ageMinutes = alert.createdAt
              ? (Date.now() - new Date(alert.createdAt).getTime()) / 60000
              : 0
            const isOverdue = ageMinutes > 15
            const investigating = alert.incidentStatus === 'investigating'

            return (
              <article
                key={alert.id}
                className={`soc-animated-entry rounded border p-3 transition-colors motion-reduce:transition-none ${toneClass[alert.severity]} ${selectedEventId === (alert.incidentId ?? alert.id) ? 'ring-2 ring-info' : ''} ${isOverdue ? 'border-2' : ''}`}
                style={{ animationDelay: `${index * 60}ms` }}
              >
                <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em]">Severity: {alert.severity}</p>
                  <EventTimestamp timestamp={alert.createdAt} label="Reported" showSeconds />
                </div>
                <button
                  type="button"
                  className="mt-1 min-h-11 w-full break-words text-left text-sm font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
                  onClick={() => selectEvent({ id: alert.incidentId ?? alert.id, type: alert.incidentId ? 'incident' : 'alert', title: alert.title })}
                  aria-pressed={selectedEventId === (alert.incidentId ?? alert.id)}
                >
                  {alert.title}
                </button>
                <p className="mt-1 text-xs opacity-90">{alert.detail}</p>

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
