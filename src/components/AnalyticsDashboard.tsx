import { useState, useEffect, useCallback, useId, FC } from 'react'
import { BarChart3, ClipboardCheck, Printer, ShieldCheck, Target, Truck, UsersRound } from 'lucide-react'
import { API_BASE_URL } from '../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'
import { sanitizeErrorMessage } from '../utils/sanitize'
import type { User } from '../context/AuthContext'
import OperationalShell from './layout/OperationalShell'
import { getSidebarNav } from '../config/navigation'
import EmptyState from './shared/EmptyState'
import DashboardCard from './dashboard/ui/DashboardCard'
import StatusBadge from './dashboard/ui/StatusBadge'
import LiveFreshnessPill from './dashboard/ui/LiveFreshnessPill'
import LoadingSkeleton from './shared/LoadingSkeleton'
import OperationalSummaryBand, { type OperationalSummaryItem } from './shared/OperationalSummaryBand'
import { formatCompactNumber } from '../utils/numberFormat'
import { resolveUnavailable } from '../utils/analyticsPresentation'

interface AnalyticsDashboardProps {
  user: User
  onLogout: () => void
  onViewChange: (view: string) => void
  activeView: string
}

interface AnalyticsData {
  overview: {
    total_guards: number
    active_guards: number
    total_missions: number
    completed_missions: number
    active_missions: number
    total_firearms: number
    allocated_firearms: number
    total_vehicles: number
    deployed_vehicles: number
  }
  performance_metrics: {
    mission_completion_rate: number
    average_mission_duration: number
    guard_attendance_rate: number
    firearm_availability_rate: number
    vehicle_utilization_rate: number
  }
  resource_utilization: {
    firearms_in_use: number
    firearms_available: number
    firearms_unavailable: number
    firearms_custody_review?: number
    firearms_maintenance?: number
    vehicles_deployed: number
    vehicles_available: number
    vehicles_unavailable: number
    guards_on_duty: number
    guards_available: number
    guards_unavailable?: number
  }
  mission_stats: {
    total_missions_this_month: number
    completed_missions_this_month: number
    pending_missions: number
    average_guards_per_mission: number
    average_duration_hours: number
  }
  attendance_analytics: {
    period_days: number
    total_scheduled_shifts: number
    attended_shifts: number
    completed_shifts?: number
    partial_shifts?: number
    authorized_early_releases?: number
    unresolved_shifts?: number
    on_time_check_ins: number
    late_check_ins: number
    no_shows: number
    attendance_rate: number
  }
  attendance_trend: Array<{
    date: string
    scheduled_shifts: number
    attended_shifts: number
    late_check_ins: number
    no_shows: number
  }>
  evaluation_analytics?: {
    period_days: number
    total_evaluations: number
    guards_evaluated: number
    average_rating: number
    low_rating_count: number
    rating_distribution: Array<{
      rating: number
      count: number
    }>
  }
  evaluation_trend?: Array<{
    date: string
    average_rating: number
    evaluation_count: number
  }>
}

/* ── SVG Chart Components ─────────────────────────────────── */

interface BarChartData { label: string; value: number }

