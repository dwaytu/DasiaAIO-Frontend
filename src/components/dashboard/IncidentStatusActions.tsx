import { Check, CheckCircle2 } from 'lucide-react'
import type { Incident, IncidentActionState } from '../../hooks/useIncidents'

interface IncidentStatusActionsProps {
  label: string
  status?: Incident['status']
  action?: IncidentActionState
  onUpdate: (status: 'investigating' | 'resolved') => Promise<void>
}

export default function IncidentStatusActions({ label, status, action, onUpdate }: IncidentStatusActionsProps) {
  if (status === 'resolved') return null
  const investigating = status === 'investigating'

  return (
    <div className="mt-2 space-y-2">
      {action?.error && <p role="alert" className="soc-alert-error p-2 text-sm">{action.error}</p>}
      {action?.pending && <p role="status" className="text-sm text-text-secondary">Updating incident…</p>}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void onUpdate('investigating').catch(() => undefined)}
          className="soc-btn-primary min-h-11 px-3"
          disabled={investigating || action?.pending}
          aria-label={`Acknowledge ${label}`}
        >
          <Check className="h-4 w-4" aria-hidden="true" />
          {investigating ? 'Acknowledged' : 'Acknowledge'}
        </button>
        <button
          type="button"
          onClick={() => void onUpdate('resolved').catch(() => undefined)}
          className={`${investigating ? 'soc-btn-primary' : 'soc-btn-secondary'} min-h-11 px-3`}
          disabled={action?.pending}
          aria-label={`Resolve ${label}`}
        >
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          Resolve
        </button>
      </div>
    </div>
  )
}
