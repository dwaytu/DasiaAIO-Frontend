import { useCallback, useEffect, useRef, useState } from 'react'
import { API_BASE_URL } from '../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'

export interface AuditLogFilters {
  page?: number
  pageSize?: number
  result?: string
  status?: string
  entityType?: string
  resourceType?: string
  actionType?: string
  actorId?: string
  actorRole?: string
  entityId?: string
  source?: string
  sourceIp?: string
  userAgent?: string
  from?: string
  to?: string
  search?: string
}

export interface AuditLogEntry {
  id: string
  actor_user_id?: string | null
  actor_name?: string | null
  actor_email?: string | null
  actor_role?: string | null
  action_key: string
  entity_type: string
  entity_id?: string | null
  result: string
  reason?: string | null
  source_ip?: string | null
  user_agent?: string | null
  metadata?: Record<string, unknown> | null
  source: string
  actor_attribution_mode: string
  capstone_batch_id?: string | null
  seeded_at?: string | null
  scenario_occurred_at?: string | null
  created_at: string
}

export interface AuditLogMeta {
  total: number
  page: number
  pageSize: number
  hasMore: boolean
}

interface AuditLogResponse {
  items: AuditLogEntry[]
  meta: {
    total: number
    page: number
    page_size: number
    has_more: boolean
  }
}

const BASE_FILTERS: AuditLogFilters = Object.freeze({
  page: 1,
  pageSize: 25,
})

export function useAuditLogs() {
  const [logs, setLogs] = useState<AuditLogEntry[]>([])
  const [meta, setMeta] = useState<AuditLogMeta | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [])

  const fetchLogs = useCallback(async (filters: AuditLogFilters = BASE_FILTERS) => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    try {
      setLoading(true)
      setError('')
      const params = new URLSearchParams()
      const nextFilters = { ...BASE_FILTERS, ...filters }

      if (nextFilters.page) params.append('page', String(nextFilters.page))
      if (nextFilters.pageSize) params.append('page_size', String(nextFilters.pageSize))
      if (nextFilters.result) params.append('result', nextFilters.result)
      if (nextFilters.entityType) params.append('entity_type', nextFilters.entityType)
      if (nextFilters.actorId) params.append('actor_id', nextFilters.actorId)
      if (nextFilters.actorRole) params.append('actor_role', nextFilters.actorRole)
      if (nextFilters.entityId) params.append('entity_id', nextFilters.entityId)
      if (nextFilters.source) params.append('source', nextFilters.source)
      if (nextFilters.search) params.append('search', nextFilters.search)
      if (nextFilters.status) params.append('status', nextFilters.status)
      if (nextFilters.resourceType) params.append('resource_type', nextFilters.resourceType)
      if (nextFilters.actionType) params.append('action_type', nextFilters.actionType)
      if (nextFilters.sourceIp) params.append('source_ip', nextFilters.sourceIp)
      if (nextFilters.userAgent) params.append('user_agent', nextFilters.userAgent)
      if (nextFilters.from) params.append('from', nextFilters.from)
      if (nextFilters.to) params.append('to', nextFilters.to)

      const queryString = params.toString()

      const url = queryString ? `${API_BASE_URL}/api/audit/logs?${queryString}` : `${API_BASE_URL}/api/audit/logs`

      const response = await fetchJsonOrThrow<AuditLogResponse>(
        url,
        { headers: getAuthHeaders(), signal: controller.signal },
        'Failed to load audit logs',
        20000,
      )

      if (controller.signal.aborted) return response
      if (!Array.isArray(response?.items) || !response.items.every((item) => typeof item?.id === 'string' && typeof item.action_key === 'string' && typeof item.entity_type === 'string' && typeof item.result === 'string' && typeof item.created_at === 'string') || !Number.isFinite(response?.meta?.total) || !(response.meta.page > 0) || !(response.meta.page_size > 0)) {
        throw new Error('Activity records are unavailable. Please try again.')
      }
      setLogs(response.items)
      setMeta({
        total: response.meta.total,
        page: response.meta.page,
        pageSize: response.meta.page_size,
        hasMore: response.meta.has_more,
      })
      setError('')
      setUpdatedAt(Date.now())
      return response
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load audit logs'
      if (!controller.signal.aborted) setError(message)
      throw err
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [])

  return {
    logs,
    meta,
    loading,
    error,
    updatedAt,
    fetchLogs,
  }
}
