import { useEffect, useRef, useState } from 'react'
import { formatPostCheckDate, isLatePostCheck, requestPostChecks, type PostCheck } from '../../utils/postChecks'

const POLL_INTERVAL_MS = 15_000

interface GuardPostChecksProps {
  online: boolean
  showWhenIdle: boolean
  onPendingChange?: (pending: boolean) => void
}

export default function GuardPostChecks({ online, showWhenIdle, onPendingChange }: GuardPostChecksProps) {
  const [checks, setChecks] = useState<PostCheck[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [responseError, setResponseError] = useState<{ checkId: string; message: string } | null>(null)
  const [responseReceipt, setResponseReceipt] = useState<PostCheck | null>(null)
  const [sendingId, setSendingId] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const activeRead = useRef<AbortController | null>(null)
  const activeResponse = useRef<AbortController | null>(null)

  useEffect(() => () => activeResponse.current?.abort(), [])

  useEffect(() => {
    if (!online) return

    const load = async () => {
      if (document.hidden || activeRead.current || activeResponse.current) return
      const request = new AbortController()
      activeRead.current = request
      try {
        const data = await requestPostChecks<{ checks: PostCheck[] }>('/mine', 'Could not load post checks.', { signal: request.signal })
        if (request.signal.aborted) return
        setChecks(data.checks)
        setLoadFailed(false)
      } catch {
        if (!request.signal.aborted) setLoadFailed(true)
      } finally {
        if (activeRead.current === request) activeRead.current = null
      }
    }

    void load()
    const timer = window.setInterval(load, POLL_INTERVAL_MS)
    document.addEventListener('visibilitychange', load)
    window.addEventListener('focus', load)
    return () => {
      activeRead.current?.abort()
      activeRead.current = null
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
      window.removeEventListener('focus', load)
    }
  }, [online, refreshKey])

  async function respond(check: PostCheck) {
    if (!online || activeResponse.current) return
    activeRead.current?.abort()
    const request = new AbortController()
    activeResponse.current = request
    setSendingId(check.id)
    setResponseError(null)
    try {
      const result = await requestPostChecks<PostCheck>(`/${encodeURIComponent(check.id)}/respond`, 'Response could not be confirmed. Try again when connected.', {
        method: 'POST',
        signal: request.signal,
      })
      if (request.signal.aborted) return
      setChecks((previous) => previous?.map((entry) => entry.id === result.id ? result : entry) ?? [result])
      setResponseReceipt(result)
      setLoadFailed(false)
    } catch (error) {
      if (!request.signal.aborted) {
        setResponseError({
          checkId: check.id,
          message: error instanceof Error ? error.message : 'Response could not be confirmed. Try again when connected.',
        })
      }
    } finally {
      activeResponse.current = null
      if (!request.signal.aborted) {
        setSendingId(null)
        setRefreshKey((value) => value + 1)
      }
    }
  }

  const openChecks = checks?.filter((check) => !check.respondedAt && !check.cancelledAt && !check.resolvedAt) ?? []
  const hasPendingCheck = openChecks.length > 0
  useEffect(() => { onPendingChange?.(hasPendingCheck) }, [hasPendingCheck, onPendingChange])
  const recoveredResponse = responseError && checks?.find(
    (check) => check.id === responseError.checkId && check.respondedAt,
  )
  const latestResponse = recoveredResponse ?? responseReceipt ?? checks?.filter((check) => check.respondedAt)
    .sort((left, right) => Date.parse(right.respondedAt!) - Date.parse(left.respondedAt!))[0]
  if (checks?.length === 0 && online && !loadFailed && !responseError) return null
  if (!showWhenIdle && openChecks.length === 0 && !responseReceipt && !responseError) return null

  return (
    <section className={`space-y-2 rounded-lg border p-3 ${openChecks.length ? 'border-warning-border bg-warning-bg' : 'border-border bg-surface'}`} aria-label="Post checks">
      <h2 className="text-sm font-bold text-text-primary">Post checks</h2>
      <div role="status" className="space-y-1 text-sm text-text-secondary">
        {!online && <p className="text-warning-text">Offline. Post check responses must be sent after you reconnect.</p>}
        {online && loadFailed && <p className="text-warning-text">Post check connection unavailable. If you have a check below, it is from your last successful refresh.</p>}
        {online && !loadFailed && checks === null && <p>Checking for post checks…</p>}
        {online && !loadFailed && checks !== null && openChecks.length === 0 && <p>No post check waiting.</p>}
        {openChecks.length > 0 && <p className="sr-only">{openChecks.length === 1 ? 'A post check is waiting.' : `${openChecks.length} post checks are waiting.`}</p>}
        {latestResponse && <p>{isLatePostCheck(latestResponse) ? 'Late response received' : 'Response received'} {formatPostCheckDate(latestResponse.respondedAt)}.</p>}
      </div>
      {responseError && !recoveredResponse && <p role="alert" className="text-sm text-danger-text">{responseError.message}</p>}
      {openChecks.length > 0 && (
        <ul className="divide-y divide-warning-border">
          {openChecks.map((check) => (
            <li key={check.id} className="space-y-1.5 py-2 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-text-primary">{check.siteName}</p>
                  <p className="text-xs tabular-nums text-text-secondary">Respond by {formatPostCheckDate(check.dueAt)} (Philippine time).</p>
                </div>
                <button type="button" className="soc-btn-primary min-h-11 px-3" disabled={!online || sendingId !== null} onClick={() => void respond(check)}>
                  {sendingId === check.id ? 'Sending response…' : 'Respond to post check'}
                </button>
              </div>
              {check.missedAt && <p className="text-xs text-warning-text">Response window missed. You can still send a late response.</p>}
              <p className="text-xs text-text-secondary">This acknowledges the prompt. A supervisor verifies presence separately.</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
