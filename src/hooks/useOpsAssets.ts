import { useCallback, useRef, useState } from 'react'
import { API_BASE_URL } from '../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'

export function useOpsAssets() {
  const [firearms, setFirearms] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [lastUpdated, setLastUpdated] = useState('')
  const hasLoadedOnceRef = useRef(false)

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      if (!hasLoadedOnceRef.current) {
        setLoading(true)
      }
      const data = await fetchJsonOrThrow<any>(`${API_BASE_URL}/api/firearms`, { headers: getAuthHeaders(), signal }, 'Failed to load firearms')
      if (signal?.aborted) return
      const records = Array.isArray(data) ? data : data?.firearms ?? data?.items
      if (!Array.isArray(records)) throw new Error('The inventory feed returned an incomplete response.')
      setFirearms(records)
      setError('')
      setLastUpdated(new Date().toLocaleTimeString())
    } catch (err) {
      if (signal?.aborted) return
      setError(err instanceof Error ? err.message : 'Failed to load assets')
    } finally {
      if (!signal?.aborted) {
        setLoading(false)
        hasLoadedOnceRef.current = true
      }
    }
  }, [])

  return { firearms, loading, error, lastUpdated, refresh }
}
