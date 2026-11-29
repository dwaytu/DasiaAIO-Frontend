import { useEffect, useRef, useState, type FormEvent } from 'react'
import { isOfflineRequestError } from '../../utils/api'
import { reliefLabel, reliefTime, requestShiftRelief, type ReliefInput, type ReliefRequest } from '../../utils/shiftRelief'

interface ReliefShift {
  id: string
  client_site: string
}

interface Props {
  guardId: string
  online: boolean
  shift: ReliefShift | null
  initialImmediate?: boolean
  onClose: () => void
  onAttendanceChanged: () => void
}

const RECHECK_MS = 15_000

function readPending(key: string): ReliefInput | null {
  try {
    const stored = localStorage.getItem(key)
    return stored ? JSON.parse(stored) as ReliefInput : null
  } catch {
    return null
  }
}

export default function GuardShiftRelief({ guardId, online, shift, initialImmediate = false, onClose, onAttendanceChanged }: Props) {
  const storageKey = `sentinel.relief.pending.${guardId}`
  const [pending, setPending] = useState(() => readPending(storageKey))
  const [requests, setRequests] = useState<ReliefRequest[]>([])
  const [reason, setReason] = useState('')
  const [immediate, setImmediate] = useState(initialImmediate)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [deliveryError, setDeliveryError] = useState('')
  const [retryBlocked, setRetryBlocked] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const sendRef = useRef<AbortController | null>(null)
  const closedAttendanceSeen = useRef(new Set<string>())
  const refreshRef = useRef(onAttendanceChanged)
  refreshRef.current = onAttendanceChanged

  useEffect(() => () => sendRef.current?.abort(), [])
  useEffect(() => {
    if (!shift) return
    setReason('')
    setImmediate(initialImmediate)
    setError('')
    formRef.current?.scrollIntoView?.({ block: 'nearest' })
    formRef.current?.querySelector('textarea')?.focus({ preventScroll: true })
  }, [shift?.id, initialImmediate])

  useEffect(() => {
    if (!online) return
    let request: AbortController | undefined
    async function load() {
      if (request) return
      const controller = new AbortController()
      request = controller
      try {
        const data = await requestShiftRelief<{ requests: ReliefRequest[] }>('/mine', { signal: controller.signal })
        if (!controller.signal.aborted && Array.isArray(data.requests)) setRequests(data.requests)
      } catch {
        // Keep the latest confirmed status through a temporary disconnect.
      } finally {
        request = undefined
      }
    }
    void load()
    const timer = window.setInterval(load, RECHECK_MS)
    return () => {
      request?.abort()
      window.clearInterval(timer)
    }
  }, [online])

  useEffect(() => {
    const closed = requests.filter((item) => item.receivedDepartureAt || item.handedOffAt)
    if (closed.some((item) => !closedAttendanceSeen.current.has(item.id))) {
      closed.forEach((item) => closedAttendanceSeen.current.add(item.id))
      refreshRef.current()
    }
  }, [requests])

  useEffect(() => {
    if (!online) {
      setSending(false)
      return
    }
    if (!pending || retryBlocked) return
    async function deliver() {
      if (!pending || sendRef.current) return
      const controller = new AbortController()
      sendRef.current = controller
      setSending(true)
      try {
        const result = await requestShiftRelief<ReliefRequest>('/requests', {
          method: 'POST',
          body: JSON.stringify(pending),
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        setRequests((current) => [result, ...current.filter((item) => item.id !== result.id)])
        try {
          if (readPending(storageKey)?.requestId === pending.requestId) localStorage.removeItem(storageKey)
        } catch { /* The current tab still has the receipt. */ }
        setPending(null)
        setDeliveryError('')
      } catch (cause) {
        if (!controller.signal.aborted) {
          if (!isOfflineRequestError(cause)) {
            setDeliveryError(cause instanceof Error ? cause.message : 'Could not send the relief request.')
            setRetryBlocked(true)
          }
        }
      } finally {
        if (sendRef.current === controller) sendRef.current = null
        if (!controller.signal.aborted) setSending(false)
      }
    }
    void deliver()
    const timer = window.setInterval(deliver, RECHECK_MS)
    return () => {
      sendRef.current?.abort()
      sendRef.current = null
      window.clearInterval(timer)
    }
  }, [online, pending, retryBlocked, storageKey])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!shift || sending || (pending && (pending.shiftId !== shift.id || pending.immediateDeparture || !immediate))) return
    if (!reason.trim()) {
      setError('Enter a short reason.')
      return
    }
    const record: ReliefInput = {
      shiftId: shift.id,
      reason: reason.trim(),
      immediateDeparture: immediate,
      reportedDepartureAt: immediate ? new Date().toISOString() : undefined,
      requestId: crypto.randomUUID(),
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(record))
    } catch {
      if (!online) {
        setError('This device could not save the report. Contact a supervisor directly.')
        return
      }
    }
    setDeliveryError('')
    setRetryBlocked(false)
    setPending(record)
    onClose()
  }

  const existing = shift && requests.find((item) => item.shiftId === shift.id && ['pending', 'assigned'].includes(item.status))
  const canSubmit = !sending && (!pending || (pending.shiftId === shift?.id && immediate && !pending.immediateDeparture))
  const recent = requests.slice(0, 2)
  if (!shift && !pending && !recent.length) return null
  const active = recent.filter((item) => item.status === 'pending' || item.status === 'assigned')
  const history = recent.filter((item) => item.status === 'completed' || item.status === 'expired')
  const renderRecord = (item: ReliefRequest) => (
    <div key={item.id} className="space-y-1 rounded border border-border-subtle p-3 text-sm text-text-secondary">
      <p className="font-semibold text-text-primary">{reliefLabel(item)} · {item.siteName}</p>
      {item.relieverName && <p>Reliever {item.relieverName}</p>}
      {item.receivedDepartureAt && <p>Sent to leadership at {reliefTime.format(new Date(item.receivedDepartureAt))} Philippine time.</p>}
      {item.reportedDepartureAt && <p>Departure reported at {reliefTime.format(new Date(item.reportedDepartureAt))} Philippine time.</p>}
      {item.handedOffAt && <p>Handoff recorded at {reliefTime.format(new Date(item.handedOffAt))} Philippine time.</p>}
    </div>
  )

  return (
    <section className="command-panel space-y-3 p-3" aria-label="Shift relief">
      {(pending || shift || active.length > 0) && <h2 className="text-sm font-bold text-text-primary">Shift relief</h2>}
      {pending && (
        <div className="space-y-2 text-sm text-warning-text" role="status">
          <p>{sending && online ? 'Sending to leadership…' : 'Waiting to send. Saved on this device until delivery is confirmed.'}</p>
          {pending.immediateDeparture && <p>Contact a supervisor directly if you need help now.</p>}
          {deliveryError && <p>{deliveryError}</p>}
          {retryBlocked && <button type="button" className="soc-btn-secondary" disabled={!online} onClick={() => { setDeliveryError(''); setRetryBlocked(false) }}>Resend relief request</button>}
        </div>
      )}
      {active.length > 0 && <div className="space-y-2" role="status">{active.map(renderRecord)}</div>}
      {shift && (
        <form ref={formRef} className="space-y-3" onSubmit={submit}>
          <h3 className="font-semibold text-text-primary">{immediate ? 'Report emergency departure' : 'Request reliever'} for {shift.client_site}</h3>
          <label className="block text-sm text-text-primary">
            Short reason
            <textarea required rows={2} maxLength={250} className="soc-form-control mt-1 w-full" value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm text-text-primary">
            <input type="checkbox" checked={immediate} onChange={(event) => setImmediate(event.target.checked)} />
            I need to leave now
          </label>
          {immediate && <p className="text-sm text-warning-text">Report your departure now. Leadership will arrange coverage.</p>}
          {existing && !immediate && <p className="text-sm text-text-secondary">A request already exists for this shift.</p>}
          {error && <p className="text-sm text-danger-text" role="alert">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={!canSubmit || Boolean(existing && !immediate)} className="soc-btn soc-btn-primary min-h-11 px-3">
              {immediate ? 'Report emergency departure' : 'Send relief request'}
            </button>
            <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3" onClick={onClose}>Close</button>
          </div>
        </form>
      )}
      {history.length > 0 && (
        <details>
          <summary className="cursor-pointer py-2 text-sm font-semibold text-text-secondary">Recent relief history</summary>
          <div className="mt-2 space-y-2">{history.map(renderRecord)}</div>
        </details>
      )}
    </section>
  )
}
