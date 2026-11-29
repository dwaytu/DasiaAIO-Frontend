import { useEffect, useMemo, useState, type FC, type FormEvent } from 'react'
import { ChevronLeft, ChevronRight, Download, FileText, Filter, Printer, RefreshCw } from 'lucide-react'
import OperationalShell from './layout/OperationalShell'
import LoadingSkeleton from './shared/LoadingSkeleton'
import type { User } from '../context/AuthContext'
import { API_BASE_URL } from '../config'
import { getSidebarNav } from '../config/navigation'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'
import { shiftStatusLabel } from '../utils/shiftRelief'
import OperationalPageHeader from './shared/OperationalPageHeader'
import OperationalSummaryBand from './shared/OperationalSummaryBand'
import EmptyState from './shared/EmptyState'
import GuardSearchSelect, { type GuardSearchOption } from './shared/GuardSearchSelect'

interface Props {
  user: User
  onLogout: () => void
  onViewChange?: (view: string) => void
  activeView?: string
}

interface DtrRecord {
  shiftId: string
  attendanceId?: string | null
  guardId: string
  guardName: string
  clientSite: string
  scheduledStart: string
  scheduledEnd: string
  actualCheckIn?: string | null
  actualCheckOut?: string | null
  verifiedCheckIn?: string | null
  verifiedCheckOut?: string | null
  verifiedHours?: number | null
  lateMinutes?: number | null
  totalHours?: number | null
  status: 'scheduled' | 'checked_in' | 'completed' | 'absent' | 'no_show' | string
}

interface DtrResponse {
  total: number
  page: number
  pageSize: number
  items: DtrRecord[]
}

interface DtrFilters {
  guardId: string
  from: string
  to: string
  site: string
  status: string
}

const EMPTY_FILTERS: DtrFilters = { guardId: '', from: '', to: '', site: '', status: '' }
const PAGE_SIZE = 50

function buildDtrUrl(filters: DtrFilters, page: number): string {
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) })
  if (filters.guardId.trim()) params.set('guardId', filters.guardId.trim())
  if (filters.from) params.set('from', filters.from)
  if (filters.to) params.set('to', filters.to)
  if (filters.site.trim()) params.set('site', filters.site.trim())
  if (filters.status) params.set('status', filters.status)
  return `${API_BASE_URL}/api/attendance/dtr?${params.toString()}`
}

function formatDateTime(value?: string | null): string {
  if (!value) return '-'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })
}

function formatHours(value?: number | null): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(2)} h` : '-'
}

function formatDate(value: string): string {
  const parsed = new Date(`${value}T00:00:00`)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString([], { dateStyle: 'medium' })
}

export function getDtrReportingPeriod(filters: Pick<DtrFilters, 'from' | 'to'>, items: DtrRecord[]): string {
  if (filters.from && filters.to) return `${formatDate(filters.from)} to ${formatDate(filters.to)}`
  if (filters.from) return `${formatDate(filters.from)} to present`
  if (filters.to) return `Through ${formatDate(filters.to)}`

  const dates = items
    .map((item) => item.scheduledStart.slice(0, 10))
    .filter(Boolean)
    .sort()
  if (dates.length === 0) return 'All recorded dates'
  const first = dates[0]
  const last = dates[dates.length - 1]
  return first === last ? formatDate(first) : `${formatDate(first)} to ${formatDate(last)}`
}

function statusClass(status: string): string {
  switch (status) {
    case 'completed': return 'border-success-border bg-success-bg text-success-text'
    case 'authorized_early_release':
    case 'in_progress':
    case 'checked_in': return 'border-info-border bg-info-bg text-info-text'
    case 'no_show': return 'border-danger-border bg-danger-bg text-danger-text'
    case 'partial_shift_worked':
    case 'early_checkout_review':
    case 'emergency_departure':
    case 'attendance_unverified':
    case 'missed_check_in':
    case 'absent': return 'border-warning-border bg-warning-bg text-warning-text'
    default: return 'border-border-subtle bg-surface-elevated text-text-secondary'
  }
}

function csvCell(value: unknown): string {
  const normalized = value == null ? '' : String(value)
  return `"${normalized.replace(/"/g, '""')}"`
}

