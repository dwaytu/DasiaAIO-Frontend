import { FC } from 'react'
import type { PredictiveAlert } from '../../hooks/usePredictiveAlerts'
import StatusBadge from './ui/StatusBadge'

interface PredictiveAlertsPanelProps {
  alerts: PredictiveAlert[]
  loading?: boolean
  error?: string
}

const severityStyles: Record<string, string> = {
  critical: 'border-danger-border bg-danger-bg',
  warning: 'border-warning-border bg-warning-bg',
  info: 'border-info-border bg-info-bg',
}

const severityBadge = {
  critical: { label: 'Critical', tone: 'danger' },
  warning: { label: 'Warning', tone: 'warning' },
  info: { label: 'Info', tone: 'analytics' },
} as const

const isContextObject = (value: PredictiveAlert['context']): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const getNumericContext = (context: PredictiveAlert['context'], key: string): number | null => {
  if (!isContextObject(context)) return null
  const candidate = context[key]
  return typeof candidate === 'number' ? candidate : null
}

const getStringListContext = (context: PredictiveAlert['context'], key: string): string[] => {
  if (!isContextObject(context)) return []
  const candidate = context[key]
  if (!Array.isArray(candidate)) return []
  return candidate
    .map((entry) => {
      if (typeof entry === 'string') {
        return entry
      }
      if (typeof entry === 'object' && entry !== null && 'name' in entry && typeof entry.name === 'string') {
        return entry.name
      }
      return null
    })
    .filter((value): value is string => Boolean(value))
}

const getSuggestedAction = (alert: PredictiveAlert): string => {
  const category = (alert.category || '').toLowerCase()

  if (alert.severity === 'critical') {
    return 'Escalate to command lead and dispatch field verification immediately.'
  }

  if (category.includes('permit')) {
    return 'Queue permit validation checks and notify scheduling coordinators.'
  }

  if (category.includes('maintenance')) {
    return 'Review maintenance queue and hold non-essential vehicle assignments.'
  }

  if (alert.severity === 'warning') {
    return 'Monitor trend for 15 minutes and prepare mitigation resources.'
  }

  return 'Keep under observation and log the trend in the shift handoff report.'
}

const PredictiveAlertsPanel: FC<PredictiveAlertsPanelProps> = ({
  alerts,
  loading = false,
  error = '',
}) => {
  return (
    <section
      className="command-panel soc-panel-pad"
      aria-label="Operational risk alerts"
    >
      <div className="mb-3 border-b border-border-subtle pb-3">
        <h3 className="soc-section-title">Operational Risk Alerts</h3>
      </div>

      <div className="max-h-80 space-y-3 overflow-y-auto pr-1" aria-live="polite">
        {loading && <p className="text-center text-sm text-text-secondary">Loading risk alerts…</p>}

        {!loading && error && (
          <p role="alert" className="text-center text-sm text-danger-text">
            {error}
          </p>
        )}

        {!loading && !error && alerts.length === 0 && (
          <p className="text-center text-sm text-text-secondary">No risk alerts.</p>
        )}

        {!loading && !error && alerts.length > 0 && (
          <ul className="space-y-3" role="list">
            {alerts.map((alert) => {
              const severityClass = severityStyles[alert.severity] ?? severityStyles.info
              const badge = severityBadge[alert.severity] ?? severityBadge.info
              const categoryLabel = alert.category || 'Risk'
              const message = alert.message || 'No details provided.'
              const count = getNumericContext(alert.context, 'count')
              const guardNames = getStringListContext(alert.context, 'guards')
              const detectedLabel = alert.detectedAt
                ? new Date(alert.detectedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : undefined

              return (
                <li
                  key={alert.id}
                  className={`space-y-1 wrap-anywhere rounded border px-3 py-2 ${severityClass}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge label={badge.label} tone={badge.tone} />
                    <span className="text-xs font-semibold text-text-primary">{categoryLabel}</span>
                    {count !== null && <span className="text-xs tabular-nums text-text-secondary">Count: {count}</span>}
                    {detectedLabel && <span className="text-xs tabular-nums text-text-secondary">Detected {detectedLabel}</span>}
                  </div>
                  <p className="text-sm text-text-primary">{message}</p>
                  {guardNames.length > 0 && (
                    <p className="text-xs text-text-secondary">
                      Guards: {guardNames.slice(0, 3).join(', ')}
                      {guardNames.length > 3 ? '…' : ''}
                    </p>
                  )}
                  <p className="text-sm text-text-secondary">Next step: {getSuggestedAction(alert)}</p>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

export default PredictiveAlertsPanel
