import { useState, useEffect, useCallback, useId, useRef, FC } from 'react'
import { BarChart3, ClipboardCheck, Filter, Printer, ShieldCheck, Target, Truck, UsersRound } from 'lucide-react'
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
import { DashboardLoadingState } from './dashboard/ui/DashboardLoadingState'
import OperationalPageHeader from './shared/OperationalPageHeader'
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

function SimpleBarChart({ data, height = 200, barColor = 'var(--color-info-border)' }: { data: BarChartData[]; height?: number; barColor?: string }) {
  if (data.length === 0) return null
  const maxVal = Math.max(...data.map(d => d.value), 1)
  const padding = { top: 16, right: 12, bottom: 36, left: 12 }
  const chartWidth = 400
  const chartHeight = height
  const innerW = chartWidth - padding.left - padding.right
  const innerH = chartHeight - padding.top - padding.bottom
  const barGap = 8
  const barWidth = Math.max(12, (innerW - barGap * (data.length - 1)) / data.length)

  const description = `Bar chart showing: ${data.map(d => `${d.label}: ${d.value}`).join(', ')}`

  return (
    <svg
      viewBox={`0 0 ${chartWidth} ${chartHeight}`}
      className="w-full"
      style={{ height: `${height}px`, maxHeight: `${height}px` }}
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
              className="transition-all duration-300"
              style={{ opacity: 0.85 }}
            >
              <title>{`${d.label}: ${d.value}`}</title>
            </rect>
            <text
              x={x + barWidth / 2}
              y={y - 6}
              textAnchor="middle"
              fill="var(--color-text-primary)"
              style={{ fontSize: '11px', fontWeight: 600 }}
            >
              {d.value}
            </text>
            <text
              x={x + barWidth / 2}
              y={chartHeight - 8}
              textAnchor="middle"
              fill="var(--color-text-secondary)"
              style={{ fontSize: '10px' }}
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
  )
}

interface LineChartData { date: string; label: string; value: number; detail?: string }

