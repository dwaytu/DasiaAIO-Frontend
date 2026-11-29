import { FC, useState, useCallback, useEffect, useRef } from 'react'
import { API_BASE_URL, detectRuntimePlatform } from '../../config'
import { fetchJsonOrThrow, getAuthToken, isOfflineRequestError } from '../../utils/api'
import { enqueueOfflineAction } from '../../utils/offlineQueue'
import { resolveLocationWithFallback } from '../../utils/location'

interface PanicButtonProps {
  userId: string
  userDisplayName?: string
  siteName?: string
}

type ButtonState = 'idle' | 'arming' | 'sending' | 'sent' | 'queued' | 'failed'

const SOS_LOCATION_DEADLINE_MS = 4_000

const PanicButton: FC<PanicButtonProps> = ({ userId, userDisplayName, siteName }) => {
  const [state, setState] = useState<ButtonState>('idle')
  const [failureMessage, setFailureMessage] = useState('')
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current)
    }
  }, [])

  const handlePanic = useCallback(async () => {
    if (state === 'sending') return

    setState('sending')
    setFailureMessage('')

    try {
      navigator.vibrate?.([200, 100, 200])
    } catch {
      // vibration API unsupported — ignore
    }

    let location = 'Location unavailable'
    let locationDeadline: ReturnType<typeof setTimeout> | undefined
    try {
      const platform = detectRuntimePlatform()
      const resolvedLocation = await Promise.race([
        resolveLocationWithFallback(platform),
        new Promise<undefined>((resolve) => { locationDeadline = setTimeout(() => resolve(undefined), SOS_LOCATION_DEADLINE_MS) }),
      ])
      if (resolvedLocation) {
        const coordinates = `${resolvedLocation.latitude.toFixed(6)}, ${resolvedLocation.longitude.toFixed(6)}`
        location = resolvedLocation.source === 'ip' ? `${coordinates} (approximate)` : coordinates
      }
    } catch {
      // GPS unavailable or timed out — proceed without location
    } finally {
      clearTimeout(locationDeadline)
    }

    const payload = {
      title: '\u{1F6A8} SOS EMERGENCY',
      description: `Emergency panic alert triggered by ${userDisplayName || userId}`,
      location,
      siteName: siteName?.trim() || undefined,
      priority: 'critical',
    }

    const token = getAuthToken()
    try {
      if (!navigator.onLine) throw new Error('Offline')
      await fetchJsonOrThrow(
        `${API_BASE_URL}/api/incidents`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(payload),
        },
        'Unable to send SOS alert',
      )
      setState('sent')
    } catch (error) {
      if (isOfflineRequestError(error)) {
        try {
          await enqueueOfflineAction({
            url: `${API_BASE_URL}/api/incidents`,
            method: 'POST',
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
            body: payload,
            actionType: 'sos',
          })
          setState('queued')
        } catch {
          setFailureMessage('SOS could not be sent or saved offline. Try again now.')
          setState('failed')
        }
      } else {
        setFailureMessage(error instanceof Error ? error.message : 'Unable to send SOS alert.')
        setState('failed')
      }
    }

    if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
    resetTimerRef.current = setTimeout(() => {
      setState('idle')
      setFailureMessage('')
      resetTimerRef.current = null
    }, 5000)
  }, [siteName, state, userDisplayName, userId])

  const beginHold = () => {
    if (state !== 'idle') return
    setState('arming')
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null
      void handlePanic()
    }, 1200)
  }

  const cancelHold = () => {
    if (!holdTimerRef.current) return
    clearTimeout(holdTimerRef.current)
    holdTimerRef.current = null
    setState('idle')
  }

  return (
    <div className="guard-panic-button flex flex-col items-center gap-1">
      <button
        type="button"
        onPointerDown={beginHold}
        onPointerUp={cancelHold}
        onPointerLeave={cancelHold}
        onPointerCancel={cancelHold}
        onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) { event.preventDefault(); beginHold() } }}
        onKeyUp={(event) => { if (event.key === 'Enter' || event.key === ' ') cancelHold() }}
        disabled={state === 'sending'}
        aria-label="Emergency SOS — hold to send distress signal"
        className="soc-btn soc-btn-emergency pointer-events-auto relative h-16 w-16 min-h-16 min-w-16 rounded-full p-0 text-lg font-black shadow-lg transition-transform active:scale-95"
      >
        {state === 'idle' && 'SOS'}
        {state === 'arming' && 'Hold'}
        {state === 'sending' && (
          <span className="h-5 w-5 motion-safe:animate-spin rounded-full border-2 border-current border-t-transparent" />
        )}
        {(state === 'sent' || state === 'queued') && '\u2713'}
        {state === 'failed' && '!'}
      </button>
      {(state === 'idle' || state === 'arming') && <p className="text-center text-xs font-semibold text-text-secondary">Hold to send</p>}
      {state === 'sending' && <p className="text-center text-xs font-semibold text-text-secondary" role="status">Sending SOS…</p>}
      {state === 'sent' && (
        <div
          role="status"
          aria-live="assertive"
          className="soc-status-success rounded-md px-2 py-0.5 text-center text-xs"
        >
          SOS Sent ✓
        </div>
      )}
      {state === 'queued' && (
        <div
          role="status"
          aria-live="assertive"
          className="rounded-md bg-warning-bg px-2 py-0.5 text-center text-xs font-bold text-warning-text"
        >
          SOS waiting to send
        </div>
      )}
      {state === 'failed' && (
        <div
          role="alert"
          className="mt-1 max-w-64 rounded-md bg-danger-bg px-2 py-1 text-center text-xs font-bold text-danger-text shadow"
        >
          {failureMessage}
        </div>
      )}
    </div>
  )
}

export default PanicButton
