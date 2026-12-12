import { useEffect, useRef, useState, type FormEvent } from 'react'
import { HttpResponseError } from '../../utils/api'
import { formatPostCheckDate, isLatePostCheck, requestPostChecks, type PostCheck } from '../../utils/postChecks'
import SentinelModal from '../shared/SentinelModal'

interface PilotSite {
  id: string
  name: string
  enabled: boolean
  responseMinutes: number
  supervisorId: string | null
}

interface PilotShift {
  id: string
  guardId: string
  guardName: string
  siteId: string
  siteName: string
  startAt: string
  endAt: string
  phoneLastSeenAt: string | null
  guardLastVerifiedAt: string | null
}

const METHODS = { phone: 'Phone', site_contact: 'Site contact', in_person: 'In person' }
const OUTCOMES = { confirmed_present: 'Confirmed present', confirmed_away: 'Confirmed away', unable_to_verify: 'Unable to verify' }
const EXCEPTION_TYPES = { break: 'Break', patrol: 'Patrol', relief: 'Relief' }

interface ShiftException {
  id: string
  shiftId: string
  kind: keyof typeof EXCEPTION_TYPES
  startsAt: string
  endsAt: string
}

interface ManagementData {
  checks: PostCheck[]
  sites: PilotSite[]
  supervisors: { id: string; name: string }[]
  shifts: PilotShift[]
  exceptions: ShiftException[]
  canConfigure: boolean
}

const EMPTY_FOLLOW_UP = { method: '', outcome: '', notes: '' }
const EMPTY_EXCEPTION = { shiftId: '', kind: 'break', startsAt: '', endsAt: '' }
const POLL_INTERVAL_MS = 15_000

function postCheckOptions(labels: Record<string, string>) {
  return Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)
}

function VerificationTimes({ shift }: { shift?: PilotShift }) {
  return (
    <>
      <div><dt>Phone last seen at post</dt><dd className="font-medium text-text-primary">{formatPostCheckDate(shift?.phoneLastSeenAt ?? null)}</dd></div>
      <div><dt>Guard last verified</dt><dd className="font-medium text-text-primary">{formatPostCheckDate(shift?.guardLastVerifiedAt ?? null)}</dd></div>
    </>
  )
}

function CheckShift({ check, shift }: { check: PostCheck; shift?: PilotShift }) {
  const startAt = check.shiftStartAt ?? shift?.startAt
  const endAt = check.shiftEndAt ?? shift?.endAt
  return (
    <p className="text-sm text-text-secondary">
      {startAt && endAt ? `Shift ${formatPostCheckDate(startAt)} to ${formatPostCheckDate(endAt)}` : `Shift ID ${check.shiftId}`}
    </p>
  )
}

function checkMatchesShift(check: PostCheck, shift: PilotShift) {
  return check.shiftId === shift.id && check.guardId === shift.guardId && check.siteId === shift.siteId
    && (!check.shiftStartAt || Date.parse(check.shiftStartAt) === Date.parse(shift.startAt))
    && (!check.shiftEndAt || Date.parse(check.shiftEndAt) === Date.parse(shift.endAt))
}

function isActiveShift(shift: PilotShift, now: number) {
  return Date.parse(shift.startAt) <= now && now < Date.parse(shift.endAt)
}

function assignmentKey(shift: PilotShift) {
  return JSON.stringify([shift.id, shift.guardId, shift.siteId, shift.startAt, shift.endAt])
}

