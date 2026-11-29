import { useEffect, useRef, useState, type FormEvent } from 'react'
import { reliefLabel, reliefTime, requestShiftRelief, type ReliefRequest } from '../../utils/shiftRelief'
import SentinelModal from '../shared/SentinelModal'

interface Candidate {
  id: string
  name: string
}

export default function ShiftReliefQueue({ onAssigned, onAvailability }: { onAssigned: () => void; onAvailability?: (available: boolean) => void }) {
  const [requests, setRequests] = useState<ReliefRequest[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [lastUpdated, setLastUpdated] = useState('')
  const [selection, setSelection] = useState<ReliefRequest | null>(null)
  const [guards, setGuards] = useState<Candidate[]>([])
  const [selectedGuard, setSelectedGuard] = useState('')
  const [candidateLoading, setCandidateLoading] = useState(false)
  const [assignmentError, setAssignmentError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [saving, setSaving] = useState(false)
  const mutation = useRef<AbortController | null>(null)
  const currentRead = useRef<AbortController | null>(null)

  useEffect(() => () => mutation.current?.abort(), [])
  useEffect(() => { onAvailability?.(loaded && !loadError) }, [loaded, loadError, onAvailability])
  useEffect(() => {
    async function load() {
      if (document.hidden || currentRead.current || mutation.current) return
      const request = new AbortController()
      currentRead.current = request
      try {
        const result = await requestShiftRelief<{ requests: ReliefRequest[] }>('/queue', { signal: request.signal })
        if (request.signal.aborted) return
        if (!Array.isArray(result.requests)) throw new Error('Relief requests are currently unavailable.')
        setRequests(result.requests)
        setLoadError('')
        setLastUpdated(new Date().toLocaleTimeString())
      } catch (cause) {
        if (request.signal.aborted) return
        setLoadError(cause instanceof Error ? cause.message : 'Could not load relief requests.')
      } finally {
        if (currentRead.current === request) currentRead.current = null
        if (!request.signal.aborted) setLoaded(true)
      }
    }
    void load()
    const timer = window.setInterval(load, 15_000)
    window.addEventListener('online', load)
    document.addEventListener('visibilitychange', load)
    return () => {
      currentRead.current?.abort()
      currentRead.current = null
      window.clearInterval(timer)
      window.removeEventListener('online', load)
      document.removeEventListener('visibilitychange', load)
    }
  }, [refresh])

  useEffect(() => {
    if (!selection) return
    const request = new AbortController()
    setCandidateLoading(true)
    setGuards([])
    setSelectedGuard('')
    setAssignmentError('')
    void requestShiftRelief<{ guards: Candidate[] }>(`/requests/${encodeURIComponent(selection.id)}/candidates`, { signal: request.signal })
      .then((data) => { if (!request.signal.aborted) setGuards(data.guards) })
      .catch((cause) => {
        if (!request.signal.aborted) setAssignmentError(cause instanceof Error ? cause.message : 'Could not load eligible guards.')
      })
      .finally(() => { if (!request.signal.aborted) setCandidateLoading(false) })
    return () => request.abort()
  }, [selection])

  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selection || !selectedGuard || mutation.current) return
    const request = new AbortController()
    mutation.current = request
    currentRead.current?.abort()
    setSaving(true)
    setAssignmentError('')
    setFeedback('')
    try {
      const result = await requestShiftRelief<ReliefRequest>(`/requests/${encodeURIComponent(selection.id)}/assign`, {
        method: 'POST',
        body: JSON.stringify({ guardId: selectedGuard }),
        signal: request.signal,
      })
      if (request.signal.aborted) return
      setRequests((current) => current.map((item) => item.id === result.id ? result : item))
      setSelection(null)
      setFeedback('Reliever assigned. Check-in at the post will complete the handoff.')
      setRefresh((value) => value + 1)
      onAssigned()
    } catch (cause) {
      if (!request.signal.aborted) setAssignmentError(cause instanceof Error ? cause.message : 'Could not assign a reliever.')
    } finally {
      mutation.current = null
      if (!request.signal.aborted) setSaving(false)
    }
  }

  const open = requests.filter((item) => item.status === 'pending' || item.status === 'assigned')
  const history = requests.filter((item) => item.status === 'completed' || item.status === 'expired')
  return (
    <section className="command-panel soc-panel-pad space-y-3" aria-label="Shift relief queue">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="soc-section-title">Shift relief</h2>
        {lastUpdated && <p className="text-xs text-text-secondary">Last updated {lastUpdated}</p>}
      </div>
      {loadError && <div className="space-y-2"><p role="alert" className="text-sm text-warning-text">{loadError} {lastUpdated && 'Showing the last successful results.'}</p><button type="button" className="soc-btn-secondary" disabled={saving} onClick={() => setRefresh((value) => value + 1)}>Retry relief requests</button></div>}
      {feedback && <p role="status" className="text-sm text-success-text">{feedback}</p>}
      {!loaded && <p className="text-sm text-text-secondary" role="status">Loading relief requests…</p>}
      {loaded && !loadError && !open.length && <p className="text-sm text-text-secondary">No open relief requests.</p>}
      {open.length > 0 && <ul className="space-y-2">
        {open.map((item) => (
          <li key={item.id} className={`space-y-2 rounded border p-3 text-sm text-text-secondary ${item.coverageNeeded ? 'border-warning-border bg-warning-bg' : 'border-border-subtle'}`}>
            <p className="font-semibold text-text-primary">{item.guardName} · {item.siteName}</p>
            <p className={item.coverageNeeded ? 'font-semibold text-warning-text' : 'font-semibold text-text-primary'}>{reliefLabel(item)}</p>
            <p className="wrap-anywhere">{item.reason}</p>
            <p>Shift ends {reliefTime.format(new Date(item.shiftEndAt))} Philippine time.</p>
            {item.reportedDepartureAt && <p>Departure reported for {reliefTime.format(new Date(item.reportedDepartureAt))}{item.receivedDepartureAt && ` · received ${reliefTime.format(new Date(item.receivedDepartureAt))}`}</p>}
            {item.relieverName && <p>{item.relieverName} · Awaiting check-in</p>}
            {item.status === 'pending' &&
              <button type="button" className="soc-btn soc-btn-primary min-h-11 px-3" onClick={() => setSelection(item)}>
                Assign reliever<span className="sr-only"> for {item.guardName}</span>
              </button>}
          </li>
        ))}
      </ul>}
      {history.length > 0 && (
        <details className="rounded border border-border-subtle p-3">
          <summary className="cursor-pointer font-semibold text-text-primary">Recent relief history</summary>
          <ul className="mt-2 space-y-2 text-sm text-text-secondary">
            {history.map((item) => (
              <li key={item.id}>
                <span className="font-semibold text-text-primary">{item.guardName} · {item.siteName}</span>
                {' · '}{reliefLabel(item)}
                {item.relieverName && ` · ${item.relieverName}`}
                {item.handedOffAt && ` · ${reliefTime.format(new Date(item.handedOffAt))}`}
                {item.reportedDepartureAt && (
                  <p className="text-warning-text">Emergency departure awaiting review · {reliefTime.format(new Date(item.reportedDepartureAt))}</p>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      <SentinelModal open={selection !== null} onClose={() => setSelection(null)} closeDisabled={saving} title="Assign reliever" subtitle={selection?.siteName}>
        <form className="space-y-3" onSubmit={(event) => void assign(event)}>
          {assignmentError && <p role="alert" className="text-sm text-danger-text">{assignmentError}</p>}
          {candidateLoading && <p role="status" className="text-sm text-text-secondary">Finding eligible guards…</p>}
          {!candidateLoading && !guards.length && !assignmentError && <p className="text-sm text-text-secondary">No eligible guard is available for the remaining shift.</p>}
          {guards.length > 0 && (
            <label className="block text-sm font-medium text-text-primary">Reliever
              <select required className="soc-form-control mt-1 block w-full" disabled={saving} value={selectedGuard} onChange={(event) => setSelectedGuard(event.target.value)}>
                <option value="">Choose a guard</option>
                {guards.map((guard) => <option key={guard.id} value={guard.id}>{guard.name}</option>)}
              </select>
            </label>
          )}
          <button type="submit" disabled={saving || !selectedGuard} className="soc-btn soc-btn-primary min-h-11 px-3">Confirm assignment</button>
        </form>
      </SentinelModal>
    </section>
  )
}
