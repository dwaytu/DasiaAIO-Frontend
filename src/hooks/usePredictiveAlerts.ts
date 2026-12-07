import { useCallback, useRef, useState } from 'react'
import { API_BASE_URL } from '../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'

export type PredictiveAlertSeverity = 'info' | 'warning' | 'critical'

export interface PredictiveAlert {
  id: string
  category: string
  severity: PredictiveAlertSeverity
  message: string
  detectedAt: string
  context?: Record<string, unknown> | null
}

interface UsePredictiveAlertsState {
  alerts: PredictiveAlert[]
  loading: boolean
  error: string
  receivedAt: number | null
  refresh: (signal?: AbortSignal) => Promise<void>
}

export function usePredictiveAlerts(): UsePredictiveAlertsState {
  const [alerts, setAlerts] = useState<PredictiveAlert[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [receivedAt, setReceivedAt] = useState<number | null>(null)
  const hasLoadedOnceRef = useRef(false)

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      if (!hasLoadedOnceRef.current) {
        setLoading(true)
      }
      const data = await fetchJsonOrThrow<PredictiveAlert[]>(
        `${API_BASE_URL}/api/alerts/operational-risk`,
        { headers: getAuthHeaders(), signal },
        'Failed to load operational alerts',
      )
      if (signal?.aborted) return
      if (!Array.isArray(data) || data.some(alert => !alert || !['critical', 'warning', 'info'].includes(alert.severity))) {
        throw new Error('The operational risk feed returned an incomplete response.')
      }
      setAlerts(data)
      setError('')
      setReceivedAt(Date.now())
    } catch (err) {
      if (signal?.aborted) return
      setError(err instanceof Error ? err.message : 'Failed to load operational alerts')
    } finally {
      if (!signal?.aborted) {
        setLoading(false)
        hasLoadedOnceRef.current = true
      }
    }
  }, [])

  return { alerts, loading, error, receivedAt, refresh }
}
