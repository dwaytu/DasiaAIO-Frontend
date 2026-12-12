import { useCallback, useEffect, useRef, useState } from 'react'
import { API_BASE_URL } from '../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'

export interface Incident {
  id: string
  title: string
  description: string
  location: string
  site_name?: string | null
  reported_by: string
  reported_by_name?: string
  status: 'open' | 'investigating' | 'resolved'
  priority: 'low' | 'medium' | 'high' | 'critical'
  created_at: string
  updated_at: string
  latitude?: number | null
  longitude?: number | null
  contact_number?: string | null
}

export interface CreateIncidentPayload {
  title: string
  description: string
  location: string
  siteName?: string
  priority: 'low' | 'medium' | 'high' | 'critical'
}

interface IncidentListResponse {
  incidents?: Incident[]
  total?: number
}

export interface IncidentActionState {
  pending?: boolean
  error?: string
}

export function useIncidents(loadOnMount = true) {
  const [incidents, setIncidents] = useState<Incident[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [receivedAt, setReceivedAt] = useState<number | null>(null)
  const [activeTotal, setActiveTotal] = useState<number | undefined>()
  const [incidentActions, setIncidentActions] = useState<Record<string, IncidentActionState>>({})
  const pendingWrites = useRef(new Set<string>())
  const hasLoadedOnceRef = useRef(false)
  const pendingRead = useRef<{ promise: Promise<void>; signal?: AbortSignal } | null>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      if (!hasLoadedOnceRef.current) {
        setLoading(true)
      }
      const data = await fetchJsonOrThrow<Incident[] | IncidentListResponse>(
        `${API_BASE_URL}/api/incidents/active?page=1&page_size=50`,
        { headers: getAuthHeaders(), signal },
        'Failed to load incidents',
      )
      const normalized = Array.isArray(data) ? data : data?.incidents
      if (signal?.aborted) return
      if (!Array.isArray(normalized) || normalized.some((incident) => !incident || typeof incident.id !== 'string' || typeof incident.title !== 'string')) {
        throw new Error('The incident feed returned an incomplete response.')
      }
      setIncidents(normalized)
      setActiveTotal(Array.isArray(data) ? undefined : data?.total)
      setError('')
      setReceivedAt(Date.now())
    } catch (err) {
      if (signal?.aborted) return
      setError(err instanceof Error ? err.message : 'Failed to load incidents')
    } finally {
      if (!signal?.aborted) {
        setLoading(false)
        hasLoadedOnceRef.current = true
      }
    }
  }, [])

  const refresh = useCallback((signal?: AbortSignal) => {
    if (pendingRead.current && !pendingRead.current.signal?.aborted) return pendingRead.current.promise
    const request = load(signal).finally(() => {
      if (pendingRead.current?.promise === request) pendingRead.current = null
    })
    pendingRead.current = { promise: request, signal }
    return request
  }, [load])

  const refreshAfterWrite = useCallback(async () => {
    if (pendingRead.current) await pendingRead.current.promise
    await refresh()
  }, [refresh])

  const reportIncident = useCallback(async (payload: CreateIncidentPayload): Promise<void> => {
    await fetchJsonOrThrow<{ id: string }>(
      `${API_BASE_URL}/api/incidents`,
      {
        method: 'POST',
        headers: {
          ...getAuthHeaders(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
      'Failed to report incident',
    )
    await refreshAfterWrite()
  }, [refreshAfterWrite])

  const updateStatus = useCallback(async (id: string, status: Incident['status']): Promise<void> => {
    if (pendingWrites.current.has(id)) throw new Error('An update for this incident is already in progress.')
    pendingWrites.current.add(id)
    setIncidentActions((current) => ({ ...current, [id]: { pending: true } }))
    try {
      await fetchJsonOrThrow<void>(
        `${API_BASE_URL}/api/incidents/${id}/status`,
        {
          method: 'PATCH',
          headers: {
            ...getAuthHeaders(),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ status }),
        },
        'Failed to update incident status. Try again.',
      )
      setIncidents((current) => current.map((incident) => incident.id === id ? { ...incident, status } : incident))
      await refreshAfterWrite()
      setIncidentActions((current) => {
        const next = { ...current }
        delete next[id]
        return next
      })
    } catch (err) {
      const error = err instanceof Error ? err.message : 'Failed to update incident status. Try again.'
      setIncidentActions((current) => ({ ...current, [id]: { error } }))
      throw err
    } finally {
      pendingWrites.current.delete(id)
    }
  }, [refreshAfterWrite])

  useEffect(() => {
    if (!loadOnMount) return
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [loadOnMount, refresh])

  const activeCount = activeTotal ?? incidents.filter(
    (i) => i.status === 'open' || i.status === 'investigating',
  ).length

  return {
    incidents, activeCount, loading, error, receivedAt, incidentActions,
    lastUpdated: receivedAt === null ? '' : new Date(receivedAt).toLocaleTimeString(),
    refresh, reportIncident, updateStatus,
  }
}