function ChartValues({ title, label, valueLabel, rows }: {
  title: string
  label: string
  valueLabel: string
  rows: { label: string; value: string | number }[]
}) {
  return (
    <details className="analytics-print-control mt-3 border-t border-border-subtle pt-2">
      <summary className="min-h-11 cursor-pointer rounded-md px-1 py-3 text-sm font-semibold text-info-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
        View data <span className="sr-only">for {title}</span>
      </summary>
      <table className="mt-1 w-full text-sm">
        <caption className="sr-only">{title} data</caption>
        <thead className="border-y border-border-subtle text-text-secondary">
          <tr>
            <th scope="col" className="px-2 py-2 text-left font-semibold">{label}</th>
            <th scope="col" className="px-2 py-2 text-right font-semibold">{valueLabel}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-b border-border-subtle">
              <th scope="row" className="px-2 py-2 text-left font-medium">{row.label}</th>
              <td className="px-2 py-2 text-right tabular-nums">{row.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  )
}

function SimpleBarChart({ title, data, height = 200, barColor = 'var(--color-info-text)' }: {
  title: string
  data: BarChartData[]
  height?: number
  barColor?: string
}) {
  if (data.length === 0) return null
  const maxVal = Math.max(...data.map(d => d.value), 1)
  const padding = { top: 16, right: 12, bottom: 36, left: 12 }
  const chartWidth = 400
  const chartHeight = height
  const innerW = chartWidth - padding.left - padding.right
  const innerH = chartHeight - padding.top - padding.bottom
  const barGap = 8
  const barWidth = Math.max(12, (innerW - barGap * (data.length - 1)) / data.length)

  const description = `${title} bar chart, ${data.length} categories`

  return (
    <>
      <svg
        viewBox={`0 0 ${chartWidth} ${chartHeight}`}
        className="block h-auto w-full"
        style={{ maxHeight: `${height}px` }}
        role="img"
        aria-label={description}
      >
        <title>{description}</title>
        {data.map((d, i) => {
          const barH = maxVal > 0 ? (d.value / maxVal) * innerH : 0
          const x = padding.left + i * (barWidth + barGap)
          const y = padding.top + innerH - barH
          return (
            <g key={d.label}>
              <rect
                x={x}
                y={y}
                width={barWidth}
                height={barH}
                rx={3}
                fill={barColor}
                style={{ opacity: 0.85 }}
              >
                <title>{`${d.label}: ${d.value}`}</title>
              </rect>
              <text
                x={x + barWidth / 2}
                y={y - 6}
                textAnchor="middle"
                fill="var(--color-text-primary)"
                style={{ fontSize: '16px', fontWeight: 600 }}
              >
                {d.value}
              </text>
              <text
                x={x + barWidth / 2}
                y={chartHeight - 8}
                textAnchor="middle"
                fill="var(--color-text-secondary)"
                style={{ fontSize: '16px' }}
              >
                {d.label}
              </text>
            </g>
          )
        })}
        <line
          x1={padding.left}
          y1={padding.top + innerH}
          x2={padding.left + innerW}
          y2={padding.top + innerH}
          stroke="var(--color-border-elevated)"
          strokeWidth={1}
        />
      </svg>
      <ChartValues title={title} label="Category" valueLabel="Count" rows={data} />
    </>
  )
}

interface LineChartData { date: string; label: string; value: number; detail?: string }

function SimpleLineChart({
  title,
  data,
  height = 200,
  lineColor = 'var(--color-success-text)',
  maxValue,
  suffix = '',
  showValueAxis = false,
}: {
  title: string
  data: LineChartData[]
  height?: number
  lineColor?: string
  maxValue?: number
  suffix?: string
  showValueAxis?: boolean
}) {
  const gradientId = useId()
  if (data.length === 0) return null
  const maxVal = Math.max(maxValue ?? 0, ...data.map(d => d.value), 1)
  const minVal = Math.min(...data.map(d => d.value), 0)
  const range = maxVal - minVal || 1
  const padding = { top: 20, right: 16, bottom: 36, left: showValueAxis ? 38 : 16 }
  const chartWidth = 400
  const chartHeight = height
  const innerW = chartWidth - padding.left - padding.right
  const innerH = chartHeight - padding.top - padding.bottom

  const dates = data.map(({ date }) => Date.parse(date))
  const firstDate = dates[0]
  const dateSpan = dates[dates.length - 1] - firstDate
  const rightEdge = padding.left + innerW
  const valueTicks = maxVal > 1 ? [minVal, Math.floor(maxVal / 2), maxVal] : [minVal, maxVal]
  let lastLabelX = padding.left
  const points = data.map((d, index) => {
    const x = padding.left + (dateSpan > 0 ? ((dates[index] - firstDate) / dateSpan) * innerW : innerW / 2)
    const showLabel = index === 0 || index === data.length - 1 || (x - lastLabelX >= 68 && rightEdge - x >= 68)
    if (showLabel) lastLabelX = x
    return { x, y: padding.top + innerH - ((d.value - minVal) / range) * innerH, showLabel }
  })

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')
  const areaPath = `${linePath} L ${points[points.length - 1].x} ${padding.top + innerH} L ${points[0].x} ${padding.top + innerH} Z`

  const pointLabels = data.map((point) => `${point.label} · ${point.value}${suffix}${point.detail ? ` · ${point.detail}` : ''}`)
  const description = `${title} line chart, ${data.length} recorded ${data.length === 1 ? 'date' : 'dates'}`

  return (
    <>
      <svg
        viewBox={`0 0 ${chartWidth} ${chartHeight}`}
        className="block h-auto w-full"
        style={{ maxHeight: `${height}px` }}
        role="img"
        aria-label={description}
      >
        <title>{description}</title>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={lineColor} stopOpacity={0.2} />
            <stop offset="100%" stopColor={lineColor} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        {showValueAxis ? valueTicks.map((value) => {
          const y = padding.top + innerH - ((value - minVal) / range) * innerH
          return (
            <g key={value}>
              <line x1={padding.left} x2={rightEdge} y1={y} y2={y} stroke="var(--color-border-elevated)" />
              <text x={padding.left - 8} y={y} textAnchor="end" dominantBaseline="middle" fill="var(--color-text-secondary)" fontSize={15}>
                {value}
              </text>
            </g>
          )
        }) : null}
        <path d={areaPath} fill={`url(#${gradientId})`} />
        <path d={linePath} fill="none" stroke={lineColor} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
        {points.map((p, i) => (
          <g key={data[i].date}>
            <circle cx={p.x} cy={p.y} r={4} fill={lineColor} stroke="var(--color-surface)" strokeWidth={2}>
              <title>{pointLabels[i]}</title>
            </circle>
            {p.showLabel ? <text
              x={p.x}
              y={chartHeight - 8}
              textAnchor={data.length === 1 ? 'middle' : i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'}
              fill="var(--color-text-secondary)"
              style={{ fontSize: '16px' }}
            >
              {data[i].label}
            </text> : null}
          </g>
        ))}
        <line
          x1={padding.left}
          y1={padding.top + innerH}
          x2={padding.left + innerW}
          y2={padding.top + innerH}
          stroke="var(--color-border-elevated)"
          strokeWidth={1}
        />
      </svg>
      <ChartValues
        title={title}
        label="Date"
        valueLabel="Recorded value"
        rows={data.map((point) => ({
          label: point.date,
          value: `${point.value}${suffix}${point.detail ? ` · ${point.detail}` : ''}`,
        }))}
      />
    </>
  )
}

interface AvailabilityRow {
  label: string
  available: number
  unavailable: number
  detail?: string
}

function AvailabilityComparison({ rows }: { rows: AvailabilityRow[] }) {
  return (
    <div className="space-y-5">
      {rows.map((row) => {
        const total = row.available + row.unavailable

        return (
          <div key={row.label}>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="text-sm font-semibold text-text-primary">{row.label}</p>
              <p className="text-xs tabular-nums text-text-secondary">
                {row.available} available / {row.unavailable} unavailable
              </p>
            </div>
            {total > 0 && (
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-border" aria-hidden="true">
                {row.available > 0 && <div className="bg-success-text" style={{ flex: row.available }} />}
                {row.unavailable > 0 && (
                  <div
                    className="border-l border-surface bg-danger-text first:border-l-0"
                    style={{
                      flex: row.unavailable,
                      backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 3px, var(--color-danger-bg) 3px 4px)',
                    }}
                  />
                )}
              </div>
            )}
            {row.detail && <p className="mt-2 text-xs tabular-nums text-text-secondary">{row.detail}</p>}
          </div>
        )
      })}
    </div>
  )
}

/* ── Constants & Helpers ──────────────────────────────────── */

const DATE_RANGE_OPTIONS = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
] as const

