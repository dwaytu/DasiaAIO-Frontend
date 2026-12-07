import { FC } from 'react'
import type { Incident } from '../../hooks/useIncidents'
import { resolveIncidentSiteName } from '../../utils/incidentSite'

interface IncidentSeverityMonitoringPanelProps {
  incidents: Incident[]
  loading?: boolean
  error?: string
}

const severityBadgeClass: Record<Incident['priority'], string> = {
  critical: 'soc-status-danger',
  high: 'soc-status-danger',
  medium: 'soc-status-warning',
  low: 'soc-status-success',
}

const statusPillClass: Record<Incident['status'], string> = {
  open: 'soc-status-danger',
  investigating: 'soc-status-info',
  resolved: 'soc-status-success',
}

const IncidentSeverityMonitoringPanel: FC<IncidentSeverityMonitoringPanelProps> = ({
  incidents,
  loading = false,
  error = '',
}) => {
  const activeIncidents = incidents.filter((item) => item.status !== 'resolved')
  const severitySummary = {
    critical: activeIncidents.filter((item) => item.priority === 'critical').length,
    high: activeIncidents.filter((item) => item.priority === 'high').length,
    medium: activeIncidents.filter((item) => item.priority === 'medium').length,
    low: activeIncidents.filter((item) => item.priority === 'low').length,
  }

  return (
    <section
      className="command-panel soc-panel-pad"
      aria-label="Incident severity monitoring"
    >
      <div className="mb-3 border-b border-border-subtle pb-3">
        <h3 className="soc-section-title">Incident Severity Monitoring</h3>
      </div>

      <div className="space-y-3" aria-live="polite">
        <div className="grid grid-cols-2 gap-2 min-[400px]:grid-cols-4">
          <div className="soc-status-danger flex-col items-center w-full justify-center rounded-md px-2 py-1.5 text-center">
            <p className="text-xs font-semibold">Critical</p>
            <p className="text-base font-bold tabular-nums">{severitySummary.critical}</p>
          </div>
          <div className="soc-status-danger flex-col items-center w-full justify-center rounded-md px-2 py-1.5 text-center">
            <p className="text-xs font-semibold">High</p>
            <p className="text-base font-bold tabular-nums">{severitySummary.high}</p>
          </div>
          <div className="soc-status-warning flex-col items-center w-full justify-center rounded-md px-2 py-1.5 text-center">
            <p className="text-xs font-semibold">Medium</p>
            <p className="text-base font-bold tabular-nums">{severitySummary.medium}</p>
          </div>
          <div className="soc-status-success flex-col items-center w-full justify-center rounded-md px-2 py-1.5 text-center">
            <p className="text-xs font-semibold">Low</p>
            <p className="text-base font-bold tabular-nums">{severitySummary.low}</p>
          </div>
        </div>

        {loading && <p className="text-center text-sm text-text-secondary">Loading incidents…</p>}

        {!loading && error && (
          <p role="alert" className="text-center text-sm text-danger-text">
            {error}
          </p>
        )}

        {!loading && !error && activeIncidents.length > 0 && (
          <ul className="space-y-2" role="list">
            {activeIncidents.slice(0, 6).map((incident) => {
              const timeLabel = new Date(incident.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              return (
                <li
                  key={incident.id}
                  className="rounded-md border border-border bg-surface px-3 py-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 wrap-anywhere">
                      <p className="text-sm font-semibold text-text-primary">{incident.title}</p>
                      <p className="text-sm text-text-secondary">{resolveIncidentSiteName(incident)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex rounded border px-2 py-0.5 text-xs font-semibold capitalize ${severityBadgeClass[incident.priority]}`}>
                        {incident.priority}
                      </span>
                      <span className={`inline-flex rounded border px-2 py-0.5 text-xs font-semibold capitalize ${statusPillClass[incident.status]}`}>
                        {incident.status}
                      </span>
                    </div>
                  </div>
                  <p className="mt-1 text-xs tabular-nums text-text-secondary">Reported {timeLabel}</p>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

export default IncidentSeverityMonitoringPanel
