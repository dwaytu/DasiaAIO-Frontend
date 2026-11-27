import { useEffect, useRef, useState } from 'react'
import { formatPostCheckDate, isLatePostCheck, requestPostChecks, type PostCheck } from '../../utils/postChecks'

const POLL_INTERVAL_MS = 15_000

interface GuardPostChecksProps {
  online: boolean
  showWhenIdle: boolean
}

export default function GuardPostChecks({ online, showWhenIdle }: GuardPostChecksProps) {
  const [checks, setChecks] = useState<PostCheck[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [responseError, setResponseError] = useState('')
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
    setResponseError('')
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
        setResponseError(error instanceof Error ? error.message : 'Response could not be confirmed. Try again when connected.')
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
  const latestResponse = responseReceipt ?? checks?.filter((check) => check.respondedAt)
    .sort((left, right) => Date.parse(right.respondedAt!) - Date.parse(left.respondedAt!))[0]
  if (checks?.length === 0 && online && !loadFailed && !responseError) return null
  if (!showWhenIdle && openChecks.length === 0 && !responseReceipt && !responseError) return null

  return (
    <section className="mb-4 space-y-3 rounded-lg border border-border-subtle bg-surface p-4" aria-label="Post checks">
      <h2 className="font-bold text-text-primary">Post checks</h2>
      <div role="status" className="space-y-2 text-sm text-text-secondary">
        {!online && <p className="text-warning-text">Offline. Post check responses must be sent after you reconnect.</p>}
        {online && loadFailed && <p className="text-warning-text">Post check connection unavailable. If you have a check below, it is from your last successful refresh.</p>}
        {online && !loadFailed && checks === null && <p>Checking for post checks…</p>}
        {online && !loadFailed && checks !== null && openChecks.length === 0 && <p>No post check waiting.</p>}
        {openChecks.length > 0 && <p className="sr-only">{openChecks.length === 1 ? 'A post check is waiting.' : `${openChecks.length} post checks are waiting.`}</p>}
        {latestResponse && <p>{isLatePostCheck(latestResponse) ? 'Late response received' : 'Response received'} {formatPostCheckDate(latestResponse.respondedAt)}.</p>}
      </div>
      {responseError && <p role="alert" className="text-sm text-danger-text">{responseError}</p>}
      {openChecks.length > 0 && (
        <ul className="space-y-3">
          {openChecks.map((check) => (
            <li key={check.id} className="space-y-2 rounded border border-border-subtle p-3">
              <p className="font-semibold text-text-primary">{check.siteName}</p>
              <p className="text-sm text-text-secondary">Respond by {formatPostCheckDate(check.dueAt)} (Philippine time).</p>
              {check.missedAt && <p className="text-sm text-warning-text">Response window missed. You can still send a late response.</p>}
              <p className="text-sm text-text-secondary">Your reply acknowledges the prompt from your phone. A supervisor verifies presence separately.</p>
              <button type="button" className="soc-btn soc-btn-primary min-h-11 px-3 disabled:opacity-50" disabled={!online || sendingId !== null} onClick={() => void respond(check)}>
                {sendingId === check.id ? 'Sending response…' : 'Respond to post check'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