export default function PostCheckOperations({ followUpOnly = false, onAvailability }: { followUpOnly?: boolean; onAvailability?: (available: boolean) => void }) {
  const [data, setData] = useState<ManagementData | null>(null)
  const [loadError, setLoadError] = useState('')
  const [lastUpdated, setLastUpdated] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [saveError, setSaveError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [selectedCheck, setSelectedCheck] = useState<PostCheck | null>(null)
  const [followUp, setFollowUp] = useState(EMPTY_FOLLOW_UP)
  const [followUpConflict, setFollowUpConflict] = useState(false)
  const [siteDraft, setSiteDraft] = useState<PilotSite | null>(null)
  const [exception, setException] = useState(EMPTY_EXCEPTION)
  const [sendingAssignment, setSendingAssignment] = useState<string | null>(null)
  const [manualError, setManualError] = useState<{ assignment: string; requestId: string; message: string } | null>(null)
  const mutation = useRef<AbortController | null>(null)
  const read = useRef<AbortController | null>(null)
  const manualRequests = useRef(new Map<string, string>())

  useEffect(() => () => mutation.current?.abort(), [])
  useEffect(() => { onAvailability?.(Boolean(data) && !loadError) }, [data, loadError, onAvailability])

  useEffect(() => {
    const load = async () => {
      if (document.hidden || read.current || mutation.current) return
      const request = new AbortController()
      read.current = request
      try {
        const result = await requestPostChecks<ManagementData>('/manage', 'Could not load post check operations.', { signal: request.signal })
        if (request.signal.aborted || mutation.current) return
        if (!result || ![result.checks, result.sites, result.supervisors, result.shifts, result.exceptions].every(Array.isArray)) {
          throw new Error('Post checks returned an incomplete response.')
        }
        setData(result)
        setLoadError('')
        setLastUpdated(new Date().toLocaleTimeString())
      } catch (error) {
        if (!request.signal.aborted) setLoadError(error instanceof Error ? error.message : 'Could not load post check operations.')
      } finally {
        if (read.current === request) read.current = null
      }
    }
    void load()
    const timer = window.setInterval(load, POLL_INTERVAL_MS)
    document.addEventListener('visibilitychange', load)
    window.addEventListener('online', load)
    return () => {
      read.current?.abort()
      read.current = null
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
      window.removeEventListener('online', load)
    }
  }, [refreshKey])

  async function save<T>(path: string, init: RequestInit, message: string, onSuccess?: (response: T) => void, onError: (message: string, status?: number) => void = setSaveError) {
    if (mutation.current) return
    const request = new AbortController()
    mutation.current = request
    read.current?.abort()
    setBusy(true)
    setSaveError('')
    setFeedback('')
    try {
      const result = await requestPostChecks<T>(path, 'Could not save post check changes.', { ...init, signal: request.signal })
      if (request.signal.aborted) return
      setFeedback(message)
      onSuccess?.(result)
      setRefreshKey((previous) => previous + 1)
    } catch (error) {
      if (!request.signal.aborted) {
        onError(
          error instanceof Error ? error.message : 'Could not save post check changes.',
          error instanceof HttpResponseError ? error.status : undefined,
        )
      }
    } finally {
      mutation.current = null
      if (!request.signal.aborted) setBusy(false)
    }
  }

  function submitFollowUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedCheck || followUpUnavailable) return
    void save(`/${encodeURIComponent(selectedCheck.id)}/resolve`, {
      method: 'PUT',
      body: JSON.stringify({ ...followUp, notes: followUp.notes.trim() || undefined }),
    }, 'Follow-up recorded.', () => setSelectedCheck(null), (message, status) => {
      setSaveError(message)
      if (status === 409) {
        setFollowUpConflict(true)
        setRefreshKey((previous) => previous + 1)
      }
    })
  }

  function submitSite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!siteDraft || !data?.canConfigure) return
    const { id, enabled, responseMinutes, supervisorId } = siteDraft
    void save(`/sites/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled, responseMinutes, supervisorId }),
    }, 'Pilot site settings saved.')
  }

  function submitException(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const startsAt = new Date(`${exception.startsAt}+08:00`)
    const endsAt = new Date(`${exception.endsAt}+08:00`)
    if (!Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime()) || endsAt <= startsAt) {
      setSaveError('Enter an end time after the start of the exception.')
      return
    }
    void save('/exceptions', {
      method: 'POST',
      body: JSON.stringify({ ...exception, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() }),
    }, 'Shift exception saved.', () => setException(EMPTY_EXCEPTION))
  }

  async function sendPostCheck(shift: PilotShift) {
    if (!data?.canConfigure || mutation.current || !isActiveShift(shift, Date.now())) return

    const assignment = assignmentKey(shift)
    const previousRequest = manualRequests.current.get(assignment)
    const requestId = previousRequest && !data.checks.some((check) => check.id === previousRequest)
      ? previousRequest : crypto.randomUUID()
    manualRequests.current.set(assignment, requestId)
    setManualError(null)
    setSendingAssignment(assignment)

    await save<PostCheck>('/trigger', {
      method: 'POST',
      body: JSON.stringify({ shiftId: shift.id, guardId: shift.guardId, siteId: shift.siteId, requestId }),
    }, `Post check sent to ${shift.guardName}.`, (check) => {
      manualRequests.current.delete(assignment)
      setData((current) => current && { ...current, checks: [check, ...current.checks.filter((entry) => entry.id !== check.id)] })
    }, (message) => {
      setManualError({ assignment, requestId, message })
      setRefreshKey((previous) => previous + 1)
    })
    setSendingAssignment(null)
  }

  const now = Date.now()
  const recoveredCheck = manualError && data?.checks.find((check) => check.id === manualError.requestId)
  const receipt = feedback || (recoveredCheck ? `Post check sent to ${recoveredCheck.guardName}.` : '')
  const pendingChecks = data?.checks.filter((check) => !check.respondedAt && !check.missedAt && !check.cancelledAt && !check.resolvedAt) ?? []
  const queue = data?.checks.filter((check) => check.missedAt && !check.cancelledAt && !check.resolvedAt)
    .sort((first, second) => Date.parse(first.missedAt!) - Date.parse(second.missedAt!)) ?? []
  const followUpUnavailable = followUpConflict || (selectedCheck !== null && !queue.some((check) => check.id === selectedCheck.id))
  const history = data?.checks.filter((check) => check.resolvedAt)
    .sort((first, second) => Date.parse(second.resolvedAt!) - Date.parse(first.resolvedAt!)) ?? []
  const shifts = new Map(data?.shifts.map((shift) => [shift.id, shift]))
  const matchingShift = (check: PostCheck) => {
    const shift = shifts.get(check.shiftId)
    return shift?.guardId === check.guardId && shift.siteId === check.siteId ? shift : undefined
  }

  return (
    <section className="command-panel soc-panel-pad space-y-3" aria-label="Post check operations">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="soc-section-title">Post checks</h2>
          <p className="text-sm text-text-secondary">Missed checks · Philippine time</p>
        </div>
        {lastUpdated && <p className="text-xs text-text-secondary">Last updated {lastUpdated}</p>}
      </div>
      {loadError && <div className="space-y-2"><p role="alert" className="text-sm text-warning-text">{loadError} {data && 'Showing the last successful results.'}</p><button type="button" className="soc-btn-secondary" disabled={busy} onClick={() => setRefreshKey((previous) => previous + 1)}>Retry post checks</button></div>}
      {saveError && !selectedCheck && <p role="alert" className="text-sm text-danger-text">{saveError}</p>}
      {receipt && <p role="status" className="text-sm text-success-text">{receipt}</p>}
      {!data && !loadError && <p role="status" className="text-sm text-text-secondary">Loading post checks…</p>}
      {data && (
        <>
          <div className="space-y-2">
            <h3 className="font-semibold text-text-primary">Follow-up queue ({queue.length})</h3>
            {queue.length === 0 && <p className="text-sm text-text-secondary">No missed post checks need follow-up.</p>}
            {queue.length > 0 && (
              <ul className="space-y-3">
                {queue.map((check) => (
                  <li key={check.id} className="space-y-2 rounded border border-warning-border bg-warning-bg p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-text-primary">{check.guardName}</p>
                        <p className="text-sm text-text-secondary">{check.siteName}</p>
                        <CheckShift check={check} shift={matchingShift(check)} />
                        <p className="mt-1 text-sm font-semibold text-warning-text">Presence unverified</p>
                      </div>
                      <button type="button" className="soc-btn-primary min-h-11 px-3" disabled={busy} onClick={() => {
                        setSaveError('')
                        setFollowUp(EMPTY_FOLLOW_UP)
                        setFollowUpConflict(false)
                        setSelectedCheck(check)
                      }}>Record follow-up<span className="sr-only"> for {check.guardName}</span></button>
                    </div>
                    <dl className="grid gap-2 text-sm text-text-secondary sm:grid-cols-2 xl:grid-cols-3">
                      <div><dt>Prompt sent</dt><dd className="font-medium text-text-primary">{formatPostCheckDate(check.sentAt)}</dd></div>
                      <div><dt>Response deadline</dt><dd className="font-medium text-text-primary">{formatPostCheckDate(check.dueAt)}</dd></div>
                      <div><dt>{isLatePostCheck(check) ? 'Late response received' : 'Response received'}</dt><dd className="font-medium text-text-primary">{formatPostCheckDate(check.respondedAt)}</dd></div>
                      <VerificationTimes shift={matchingShift(check)} />
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {history.length > 0 && (
            <details className="rounded border border-border-subtle p-3">
              <summary className="cursor-pointer py-2 font-semibold text-text-primary">Recent follow-up history ({history.length})</summary>
              <ul className="mt-3 space-y-2">
                {history.map((check) => (
                  <li key={check.id} className="space-y-2 rounded border border-border-subtle p-3">
                    <p className="font-semibold text-text-primary">{check.guardName} · {check.siteName}</p>
                    <CheckShift check={check} shift={matchingShift(check)} />
                    <dl className="grid gap-2 text-sm text-text-secondary sm:grid-cols-2 xl:grid-cols-4">
                      <div><dt>Outcome</dt><dd className="font-medium text-text-primary">{OUTCOMES[check.outcome as keyof typeof OUTCOMES] ?? '—'}</dd></div>
                      <div><dt>Contact method</dt><dd className="font-medium text-text-primary">{METHODS[check.method as keyof typeof METHODS] ?? '—'}</dd></div>
                      <div><dt>Follow-up recorded</dt><dd className="font-medium text-text-primary">{formatPostCheckDate(check.resolvedAt)}{check.resolvedByName && ` · ${check.resolvedByName}`}</dd></div>
                      {check.respondedAt && <div><dt>{isLatePostCheck(check) ? 'Late response received' : 'Response received'}</dt><dd className="font-medium text-text-primary">{formatPostCheckDate(check.respondedAt)}</dd></div>}
                    </dl>
                    {check.notes && <p className="wrap-anywhere whitespace-pre-line text-sm text-text-secondary">{check.notes}</p>}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {!followUpOnly && data.canConfigure && (
            <details className="rounded border border-border-subtle p-3">
              <summary className="cursor-pointer py-2 font-semibold text-text-primary">Pilot site settings</summary>
              <form className="mt-3 space-y-3" onSubmit={submitSite}>
                <label className="block text-sm font-medium text-text-primary">Pilot site
                  <select className="soc-form-control mt-1 block w-full" value={siteDraft?.id ?? ''} onChange={(event) => setSiteDraft(data.sites.find((site) => site.id === event.target.value) ?? null)}>
                    <option value="">Choose a site</option>
                    {data.sites.map((site) => <option key={site.id} value={site.id}>{site.name}{site.enabled ? ' (enabled)' : ''}</option>)}
                  </select>
                </label>
                {siteDraft && (
                  <fieldset className="grid gap-3 sm:grid-cols-2" disabled={busy}>
                    <legend className="sr-only">Configure {siteDraft.name}</legend>
                    <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-text-primary sm:col-span-2">
                      <input type="checkbox" checked={siteDraft.enabled} onChange={(event) => setSiteDraft({ ...siteDraft, enabled: event.target.checked })} /> Enable post checks
                    </label>
                    <label className="text-sm font-medium text-text-primary">Response window (minutes)
                      <input type="number" min="2" max="30" required className="soc-form-control mt-1 block w-full" value={siteDraft.responseMinutes || ''} onChange={(event) => setSiteDraft({ ...siteDraft, responseMinutes: Number(event.target.value) })} />
                    </label>
                    <label className="text-sm font-medium text-text-primary">Assigned supervisor
                      <select className="soc-form-control mt-1 block w-full" value={siteDraft.supervisorId ?? ''} required={siteDraft.enabled} onChange={(event) => setSiteDraft({ ...siteDraft, supervisorId: event.target.value || null })}>
                        <option value="">Choose a supervisor</option>
                        {data.supervisors.map((supervisor) => <option key={supervisor.id} value={supervisor.id}>{supervisor.name}</option>)}
                      </select>
                    </label>
                    <button type="submit" className="soc-btn soc-btn-primary min-h-11 justify-self-start px-3">Save pilot settings</button>
                  </fieldset>
                )}
              </form>
            </details>
          )}

          {!followUpOnly && <details className="rounded border border-border-subtle p-3">
            <summary className="cursor-pointer py-2 font-semibold text-text-primary">Pilot shifts and exceptions</summary>
            {data.shifts.length ? (
              <>
                <ul className="mt-3 grid gap-2 lg:grid-cols-2">
                  {data.shifts.map((shift) => {
                    const assignment = assignmentKey(shift)
                    const pendingCheck = pendingChecks.find((check) => checkMatchesShift(check, shift))
                    return (
                      <li key={shift.id} className="space-y-1 rounded border border-border-subtle p-3 text-sm">
                        <p className="font-semibold text-text-primary">{shift.guardName} · {shift.siteName}</p>
                        <p className="text-text-secondary">{formatPostCheckDate(shift.startAt)} to {formatPostCheckDate(shift.endAt)}</p>
                        <dl className="grid gap-2 text-text-secondary sm:grid-cols-2"><VerificationTimes shift={shift} /></dl>
                        {pendingCheck ? (
                          <p className="pt-2 text-sm font-medium text-info-text" role="status">Post check pending. Response due {formatPostCheckDate(pendingCheck.dueAt)}.</p>
                        ) : data.canConfigure && isActiveShift(shift, now) ? (
                          <button type="button" className="soc-btn soc-btn-primary mt-2 min-h-11 px-3 disabled:opacity-50" disabled={busy} onClick={() => void sendPostCheck(shift)}>
                            {sendingAssignment === assignment ? 'Sending post check…' : 'Send post check now'}<span className="sr-only"> for {shift.guardName}</span>
                          </button>
                        ) : null}
                        {manualError?.assignment === assignment && !pendingCheck && !recoveredCheck && <p role="alert" className="pt-2 text-sm text-danger-text">{manualError.message}</p>}
                      </li>
                    )
                  })}
                </ul>
                <form className="mt-4 space-y-3" onSubmit={submitException}>
                  <h3 className="font-semibold text-text-primary">Add shift exception</h3>
                  <fieldset className="grid gap-3 sm:grid-cols-2" disabled={busy}>
                    <legend className="sr-only">Shift exception details</legend>
                    <label className="text-sm font-medium text-text-primary">Shift
                      <select className="soc-form-control mt-1 block w-full" required value={exception.shiftId} onChange={(event) => setException({ ...exception, shiftId: event.target.value })}>
                        <option value="">Choose a shift</option>
                        {data.shifts.map((shift) => <option key={shift.id} value={shift.id}>{shift.guardName} · {shift.siteName} · {formatPostCheckDate(shift.startAt)}</option>)}
                      </select>
                    </label>
                    <label className="text-sm font-medium text-text-primary">Exception type
                      <select className="soc-form-control mt-1 block w-full" value={exception.kind} onChange={(event) => setException({ ...exception, kind: event.target.value })}>{postCheckOptions(EXCEPTION_TYPES)}</select>
                    </label>
                    <label className="text-sm font-medium text-text-primary">Starts (Philippine time)
                      <input className="soc-form-control mt-1 block w-full" type="datetime-local" required value={exception.startsAt} onChange={(event) => setException({ ...exception, startsAt: event.target.value })} />
                    </label>
                    <label className="text-sm font-medium text-text-primary">Ends (Philippine time)
                      <input className="soc-form-control mt-1 block w-full" type="datetime-local" required value={exception.endsAt} onChange={(event) => setException({ ...exception, endsAt: event.target.value })} />
                    </label>
                    <button type="submit" className="soc-btn soc-btn-primary min-h-11 justify-self-start px-3">Save shift exception</button>
                  </fieldset>
                </form>
              </>
            ) : <p className="text-sm text-text-secondary">No active or upcoming pilot shifts.</p>}
            {data.exceptions.length > 0 && (
              <ul className="mt-4 space-y-2 border-t border-border-subtle pt-3" aria-label="Saved shift exceptions">
                {data.exceptions.map((entry) => {
                  const shift = shifts.get(entry.shiftId)
                  return (
                    <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 text-sm text-text-secondary">
                      <span>{EXCEPTION_TYPES[entry.kind]}{shift && ` · ${shift.guardName} · ${shift.siteName}`} · {formatPostCheckDate(entry.startsAt)} to {formatPostCheckDate(entry.endsAt)}</span>
                      <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3" disabled={busy} onClick={() => void save(`/exceptions/${encodeURIComponent(entry.id)}`, { method: 'DELETE' }, 'Shift exception revoked.')}>Revoke exception<span className="sr-only"> for {shift?.guardName ?? 'shift'} at {formatPostCheckDate(entry.startsAt)}</span></button>
                    </li>
                  )
                })}
              </ul>
            )}
          </details>}
        </>
      )}
      <SentinelModal open={selectedCheck !== null} onClose={() => {
        setSelectedCheck(null)
        setSaveError('')
      }} closeDisabled={busy} title="Record follow-up" subtitle={selectedCheck ? `${selectedCheck.guardName} · ${selectedCheck.siteName}` : undefined}>
        <form onSubmit={submitFollowUp} className="space-y-3">
          {saveError && <p role="alert" className="text-sm text-danger-text">{saveError}</p>}
          {followUpUnavailable && !saveError && <p role="status" className="text-sm text-warning-text">This post check no longer needs follow-up. Close this dialog to return to the queue.</p>}
          <fieldset className="space-y-3" disabled={busy}>
            <legend className="sr-only">Follow-up details</legend>
            <label className="block text-sm font-medium text-text-primary">Contact method
              <select className="soc-form-control mt-1 block w-full" required value={followUp.method} onChange={(event) => setFollowUp({ ...followUp, method: event.target.value })}>
                <option value="">Choose a method</option>{postCheckOptions(METHODS)}
              </select>
            </label>
            <label className="block text-sm font-medium text-text-primary">Outcome
              <select className="soc-form-control mt-1 block w-full" required value={followUp.outcome} onChange={(event) => setFollowUp({ ...followUp, outcome: event.target.value })}>
                <option value="">Choose an outcome</option>{postCheckOptions(OUTCOMES)}
              </select>
            </label>
            <label className="block text-sm font-medium text-text-primary">Notes (optional)
              <textarea className="soc-form-control mt-1 block w-full" rows={3} maxLength={1000} value={followUp.notes} onChange={(event) => setFollowUp({ ...followUp, notes: event.target.value })} />
            </label>
            <button type="submit" disabled={followUpUnavailable} className="soc-btn soc-btn-primary min-h-11 w-full px-3 disabled:opacity-50">{busy ? 'Saving…' : 'Save follow-up'}</button>
          </fieldset>
        </form>
      </SentinelModal>
    </section>
  )
}
