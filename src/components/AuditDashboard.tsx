import { FormEvent, useEffect, useMemo, useState, Fragment, type CSSProperties } from 'react'
import { ChevronDown, ChevronRight, FileSearch, Filter } from 'lucide-react'
import type { User } from '../context/AuthContext'
import OperationalShell from './layout/OperationalShell'
import { getSidebarNav } from '../config/navigation'
import EmptyState from './shared/EmptyState'
import LoadingSkeleton from './shared/LoadingSkeleton'
import CompactRecord from './shared/CompactRecord'
import OperationalSummaryBand from './shared/OperationalSummaryBand'
import { type AuditLogEntry, AuditLogFilters, useAuditLogs } from '../hooks/useAuditLogs'
import { useAuditIntelligence, type UserActivityResponse } from '../hooks/useAuditIntelligence'

interface AuditDashboardProps {
  user: User
  onLogout: () => void
  onViewChange: (view: string) => void
  activeView: string
}

const DEFAULT_FILTERS: AuditLogFilters = {
  page: 1,
  pageSize: 25,
}

const statusTone: Record<string, string> = {
  success: 'bg-success-bg text-success-text ring-1 ring-success-border',
  failed: 'bg-danger-bg text-danger-text ring-1 ring-danger-border',
}

const severityTone: Record<string, string> = {
  high: 'bg-danger-bg text-danger-text ring-1 ring-danger-border',
  medium: 'bg-warning-bg text-warning-text ring-1 ring-warning-border',
  low: 'bg-info-bg text-info-text ring-1 ring-info-border',
}