function downloadCsv(items: DtrRecord[]): void {
  const header = ['Guard', 'Guard ID', 'Site', 'Scheduled Start', 'Scheduled End', 'Recorded Check In', 'Recorded Check Out', 'Verified Check In', 'Verified Check Out', 'Late Minutes', 'Recorded Hours', 'Verified Hours', 'Status']
  const rows = items.map((item) => [
    item.guardName,
    item.guardId,
    item.clientSite,
    formatDateTime(item.scheduledStart),
    formatDateTime(item.scheduledEnd),
    formatDateTime(item.actualCheckIn),
    formatDateTime(item.actualCheckOut),
    formatDateTime(item.verifiedCheckIn),
    formatDateTime(item.verifiedCheckOut),
    item.lateMinutes ?? '',
    item.totalHours ?? '',
    item.verifiedHours ?? '',
    shiftStatusLabel(item.status),
  ])
  const content = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `sentinel-dtr-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

const DtrReport: FC<Props> = ({ user, onLogout, onViewChange, activeView }) => {
  const [filters, setFilters] = useState<DtrFilters>(EMPTY_FILTERS)
  const [appliedFilters, setAppliedFilters] = useState<DtrFilters>(EMPTY_FILTERS)
  const [page, setPage] = useState(1)
  const [report, setReport] = useState<DtrResponse>({ total: 0, page: 1, pageSize: PAGE_SIZE, items: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [exportNotice, setExportNotice] = useState('')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [guards, setGuards] = useState<GuardSearchOption[]>([])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')

    void fetchJsonOrThrow<DtrResponse>(
      buildDtrUrl(appliedFilters, page),
      { headers: getAuthHeaders(), signal: controller.signal },
      'Failed to load DTR report',
    ).then(setReport).catch((err: unknown) => {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError('Unable to load attendance records. Check your connection and try again.')
      setReport((previous) => ({ ...previous, items: [], total: 0 }))
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })

    return () => controller.abort()
  }, [appliedFilters, page])

  useEffect(() => {
    const controller = new AbortController()
    void fetchJsonOrThrow<any>(
      `${API_BASE_URL}/api/users?page_size=200`,
      { headers: getAuthHeaders(), signal: controller.signal },
      'Failed to load guards',
    ).then((data) => {
      const users = Array.isArray(data) ? data : (data?.users ?? [])
      setGuards(users
        .filter((entry: any) => String(entry.role ?? '').toLowerCase() === 'guard')
        .map((entry: any) => ({
          id: String(entry.id),
          fullName: entry.full_name ?? entry.fullName,
          username: entry.username,
          guardCode: entry.guard_code ?? entry.guardCode,
        })))
    }).catch(() => {
      if (!controller.signal.aborted) setGuards([])
    })
    return () => controller.abort()
  }, [])

  const totalPages = Math.max(1, Math.ceil(report.total / report.pageSize))
  const rangeLabel = useMemo(() => {
    if (report.total === 0) return 'No records'
    const start = (report.page - 1) * report.pageSize + 1
    const end = Math.min(report.page * report.pageSize, report.total)
    return `${start}-${end} of ${report.total}`
  }, [report.page, report.pageSize, report.total])
  const reportingPeriod = useMemo(
    () => getDtrReportingPeriod(appliedFilters, report.items),
    [appliedFilters, report.items],
  )

  const submitFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setPage(1)
    setAppliedFilters(filters)
  }

  const clearFilters = () => {
    setFilters(EMPTY_FILTERS)
    setAppliedFilters(EMPTY_FILTERS)
    setPage(1)
  }

  const homeView = user.role === 'guard' ? 'overview' : 'dashboard'
  const navItems = getSidebarNav(user.role, { homeView })

  return (
    <OperationalShell
      user={user}
      title="Attendance & Time Records"
      navItems={navItems}
      activeView={activeView || 'dtr'}
      onNavigate={(view) => onViewChange?.(view)}
      onLogout={onLogout}
      mobileMenuOpen={mobileMenuOpen}
      onMenuOpen={() => setMobileMenuOpen(true)}
      onMenuClose={() => setMobileMenuOpen(false)}
      onLogoClick={() => onViewChange?.(homeView)}
    >
      <div className="flex-1 overflow-y-auto p-4 md:p-8">
        <section className="soc-surface print:hidden mb-4 p-4 md:p-5">
          <OperationalPageHeader
            eyebrow="Attendance records"
            title="Attendance & Time Records (DTR)"
            description="Review guard attendance, check-in/check-out records, and working hours for the selected reporting period."
            icon={FileText}
            status={<span className="soc-status-neutral">{rangeLabel}</span>}
            actions={(
              <button type="button" onClick={() => { downloadCsv(report.items); setExportNotice('Current report page exported as CSV.') }} disabled={report.items.length === 0} className="soc-btn inline-flex min-h-10 items-center gap-2 px-3 disabled:opacity-50" title="Export current page as CSV">
                <Download className="h-4 w-4" aria-hidden="true" /> Export CSV
              </button>
            )}
          />

          <div className="mt-4">
            <OperationalSummaryBand
              items={[
                { label: 'Matching records', value: report.total, detail: 'Across all result pages', tone: 'info', icon: FileText },
                { label: 'Showing now', value: report.items.length, detail: `Records ${rangeLabel}`, tone: 'neutral', icon: Filter },
              ]}
            />
          </div>

          <form onSubmit={submitFilters} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-6">
            <p className="md:col-span-2 xl:col-span-6 text-xs font-bold uppercase tracking-[0.14em] text-text-tertiary">Filter records</p>
            <p className="md:col-span-2 xl:col-span-6 text-xs text-text-secondary">Leave a filter blank to include all records. Apply filters to update the displayed period.</p>
            <GuardSearchSelect
              id="dtr-guard"
              label="Guard"
              guards={guards}
              value={filters.guardId}
              onChange={(guardId) => setFilters({ ...filters, guardId })}
            />
            <label className="space-y-1 text-xs font-semibold text-text-secondary">
              From
              <input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} className="soc-input w-full" />
            </label>
            <label className="space-y-1 text-xs font-semibold text-text-secondary">
              To
              <input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} className="soc-input w-full" />
            </label>
            <label className="space-y-1 text-xs font-semibold text-text-secondary">
              Site
              <input value={filters.site} onChange={(event) => setFilters({ ...filters, site: event.target.value })} className="soc-input w-full" placeholder="Search site" />
            </label>
            <label className="space-y-1 text-xs font-semibold text-text-secondary">
              Status
              <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} className="soc-input w-full">
                <option value="">All statuses</option>
                <option value="scheduled">Scheduled</option>
                <option value="awaiting_check_in">Awaiting check-in</option>
                <option value="missed_check_in">Missed check-in</option>
                <option value="attendance_unverified">Attendance unverified</option>
                <option value="early_checkout_review">Early checkout needs review</option>
                <option value="checked_in">Checked in</option>
                <option value="completed">Completed</option>
                <option value="partial_shift_worked">Partial shift worked</option>
                <option value="authorized_early_release">Authorized early release</option>
                <option value="emergency_departure">Emergency departure awaiting review</option>
                <option value="absent">Absent</option>
                <option value="no_show">No-show</option>
              </select>
            </label>
            <div className="flex items-end gap-2">
              <button type="submit" className="soc-btn-primary inline-flex min-h-10 flex-1 items-center justify-center gap-2 px-3">
                <Filter className="h-4 w-4" aria-hidden="true" /> Apply
              </button>
              <button type="button" onClick={clearFilters} className="soc-btn min-h-10 px-3">Clear</button>
            </div>
          </form>
        </section>

        {loading ? <LoadingSkeleton variant="table" /> : (
          <section className="soc-surface p-4 md:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-text-primary">DTR Entries</h3>
                <p className="text-sm text-text-secondary">Reporting period: {reportingPeriod}</p>
                <p className="mt-1 text-xs text-text-secondary">Records {rangeLabel} (Philippine time)</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <button type="button" disabled={report.items.length === 0 || Boolean(error)} onClick={() => window.print()} className="soc-btn-primary" title="Print official timesheet">
                  <Printer className="h-4 w-4" aria-hidden="true" /> Print Official Timesheet
                </button>
                <button type="button" onClick={() => setAppliedFilters({ ...appliedFilters })} className="soc-btn inline-flex min-h-10 items-center gap-2 px-3" title="Refresh DTR report">
                  <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh
                </button>
              </div>
            </div>

            {error && <p role="alert" className="mb-3 rounded border border-danger-border bg-danger-bg px-3 py-2 text-sm text-danger-text">{error}</p>}
            {exportNotice && <p role="status" className="mb-3 rounded border border-success-border bg-success-bg px-3 py-2 text-sm text-success-text">{exportNotice}</p>}
            {report.items.length === 0 && !error ? (
              <EmptyState icon={FileText} title="No attendance records found" subtitle="No shifts match the selected date period, site, or guard. Adjust your filters or select a different month." />
            ) : (
              <div className="dtr-print-report">
                <div className="hidden dtr-print-heading">
                  <p className="soc-label">DAVAO SECURITY &amp; INVESTIGATION AGENCY (DSIA)</p>
                  <h2 className="soc-page-title">DAILY TIME RECORD &amp; ATTENDANCE VERIFICATION ROSTER</h2>
                  <p className="mt-1 text-sm">Reporting period: {reportingPeriod}</p>
                  <p className="mt-1 text-sm">Records shown: {rangeLabel} (Philippine time)</p>
                </div>
                <ul className="space-y-3 lg:hidden print:hidden" aria-label="Daily time records">
                  {report.items.map((item) => (
                    <li key={item.shiftId} className="rounded border border-border-subtle px-3 py-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 break-words">
                          <p className="font-semibold text-text-primary">{item.guardName}</p>
                          <p className="text-sm text-text-secondary">{item.clientSite}</p>
                        </div>
                        <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusClass(item.status)}`}>{shiftStatusLabel(item.status)}</span>
                      </div>
                      <p className="mt-2 text-sm text-text-secondary">{formatDateTime(item.scheduledStart)} to {formatDateTime(item.scheduledEnd)}</p>
                      <details className="mt-2 rounded border border-border-subtle">
                        <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-medium text-text-primary">Attendance details</summary>
                        <dl className="grid gap-2 border-t border-border-subtle p-3 text-sm text-text-secondary">
                          <div><dt className="font-medium text-text-primary">Guard ID</dt><dd className="break-all">{item.guardId}</dd></div>
                          <div><dt className="font-medium text-text-primary">Recorded check-in</dt><dd>{formatDateTime(item.actualCheckIn)}</dd></div>
                          <div><dt className="font-medium text-text-primary">Recorded checkout</dt><dd>{formatDateTime(item.actualCheckOut)}</dd></div>
                          {item.verifiedCheckIn && <div><dt className="font-medium text-text-primary">Verified check-in</dt><dd>{formatDateTime(item.verifiedCheckIn)}</dd></div>}
                          {item.verifiedCheckOut && <div><dt className="font-medium text-text-primary">Verified checkout</dt><dd>{formatDateTime(item.verifiedCheckOut)}</dd></div>}
                          <div><dt className="font-medium text-text-primary">Recorded hours</dt><dd>{formatHours(item.totalHours)}</dd></div>
                          {item.verifiedHours != null && <div><dt className="font-medium text-text-primary">Verified hours</dt><dd>{formatHours(item.verifiedHours)}</dd></div>}
                          {typeof item.lateMinutes === 'number' && <div><dt className="font-medium text-text-primary">Late</dt><dd>{item.lateMinutes} min</dd></div>}
                        </dl>
                      </details>
                    </li>
                  ))}
                </ul>
                <div className="dtr-print-table-wrap hidden overflow-x-auto lg:block print:block">
                  <table className="dtr-print-table w-full border-collapse text-left text-sm [&_td]:px-2.5 [&_th]:px-2.5">
                    <thead className="sticky top-0 z-10 h-11 border-b border-border-subtle bg-surface-elevated/60 text-xs font-semibold uppercase tracking-wider text-text-tertiary backdrop-blur-xs">
                      <tr>
                        <th scope="col" className="px-4 py-3.5">Guard</th><th scope="col" className="px-4 py-3.5">Site</th><th scope="col" className="px-4 py-3.5">Scheduled</th><th scope="col" className="px-4 py-3.5">Check in</th><th scope="col" className="px-4 py-3.5">Check out</th><th scope="col" className="px-4 py-3.5">Late</th><th scope="col" className="px-4 py-3.5">Hours</th><th scope="col" className="px-4 py-3.5">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.items.map((item) => (
                        <tr key={item.shiftId} className="border-b border-border-subtle/80 text-text-primary transition-colors hover:bg-surface-hover/50 last:border-0">
                          <td className="py-3.5 align-middle text-sm wrap-anywhere text-text-primary"><div className="font-semibold">{item.guardName}</div><div className="dtr-print-guard-id text-xs text-text-tertiary">{item.guardId}</div></td>
                          <td className="py-3.5 align-middle text-sm wrap-anywhere text-text-primary">{item.clientSite}</td>
                          <td className="py-3.5 align-middle text-sm tabular-nums text-text-primary"><div>{formatDateTime(item.scheduledStart)}</div><div className="text-xs text-text-tertiary">to {formatDateTime(item.scheduledEnd)}</div></td>
                          <td className="py-3.5 align-middle text-sm tabular-nums text-text-primary"><div>{formatDateTime(item.actualCheckIn)}</div>
                            {item.verifiedCheckIn && <div className="text-xs text-text-secondary">Verified {formatDateTime(item.verifiedCheckIn)}</div>}
                          </td>
                          <td className="py-3.5 align-middle text-sm tabular-nums text-text-primary"><div>{formatDateTime(item.actualCheckOut)}</div>
                            {item.verifiedCheckOut && <div className="text-xs text-text-secondary">Verified {formatDateTime(item.verifiedCheckOut)}</div>}
                          </td>
                          <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{typeof item.lateMinutes === 'number' ? `${item.lateMinutes} min` : '-'}</td>
                          <td className="px-4 py-3.5 align-middle text-sm text-text-primary"><div>{formatHours(item.totalHours)}</div>
                            {item.verifiedHours != null && <div className="text-xs text-text-secondary">Verified {formatHours(item.verifiedHours)}</div>}
                          </td>
                          <td className="px-4 py-3.5 align-middle text-sm text-text-primary"><span className={`dtr-print-status inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusClass(item.status)}`}>{shiftStatusLabel(item.status)}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="dtr-print-signatures mt-12 hidden grid-cols-3 gap-10 text-center text-sm">
                  <div className="border-t border-black pt-2">Prepared by<br /><span className="text-xs">Signature / Date</span></div>
                  <div className="border-t border-black pt-2">Reviewed by<br /><span className="text-xs">Signature / Date</span></div>
                  <div className="border-t border-black pt-2">Received by<br /><span className="text-xs">Signature / Date</span></div>
                </div>
              </div>
            )}

            {totalPages > 1 && <div className="mt-4 flex flex-wrap items-center justify-end gap-2 print:hidden">
              <button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1 || loading} className="soc-btn inline-flex min-h-10 items-center gap-1 px-3 disabled:opacity-50"><ChevronLeft className="h-4 w-4" aria-hidden="true" /> Previous</button>
              <span className="px-2 text-sm text-text-secondary">Page {page} of {totalPages}</span>
              <button type="button" onClick={() => setPage((value) => Math.min(totalPages, value + 1))} disabled={page >= totalPages || loading} className="soc-btn inline-flex min-h-10 items-center gap-1 px-3 disabled:opacity-50">Next <ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
            </div>}
          </section>
        )}
      </div>
    </OperationalShell>
  )
}

export default DtrReport
