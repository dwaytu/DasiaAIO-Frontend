import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { API_BASE_URL } from '../../config'
import { fetchJsonOrThrow, getAuthHeaders, HttpResponseError } from '../../utils/api'
import { MANILA_TIME_ZONE } from '../../utils/scheduleDateTime'
import { reliefTime, shiftStatusLabel } from '../../utils/shiftRelief'
import SentinelModal from '../shared/SentinelModal'
import IconAction from '../shared/IconAction'
import { ClipboardCheck } from 'lucide-react'

interface AttendanceReviewDetail {
  guardName: string
  site: string | null
  scheduledStart: string
  scheduledEnd: string
  recordedCheckIn: string | null
  recordedCheckOut: string | null
  checkInSource: string | null
  status: string
  allowedOutcomes: string[]
  handoff: {
    status: string
    reportedDepartureAt: string | null
    receivedDepartureAt: string | null
    handedOffAt: string | null
  } | null
  review: {
    outcome: string
    reason: string
    reviewerName: string
    reviewedAt: string
    verifiedCheckIn: string | null
    verifiedCheckOut: string | null
  } | null
  version: string
}

const manilaInput = new Intl.DateTimeFormat('sv-SE', {
  timeZone: MANILA_TIME_ZONE,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

function formatInput(value: string | null | undefined) {
  return value ? manilaInput.format(new Date(value)).replace(' ', 'T') : ''
}

function toUtc(value: string): string | undefined {
  if (!value) return undefined
  const withSeconds = value.length === 16 ? `${value}:00` : value
  const date = new Date(`${withSeconds}+08:00`)
  return Number.isFinite(date.valueOf()) ? date.toISOString() : undefined
}

function evidenceTime(value: string | null) {
  return value ? reliefTime.format(new Date(value)) : 'Not recorded'
}

function Evidence({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-text-secondary">{label}</dt>
      <dd className="mt-1 break-words font-medium text-text-primary">{value}</dd>
    </div>
  )
}

function AttendanceReviewDialog({ shiftId, onClose, onSaved }: {
  shiftId: string
  onClose: () => void
  onSaved: () => void
}) {
  const formId = useId()
  const [detail, setDetail] = useState<AttendanceReviewDetail | null>(null)
  const [outcome, setOutcome] = useState('')
  const [reason, setReason] = useState('')
  const [verifiedIn, setVerifiedIn] = useState('')
  const [verifiedOut, setVerifiedOut] = useState('')
  const [loading, setLoading] = useState(true)
  const [evidenceLoadFailed, setEvidenceLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [checkInError, setCheckInError] = useState('')
  const [timeError, setTimeError] = useState('')
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const checkInRef = useRef<HTMLInputElement>(null)
  const checkoutRef = useRef<HTMLInputElement>(null)
  const [revision, setRevision] = useState(0)
  const activeSave = useRef<AbortController | null>(null)
  const attempt = useRef<{ payload: string; id: string } | null>(null)
  const url = `${API_BASE_URL}/api/attendance/reviews/${encodeURIComponent(shiftId)}`

  useEffect(() => () => activeSave.current?.abort(), [])
  useEffect(() => {
    const request = new AbortController()
    setLoading(true)
    setError('')
    void fetchJsonOrThrow<AttendanceReviewDetail>(url, {
      headers: getAuthHeaders(), signal: request.signal, cache: 'no-store',
    }, 'Could not load attendance evidence.')
      .then((data) => {
        if (request.signal.aborted) return
        setDetail(data)
        setEvidenceLoadFailed(false)
        setOutcome((current) => data.allowedOutcomes.includes(current) ? current : data.review?.outcome || '')
        if (revision === 0) {
          setVerifiedIn(formatInput(data.review?.verifiedCheckIn))
          setVerifiedOut(formatInput(data.review?.verifiedCheckOut))
        }
      })
      .catch((cause) => {
        if (request.signal.aborted) return
        setEvidenceLoadFailed(true)
        setError(cause instanceof Error ? cause.message : 'Could not load attendance evidence.')
      })
      .finally(() => { if (!request.signal.aborted) setLoading(false) })
    return () => request.abort()
  }, [revision, url])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!detail || loading || evidenceLoadFailed || activeSave.current || !detail.allowedOutcomes.includes(outcome)) return
    setError('')
    if (!reason.trim()) {
      setReasonError('Enter a short reason with the evidence you used.')
      requestAnimationFrame(() => reasonRef.current?.focus())
      return
    }
    const verifiedCheckIn = outcome === 'absent' ? undefined : toUtc(verifiedIn)
    const verifiedCheckOut = outcome === 'absent' ? undefined : toUtc(verifiedOut)
    if (outcome !== 'absent' && verifiedIn && !verifiedCheckIn) {
      setCheckInError('Enter a valid verified check-in date and time.')
      requestAnimationFrame(() => checkInRef.current?.focus())
      return
    }
    const checkoutError = outcome !== 'absent' && verifiedOut && !verifiedCheckOut
      ? 'Enter a valid verified checkout date and time.'
      : verifiedCheckIn && verifiedCheckOut && verifiedCheckIn >= verifiedCheckOut
        ? 'Verified checkout must be after verified check-in.'
        : ''
    if (checkoutError) {
      setTimeError(checkoutError)
      requestAnimationFrame(() => checkoutRef.current?.focus())
      return
    }
    const request = new AbortController()
    activeSave.current = request
    setSaving(true)
    try {
      const input = { expectedVersion: detail.version, outcome, reason: reason.trim(), verifiedCheckIn, verifiedCheckOut }
      const payload = JSON.stringify(input)
      if (attempt.current?.payload !== payload) attempt.current = { payload, id: crypto.randomUUID() }
      await fetchJsonOrThrow<AttendanceReviewDetail>(url, {
        method: 'POST', signal: request.signal,
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ ...input, requestId: attempt.current.id }),
      }, 'Could not save the attendance decision.')
      if (request.signal.aborted) return
      onSaved()
      onClose()
    } catch (cause) {
      if (request.signal.aborted) return
      if (cause instanceof HttpResponseError && cause.status === 409) {
        setEvidenceLoadFailed(true)
        setError('Attendance evidence changed. Reload evidence before saving.')
      } else {
        setError(cause instanceof Error ? cause.message : 'Could not save the attendance decision.')
      }
    } finally {
      activeSave.current = null
      if (!request.signal.aborted) setSaving(false)
    }
  }

  return (
    <SentinelModal open onClose={onClose} closeDisabled={saving} title="Review attendance" subtitle={detail?.guardName} size="lg">
      <div className="space-y-4">
        {loading && <p role="status" className="text-sm text-text-secondary">Loading attendance evidence…</p>}
        {error && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-sm text-danger-text">{error}</p>
            <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3" disabled={loading || saving} onClick={() => setRevision((value) => value + 1)}>Reload evidence</button>
          </div>
        )}
        {detail && (
          <>
            <p className="text-sm font-medium text-text-primary">{detail.site || 'Unassigned site'} · {shiftStatusLabel(detail.status)}</p>
            <p className="text-xs text-text-secondary">All dates and times are Philippine time.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <section className="space-y-2 rounded border border-border p-3" aria-label="Scheduled times">
                <h3 className="text-sm font-semibold text-text-primary">Scheduled</h3>
                <dl className="space-y-2 text-sm">
                  <Evidence label="Start" value={evidenceTime(detail.scheduledStart)} />
                  <Evidence label="End" value={evidenceTime(detail.scheduledEnd)} />
                </dl>
              </section>
              <section className="space-y-2 rounded border border-border p-3" aria-label="Recorded attendance">
                <h3 className="text-sm font-semibold text-text-primary">Recorded attendance</h3>
                <dl className="space-y-2 text-sm">
                  <Evidence label="Check-in" value={evidenceTime(detail.recordedCheckIn)} />
                  <Evidence label="Checkout" value={evidenceTime(detail.recordedCheckOut)} />
                  <Evidence label="Check-in source" value={detail.checkInSource?.replace(/_/g, ' ') || 'Not recorded'} />
                </dl>
              </section>
            </div>
            {detail.handoff && (
              <dl className="grid gap-3 rounded border border-border p-3 text-sm sm:grid-cols-2">
                <Evidence label="Shift relief" value={shiftStatusLabel(detail.handoff.status)} />
                <Evidence label="Handoff time" value={evidenceTime(detail.handoff.handedOffAt)} />
                <Evidence label="Reported departure" value={evidenceTime(detail.handoff.reportedDepartureAt)} />
                <Evidence label="Departure received" value={evidenceTime(detail.handoff.receivedDepartureAt)} />
              </dl>
            )}
            {detail.review && (
              <dl className="grid gap-3 rounded border border-border p-3 text-sm sm:grid-cols-2">
                <Evidence label="Latest decision" value={shiftStatusLabel(detail.review.outcome)} />
                <Evidence label="Reviewer" value={`${detail.review.reviewerName} · ${evidenceTime(detail.review.reviewedAt)}`} />
                <Evidence label="Decision reason" value={detail.review.reason} />
                <Evidence label="Verified check-in" value={evidenceTime(detail.review.verifiedCheckIn)} />
                <Evidence label="Verified checkout" value={evidenceTime(detail.review.verifiedCheckOut)} />
              </dl>
            )}
            {detail.allowedOutcomes.length ? (
              <form className="space-y-3" onSubmit={save}>
                <fieldset disabled={loading || saving} className="space-y-3">
                  <label className="block text-sm text-text-primary">
                    Outcome
                    <select required className="soc-form-control mt-1 w-full" value={outcome} onChange={(event) => { setOutcome(event.target.value); setCheckInError(''); setTimeError('') }}>
                      <option value="">Choose an outcome</option>
                      {detail.allowedOutcomes.map((value) => <option key={value} value={value}>{shiftStatusLabel(value)}</option>)}
                    </select>
                  </label>
                  <label className="block text-sm text-text-primary">
                    Review reason
                    <textarea
                      ref={reasonRef}
                      required rows={3} maxLength={500}
                      aria-invalid={reasonError ? true : undefined}
                      aria-describedby={reasonError ? `${formId}-reason-error` : undefined}
                      className="soc-form-control mt-1 w-full"
                      value={reason}
                      onChange={(event) => { setReason(event.target.value); setReasonError('') }}
                      placeholder="Describe what happened and the evidence you used."
                    />
                  </label>
                  {reasonError && <p id={`${formId}-reason-error`} role="alert" className="text-sm text-danger-text">{reasonError}</p>}
                  {outcome && outcome !== 'absent' && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <p id={formId} className="text-xs text-text-secondary sm:col-span-2">Add verified times when supported by the evidence.</p>
                      <label className="block min-w-0 text-sm text-text-primary">
                        Verified check-in
                        <input
                          ref={checkInRef}
                          type="datetime-local" step="1"
                          aria-invalid={checkInError ? true : undefined}
                          aria-describedby={checkInError ? `${formId} ${formId}-check-in-error` : formId}
                          className="soc-form-control mt-1 w-full"
                          value={verifiedIn}
                          onChange={(event) => { setVerifiedIn(event.target.value); setCheckInError(''); setTimeError('') }}
                        />
                        {checkInError && <span id={`${formId}-check-in-error`} role="alert" className="mt-1 block text-sm text-danger-text">{checkInError}</span>}
                      </label>
                      <label className="block min-w-0 text-sm text-text-primary">
                        Verified checkout
                        <input
                          ref={checkoutRef}
                          type="datetime-local" step="1"
                          aria-invalid={timeError ? true : undefined}
                          aria-describedby={timeError ? `${formId} ${formId}-time-error` : formId}
                          className="soc-form-control mt-1 w-full"
                          value={verifiedOut}
                          onChange={(event) => { setVerifiedOut(event.target.value); setTimeError('') }}
                        />
                      </label>
                      {timeError && <p id={`${formId}-time-error`} role="alert" className="text-sm text-danger-text sm:col-span-2">{timeError}</p>}
                    </div>
                  )}
                </fieldset>
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={loading || saving || evidenceLoadFailed} className="soc-btn soc-btn-primary min-h-11 px-3">{saving ? 'Saving decision…' : 'Save decision'}</button>
                  <button type="button" disabled={saving} onClick={onClose} className="soc-btn soc-btn-neutral min-h-11 px-3">Cancel</button>
                </div>
              </form>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-text-secondary">This shift is no longer eligible for an attendance review.</p>
                {reason && (
                  <label className="block text-sm text-text-primary">
                    Review reason
                    <textarea readOnly rows={3} className="soc-form-control mt-1 w-full" value={reason} />
                  </label>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </SentinelModal>
  )
}

export default function AttendanceReviewAction({ shiftId, guardName, onSaved, iconOnly = false }: {
  shiftId: string
  guardName: string
  onSaved: () => void
  iconOnly?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState(false)
  return (
    <>
      {iconOnly ? (
        <IconAction icon={ClipboardCheck} label={`Review attendance for ${guardName}`} tooltip="Review attendance"
          onClick={() => { setSaved(false); setOpen(true) }} />
      ) : (
        <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3 text-sm" onClick={() => { setSaved(false); setOpen(true) }}>
          Review attendance<span className="sr-only"> for {guardName}</span>
        </button>
      )}
      {saved && <span role="status" className="sr-only">Attendance decision saved.</span>}
      {open && <AttendanceReviewDialog shiftId={shiftId} onClose={() => setOpen(false)} onSaved={() => { setSaved(true); onSaved() }} />}
    </>
  )
}