function SimpleLineChart({
  data,
  height = 200,
  lineColor = 'var(--color-success-text)',
  maxValue,
  suffix = '',
  showValueAxis = false,
}: {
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
    const showLabel = index === 0 || index === data.length - 1 || (x - lastLabelX >= 44 && rightEdge - x >= 44)
    if (showLabel) lastLabelX = x
    return { x, y: padding.top + innerH - ((d.value - minVal) / range) * innerH, showLabel }
  })

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')
  const areaPath = `${linePath} L ${points[points.length - 1].x} ${padding.top + innerH} L ${points[0].x} ${padding.top + innerH} Z`

  const pointLabels = data.map((point) => `${point.label} · ${point.value}${suffix}${point.detail ? ` · ${point.detail}` : ''}`)
  const description = `Line chart showing ${pointLabels.join(', ')}`

  return (
    <svg
      viewBox={`0 0 ${chartWidth} ${chartHeight}`}
      className="w-full"
      style={{ height: `${height}px`, maxHeight: `${height}px` }}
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
            <text x={padding.left - 8} y={y} textAnchor="end" dominantBaseline="middle" fill="var(--color-text-secondary)" fontSize={10}>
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
            style={{ fontSize: '10px' }}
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
      <div className="flex flex-wrap gap-4 text-xs text-text-secondary" aria-hidden="true">
        <span className="inline-flex items-center gap-2"><span className="inline-block h-2.5 w-2.5" style={{ backgroundColor: 'var(--color-success)' }} />Available</span>
        <span className="inline-flex items-center gap-2"><span className="inline-block h-2.5 w-2.5" style={{ backgroundColor: 'var(--color-danger)' }} />Unavailable</span>
      </div>
      {rows.map((row) => {
        const total = row.available + row.unavailable
        const availablePercent = total > 0 ? (row.available / total) * 100 : 0
        const unavailablePercent = total > 0 ? 100 - availablePercent : 0

        return (
          <div key={row.label}>
            <div className="mb-2 flex items-center justify-between gap-4">
              <span className="text-sm font-semibold text-text-primary">{row.label}</span>
              <span className="text-xs tabular-nums text-text-secondary">
                {row.detail || `${row.available} available / ${row.unavailable} unavailable`}
              </span>
            </div>
            <div
              className="flex h-4 w-full overflow-hidden rounded"
              role="img"
              aria-label={`${row.label}: ${row.available} available and ${row.unavailable} unavailable`}
              style={{ backgroundColor: 'var(--color-border)' }}
            >
              <div className="h-full" style={{ width: `${availablePercent}%`, backgroundColor: 'var(--color-success)' }} />
              <div className="h-full" style={{ width: `${unavailablePercent}%`, backgroundColor: 'var(--color-danger)' }} />
            </div>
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
  const [pollNonce, setPollNonce] = useState(0)
  const [lastRefreshAt, setLastRefreshAt] = useState<number>(() => Date.now())
  const [dateRange, setDateRange] = useState('30')
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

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

  const fetchAnalytics = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await fetchJsonOrThrow<AnalyticsData>(`${API_BASE_URL}/api/analytics?days=${encodeURIComponent(dateRange)}`, {
        headers: getAuthHeaders(),
        signal,
      }, 'Failed to fetch analytics')

      if (signal?.aborted) return
      setAnalytics(data)
      setDisplayedDateRange(dateRange)
      setLastRefreshAt(Date.now())
      setError('')
      setFailCount(0)
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
      const rawMessage = sanitizeErrorMessage(err instanceof Error ? err.message : 'Failed to load analytics')
      setError(toUserFacingError(rawMessage))
      setFailCount((previousCount) => previousCount + 1)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [dateRange, toUserFacingError])

  const handleRetry = useCallback(() => {
    if (!analytics) {
      setLoading(true)
    }
    setError('')
    setFailCount(0)
    setPollNonce((value) => value + 1)
    void fetchAnalytics()
  }, [analytics, fetchAnalytics])

  useEffect(() => {
    const controller = new AbortController()
    void fetchAnalytics(controller.signal)
    return () => {
      controller.abort()
    }
  }, [fetchAnalytics])

  useEffect(() => {
    const controller = new AbortController()
    const intervalMs = Math.min(BASE_POLL_INTERVAL_MS * Math.pow(2, failCount), MAX_POLL_INTERVAL_MS)

    if (intervalRef.current) {
      clearInterval(intervalRef.current)
    }

    intervalRef.current = setInterval(() => {
      void fetchAnalytics(controller.signal)
    }, intervalMs)

    return () => {
      controller.abort()
      if (intervalRef.current) {
        clearInterval(intervalRef.current)
        intervalRef.current = null
      }
    }
  }, [failCount, fetchAnalytics, pollNonce])

  const homeView = user.role === 'guard' ? 'overview' : 'dashboard'
  const navItems = getSidebarNav(user.role, { homeView })

  if (loading && !analytics) {
    return (
      <OperationalShell
        user={user}
        title="ANALYTICS"
        navItems={navItems}
        activeView={activeView}
        onNavigate={onViewChange}
        onLogout={onLogout}
        mobileMenuOpen={mobileMenuOpen}
        onMenuOpen={() => setMobileMenuOpen(true)}
        onMenuClose={() => setMobileMenuOpen(false)}
        onLogoClick={() => onViewChange(homeView)}
      >
        <DashboardLoadingState
          title="Operational Intelligence"
          subtitle="Performance and utilization overview refreshed every 30 seconds."
          heroCards={4}
          lowerSections={3}
        />
      </OperationalShell>
    )
  }

  if (!analytics && error) {
    return (
      <OperationalShell
        user={user}
        title="ANALYTICS"
        navItems={navItems}
        activeView={activeView}
        onNavigate={onViewChange}
        onLogout={onLogout}
        mobileMenuOpen={mobileMenuOpen}
        onMenuOpen={() => setMobileMenuOpen(true)}
        onMenuClose={() => setMobileMenuOpen(false)}
        onLogoClick={() => onViewChange(homeView)}
      >
        <div className="space-y-4">
          <div className="soc-alert-error" role="alert">
            <p className="font-semibold">Failed to load analytics data</p>
            <p className="text-xs mt-1">{error}</p>
          </div>
          <button type="button" onClick={handleRetry} className="soc-btn-primary">
            Retry
          </button>
        </div>
      </OperationalShell>
    )
  }

  if (!analytics && !error) {
    return (
      <OperationalShell
        user={user}
        title="ANALYTICS"
        navItems={navItems}
        activeView={activeView}
        onNavigate={onViewChange}
        onLogout={onLogout}
        mobileMenuOpen={mobileMenuOpen}
        onMenuOpen={() => setMobileMenuOpen(true)}
        onMenuClose={() => setMobileMenuOpen(false)}
        onLogoClick={() => onViewChange(homeView)}
      >
        <EmptyState icon={BarChart3} title="No analytics data yet" subtitle="Analytics will populate as operations are recorded" />
      </OperationalShell>
    )
  }

  // At this point analytics is guaranteed non-null (guarded above)
  if (!analytics) return null

  const guardUnavailable = resolveUnavailable(
    analytics.overview.total_guards,
    analytics.resource_utilization.guards_available,
    analytics.resource_utilization.guards_unavailable,
  )
  const evaluationAnalytics = analytics.evaluation_analytics ?? {
    period_days: Number(dateRange),
    total_evaluations: 0,
    guards_evaluated: 0,
    average_rating: 0,
    low_rating_count: 0,
    rating_distribution: [1, 2, 3, 4, 5].map((rating) => ({ rating, count: 0 })),
  }

  const resourceBars = [
    {
      label: 'Firearms',
      inUse: analytics.resource_utilization.firearms_in_use,
      total: analytics.resource_utilization.firearms_available + analytics.resource_utilization.firearms_unavailable,
      tone: 'bg-warning-border',
    },
    {
      label: 'Vehicles',
      inUse: analytics.resource_utilization.vehicles_deployed,
      total: analytics.resource_utilization.vehicles_available + analytics.resource_utilization.vehicles_unavailable,
      tone: 'bg-info-border',
    },
    {
      label: 'Guards',
      inUse: analytics.resource_utilization.guards_on_duty,
      total: analytics.resource_utilization.guards_available + guardUnavailable,
      tone: 'bg-success-border',
    },
  ]

  const missionCompletion = analytics.performance_metrics.mission_completion_rate
  const missionTrendTone = missionCompletion >= 85 ? 'success' : missionCompletion >= 65 ? 'warning' : 'danger'

  const resourceAvailabilityRows: AvailabilityRow[] = [
    {
      label: 'Guards',
      available: analytics.resource_utilization.guards_available,
      unavailable: guardUnavailable,
    },
    {
      label: 'Firearms',
      available: analytics.resource_utilization.firearms_available,
      unavailable: analytics.resource_utilization.firearms_unavailable,
      detail: `${analytics.resource_utilization.firearms_available} available; ${analytics.resource_utilization.firearms_in_use} verified custody; ${analytics.resource_utilization.firearms_custody_review ?? 0} custody review; ${analytics.resource_utilization.firearms_maintenance ?? 0} maintenance`,
    },
    {
      label: 'Vehicles',
      available: analytics.resource_utilization.vehicles_available,
      unavailable: analytics.resource_utilization.vehicles_unavailable,
    },
  ]

  const assessedAttendanceCount = analytics.attendance_analytics.attended_shifts + analytics.attendance_analytics.no_shows
  const attendanceBreakdownData: BarChartData[] = [
    { label: 'Scheduled', value: analytics.attendance_analytics.total_scheduled_shifts },
    { label: 'Attended', value: analytics.attendance_analytics.attended_shifts },
    { label: 'On Time', value: analytics.attendance_analytics.on_time_check_ins },
    { label: 'Late', value: analytics.attendance_analytics.late_check_ins },
    { label: 'Absences', value: analytics.attendance_analytics.no_shows },
  ]

  const attendanceTrendData: LineChartData[] = analytics.attendance_trend
    .map((point) => ({
      date: point.date,
      label: new Date(`${point.date}T00:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric' }),
      value: point.attended_shifts,
      detail: `${point.scheduled_shifts} scheduled`,
    }))

  const evaluationDistributionData: BarChartData[] = evaluationAnalytics.rating_distribution
    .map((bucket) => ({ label: `${bucket.rating} Star`, value: bucket.count }))

  const evaluationTrendData: LineChartData[] = (analytics.evaluation_trend ?? [])
    .map((point) => ({
      date: point.date,
      label: new Date(`${point.date}T00:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric' }),
      value: point.average_rating,
      detail: `${point.evaluation_count} evaluation${point.evaluation_count === 1 ? '' : 's'}`,
    }))

  const completedPercent = analytics.mission_stats.total_missions_this_month > 0
    ? Math.round((analytics.mission_stats.completed_missions_this_month / analytics.mission_stats.total_missions_this_month) * 100)
    : 0

  const operationalSummary: OperationalSummaryItem[] = [
    {
      label: 'Missions this month',
      value: formatCompactNumber(analytics.mission_stats.total_missions_this_month),
      detail: analytics.mission_stats.total_missions_this_month > 0 ? `${completedPercent}% completed` : 'No missions recorded',
      tone: missionTrendTone,
      icon: ClipboardCheck,
    },
    {
      label: 'Guards on duty',
      value: formatCompactNumber(analytics.overview.active_guards),
      detail: `${formatCompactNumber(analytics.overview.total_guards)} rostered`,
      tone: 'success',
      icon: UsersRound,
    },
    {
      label: 'Active missions',
      value: formatCompactNumber(analytics.overview.active_missions),
      detail: `${formatCompactNumber(analytics.overview.completed_missions)} completed overall`,
      tone: 'info',
      icon: Target,
    },
    {
      label: 'Active custody',
      value: formatCompactNumber(analytics.overview.allocated_firearms),
      detail: `${formatCompactNumber(analytics.overview.total_firearms)} in inventory`,
      tone: 'warning',
      icon: ShieldCheck,
    },
    {
      label: 'Vehicles deployed',
      value: formatCompactNumber(analytics.overview.deployed_vehicles),
      detail: `${formatCompactNumber(analytics.overview.total_vehicles)} in fleet`,
      tone: 'info',
      icon: Truck,
    },
  ]

  const evaluationSummary: OperationalSummaryItem[] = [
    {
      label: 'Average rating',
      value: evaluationAnalytics.total_evaluations > 0 ? `${evaluationAnalytics.average_rating.toFixed(1)}/5` : 'No ratings',
      detail: `${formatCompactNumber(evaluationAnalytics.total_evaluations)} evaluation${evaluationAnalytics.total_evaluations === 1 ? '' : 's'}`,
      tone: 'info',
    },
    {
      label: 'Guards evaluated',
      value: formatCompactNumber(evaluationAnalytics.guards_evaluated),
      detail: `Last ${evaluationAnalytics.period_days} days`,
      tone: 'success',
    },
    {
      label: 'Evaluation records',
      value: formatCompactNumber(evaluationAnalytics.total_evaluations),
      detail: 'Supervisor and administrator entries',
      tone: 'neutral',
    },
    {
      label: 'Low ratings',
      value: formatCompactNumber(evaluationAnalytics.low_rating_count),
      detail: 'Below 3 out of 5',
      tone: evaluationAnalytics.low_rating_count > 0 ? 'warning' : 'success',
    },
  ]

  return (
    <OperationalShell
      user={user}
      title="ANALYTICS"
      navItems={navItems}
      activeView={activeView}
      onNavigate={onViewChange}
      onLogout={onLogout}
      mobileMenuOpen={mobileMenuOpen}
      onMenuOpen={() => setMobileMenuOpen(true)}
      onMenuClose={() => setMobileMenuOpen(false)}
      onLogoClick={() => onViewChange(homeView)}
    >
    <div className="analytics-print-report space-y-4 sm:space-y-6">
      <div className="hidden analytics-print-heading">
        <p className="soc-label">SENTINEL Operational Analytics</p>
        <h2 className="soc-page-title">Analytics Report</h2>
        <p className="mt-1 text-sm">Period: last {displayedDateRange} days | Report created {new Date(lastRefreshAt).toLocaleString()}</p>
      </div>
      {/* ── Hero Zone ──────────────────────────────────── */}
      <div className="analytics-screen-hero">
        <OperationalPageHeader
          eyebrow="Operational intelligence"
          title="Analytics overview"
          description="Review mission progress, available resources, attendance, and guard feedback for the selected reporting period."
          icon={BarChart3}
          status={
            <>
              <LiveFreshnessPill updatedAt={lastRefreshAt} label="Analytics feed" />
              <StatusBadge label={`Mission completion ${missionCompletion.toFixed(1)}%`} tone={missionTrendTone} />
            </>
          }
          actions={
            <button
              type="button"
              disabled={dateRange !== displayedDateRange}
              onClick={() => window.print()}
              className="soc-btn-secondary analytics-print-control"
              aria-label="Print analytics report"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print report
            </button>
          }
        />
      </div>

      {error && analytics && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded border border-warning-border bg-warning-bg p-3 text-sm text-warning-text"
          role="status"
          aria-live="polite"
        >
          <p>{error} Showing the last {displayedDateRange}-day report, loaded at {formatTime(lastRefreshAt)}.</p>
          <button
            type="button"
            onClick={handleRetry}
            className="analytics-print-control soc-btn-secondary"
          >
            Retry now
          </button>
        </div>
      )}

      {/* ── KPI Row ────────────────────────────────────── */}

      {/* ── Filter Bar ─────────────────────────────────── */}
      <section className="analytics-print-control flex flex-col gap-3 border-y border-border-subtle py-4 sm:flex-row sm:items-end sm:justify-between" aria-label="Reporting controls">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center border border-border bg-surface-elevated text-text-secondary">
            <Filter className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <label htmlFor="analytics-date-range" className="block text-sm font-semibold text-text-primary">Reporting period</label>
            <p className="text-xs text-text-secondary">Choose the time range for attendance and guard evaluations.</p>
          </div>
        </div>
        <div className="w-full sm:w-auto">
          <select
            id="analytics-date-range"
            value={dateRange}
            onChange={e => { setError(''); setDateRange(e.target.value) }}
            className="soc-form-control min-h-11 w-full sm:w-44"
          >
            {DATE_RANGE_OPTIONS.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>
      </section>

      {/* ── Charts Row ─────────────────────────────────── */}
      {!error && dateRange !== displayedDateRange && <p className="text-sm text-text-secondary" role="status">
        Loading the last {dateRange} days. The report below covers the last {displayedDateRange} days.
      </p>}
      <OperationalSummaryBand items={operationalSummary} />
      <section aria-label="Analytics charts">
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <DashboardCard title="Resource Availability">
            <p className="mb-3 text-xs text-text-secondary">Current snapshot</p>
            <AvailabilityComparison rows={resourceAvailabilityRows} />
          </DashboardCard>
          <DashboardCard title="Guard Evaluation Trend">
            {evaluationTrendData.length > 0 ? (
              <SimpleLineChart
                data={evaluationTrendData}
                height={220}
                lineColor="var(--color-info-text)"
                maxValue={5}
                suffix="/5"
              />
            ) : (
              <p className="py-5 text-sm text-text-secondary">No guard evaluations for this period.</p>
            )}
            {evaluationTrendData.length > 0 ? <p className="mt-2 text-center text-xs text-text-secondary">Daily average on dates with recorded evaluations</p> : null}
          </DashboardCard>
        </div>
      </section>

      <section aria-label="Guard attendance analytics">
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <DashboardCard title="Guard Attendance Breakdown">
            <SimpleBarChart data={attendanceBreakdownData} height={220} barColor="var(--color-success-text)" />
            <p className="mt-2 text-center text-xs text-text-secondary">
              {assessedAttendanceCount > 0
                ? `${analytics.attendance_analytics.attendance_rate.toFixed(1)}% attendance rate across ${assessedAttendanceCount} assessed shifts`
                : 'No assessed shifts for the selected period.'}
            </p>
            {analytics.attendance_analytics.unresolved_shifts !== undefined && (
              <p className="mt-2 text-center text-xs text-text-secondary">
                {analytics.attendance_analytics.completed_shifts ?? 0} completed · {analytics.attendance_analytics.partial_shifts ?? 0} partial · {analytics.attendance_analytics.authorized_early_releases ?? 0} authorized early releases · {analytics.attendance_analytics.unresolved_shifts} awaiting review
              </p>
            )}
          </DashboardCard>
          <DashboardCard title="Guard Attendance Trend">
            {attendanceTrendData.length > 0 ? (
              <SimpleLineChart data={attendanceTrendData} height={220} lineColor="var(--color-success-text)" suffix=" attended" showValueAxis />
            ) : (
              <p className="py-5 text-sm text-text-secondary">No attendance records for this period.</p>
            )}
            {attendanceTrendData.length > 0 && <p className="mt-2 text-center text-xs text-text-secondary">Attended shifts per day</p>}
          </DashboardCard>
        </div>
      </section>

      <section aria-label="Guard evaluation analytics" className="space-y-3">
        <OperationalSummaryBand items={evaluationSummary} />
        <DashboardCard title="Guard Evaluation Distribution">
          <SimpleBarChart data={evaluationDistributionData} height={220} barColor="var(--color-info-border)" />
          <p className="mt-2 text-center text-xs text-text-secondary">Summary based on evaluations recorded by supervisors and administrators.</p>
        </DashboardCard>
      </section>

      {/* ── Performance Metrics ────────────────────────── */}
      {/* ── Operational Narrative ──────────────────────── */}
      {/* ── Mission Statistics ─────────────────────────── */}
      {/* ── Resource Utilization ───────────────────────── */}
      <DashboardCard title="Resource Utilization">
        <div className="space-y-4">
          {resourceBars.map((resource) => {
            const ratio = resource.total > 0 ? (resource.inUse / resource.total) * 100 : 0
            return (
              <div key={resource.label}>
                <div className="mb-2 flex justify-between">
                  <span className="text-sm font-medium text-text-secondary">{resource.label}</span>
                  <span className="text-sm text-text-tertiary">
                    {resource.inUse} active / {resource.total} total
                  </span>
                </div>
                <div className="h-3 w-full rounded-full bg-border">
                  <div
                    className={`${resource.tone} h-3 rounded-full transition-all duration-300`}
                    style={{ width: `${ratio}%` }}
                    role="progressbar"
                    aria-valuenow={Math.round(ratio)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${resource.label} utilization ${Math.round(ratio)} percent`}
                  />
                </div>
              </div>
            )
          })}
        </div>
      </DashboardCard>
    </div>
    </OperationalShell>
  )
}

export default AnalyticsDashboard