const BASE_POLL_INTERVAL_MS = 30000
const MAX_POLL_INTERVAL_MS = 300000

const AnalyticsDashboard: FC<AnalyticsDashboardProps> = ({ user, onLogout, onViewChange, activeView }) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null)
  const [displayedDateRange, setDisplayedDateRange] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [failCount, setFailCount] = useState(0)
  const [retryAttempt, setRetryAttempt] = useState(0)
  const [lastRefreshAt, setLastRefreshAt] = useState<number | null>(null)
  const [dateRange, setDateRange] = useState('30')

  const formatTime = useCallback((value: number) => {
    return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }, [])

  const toUserFacingError = useCallback((message: string): string => {
    const lowerMessage = message.toLowerCase()

    if (lowerMessage.includes('session expired') || lowerMessage.includes('log in again')) {
      return 'Your session expired. Log in again.'
    }

    if (lowerMessage.includes('timed out')) {
      return 'The analytics request timed out.'
    }

    if (lowerMessage.includes('offline')) {
      return 'You appear to be offline'
    }

    return 'Analytics could not be refreshed.'
  }, [])

  const fetchAnalytics = useCallback(async (signal: AbortSignal) => {
    try {
      const data = await fetchJsonOrThrow<AnalyticsData | null>(`${API_BASE_URL}/api/analytics?days=${encodeURIComponent(dateRange)}`, {
        headers: getAuthHeaders(),
        signal,
      }, 'Failed to fetch analytics')

      if (signal.aborted) return
      setAnalytics(data)
      setDisplayedDateRange(data ? dateRange : null)
      setLastRefreshAt(data ? Date.now() : null)
      setError('')
      setFailCount(0)
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
      const rawMessage = sanitizeErrorMessage(err instanceof Error ? err.message : 'Failed to load analytics')
      setError(toUserFacingError(rawMessage))
      setFailCount((previousCount) => previousCount + 1)
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }, [dateRange, toUserFacingError])

  const handleRetry = () => {
    setLoading(true)
    setError('')
    setFailCount(0)
    setRetryAttempt((value) => value + 1)
  }

  useEffect(() => {
    const controller = new AbortController()
    void fetchAnalytics(controller.signal)
    return () => {
      controller.abort()
    }
  }, [fetchAnalytics, retryAttempt])

  useEffect(() => {
    const controller = new AbortController()
    const intervalMs = Math.min(BASE_POLL_INTERVAL_MS * Math.pow(2, failCount), MAX_POLL_INTERVAL_MS)

    const timer = setInterval(() => {
      void fetchAnalytics(controller.signal)
    }, intervalMs)

    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [failCount, fetchAnalytics, retryAttempt])

  const homeView = user.role === 'guard' ? 'overview' : 'dashboard'
  const navItems = getSidebarNav(user.role, { homeView })

  const awaitingPeriod = analytics !== null && dateRange !== displayedDateRange
  const canPrint = analytics !== null && !awaitingPeriod
  const displayedAt = lastRefreshAt === null ? null : formatTime(lastRefreshAt)

  return (
    <OperationalShell
      user={user}
      title="Analytics"
      navItems={navItems}
      activeView={activeView}
      onNavigate={onViewChange}
      onLogout={onLogout}
      mobileMenuOpen={mobileMenuOpen}
      onMenuOpen={() => setMobileMenuOpen(true)}
      onMenuClose={() => setMobileMenuOpen(false)}
      onLogoClick={() => onViewChange(homeView)}
    >
      <div className="space-y-4 sm:space-y-5">
        <div className="analytics-screen-hero space-y-3">
          <section aria-label="Reporting controls" className="rounded-lg border border-border bg-surface p-3 sm:p-4">
            <label htmlFor="analytics-date-range" className="mb-1 block text-sm font-semibold text-text-primary">Reporting period</label>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <select
                id="analytics-date-range"
                aria-describedby="analytics-period-description"
                value={dateRange}
                onChange={(event) => {
                  setError('')
                  setLoading(true)
                  setDateRange(event.target.value)
                }}
                className="soc-form-control min-h-11 w-0 min-w-0 flex-1 sm:w-44 sm:flex-none"
              >
                {DATE_RANGE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
              <button
                type="button"
                disabled={!canPrint}
                onClick={() => window.print()}
                className="soc-btn-secondary"
                aria-label="Print analytics report"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                Print report
              </button>
              {analytics && !error && !awaitingPeriod && (
                <div className="basis-full sm:ml-auto sm:basis-auto">
                  <LiveFreshnessPill updatedAt={lastRefreshAt} label="Analytics feed" />
                </div>
              )}
            </div>
            <p id="analytics-period-description" className="mt-2 text-sm text-text-secondary">The period applies to attendance and evaluations.</p>
          </section>

          {error && (
            <div className={analytics ? 'rounded-lg border border-warning-border bg-warning-bg p-3 text-warning-text' : 'soc-alert-error'}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div role={analytics ? 'status' : 'alert'} className="min-w-0">
                  {!analytics && <p className="font-semibold">Failed to load analytics data</p>}
                  <p className="text-sm">
                    {error}
                    {analytics && ` Showing the last ${displayedDateRange}-day report, loaded at ${displayedAt}.`}
                  </p>
                </div>
                <button type="button" onClick={handleRetry} className="soc-btn-secondary">
                  {analytics ? 'Retry now' : 'Retry'}
                </button>
              </div>
            </div>
          )}

          {!error && awaitingPeriod && (
            <p className="rounded-md border border-info-border bg-info-bg px-3 py-2 text-sm text-info-text" role="status">
              Loading the last {dateRange} days. The report below covers the last {displayedDateRange} days.
            </p>
          )}
        </div>

        {analytics && displayedDateRange && lastRefreshAt !== null ? (
          <AnalyticsReport data={analytics} period={displayedDateRange} updatedAt={lastRefreshAt} />
        ) : loading ? (
          <LoadingSkeleton variant="kpi" />
        ) : !error ? (
          <div role="status">
            <EmptyState icon={BarChart3} title="No analytics data yet" subtitle="Analytics will populate as operations are recorded." />
          </div>
        ) : null}
      </div>
    </OperationalShell>
  )
}

function formatOptionalCount(value?: number): string {
  return value === undefined || value === null ? 'Unavailable' : formatCompactNumber(value)
}

function toChartDateLabel(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function AnalyticsReport({ data, period, updatedAt }: { data: AnalyticsData; period: string; updatedAt: number }) {
  const { overview, resource_utilization: resources, mission_stats: missions, attendance_analytics: attendance } = data
  const evaluations = data.evaluation_analytics
  const guardUnavailable = resolveUnavailable(overview.total_guards, resources.guards_available, resources.guards_unavailable)
  const missionCompletion = overview.total_missions > 0 ? data.performance_metrics.mission_completion_rate : null
  const missionTone = missionCompletion === null ? 'default' : missionCompletion >= 85 ? 'success' : missionCompletion >= 65 ? 'warning' : 'danger'
  const monthCompletion = missions.total_missions_this_month > 0
    ? Math.round((missions.completed_missions_this_month / missions.total_missions_this_month) * 100)
    : null

  const resourceBars = [
    { label: 'Firearms', inUse: resources.firearms_in_use, total: resources.firearms_available + resources.firearms_unavailable },
    { label: 'Vehicles', inUse: resources.vehicles_deployed, total: resources.vehicles_available + resources.vehicles_unavailable },
    { label: 'Guards', inUse: resources.guards_on_duty, total: resources.guards_available + guardUnavailable },
  ]
  const resourceAvailabilityRows: AvailabilityRow[] = [
    { label: 'Guards', available: resources.guards_available, unavailable: guardUnavailable },
    {
      label: 'Firearms',
      available: resources.firearms_available,
      unavailable: resources.firearms_unavailable,
      detail: `Verified custody: ${formatCompactNumber(resources.firearms_in_use)} · Custody review: ${formatOptionalCount(resources.firearms_custody_review)} · Maintenance: ${formatOptionalCount(resources.firearms_maintenance)}`,
    },
    { label: 'Vehicles', available: resources.vehicles_available, unavailable: resources.vehicles_unavailable },
  ]

  const assessedAttendanceCount = attendance.attended_shifts + attendance.no_shows
  const attendanceBreakdownData: BarChartData[] = [
    { label: 'Scheduled', value: attendance.total_scheduled_shifts },
    { label: 'Attended', value: attendance.attended_shifts },
    { label: 'On time', value: attendance.on_time_check_ins },
    { label: 'Late', value: attendance.late_check_ins },
    { label: 'Absences', value: attendance.no_shows },
  ]
  const attendanceOutcomes = [
    { label: 'Completed', count: attendance.completed_shifts },
    { label: 'Partial', count: attendance.partial_shifts },
    { label: 'Authorized early release', count: attendance.authorized_early_releases },
    { label: 'Awaiting review', count: attendance.unresolved_shifts },
  ]
  const attendanceTrendData: LineChartData[] = data.attendance_trend.map((point) => ({
    date: point.date,
    label: toChartDateLabel(point.date),
    value: point.attended_shifts,
    detail: `${point.scheduled_shifts} scheduled`,
  }))
  const evaluationDistributionData: BarChartData[] = evaluations?.rating_distribution.map((bucket) => ({
    label: `${bucket.rating} ${bucket.rating === 1 ? 'star' : 'stars'}`,
    value: bucket.count,
  })) ?? []
  const evaluationTrendData: LineChartData[] = (data.evaluation_trend ?? []).map((point) => ({
    date: point.date,
    label: toChartDateLabel(point.date),
    value: point.average_rating,
    detail: `${point.evaluation_count} evaluation${point.evaluation_count === 1 ? '' : 's'}`,
  }))

  const operationalSummary: OperationalSummaryItem[] = [
    {
      label: 'Missions this month',
      value: formatCompactNumber(missions.total_missions_this_month),
      detail: monthCompletion === null ? 'No missions recorded this month' : `${monthCompletion}% completed this month`,
      icon: ClipboardCheck,
    },
    {
      label: 'Guards on duty',
      value: formatCompactNumber(overview.active_guards),
      detail: `${formatCompactNumber(overview.total_guards)} rostered`,
      tone: 'success',
      icon: UsersRound,
    },
    {
      label: 'Active missions',
      value: formatCompactNumber(overview.active_missions),
      detail: `${formatCompactNumber(overview.completed_missions)} completed overall`,
      tone: 'info',
      icon: Target,
    },
    {
      label: 'Active custody',
      value: formatCompactNumber(overview.allocated_firearms),
      detail: `${formatCompactNumber(overview.total_firearms)} in inventory`,
      tone: 'warning',
      icon: ShieldCheck,
    },
    {
      label: 'Vehicles deployed',
      value: formatCompactNumber(overview.deployed_vehicles),
      detail: `${formatCompactNumber(overview.total_vehicles)} in fleet`,
      tone: 'info',
      icon: Truck,
    },
  ]

  const evaluationSummary: OperationalSummaryItem[] = evaluations ? [
    {
      label: 'Average rating',
      value: evaluations.total_evaluations > 0 ? `${evaluations.average_rating.toFixed(1)}/5` : 'No ratings',
      detail: `${formatCompactNumber(evaluations.total_evaluations)} evaluation${evaluations.total_evaluations === 1 ? '' : 's'}`,
      tone: 'info',
    },
    {
      label: 'Guards evaluated',
      value: formatCompactNumber(evaluations.guards_evaluated),
      detail: `Last ${evaluations.period_days} days`,
      tone: 'success',
    },
    {
      label: 'Evaluation records',
      value: formatCompactNumber(evaluations.total_evaluations),
      detail: 'Supervisor and administrator entries',
    },
    {
      label: 'Low ratings',
      value: formatCompactNumber(evaluations.low_rating_count),
      detail: 'Below 3 out of 5',
      tone: evaluations.low_rating_count > 0 ? 'warning' : 'success',
    },
  ] : []

  return (
    <div className="analytics-print-report space-y-6">
      <div className="hidden analytics-print-heading">
        <p className="soc-label">SENTINEL Operational Analytics</p>
        <h2 className="soc-page-title">Analytics Report</h2>
        <p className="mt-1 text-sm">Period: last {period} days | Report created {new Date(updatedAt).toLocaleString()}</p>
      </div>

      <section aria-labelledby="analytics-operations" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="analytics-operations" className="text-lg font-semibold text-text-primary">Operational snapshot</h2>
            <p className="text-sm text-text-secondary">Current resources and mission activity.</p>
          </div>
          <StatusBadge
            label={missionCompletion === null ? 'Overall mission completion unavailable' : `Overall mission completion ${missionCompletion.toFixed(1)}%`}
            tone={missionTone}
          />
        </div>
        <OperationalSummaryBand items={operationalSummary} />
        <div className="grid gap-3 xl:grid-cols-2">
          <DashboardCard title="Resource Availability">
            <AvailabilityComparison rows={resourceAvailabilityRows} />
          </DashboardCard>
          <DashboardCard title="Resource Utilization">
            <div className="space-y-4">
              {resourceBars.map((resource) => {
                const rate = resource.total > 0 && resource.inUse <= resource.total
                  ? Math.round((resource.inUse / resource.total) * 100)
                  : null
                return (
                  <div key={resource.label}>
                    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
                      <span className="font-semibold text-text-primary">{resource.label}</span>
                      <span className="tabular-nums text-text-secondary">
                        {resource.inUse} active / {resource.total} total
                        {rate !== null && ` · ${rate}%`}
                      </span>
                    </div>
                    {rate !== null ? (
                      <div className="h-2 w-full overflow-hidden rounded-full bg-border" aria-hidden="true">
                        <div className="h-full rounded-full bg-info-text" style={{ width: `${rate}%` }} />
                      </div>
                    ) : <p className="text-sm text-text-secondary">Utilization rate unavailable</p>}
                  </div>
                )
              })}
            </div>
          </DashboardCard>
        </div>
      </section>

      <section aria-labelledby="analytics-attendance" className="space-y-3">
        <div>
          <h2 id="analytics-attendance" className="text-lg font-semibold text-text-primary">Guard attendance</h2>
          <p className="text-sm text-text-secondary">Last {period} days</p>
        </div>
        <div className="grid gap-3 xl:grid-cols-2">
          <DashboardCard title="Guard Attendance Breakdown">
            <p className="text-sm text-text-secondary">
              {assessedAttendanceCount > 0
                ? `${attendance.attendance_rate.toFixed(1)}% attendance rate across ${assessedAttendanceCount} assessed shifts`
                : 'No assessed shifts for this period.'}
            </p>
            <SimpleBarChart title="Guard Attendance Breakdown" data={attendanceBreakdownData} height={220} barColor="var(--color-success-text)" />
            {attendanceOutcomes.some((entry) => entry.count !== undefined) && (
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                {attendanceOutcomes.map((entry) => (
                  <div key={entry.label} className="min-w-0 rounded-md bg-surface-elevated px-3 py-2">
                    <dt className="text-text-secondary">{entry.label}</dt>
                    <dd className="font-semibold tabular-nums text-text-primary">{formatOptionalCount(entry.count)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </DashboardCard>
          <DashboardCard title="Guard Attendance Trend">
            {attendanceTrendData.length > 0 ? (
              <>
                <p className="text-sm text-text-secondary">Attended shifts per day</p>
                <SimpleLineChart title="Guard Attendance Trend" data={attendanceTrendData} height={220} suffix=" attended" showValueAxis />
              </>
            ) : <p className="py-4 text-sm text-text-secondary">No attendance records for this period.</p>}
          </DashboardCard>
        </div>
      </section>

      <section aria-labelledby="analytics-evaluations" className="space-y-3">
        <div>
          <h2 id="analytics-evaluations" className="text-lg font-semibold text-text-primary">Guard evaluations</h2>
          <p className="text-sm text-text-secondary">Last {period} days</p>
        </div>
        {evaluations && <OperationalSummaryBand items={evaluationSummary} />}
        <div className="grid gap-3 xl:grid-cols-2">
          <DashboardCard title="Guard Evaluation Trend">
            {evaluationTrendData.length > 0 ? (
              <>
                <p className="text-sm text-text-secondary">Daily average on dates with recorded evaluations</p>
                <SimpleLineChart title="Guard Evaluation Trend" data={evaluationTrendData} height={220} lineColor="var(--color-info-text)" maxValue={5} suffix="/5" showValueAxis />
              </>
            ) : (
              <p className="py-4 text-sm text-text-secondary">
                {data.evaluation_trend ? 'No guard evaluations for this period.' : 'Evaluation trend unavailable.'}
              </p>
            )}
          </DashboardCard>
          <DashboardCard title="Guard Evaluation Distribution">
            {evaluationDistributionData.length > 0 ? (
              <>
                <p className="text-sm text-text-secondary">Evaluations recorded by supervisors and administrators</p>
                <SimpleBarChart title="Guard Evaluation Distribution" data={evaluationDistributionData} height={220} />
              </>
            ) : (
              <p className="py-4 text-sm text-text-secondary">
                {evaluations ? 'No ratings for this period.' : 'Evaluation summary and distribution unavailable.'}
              </p>
            )}
          </DashboardCard>
        </div>
      </section>
    </div>
  )
}

export default AnalyticsDashboard
