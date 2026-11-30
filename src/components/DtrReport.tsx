import { useEffect, useMemo, useState, type FC, type FormEvent } from 'react'
import { ChevronLeft, ChevronRight, FileText, Printer, RefreshCw } from 'lucide-react'
import DisclosureArrow from './shared/DisclosureArrow'
import OperationalShell from './layout/OperationalShell'
import WorkbookExportButton from './shared/WorkbookExportButton'
import { downloadWorkbook, excelManilaDate, EXCEL_DATE_TIME, EXCEL_DECIMAL, workbookDateStamp } from '../utils/spreadsheetWorkbook'
import LoadingSkeleton from './shared/LoadingSkeleton'
import type { User } from '../context/AuthContext'
import { API_BASE_URL } from '../config'
import { getSidebarNav } from '../config/navigation'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'
import { shiftStatusLabel } from '../utils/shiftRelief'
import { MANILA_TIME_ZONE, toManilaDateInputValue } from '../utils/scheduleDateTime'
import ReportUpdateStatus from './shared/ReportUpdateStatus'
import EmptyState from './shared/EmptyState'
import CompactRecord from './shared/CompactRecord'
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
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short', timeZone: MANILA_TIME_ZONE })
}

function formatHours(value?: number | null): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(2)} h` : '-'
}

function formatDate(value: string): string {
  const parsed = new Date(`${value}T00:00:00+08:00`)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString([], { dateStyle: 'medium', timeZone: MANILA_TIME_ZONE })
}

export function getDtrReportingPeriod(filters: Pick<DtrFilters, 'from' | 'to'>, items: DtrRecord[]): string {
  if (filters.from && filters.to) return `${formatDate(filters.from)} to ${formatDate(filters.to)}`
  if (filters.from) return `${formatDate(filters.from)} to present`
  if (filters.to) return `Through ${formatDate(filters.to)}`

  const dates = items
    .map((item) => toManilaDateInputValue(item.scheduledStart))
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

function downloadAttendanceWorkbook(report: DtrResponse, context: string) {
  const timestampColumns = ['Scheduled start', 'Scheduled end', 'Recorded check-in', 'Recorded check-out', 'Verified check-in', 'Verified check-out']
  return downloadWorkbook(`sentinel-dtr-${workbookDateStamp()}-page-${report.page}`, [{
    name: 'Attendance records',
    title: 'SENTINEL | Daily Time Record',
    context,
    frozenColumns: 2,
    columns: ['Guard', 'Site', 'Status', ...timestampColumns.map((header) => ({ header, format: EXCEL_DATE_TIME })),
      'Late minutes', { header: 'Recorded hours', format: EXCEL_DECIMAL }, { header: 'Verified hours', format: EXCEL_DECIMAL }, 'Guard ID'],
    rows: report.items.map((item) => [
      item.guardName, item.clientSite, shiftStatusLabel(item.status),
      ...[item.scheduledStart, item.scheduledEnd, item.actualCheckIn, item.actualCheckOut, item.verifiedCheckIn, item.verifiedCheckOut].map((date) => excelManilaDate(date, true)),
      item.lateMinutes, item.totalHours, item.verifiedHours, item.guardId,
    ]),
  }])
}

const DtrReport: FC<Props> = ({ user, onLogout, onViewChange, activeView }) => {
  const [filters, setFilters] = useState<DtrFilters>(EMPTY_FILTERS)
  const [appliedFilters, setAppliedFilters] = useState<DtrFilters>(EMPTY_FILTERS)
  const [page, setPage] = useState(1)
  const [report, setReport] = useState<DtrResponse>({ total: 0, page: 1, pageSize: PAGE_SIZE, items: [] })
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState<{ query: string; updatedAt: number } | null>(null)
  const [filtersExpanded, setFiltersExpanded] = useState(false)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const [exportNotice, setExportNotice] = useState('')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [guards, setGuards] = useState<GuardSearchOption[]>([])

  const query = buildDtrUrl(appliedFilters, page)
  const currentReport = loaded?.query === query ? loaded : null

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')

    void fetchJsonOrThrow<DtrResponse>(
      query,
      { headers: getAuthHeaders(), signal: controller.signal },
      'Failed to load DTR report',
    ).then((result) => {
      if (controller.signal.aborted) return
      if (!Array.isArray(result?.items) || !result.items.every((item) => typeof item?.shiftId === 'string' && typeof item?.guardId === 'string' && typeof item?.status === 'string') || !Number.isFinite(result.total) || !Number.isFinite(result.page) || !(result.pageSize > 0)) {
        throw new Error('Invalid attendance report response')
      }
      setReport(result)
      setLoaded({ query, updatedAt: Date.now() })
    }).catch((err: unknown) => {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
      setError('Unable to load attendance records. Check your connection and try again.')
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })

    return () => controller.abort()
  }, [query, revision])

  useEffect(() => {
    const controller = new AbortController()
    void fetchJsonOrThrow<any>(
      `${API_BASE_URL}/api/users?page_size=200`,
      { headers: getAuthHeaders(), signal: controller.signal },
      'Failed to load guards',
    ).then((data) => {
      if (controller.signal.aborted) return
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
  const guardCodeById = useMemo(() => new Map(guards.map(({ id, guardCode }) => [id, guardCode])), [guards])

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
  const hasFilters = Object.values(appliedFilters).some(Boolean)
  const ready = Boolean(currentReport) && !loading && !error
  const periodLabel = appliedFilters.from || appliedFilters.to ? 'Reporting period' : 'Dates on this page'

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
      <div className="flex-1 space-y-4">
        <section className="soc-surface p-3 md:p-4 print:hidden" aria-label="Attendance record filters">
          <div className="md:hidden"><button type="button" className="soc-btn-utility" aria-expanded={filtersExpanded} aria-controls="dtr-filters" onClick={() => setFiltersExpanded((open) => !open)}>
            <DisclosureArrow expanded={filtersExpanded} /> Filters{hasFilters ? ' in use' : ''}
          </button></div>
          <form id="dtr-filters" onSubmit={submitFilters} aria-label="Filter records" className={`${filtersExpanded ? 'block' : 'hidden'} space-y-3 md:block`}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <GuardSearchSelect
              id="dtr-guard"
              label="Guard"
              guards={guards}
              value={filters.guardId}
              onChange={(guardId) => setFilters({ ...filters, guardId })}
            />
            <label className="min-w-0">
              <span className="soc-form-label">From</span>
              <input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} className="soc-form-control w-full min-w-0" />
            </label>
            <label className="min-w-0">
              <span className="soc-form-label">To</span>
              <input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} className="soc-form-control w-full min-w-0" />
            </label>
            <label className="min-w-0">
              <span className="soc-form-label">Site</span>
              <input value={filters.site} onChange={(event) => setFilters({ ...filters, site: event.target.value })} className="soc-form-control w-full" placeholder="Search site" />
            </label>
            <label className="min-w-0">
              <span className="soc-form-label">Status</span>
              <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} className="soc-form-control w-full">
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
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" className="soc-btn-primary">
                Apply filters
              </button>
              <button type="button" onClick={clearFilters} className="soc-btn-utility">Clear filters</button>
            </div>
          </form>
        </section>

          <section className="soc-surface p-4 md:p-5" aria-labelledby="dtr-records-title">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="dtr-records-title" className="soc-section-title">Attendance records</h2>
                {currentReport && <div className="mt-1 text-sm text-text-secondary">
                  <p>{periodLabel}: {reportingPeriod}</p>
                  <p role="status">Records {rangeLabel} (Philippine time)</p>
                </div>}
                <ReportUpdateStatus updatedAt={currentReport?.updatedAt ?? null} loading={loading} error={error} />
              </div>
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <button type="button" disabled={!ready || report.items.length === 0} onClick={() => window.print()} className="soc-btn-secondary" title="Print official timesheet">
                  <Printer className="h-4 w-4" aria-hidden="true" /> Print Official Timesheet
                </button>
                <WorkbookExportButton disabled={!ready || report.items.length === 0} className="soc-btn-utility" title="Export current page as an Excel workbook" onExport={async () => {
                  await downloadAttendanceWorkbook(report, `${periodLabel}: ${reportingPeriod} | Page ${report.page} of ${totalPages} | ${report.total} matching records | Philippine time`)
                  setExportNotice('Current report page exported to Excel.')
                }} />
                {!error && <button type="button" disabled={loading} onClick={() => setRevision((value) => value + 1)} className="soc-btn-utility">
                  <RefreshCw className="h-4 w-4" aria-hidden="true" /> Update attendance records
                </button>}
              </div>
            </div>

            {ready && exportNotice && <p role="status" className="soc-alert-success mb-3 print:hidden">{exportNotice}</p>}
            {error && <div className="soc-alert-error mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
              <p role="alert">{error}</p>
              <button type="button" onClick={() => setRevision((value) => value + 1)} className="soc-btn-secondary">Retry attendance records</button>
            </div>}
            {!currentReport ? (loading || !error) && <LoadingSkeleton variant="table" /> : report.items.length === 0 ? (
              <EmptyState
                icon={FileText}
                title={hasFilters ? 'No attendance records match these filters' : 'No attendance records yet'}
                subtitle={hasFilters ? 'Adjust the date range, site, guard, or status.' : 'Shifts and their attendance records will appear here.'}
              />
            ) : (
              <div className="dtr-print-report">
                <div className="hidden dtr-print-heading">
                  <p className="soc-label">DAVAO SECURITY &amp; INVESTIGATION AGENCY (DSIA)</p>
                  <h2 className="soc-page-title">DAILY TIME RECORD &amp; ATTENDANCE VERIFICATION ROSTER</h2>
                  <p className="mt-1 text-sm">{periodLabel}: {reportingPeriod}</p>
                  <p className="mt-1 text-sm">Records shown: {rangeLabel} (Philippine time)</p>
                </div>
                <ul className="space-y-3 xl:hidden print:hidden" aria-label="Daily time records">
                  {report.items.map((item) => (
                    <CompactRecord
                      key={item.shiftId}
                      title={guardCodeById.get(item.guardId) ? `${item.guardName} · ${guardCodeById.get(item.guardId)}` : item.guardName}
                      status={<span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusClass(item.status)}`}>{shiftStatusLabel(item.status)}</span>}
                      fields={[
                        { label: 'Site', value: item.clientSite },
                        { label: 'Scheduled', value: `${formatDateTime(item.scheduledStart)} to ${formatDateTime(item.scheduledEnd)}` },
                      ]}
                    >
                      <details className="rounded border border-border-subtle">
                        <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-medium text-text-primary">Attendance details</summary>
                        <dl className="grid gap-2 border-t border-border-subtle p-3 text-sm text-text-secondary">
                          <div><dt className="font-medium text-text-primary">Internal guard reference</dt><dd className="break-all">{item.guardId}</dd></div>
                          <div><dt className="font-medium text-text-primary">Recorded check-in</dt><dd>{formatDateTime(item.actualCheckIn)}</dd></div>
                          <div><dt className="font-medium text-text-primary">Recorded checkout</dt><dd>{formatDateTime(item.actualCheckOut)}</dd></div>
                          {item.verifiedCheckIn && <div><dt className="font-medium text-text-primary">Verified check-in</dt><dd>{formatDateTime(item.verifiedCheckIn)}</dd></div>}
                          {item.verifiedCheckOut && <div><dt className="font-medium text-text-primary">Verified checkout</dt><dd>{formatDateTime(item.verifiedCheckOut)}</dd></div>}
                          <div><dt className="font-medium text-text-primary">Recorded hours</dt><dd>{formatHours(item.totalHours)}</dd></div>
                          {item.verifiedHours != null && <div><dt className="font-medium text-text-primary">Verified hours</dt><dd>{formatHours(item.verifiedHours)}</dd></div>}
                          {typeof item.lateMinutes === 'number' && <div><dt className="font-medium text-text-primary">Late</dt><dd>{item.lateMinutes} min</dd></div>}
                        </dl>
                      </details>
                    </CompactRecord>
                  ))}
                </ul>
                <div className="dtr-print-table-wrap hidden overflow-x-auto xl:block print:block">
                  <table aria-label="Daily time records" className="dtr-print-table w-full border-collapse text-left text-sm [&_td]:px-2.5 [&_th]:px-2.5">
                    <thead className="sticky top-0 z-10 h-11 border-b border-border-subtle bg-surface-elevated/60 text-xs font-semibold uppercase tracking-wider text-text-tertiary backdrop-blur-xs">
                      <tr>
                        <th scope="col" className="px-4 py-3.5">Guard</th><th scope="col" className="px-4 py-3.5">Site</th><th scope="col" className="px-4 py-3.5">Scheduled</th><th scope="col" className="px-4 py-3.5">Check in</th><th scope="col" className="px-4 py-3.5">Check out</th><th scope="col" className="px-4 py-3.5">Late</th><th scope="col" className="px-4 py-3.5">Hours</th><th scope="col" className="px-4 py-3.5">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.items.map((item) => (
                        <tr key={item.shiftId} className="border-b border-border-subtle/80 text-text-primary transition-colors hover:bg-surface-hover/50 last:border-0">
                          <td className="py-3.5 align-middle text-sm wrap-anywhere text-text-primary"><div className="font-semibold">{item.guardName}</div>{guardCodeById.get(item.guardId) && <div className="text-xs text-text-secondary">{guardCodeById.get(item.guardId)}</div>}<div className="dtr-print-guard-id hidden">{item.guardId}</div></td>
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

            {ready && totalPages > 1 && <nav aria-label="Attendance record pages" className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle pt-3 print:hidden">
              <button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1 || loading} className="soc-btn inline-flex min-h-10 items-center gap-1 px-3 disabled:opacity-50"><ChevronLeft className="h-4 w-4" aria-hidden="true" /> Previous</button>
              <span className="px-2 text-sm text-text-secondary">Page {page} of {totalPages}</span>
              <button type="button" onClick={() => setPage((value) => Math.min(totalPages, value + 1))} disabled={page >= totalPages || loading} className="soc-btn inline-flex min-h-10 items-center gap-1 px-3 disabled:opacity-50">Next <ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
            </nav>}
          </section>
      </div>
    </OperationalShell>
  )
}

export default DtrReport