const formatDateTime = (value?: string) => {
  if (!value) return '—'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return '—'
  return parsed.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

const inferSeverity = (log: { result: string; action_key: string }): 'high' | 'medium' | 'low' => {
  if (log.result === 'failed') return 'high'
  if (log.action_key.includes('delete') || log.action_key.includes('remove')) return 'medium'
  return 'low'
}

const actionSummary: Record<string, string> = {
  ADMIN_OPERATIONAL_REVIEW: 'Administrator reviewed an operational request',
  AUTH_LOGIN_ATTEMPT: 'Sign-in attempt recorded',
  AUTH_LOGOUT: 'User signed out',
  AUTH_TOKEN_REFRESH: 'Session refreshed',
  GUARD_DASHBOARD_VIEWED: 'Guard opened the dashboard',
  SHIFT_SCHEDULE_VIEWED: 'Guard viewed the assigned schedule',
  DTR_RECORD_VIEWED: 'Guard viewed the DTR record',
  ATTENDANCE_HISTORY_VIEWED: 'Guard viewed attendance history',
  NOTIFICATION_VIEWED: 'Guard viewed a notification',
  SHIFT_REPLACEMENT_STATUS_VIEWED: 'Guard viewed replacement status',
  SHIFT_REPLACEMENT_ACKNOWLEDGED: 'Guard acknowledged relief coverage',
  OPERATIONAL_REQUEST_SUBMITTED: 'Guard submitted an operational request',
  OPERATIONAL_REQUEST_VIEWED: 'Guard viewed an operational request',
  INCIDENT_REPORT_OPENED: 'Guard opened an incident report',
  INCIDENT_REPORT_ACKNOWLEDGED: 'Guard acknowledged an incident update',
  FEEDBACK_PAGE_VIEWED: 'User opened feedback',
  FEEDBACK_SUBMITTED: 'User submitted feedback',
  SUPERVISOR_ATTENDANCE_EXCEPTION_REVIEWED: 'Supervisor reviewed an attendance exception',
  SUPERVISOR_OPERATIONAL_REQUEST_REVIEWED: 'Supervisor reviewed an operational request',
  SUPERVISOR_INCIDENT_REVIEWED: 'Supervisor reviewed an incident',
  SUPERVISOR_RELIEF_COVERAGE_APPROVED: 'Supervisor approved relief coverage',
  ADMIN_ANALYTICS_VIEWED: 'Administrator viewed analytics',
  ADMIN_DTR_SUMMARY_REVIEWED: 'Administrator reviewed the DTR summary',
  ADMIN_FEEDBACK_SUMMARY_REVIEWED: 'Administrator reviewed feedback',
  ADMIN_SUPPORT_TICKET_REVIEWED: 'Administrator reviewed a support ticket',
  ADMIN_REPORT_VIEWED: 'Administrator viewed an operational report',
  SUPERVISOR_SHIFT_REVIEW: 'Supervisor reviewed an attendance or replacement record',
  SHIFT_REPLACEMENT_ACCEPTED: 'Shift replacement accepted',
  SHIFT_SCHEDULE_CREATED: 'Shift schedule created',
  'mdr.batch.commit': 'Attendance import completed',
}

const resourceSummary: Record<string, string> = {
  attendance: 'attendance record',
  auth: 'authentication activity',
  authorization: 'access request',
  mdr_import_batch: 'attendance import',
  operational_request: 'operational request',
  shift: 'shift schedule',
  tracking_consent: 'location-tracking consent',
}

const sentenceCase = (value: string) => {
  const normalized = value
    .replace(/^\/api\//i, '')
    .replace(/[._/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

  return normalized ? `${normalized.charAt(0).toUpperCase()}${normalized.slice(1)}` : 'System activity'
}

const formatAuditAction = (action: string, resourceType: string) => {
  if (actionSummary[action]) return actionSummary[action]
  if (action.startsWith('AUTHZ_DENIED')) return 'Access request was denied'

  const requestMatch = action.match(/^(GET|POST|PUT|PATCH|DELETE)\s+(.+)$/i)
  if (requestMatch) {
    const verb = requestMatch[1].toUpperCase()
    const target = sentenceCase(requestMatch[2])
    const verbLabel: Record<string, string> = {
      DELETE: 'Removed',
      GET: 'Viewed',
      PATCH: 'Updated',
      POST: 'Created',
      PUT: 'Updated',
    }
    return `${verbLabel[verb] ?? 'Processed'} ${target}`
  }

  const readableResource = resourceSummary[resourceType] ?? sentenceCase(resourceType)
  return `${sentenceCase(action)} for ${readableResource}`
}

const normalizeStoryDetail = (value?: string) => {
  const trimmed = value?.trim()
  if (!trimmed) return ''
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

const formatOutcome = (status: string) => {
  if (status.toLowerCase() === 'success') return 'Completed successfully.'
  if (status.toLowerCase() === 'failed') return 'The action did not complete.'
  return `Status: ${sentenceCase(status)}.`
}

const toRfc3339 = (value: string) => {
  if (!value) return undefined
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

const metadataString = (metadata?: Record<string, unknown> | null) => {
  if (!metadata || Object.keys(metadata).length === 0) return ''
  try {
    return JSON.stringify(metadata, null, 2)
  } catch {
    return ''
  }
}

const relatedRecordLabel = (metadata?: Record<string, unknown> | null) => {
  const label = metadata?.related_record_label
  if (label === 'Capstone presentation schedule batch') return 'Schedule scenario'
  return typeof label === 'string' && label.trim() ? label : ''
}

const auditSourceLabel = (source?: string | null) => source === 'capstone_seed' ? 'Scenario activity' : source || 'Runtime'

function AuditRecordDetails({ log, id, onInspect }: { log: AuditLogEntry; id: string; onInspect: (actorId: string) => void }) {
  const metadata = metadataString(log.metadata)
  const fields = [
    { label: 'Action key', value: log.action_key },
    { label: 'Module', value: sentenceCase(log.entity_type) },
    { label: 'Result', value: sentenceCase(log.result) },
    { label: 'Source IP', value: log.source_ip || 'Unavailable' },
    { label: 'User agent', value: log.user_agent || 'Unknown client' },
    { label: 'Details', value: log.reason || 'None recorded' },
    { label: 'Actor ID', value: log.actor_user_id || 'Unavailable' },
    { label: 'Actor email', value: log.actor_email || 'Unavailable' },
    { label: 'Related record', value: relatedRecordLabel(log.metadata) || log.entity_id || 'Unavailable' },
    { label: 'Record source', value: auditSourceLabel(log.source) },
    { label: 'Scenario time', value: formatDateTime(log.scenario_occurred_at || log.created_at) },
  ]

  return (
    <div id={id} className="space-y-3 border-t border-border-subtle pt-3 text-sm">
      <details>
        <summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-focus">Technical details</summary>
        <dl className="mt-2 grid gap-3 sm:grid-cols-2">
          {fields.map(({ label, value }) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs font-semibold text-text-secondary">{label}</dt>
              <dd className="mt-0.5 wrap-anywhere text-text-primary">{value}</dd>
            </div>
          ))}
          {metadata && (
            <div className="min-w-0 sm:col-span-2">
              <dt className="text-xs font-semibold text-text-secondary">Audit metadata</dt>
              <dd><pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap wrap-anywhere rounded border border-border-subtle bg-surface p-2 font-mono text-xs text-text-secondary">{metadata}</pre></dd>
            </div>
          )}
        </dl>
      </details>
      {log.actor_user_id && (
        <button type="button" onClick={() => onInspect(log.actor_user_id || '')} className="soc-btn-secondary">Inspect Actor Activity</button>
      )}
    </div>
  )
}

export default function AuditDashboard({ user, onLogout, onViewChange, activeView }: AuditDashboardProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [filters, setFilters] = useState<AuditLogFilters>({ ...DEFAULT_FILTERS })
  const [searchDraft, setSearchDraft] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [windowHours, setWindowHours] = useState<number>(24)
  const [selectedActor, setSelectedActor] = useState<{ id: string; name: string } | null>(null)
  const [actorReport, setActorReport] = useState<{ actor: typeof selectedActor; activity: UserActivityResponse | null } | null>(null)
  const [filtersExpanded, setFiltersExpanded] = useState(false)
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null)

  const { logs, meta, loading, error, fetchLogs } = useAuditLogs()
  const { fetchAnomalies, fetchUserActivity } = useAuditIntelligence()

  const [anomalyReport, setAnomalyReport] = useState<{ windowHours: number; count: number | null } | null>(null)
  const anomalyCount = anomalyReport?.windowHours === windowHours ? anomalyReport.count : undefined
  const userActivity = actorReport?.actor === selectedActor ? actorReport?.activity : undefined

  useEffect(() => {
    fetchLogs(filters).catch(() => undefined)
  }, [fetchLogs, filters])

  useEffect(() => {
    let disposed = false

    const loadAnomalies = async () => {
      try {
        const response = await fetchAnomalies(windowHours)
        if (!disposed) {
          setAnomalyReport({ windowHours, count: Array.isArray(response.anomalies) ? response.anomalies.length : null })
        }
      } catch {
        if (!disposed) {
          setAnomalyReport({ windowHours, count: null })
        }
      }
    }

    void loadAnomalies()
    const intervalId = window.setInterval(() => {
      void loadAnomalies()
    }, 45000)

    return () => {
      disposed = true
      window.clearInterval(intervalId)
    }
  }, [fetchAnomalies, windowHours])

  useEffect(() => {
    if (!selectedActor) return

    let disposed = false

    const loadActivity = async () => {
      try {
        const response = await fetchUserActivity(selectedActor.id, 72, 500)
        if (!disposed) {
          setActorReport({ actor: selectedActor, activity: response })
        }
      } catch {
        if (!disposed) {
          setActorReport({ actor: selectedActor, activity: null })
        }
      }
    }

    void loadActivity()

    return () => {
      disposed = true
    }
  }, [fetchUserActivity, selectedActor])

  const summary = useMemo(() => {
    const failedCount = logs.filter((log) => log.result === 'failed').length
    const uniqueActors = new Set(logs.map((log) => log.actor_user_id).filter(Boolean)).size

    return {
      totalEvents: meta?.total ?? logs.length,
      failedCount,
      uniqueActors,
    }
  }, [logs, meta?.total])

  const heatmapCells = useMemo(() => {
    const buckets = new Array(24).fill(0)

    if (selectedActor) {
      for (const cell of userActivity?.heatmap ?? []) {
        if (cell.hour >= 0 && cell.hour <= 23) {
          buckets[cell.hour] = cell.count
        }
      }
      return buckets
    }

    for (const log of logs) {
      const date = new Date(log.created_at)
      if (!Number.isNaN(date.getTime())) {
        buckets[date.getHours()] += 1
      }
    }

    return buckets
  }, [logs, selectedActor, userActivity?.heatmap])
  const busiestHour = Math.max(...heatmapCells, 1)

  const timeline = useMemo(() => {
    if (selectedActor) {
      return userActivity?.timeline?.slice(-20).reverse() ?? []
    }

    return logs
      .slice(0, 20)
      .map((log) => ({
        id: log.id,
        actionType: log.action_key,
        resourceType: log.entity_type,
        resourceId: log.entity_id || undefined,
        status: log.result,
        reason: log.reason || undefined,
        timestamp: log.created_at,
      }))
  }, [logs, selectedActor, userActivity?.timeline])

  const operationalStory = useMemo(() => {
    return timeline.slice(0, 8).map((entry, index) => {
      const summary = formatAuditAction(entry.actionType, entry.resourceType)
      const detail = normalizeStoryDetail(entry.reason) || formatOutcome(entry.status)
      return `${index + 1}. ${formatDateTime(entry.timestamp)} - ${summary}. ${detail}`
    })
  }, [timeline])

  const activeFilterCount = useMemo(() => {
    let count = 0
    if (filters.status) count++
    if (filters.resourceType) count++
    if (filters.actionType) count++
    if (filters.actorRole) count++
    if (filters.entityId) count++
    if (filters.source) count++
    if (filters.from) count++
    if (filters.to) count++
    if (filters.search) count++
    return count
  }, [filters.status, filters.resourceType, filters.actionType, filters.actorRole, filters.entityId, filters.source, filters.from, filters.to, filters.search])

  const updateFilters = (partial: Partial<AuditLogFilters>) => {
    setFilters((previous) => ({
      ...previous,
      ...partial,
      page: partial.page ?? 1,
    }))
  }

  const applySearch = (event: FormEvent) => {
    event.preventDefault()
    updateFilters({ search: searchDraft.trim() || undefined, from: toRfc3339(dateFrom), to: toRfc3339(dateTo) })
  }

  const resetFilters = () => {
    setSearchDraft('')
    setDateFrom('')
    setDateTo('')
    setWindowHours(24)
    setFilters({ ...DEFAULT_FILTERS })
    setSelectedActor(null)
  }

  const totalPages = useMemo(() => {
    if (!meta || meta.pageSize === 0) return 1
    return Math.max(1, Math.ceil(meta.total / meta.pageSize))
  }, [meta])

  const currentPage = meta?.page ?? 1
  const inspectActor = (actorId: string) => {
    const entry = logs.find((log) => log.actor_user_id === actorId)
    setSelectedActor({ id: actorId, name: entry?.actor_name || entry?.actor_email || 'Selected actor' })
  }
  const activityPending = selectedActor ? userActivity === undefined : !meta && !error
  const activityUnavailable = selectedActor ? userActivity === null : Boolean(error) && logs.length === 0

  const homeView = 'dashboard'
  const navItems = getSidebarNav(user.role, { homeView })

  return (
    <OperationalShell
      user={user}
      title="AUDIT"
      navItems={navItems}
      activeView={activeView}
      onNavigate={onViewChange}
      onLogout={onLogout}
      mobileMenuOpen={mobileMenuOpen}
      onMenuOpen={() => setMobileMenuOpen(true)}
      onMenuClose={() => setMobileMenuOpen(false)}
      onLogoClick={() => onViewChange(homeView)}
    >
    <section className="min-w-0 w-full space-y-4" aria-labelledby="audit-intel-title">

      {/* Hero: Summary Stats */}
      <section className="command-panel soc-panel-pad" aria-label="Audit intelligence summary">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between mb-4">
          <div>
            <h2 id="audit-intel-title" className="soc-section-title">Activity History</h2>
            <p className="text-sm text-text-secondary max-w-3xl mt-1">
              Review recorded operational activity, who performed it, and whether it completed successfully.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => fetchLogs(filters).catch(() => undefined)}
              className="soc-btn-secondary"
            >
              Refresh activity
            </button>
            <button
              type="button"
              onClick={resetFilters}
              className="soc-btn-neutral"
            >
              Reset
            </button>
          </div>
        </div>

        {!meta && !error ? <LoadingSkeleton variant="kpi" /> : <OperationalSummaryBand items={[
          { label: 'Matching events', value: meta ? summary.totalEvents : 'Unavailable', detail: 'Across result pages', tone: 'info' },
          { label: 'Failed actions', value: meta ? summary.failedCount : 'Unavailable', detail: 'On this page', tone: summary.failedCount ? 'danger' : 'neutral' },
          { label: 'Anomalies', value: anomalyCount === undefined ? 'Checking…' : anomalyCount ?? 'Unavailable', detail: `Last ${windowHours} hours`, tone: anomalyCount ? 'warning' : 'neutral' },
          { label: 'Active actors', value: meta ? summary.uniqueActors : 'Unavailable', detail: 'On this page', tone: 'neutral' },
        ]} />}
      </section>

      {/* Search Bar */}
      <form onSubmit={applySearch} className="command-panel soc-panel-pad w-full" aria-label="Audit search">
        <label className="soc-form-label" htmlFor="audit-search">Search audit logs</label>
        <div className="flex items-center gap-2">
          <input
            id="audit-search"
            type="search"
            value={searchDraft}
            onChange={(event) => setSearchDraft(event.target.value)}
            placeholder="Search actions, actors, IPs..."
            className="soc-form-control min-w-0 flex-1"
          />
          <button
            type="submit"
            className="soc-btn-primary shrink-0"
          >
            Search
          </button>
        </div>
      </form>

      {/* Collapsible Filter Panel */}
      <div className="rounded border border-border-subtle bg-surface">
        <button
          type="button"
          onClick={() => setFiltersExpanded((prev) => !prev)}
          className="flex w-full items-center justify-between px-4 py-3 text-sm font-semibold text-text-primary hover:bg-surface-hover rounded"
          aria-expanded={filtersExpanded}
          aria-controls="audit-filter-panel"
        >
          <span className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-text-tertiary" aria-hidden="true" />
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount} active)` : ''}
          </span>
          {filtersExpanded
            ? <ChevronDown className="h-4 w-4 text-text-tertiary" aria-hidden="true" />
            : <ChevronRight className="h-4 w-4 text-text-tertiary" aria-hidden="true" />}
        </button>

        {filtersExpanded && (
          <div id="audit-filter-panel" className="border-t border-border-subtle px-4 pb-4 pt-3">
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4" role="group" aria-label="Audit filters">
              <label htmlFor="audit-status" className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-text-primary">
                Status
                <select
                  id="audit-status"
                  value={filters.status || 'all'}
                  onChange={(event) => updateFilters({ status: event.target.value === 'all' ? undefined : event.target.value })}
                  className="soc-form-control w-full min-w-0"
                >
                  <option value="all">All</option>
                  <option value="success">Success</option>
                  <option value="failed">Failed</option>
                </select>
              </label>

              <label htmlFor="audit-module" className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-text-primary">
                Module
                <input
                  id="audit-module"
                  type="text"
                  value={filters.resourceType || ''}
                  onChange={(event) => updateFilters({ resourceType: event.target.value || undefined })}
                  placeholder="attendance, incident, request"
                  className="soc-form-control w-full min-w-0"
                />
              </label>

              <label htmlFor="audit-role" className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-text-primary">
                Actor role
                <select
                  id="audit-role"
                  value={filters.actorRole || 'all'}
                  onChange={(event) => updateFilters({ actorRole: event.target.value === 'all' ? undefined : event.target.value })}
                  className="soc-form-control w-full min-w-0"
                >
                  <option value="all">All roles</option>
                  <option value="guard">Guard</option>
                  <option value="supervisor">Supervisor</option>
                  <option value="admin">Admin</option>
                  <option value="superadmin">Superadmin</option>
                </select>
              </label>

              <label htmlFor="audit-action" className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-text-primary">
                Action
                <select
                  id="audit-action"
                  value={filters.actionType || 'all'}
                  onChange={(event) => updateFilters({ actionType: event.target.value === 'all' ? undefined : event.target.value })}
                  className="soc-form-control w-full min-w-0"
                >
                  <option value="all">All actions</option>
                  <option value="AUTH_LOGIN">Login</option>
                  <option value="AUTH_LOGOUT">Logout</option>
                  <option value="ATTENDANCE">Attendance</option>
                  <option value="DTR">DTR</option>
                  <option value="OPERATIONAL_REQUEST">Requests</option>
                  <option value="INCIDENT">Incidents</option>
                  <option value="REPLACEMENT">Replacements</option>
                  <option value="FEEDBACK">Feedback</option>
                  <option value="REPORT">Reports</option>
                </select>
              </label>

              <label htmlFor="audit-related-record" className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-text-primary">
                Related record
                <input
                  id="audit-related-record"
                  type="search"
                  value={filters.entityId || ''}
                  onChange={(event) => updateFilters({ entityId: event.target.value || undefined })}
                  placeholder="Record ID"
                  className="soc-form-control w-full min-w-0"
                />
              </label>

              <label htmlFor="audit-source" className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-text-primary">
                Record source
                <select
                  id="audit-source"
                  value={filters.source || 'all'}
                  onChange={(event) => updateFilters({ source: event.target.value === 'all' ? undefined : event.target.value })}
                  className="soc-form-control w-full min-w-0"
                >
                  <option value="all">All sources</option>
                  <option value="runtime">Runtime</option>
                  <option value="capstone_seed">{auditSourceLabel('capstone_seed')}</option>
                </select>
              </label>

              <label htmlFor="audit-date-from" className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-text-primary">
                From
                <input
                  id="audit-date-from"
                  type="datetime-local"
                  value={dateFrom}
                  onChange={(event) => setDateFrom(event.target.value)}
                  className="soc-form-control w-full min-w-0"
                />
              </label>

              <label htmlFor="audit-date-to" className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-text-primary">
                To
                <input
                  id="audit-date-to"
                  type="datetime-local"
                  value={dateTo}
                  onChange={(event) => setDateTo(event.target.value)}
                  className="soc-form-control w-full min-w-0"
                />
              </label>

              <label htmlFor="audit-window" className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-text-primary">
                Anomaly Window
                <select
                  id="audit-window"
                  value={windowHours}
                  onChange={(event) => setWindowHours(Number(event.target.value))}
                  className="soc-form-control w-full min-w-0"
                >
                  <option value={12}>Last 12h</option>
                  <option value={24}>Last 24h</option>
                  <option value={48}>Last 48h</option>
                  <option value={72}>Last 72h</option>
                </select>
              </label>
            </div>

            <div className="mt-3 flex justify-end">
              <button
                type="button"
                onClick={() => updateFilters({ search: searchDraft.trim() || undefined, from: toRfc3339(dateFrom), to: toRfc3339(dateTo) })}
                className="soc-btn-primary"
              >
                Apply Filters
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Error Alert */}

      {/* Main Content: Timeline + Sidebar */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">

        <section className="command-panel soc-panel-pad flex min-w-0 flex-col gap-3 self-start" aria-labelledby="audit-records-title">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="audit-records-title" className="soc-section-title">Activity</h3>
            {meta && !error && <p className="text-sm text-text-secondary" role="status">{meta.total} {meta.total === 1 ? 'entry' : 'entries'}</p>}
          </div>

          {error && (
            <p className="soc-alert-error" role="alert">
              {error} {logs.length > 0 ? 'Showing the last loaded results.' : ''}
            </p>
          )}
          {logs.length === 0 ? (
            loading || (!meta && !error) ? <LoadingSkeleton variant="table" /> : !error && (
              <EmptyState
                icon={FileSearch}
                title={activeFilterCount > 0 ? 'No audit entries match these filters' : 'No audit entries yet'}
                subtitle={activeFilterCount > 0 ? 'Change your search or reset the filters.' : 'The audit trail will build as system events occur.'}
              />
            )
          ) : (
            <>
              <div className="hidden overflow-x-auto xl:block">
                <table aria-labelledby="audit-records-title" className="w-full border-collapse text-left text-sm">
                  <thead className="thead-glass">
                    <tr className="border-b border-border-subtle text-text-secondary">
                      <th className="px-2 py-3" scope="col">Date and time</th>
                      <th className="px-2 py-3" scope="col">Performed by</th>
                      <th className="px-2 py-3" scope="col">Activity</th>
                      <th className="px-2 py-3" scope="col">Affected record</th>
                      <th className="px-2 py-3" scope="col">Outcome</th>
                      <th className="px-2 py-3" scope="col">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log) => {
                      const expanded = expandedRowId === log.id
                      const detailsId = `audit-detail-${log.id}`
                      const activity = formatAuditAction(log.action_key, log.entity_type)
                      return (
                        <Fragment key={log.id}>
                          <tr className="border-b border-border-subtle text-text-primary hover:bg-surface-hover [&>td]:px-2 [&>td]:py-2 [&>td]:align-top">
                            <td className="tabular-nums"><time dateTime={log.created_at}>{formatDateTime(log.created_at)}</time></td>
                            <td className="wrap-anywhere">
                              <span className="font-semibold">{log.actor_name || log.actor_email || 'System'}</span>
                              <span className="block text-xs text-text-secondary">{log.actor_role || 'automated'}</span>
                            </td>
                            <td className="wrap-anywhere">{activity}</td>
                            <td className="wrap-anywhere">{relatedRecordLabel(log.metadata) || sentenceCase(log.entity_type)}</td>
                            <td><span className={`soc-status-neutral ${statusTone[log.result] || ''}`}>{sentenceCase(log.result)}</span></td>
                            <td>
                              <button
                                type="button"
                                className="soc-btn-neutral"
                                onClick={() => setExpandedRowId(expanded ? null : log.id)}
                                aria-expanded={expanded}
                                aria-controls={expanded ? detailsId : undefined}
                                aria-label={`${expanded ? 'Hide' : 'View'} details for ${activity}`}
                              >
                                {expanded ? 'Hide' : 'View'}
                              </button>
                            </td>
                          </tr>
                          {expanded && (
                            <tr><td colSpan={6} className="bg-surface-elevated px-3 pb-3"><AuditRecordDetails log={log} id={detailsId} onInspect={inspectActor} /></td></tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <ul className="space-y-2 xl:hidden" aria-labelledby="audit-records-title">
                {logs.map((log) => {
                  const expanded = expandedRowId === log.id
                  const detailsId = `audit-card-detail-${log.id}`
                  const activity = formatAuditAction(log.action_key, log.entity_type)
                  const severity = inferSeverity(log)
                  return (
                    <CompactRecord
                      key={log.id}
                      title={activity}
                      status={<span className={`soc-status-neutral ${statusTone[log.result] || ''}`}>{sentenceCase(log.result)}</span>}
                      fields={[
                        { label: 'Performed by', value: log.actor_name || log.actor_email || 'System' },
                        { label: 'Date and time', value: <time className="tabular-nums" dateTime={log.created_at}>{formatDateTime(log.created_at)}</time> },
                        { label: 'Affected record', value: relatedRecordLabel(log.metadata) || sentenceCase(log.entity_type) },
                        { label: 'Severity', value: <span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${severityTone[severity]}`}>{severity}</span> },
                      ]}
                    >
                      <button
                        type="button"
                        className="soc-btn-neutral"
                        onClick={() => setExpandedRowId(expanded ? null : log.id)}
                        aria-expanded={expanded}
                        aria-controls={expanded ? detailsId : undefined}
                        aria-label={`${expanded ? 'Hide' : 'View'} details for ${activity}`}
                      >
                        {expanded ? 'Hide details' : 'View details'}
                      </button>
                      {expanded && <AuditRecordDetails log={log} id={detailsId} onInspect={inspectActor} />}
                    </CompactRecord>
                  )
                })}
              </ul>
            </>
          )}

          {/* Pagination */}
          {meta && !error && <nav className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-2" aria-label="Audit log pagination">
            <button
              type="button"
              onClick={() => updateFilters({ page: Math.max(1, (filters.page || 1) - 1) })}
              disabled={(filters.page || 1) <= 1 || loading}
              className="soc-btn-secondary"
            >
              Previous
            </button>
            <span className="text-xs text-text-secondary">
              Page <span className="font-bold text-text-primary">{currentPage}</span> of <span className="font-bold text-text-primary">{totalPages}</span>
            </span>
            <button
              type="button"
              onClick={() => updateFilters({ page: (filters.page || 1) + 1 })}
              disabled={!meta?.hasMore || loading}
              className="soc-btn-secondary"
            >
              Next
            </button>
          </nav>}
        </section>

        {/* Right: Sidebar */}
        <div className="space-y-4">
          <section aria-labelledby="audit-hourly-activity" className="command-panel soc-panel-pad">
            <h3 id="audit-hourly-activity" className="soc-section-title">Activity Heatmap (Hour of Day)</h3>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className="wrap-anywhere text-sm text-text-secondary">
                {selectedActor ? `${selectedActor.name} · Last 72 hours` : 'Activity on this page'}
              </p>
              {selectedActor && <button type="button" className="soc-btn-neutral" onClick={() => setSelectedActor(null)}>Show page activity</button>}
            </div>
            {activityPending ? <div className="mt-3"><LoadingSkeleton variant="table" /></div> : activityUnavailable ? (
              <div className="mt-3 space-y-2">
                <p role="status" className="text-sm text-text-secondary">Hourly activity is unavailable.</p>
                {selectedActor && <button type="button" className="soc-btn-secondary" onClick={() => inspectActor(selectedActor.id)}>Retry actor activity</button>}
              </div>
            ) : <div className="mt-3 grid grid-cols-6 gap-1">
              {heatmapCells.map((count, hour) => (
                  <div
                    key={hour}
                    className="soc-activity-cell rounded border border-border px-1 py-1 text-center tabular-nums"
                    style={{ '--activity-level': `${(count / busiestHour) * 100}%` } as CSSProperties}
                    title={`${hour}:00 - ${count} events`}
                  >
                    <div className="text-xs font-semibold">{hour.toString().padStart(2, '0')}</div>
                    <div className="text-xs">{count}</div>
                  </div>
              ))}
            </div>}
          </section>

          <section className="command-panel soc-panel-pad">
            <h3 className="soc-section-title">Operational Story View</h3>
            <ol className="mt-3 space-y-1 text-xs text-text-secondary">
              {operationalStory.length === 0 ? (
                <li>{activityPending ? 'Loading activity…' : activityUnavailable ? 'Activity is unavailable.' : 'No activity in this view.'}</li>
              ) : (
                operationalStory.map((storyLine) => (
                  <li key={storyLine} className="rounded-md border border-border-subtle bg-background px-2 py-1">{storyLine}</li>
                ))
              )}
            </ol>
          </section>
        </div>
      </div>

      {/* Loading Indicator */}
      {loading && logs.length > 0 ? (
        <p className="text-sm text-text-secondary" role="status">Refreshing activity. Showing the last loaded results.</p>
      ) : null}
    </section>
    </OperationalShell>
  )
}
