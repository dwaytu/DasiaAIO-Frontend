import { useEffect, useState } from 'react'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'

interface CompliancePage {
  total: number
  page: number
  pageSize: number
  summary: object
  items: Array<{ guardId?: string; firearmId?: string; complianceStatus: string }>
}

export function useComplianceReport<T extends CompliancePage>(query: string, itemIdKey: 'guardId' | 'firearmId', unavailable: string) {
  const [loaded, setLoaded] = useState<{ query: string; data: T; updatedAt: number } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setLoading(true)
    setError('')

    void fetchJsonOrThrow<T>(query, { headers: getAuthHeaders(), signal }, unavailable)
      .then((data) => {
        if (signal.aborted) return
        if (!Array.isArray(data?.items) || !data.items.every((item) => typeof item?.[itemIdKey] === 'string' && typeof item.complianceStatus === 'string') || !data.summary || typeof data.summary !== 'object' || Array.isArray(data.summary) || !Number.isFinite(data.total) || !(data.page > 0) || !(data.pageSize > 0)) {
          throw new Error(unavailable)
        }
        setLoaded({ query, data, updatedAt: Date.now() })
      })
      .catch((err: unknown) => {
        if (!signal.aborted) setError(err instanceof Error ? err.message : unavailable)
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false)
      })

    return () => controller.abort()
  }, [itemIdKey, query, revision, unavailable])

  const current = loaded?.query === query ? loaded : null
  return {
    report: current?.data ?? null,
    updatedAt: current?.updatedAt ?? null,
    loading,
    error,
    refresh: () => setRevision((value) => value + 1),
  }
}
