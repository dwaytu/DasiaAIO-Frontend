import { useState, useEffect, useCallback, useId, useRef, FC, type FormEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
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
import { analyticsWorkbookSheets, calculateAttendanceRate, resolveUnavailable, type AnalyticsData } from '../utils/analyticsPresentation'
import WorkbookExportButton from './shared/WorkbookExportButton'
import { downloadWorkbook, workbookDateStamp } from '../utils/spreadsheetWorkbook'
import { MANILA_TIME_ZONE, toManilaDateInputValue } from '../utils/scheduleDateTime'

interface AnalyticsDashboardProps {
  user: User
  onLogout: () => void
  onViewChange: (view: string) => void
  activeView: string
}

/* ── SVG Chart Components ─────────────────────────────────── */

interface BarChartData { label: string; value: number }

function ChartValues({ title, label, valueLabel, rows, children }: {
  title: string
  label: string
  valueLabel: string
  rows: { label: string; value: string | number }[]
  children?: ReactNode
}) {
  return (
    <details className="analytics-print-control mt-3 border-t border-border-subtle pt-2">
      <summary className="min-h-11 cursor-pointer rounded-md px-1 py-3 text-sm font-semibold text-info-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
        View data <span className="sr-only">for {title}</span>
      </summary>
      {children}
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

function SimpleBarChart({ title, data, height = 200, barColor = 'var(--color-info-text)', dataDetails }: {
  title: string
  data: BarChartData[]
  height?: number
  barColor?: string
  dataDetails?: ReactNode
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

  const highestValue = Math.max(...data.map(({ value }) => value))
  const highestCategories = data.filter(({ value }) => value === highestValue)
  const description = highestCategories.length === data.length
    ? `${title} bar chart. All ${data.length} categories have a count of ${highestValue}. Exact values are in View data.`
    : `${title} bar chart. Highest count is ${highestValue} in ${highestCategories.map(({ label }) => label).join(', ')}. Exact values are in View data.`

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
      <ChartValues title={title} label="Category" valueLabel="Count" rows={data}>
        {dataDetails}
      </ChartValues>
    </>
  )
}

interface LineChartData { date: string; label: string; value: number | null; detail?: string }

const DAY_MS = 86_400_000

function SimpleLineChart({
  title,
  data: readings,
  height = 200,
  lineColor = 'var(--color-success-text)',
  maxValue,
  suffix = '',
  showValueAxis = false,
  percentageAxis = false,
  breakOnMissingDays = false,
}: {
  title: string
  data: LineChartData[]
  height?: number
  lineColor?: string
  maxValue?: number
  suffix?: string
  showValueAxis?: boolean
  percentageAxis?: boolean
  breakOnMissingDays?: boolean
}) {
  const gradientId = useId()
  const plotRef = useRef<HTMLDivElement>(null)
  const [plotWidth, setPlotWidth] = useState(400)
  const [printing, setPrinting] = useState(false)
  const chartWidth = printing ? 540 : plotWidth

  useEffect(() => {
    const plot = plotRef.current
    if (!plot) return
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width)
      if (width > 0) setPlotWidth(width)
    })
    observer?.observe(plot)
    const preparePrint = () => flushSync(() => setPrinting(true))
    const finishPrint = () => setPrinting(false)
    window.addEventListener('beforeprint', preparePrint)
    window.addEventListener('afterprint', finishPrint)
    return () => {
      observer?.disconnect()
      window.removeEventListener('beforeprint', preparePrint)
      window.removeEventListener('afterprint', finishPrint)
    }
  }, [])

  const data = readings
    .filter(({ date }) => Number.isFinite(Date.parse(date)))
    .sort((a, b) => a.date.localeCompare(b.date))
  if (data.length === 0) return <p className="py-5 text-sm text-text-secondary">No dated records are available.</p>
  const values = data.flatMap(({ value }) => value === null ? [] : [value])
  const maxVal = Math.max(maxValue ?? 0, ...values, 1)
  const minVal = Math.min(...values, 0)
  const range = maxVal - minVal || 1
  const padding = { top: 18, right: 12, bottom: 30, left: percentageAxis ? 46 : showValueAxis ? 38 : 16 }
  const chartHeight = height
  const innerW = chartWidth - padding.left - padding.right
  const innerH = chartHeight - padding.top - padding.bottom
  const bottomEdge = padding.top + innerH

  const dates = data.map(({ date }) => Date.parse(date))
  const firstDate = dates[0]
  const dateSpan = dates[dates.length - 1] - firstDate
  const rightEdge = padding.left + innerW
  const valueTicks = percentageAxis ? [0, 25, 50, 75, 100] : maxVal > 1 ? [minVal, Math.floor(maxVal / 2), maxVal] : [minVal, maxVal]
  const dateX = (date: number) => padding.left + (dateSpan > 0 ? (date - firstDate) / dateSpan * innerW : innerW / 2)
  const dayCount = Math.round(dateSpan / DAY_MS)
  const tickIntervals = Math.min(dayCount, Math.max(1, Math.floor(innerW / 86)))
  const dateTicks = Array.from({ length: tickIntervals + 1 }, (_, index) => {
    const offset = tickIntervals === 0 ? 0 : Math.round(dayCount * index / tickIntervals)
    return firstDate + offset * DAY_MS
  })
  const points = data.map(({ value }, index) => ({
    x: dateX(dates[index]),
    y: value === null ? null : bottomEdge - ((value - minVal) / range) * innerH,
  }))

  const segments: Array<Array<{ x: number; y: number }>> = []
  points.forEach(({ x, y }, index) => {
    if (y === null) return
    const prior = points[index - 1]
    const hasGap = breakOnMissingDays && dates[index] - dates[index - 1] > DAY_MS
    if (!prior || prior.y === null || hasGap) segments.push([])
    segments[segments.length - 1].push({ x, y })
  })
  const gapBridges = breakOnMissingDays ? segments.slice(1).map((segment, index) => {
    const previous = segments[index]
    return { from: previous[previous.length - 1], to: segment[0] }
  }) : []
  const gapBands = breakOnMissingDays && segments.length > 0 && dayCount > 0 ? (() => {
    const halfDay = innerW / dayCount / 2
    const lastSegment = segments[segments.length - 1]
    return [
      { left: padding.left, right: segments[0][0].x - halfDay },
      ...gapBridges.map(({ from, to }) => ({ left: from.x + halfDay, right: to.x - halfDay })),
      { left: lastSegment[lastSegment.length - 1].x + halfDay, right: rightEdge },
    ].filter(({ left, right }) => right > left)
  })() : []
  const displayValue = ({ value, detail }: LineChartData) => {
    const formatted = value === null ? 'No assessed shifts' : `${value}${suffix}`
    return detail ? `${formatted} · ${detail}` : formatted
  }
  const description = values.length
    ? `${title} line chart, ${values.length} recorded ${values.length === 1 ? 'date' : 'dates'}${gapBands.length ? ', unassessed dates shaded' : ''}. First: ${values[0]}${suffix}. Latest: ${values[values.length - 1]}${suffix}. Exact values are in View data.`
    : `${title} line chart. No recorded values for this period.`

  return (
    <>
      <div ref={plotRef}>
        {values.length > 0 ? (
          <svg
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            className="block w-full"
            style={{ height }}
            role="img"
            aria-label={description}
          >
            <title>{description}</title>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={lineColor} stopOpacity={0.14} />
                <stop offset="100%" stopColor={lineColor} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            {gapBands.map(({ left, right }) => (
              <rect key={left} x={left} y={padding.top} width={right - left} height={innerH} fill="var(--color-text-tertiary)" fillOpacity={0.12} />
            ))}
            {showValueAxis ? valueTicks.map((value) => {
              const y = padding.top + innerH - ((value - minVal) / range) * innerH
              return (
                <g key={value}>
                  <line x1={padding.left} x2={rightEdge} y1={y} y2={y} stroke="var(--color-border-elevated)" />
                  <text x={padding.left - 8} y={y} textAnchor="end" dominantBaseline="middle" fill="var(--color-text-secondary)" fontSize={12}>
                    {percentageAxis ? `${value}%` : value}
                  </text>
                </g>
              )
            }) : null}
            {segments.filter((segment) => segment.length > 1).map((segment) => {
              const linePath = segment.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')
              const areaPath = `${linePath} L ${segment[segment.length - 1].x} ${bottomEdge} L ${segment[0].x} ${bottomEdge} Z`
              return (
                <g key={segment[0].x}>
                  <path d={areaPath} fill={`url(#${gradientId})`} />
                  <path d={linePath} fill="none" stroke={lineColor} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                </g>
              )
            })}
            {gapBridges.map(({ from, to }) => (
              <line key={from.x} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="var(--color-text-secondary)" strokeWidth={1.5} strokeDasharray="5 5" opacity={0.8} />
            ))}
            {points.map((point, i) => point.y !== null && (
              <circle key={data[i].date} cx={point.x} cy={point.y} r={values.length > innerW / 12 ? 2 : 3.5} fill={lineColor} stroke="var(--color-surface)" strokeWidth={1}>
                <title>{`${data[i].label} · ${displayValue(data[i])}`}</title>
              </circle>
            ))}
            {dateTicks.map((date, index) => (
              <text
                key={date}
                x={dateX(date)}
                y={chartHeight - 8}
                textAnchor={tickIntervals === 0 ? 'middle' : index === 0 ? 'start' : index === tickIntervals ? 'end' : 'middle'}
                fill="var(--color-text-secondary)"
                fontSize={12}
              >
                {toChartDateLabel(new Date(date).toISOString().slice(0, 10))}
              </text>
            ))}
            {!showValueAxis && <line
              x1={padding.left}
              y1={padding.top + innerH}
              x2={padding.left + innerW}
              y2={padding.top + innerH}
              stroke="var(--color-border-elevated)"
              strokeWidth={1}
            />}
          </svg>
        ) : (
          <p className="py-5 text-sm text-text-secondary">No shifts have been assessed for these dates.</p>
        )}
      </div>
      <ChartValues
        title={title}
        label="Date"
        valueLabel="Recorded value"
        rows={data.map((point) => ({
          label: point.date,
          value: displayValue(point),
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
    <div className="analytics-resource-rows space-y-5">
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

type ReportingPeriod = { from: string; to: string }

function isReportSection(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasReportSections(report: AnalyticsData): boolean {
  const evaluations = report.evaluation_analytics
  return [
    report.overview,
    report.resource_utilization,
    report.mission_stats,
    report.attendance_analytics,
    report.performance_metrics,
  ].every(isReportSection) && Array.isArray(report.attendance_trend) &&
    (evaluations == null || (
      isReportSection(evaluations) &&
      Array.isArray(evaluations.rating_distribution) &&
      (!(evaluations.total_evaluations > 0) || Number.isFinite(evaluations.average_rating))
    )) &&
    (report.evaluation_trend == null || Array.isArray(report.evaluation_trend))
}

function initialReportingPeriod(): ReportingPeriod {
  const to = toManilaDateInputValue(new Date().toISOString())
  const start = new Date(`${to}T00:00:00Z`)
  start.setUTCDate(start.getUTCDate() - 29)
  return { from: start.toISOString().slice(0, 10), to }
}

const reportDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })

function formatReportingPeriod({ from, to }: ReportingPeriod): string {
  const start = reportDate.format(new Date(`${from}T00:00:00Z`))
  return from === to ? start : `${start} – ${reportDate.format(new Date(`${to}T00:00:00Z`))}`
}

const BASE_POLL_INTERVAL_MS = 30000
const MAX_POLL_INTERVAL_MS = 300000

const AnalyticsDashboard: FC<AnalyticsDashboardProps> = ({ user, onLogout, onViewChange, activeView }) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null)
  const [displayedPeriod, setDisplayedPeriod] = useState<ReportingPeriod | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [failCount, setFailCount] = useState(0)
  const [retryAttempt, setRetryAttempt] = useState(0)
  const [lastRefreshAt, setLastRefreshAt] = useState<number | null>(null)
  const [period, setPeriod] = useState(initialReportingPeriod)
  const [draftPeriod, setDraftPeriod] = useState(period)
  const [periodError, setPeriodError] = useState('')
  const isDraft = draftPeriod.from !== period.from || draftPeriod.to !== period.to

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
      const query = new URLSearchParams(period)
      const data = await fetchJsonOrThrow<(AnalyticsData & { period: ReportingPeriod }) | null>(`${API_BASE_URL}/api/analytics?${query}`, {
        headers: getAuthHeaders(),
        signal,
      }, 'Failed to fetch analytics')

      if (signal.aborted) return
      if (data !== null && !hasReportSections(data)) {
        throw new Error('Analytics results are unavailable. Try updating the report.')
      }
      if (data && (data.period?.from !== period.from || data.period?.to !== period.to)) {
        throw new Error('The analytics service did not return the requested reporting period.')
      }
      setAnalytics(data)
      setDisplayedPeriod(data ? data.period : null)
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
  }, [period, toUserFacingError])

  const applyPeriod = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!draftPeriod.from || !draftPeriod.to) {
      setPeriodError('Enter both From and To dates.')
      return
    }
    if (![draftPeriod.from, draftPeriod.to].every(date => /^\d{4}-\d{2}-\d{2}$/.test(date))) {
      setPeriodError('Use a four-digit year for both dates.')
      return
    }
    if (draftPeriod.from > draftPeriod.to) {
      setPeriodError('From must be on or before To.')
      return
    }
    if (isDraft) {
      setError('')
      setLoading(true)
      setFailCount(0)
      setPeriod(draftPeriod)
    }
  }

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

  const awaitingPeriod = displayedPeriod !== null && (period.from !== displayedPeriod.from || period.to !== displayedPeriod.to)
  const displayedPeriodLabel = displayedPeriod ? formatReportingPeriod(displayedPeriod) : null
  const canOutputReport = analytics !== null && lastRefreshAt !== null && !awaitingPeriod && !isDraft
  const displayedAt = lastRefreshAt === null ? null : formatTime(lastRefreshAt)

  const downloadAnalytics = async () => {
    if (!analytics || !displayedPeriod || !displayedPeriodLabel || lastRefreshAt === null || !canOutputReport) return
    const date = workbookDateStamp(new Date(lastRefreshAt))
    await downloadWorkbook(`sentinel-analytics-${displayedPeriod.from}-to-${displayedPeriod.to}-${date}`, analyticsWorkbookSheets(analytics, displayedPeriodLabel, lastRefreshAt, Boolean(error)))
  }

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
            <form onSubmit={applyPeriod} noValidate>
              <fieldset aria-describedby="analytics-period-description" className="min-w-0">
                <legend className="mb-2 text-sm font-semibold text-text-primary">Reporting period</legend>
                <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
                  {(['from', 'to'] as const).map(field => (
                    <label key={field} className="w-full min-w-0 text-sm font-medium text-text-primary sm:w-44">
                      {field === 'from' ? 'From' : 'To'}
                      <input type="date" value={draftPeriod[field]} required
                        aria-invalid={Boolean(periodError) || undefined}
                        aria-describedby={periodError ? 'analytics-period-error' : undefined}
                        onChange={event => {
                          const value = event.target.value
                          setDraftPeriod(current => ({ ...current, [field]: value }))
                          setPeriodError('')
                        }}
                        className="soc-form-control mt-1 min-h-11 w-full min-w-0" />
                    </label>
                  ))}
                  <button type="submit" disabled={!isDraft} className="soc-btn-primary">Apply dates</button>
                  <button
                    type="button"
                    disabled={!canOutputReport}
                    onClick={() => window.print()}
                    className="soc-btn-secondary"
                    aria-label="Print analytics report"
                  >
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    Print report
                  </button>
                  <WorkbookExportButton disabled={!canOutputReport} onExport={downloadAnalytics} className="soc-btn-secondary" />
                  {analytics && !error && !awaitingPeriod && (
                    <div className="basis-full sm:ml-auto sm:basis-auto">
                      <LiveFreshnessPill updatedAt={lastRefreshAt} label="Analytics feed" />
                    </div>
                  )}
                </div>
                <p id="analytics-period-description" className="mt-2 text-sm text-text-secondary">
                  Both dates are included, in Philippine time. Applies to attendance and evaluations.
                </p>
                {periodError && <p id="analytics-period-error" role="alert" className="mt-2 text-sm text-danger-text">{periodError}</p>}
              </fieldset>
            </form>
          </section>

          {error && (
            <div className={analytics ? 'rounded-lg border border-warning-border bg-warning-bg p-3 text-warning-text' : 'soc-alert-error'}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div role={analytics ? 'status' : 'alert'} className="min-w-0">
                  {!analytics && <p className="font-semibold">Failed to load analytics data</p>}
                  <p className="text-sm">
                    {error}
                    {analytics && ` Showing the report for ${displayedPeriodLabel}, loaded at ${displayedAt}.`}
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
              Loading {formatReportingPeriod(period)}. The report below covers {displayedPeriodLabel}.
            </p>
          )}
        </div>

        {analytics && displayedPeriodLabel && lastRefreshAt !== null ? (
          <AnalyticsReport data={analytics} period={displayedPeriodLabel} updatedAt={lastRefreshAt} stale={Boolean(error)} />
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

function AnalyticsReport({ data, period, updatedAt, stale }: { data: AnalyticsData; period: string; updatedAt: number; stale: boolean }) {
  const [attendanceTrendMode, setAttendanceTrendMode] = useState<'rate' | 'count'>('rate')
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
  const attendanceOutcomeDetails = attendanceOutcomes.some((entry) => entry.count !== undefined) && (
    <dl className="my-3 grid grid-cols-2 gap-2 text-sm">
      {attendanceOutcomes.map((entry) => (
        <div key={entry.label} className="min-w-0 rounded-md bg-surface-elevated px-3 py-2">
          <dt className="text-text-secondary">{entry.label}</dt>
          <dd className="font-semibold tabular-nums text-text-primary">{formatOptionalCount(entry.count)}</dd>
        </div>
      ))}
    </dl>
  )
  const showAttendanceRate = attendanceTrendMode === 'rate'
  const attendanceTrendData: LineChartData[] = data.attendance_trend.map((point) => {
    const assessed = point.attended_shifts + point.no_shows
    const rate = calculateAttendanceRate(point.attended_shifts, point.no_shows)
    return {
      date: point.date,
      label: toChartDateLabel(point.date),
      value: showAttendanceRate ? rate : assessed > 0 ? point.attended_shifts : null,
      detail: `${showAttendanceRate && assessed > 0 ? `${point.attended_shifts} of ${assessed} assessed · ` : ''}${point.scheduled_shifts} scheduled${point.unresolved_shifts ? ` · ${point.unresolved_shifts} awaiting review` : ''}`,
    }
  })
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
      detail: period,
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
        <dl className="analytics-print-meta">
          <div><dt>Period</dt><dd>{period} (PHT)</dd></div>
          <div><dt>Data loaded</dt><dd>{new Date(updatedAt).toLocaleString('en-PH', { timeZone: MANILA_TIME_ZONE, dateStyle: 'medium', timeStyle: 'short' })} PHT</dd></div>
        </dl>
        {stale && <p className="analytics-print-note">Latest refresh failed. This report uses the last loaded data.</p>}
      </div>

      <section aria-labelledby="analytics-operations" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="analytics-operations" className="soc-section-title">Operational snapshot</h2>
            <p className="text-sm text-text-secondary">Current resources and mission activity.</p>
          </div>
          <StatusBadge
            label={missionCompletion === null ? 'Overall mission completion unavailable' : `Overall mission completion ${missionCompletion.toFixed(1)}%`}
            tone={missionTone}
          />
        </div>
        <OperationalSummaryBand items={operationalSummary} />
        <div className="analytics-report-grid grid gap-3 xl:grid-cols-2">
          <DashboardCard title="Resource Availability">
            <AvailabilityComparison rows={resourceAvailabilityRows} />
          </DashboardCard>
          <DashboardCard title="Resource Utilization">
            <div className="analytics-resource-rows space-y-4">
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
          <h2 id="analytics-attendance" className="soc-section-title">Guard attendance</h2>
          <p className="text-sm text-text-secondary">{period}</p>
        </div>
        <div className="analytics-report-grid grid gap-3 xl:grid-cols-2">
          <DashboardCard title="Guard Attendance Breakdown">
            <p className="text-sm text-text-secondary">
              {assessedAttendanceCount > 0
                ? `${attendance.attendance_rate.toFixed(1)}% attendance rate across ${assessedAttendanceCount} assessed shifts`
                : 'No assessed shifts for this period.'}
            </p>
            <div className="print:hidden">
              <SimpleBarChart
                title="Guard Attendance Breakdown"
                data={attendanceBreakdownData}
                height={220}
                barColor="var(--color-success-text)"
                dataDetails={attendanceOutcomeDetails}
              />
            </div>
            <dl className="analytics-print-counts hidden print:grid">
              {[...attendanceBreakdownData.map(({ label, value }) => ({ label, count: value })), ...attendanceOutcomes].map(({ label, count }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{formatOptionalCount(count)}</dd>
                </div>
              ))}
            </dl>
          </DashboardCard>
          <DashboardCard title="Guard Attendance Trend" className="self-start">
            {attendanceTrendData.length > 0 ? (
              <>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-text-secondary">
                    {showAttendanceRate ? 'Daily share of assessed shifts attended' : 'Attended shifts per day'}
                  </p>
                  <div role="group" aria-label="Attendance trend measure" className="analytics-print-control inline-flex gap-1 rounded-md border border-border bg-surface p-1">
                    <button type="button" className={`min-h-11 rounded px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-focus ${showAttendanceRate ? 'bg-surface-hover text-text-primary' : 'text-text-secondary hover:bg-surface-hover'}`} aria-pressed={showAttendanceRate} onClick={() => setAttendanceTrendMode('rate')}>Rate</button>
                    <button type="button" className={`min-h-11 rounded px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-focus ${!showAttendanceRate ? 'bg-surface-hover text-text-primary' : 'text-text-secondary hover:bg-surface-hover'}`} aria-pressed={!showAttendanceRate} onClick={() => setAttendanceTrendMode('count')}>Shift count</button>
                  </div>
                </div>
                <p className="text-xs text-text-secondary">Shaded dates have no assessed shifts. Dashed lines connect the recorded points on either side.</p>
                <SimpleLineChart
                  title="Guard Attendance Trend"
                  data={attendanceTrendData}
                  height={236}
                  maxValue={showAttendanceRate ? 100 : undefined}
                  suffix={showAttendanceRate ? '%' : ' attended'}
                  percentageAxis={showAttendanceRate}
                  showValueAxis
                  breakOnMissingDays
                />
              </>
            ) : <p className="py-4 text-sm text-text-secondary">No attendance records for this period.</p>}
          </DashboardCard>
        </div>
      </section>

      <section aria-labelledby="analytics-evaluations" className="space-y-3">
        <div>
          <h2 id="analytics-evaluations" className="soc-section-title">Guard evaluations</h2>
          <p className="text-sm text-text-secondary">{period}</p>
        </div>
        {evaluations && <OperationalSummaryBand items={evaluationSummary} />}
        <div className="analytics-report-grid grid gap-3 xl:grid-cols-2">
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
