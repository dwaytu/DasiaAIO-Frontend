import { useState, type ReactNode } from 'react'
import { Bell, Printer, RefreshCw } from 'lucide-react'
import WorkbookExportButton from './WorkbookExportButton'
import ReportUpdateStatus from './ReportUpdateStatus'
import DisclosureArrow from './DisclosureArrow'

interface DocumentReportFilters {
  status: string
  windowDays: string
}

interface Props {
  title: string
  summary: Array<{ label: string; value: number | null }>
  total: number
  page: number
  totalPages: number
  statusOptions: string[][]
  filters: DocumentReportFilters
  notice: string
  error: string
  alertError: string
  updatedAt: number | null
  loading: boolean
  syncing: boolean
  canExport: boolean
  onFilterChange: (filters: DocumentReportFilters) => void
  onApply: () => void
  onClear: () => void
  onExport: () => Promise<void>
  onSyncAlerts: () => void
  onRefresh: () => void
  onPageChange: (page: number) => void
  children: ReactNode
}

const toolbarButton = 'soc-btn-utility'
const filterControl = 'soc-form-control mt-1 min-h-11 w-full'

export default function DocumentReportLayout({
  title, summary, total, page, totalPages, statusOptions, filters, notice, error, alertError, updatedAt, loading, syncing, canExport,
  onFilterChange, onApply, onClear, onExport, onSyncAlerts, onRefresh, onPageChange, children,
}: Props) {
  const [showFilters, setShowFilters] = useState(false)
  return (
      <section className="documents-print-report table-glass min-w-0 rounded-lg p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div>
            <h2 className="text-lg font-bold text-text-primary">{title}</h2>
            {updatedAt !== null && <p className="text-sm text-text-secondary">{total} matching {total === 1 ? 'record' : 'records'}</p>}
            <ReportUpdateStatus updatedAt={updatedAt} loading={loading} error={error} />
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden" role="group" aria-label="Report actions">
            {!error && <button type="button" onClick={onRefresh} disabled={loading} className={toolbarButton}><RefreshCw size={16} aria-hidden="true" /> Update report</button>}
            <button type="button" onClick={() => window.print()} disabled={!canExport} className={toolbarButton}><Printer size={16} aria-hidden="true" /> Print</button>
            <WorkbookExportButton onExport={onExport} disabled={!canExport} className={toolbarButton} title="Export current page as an Excel workbook" />
            <button type="button" onClick={onSyncAlerts} disabled={syncing || loading || Boolean(error)} className="soc-btn-secondary"><Bell size={16} aria-hidden="true" /> {syncing ? 'Syncing alerts…' : 'Sync alerts'}</button>
          </div>
        </div>

        {error && <div className="soc-alert-error mt-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <p role="alert">{error}</p>
          <button type="button" onClick={onRefresh} disabled={loading} className="soc-btn-secondary">Retry report</button>
        </div>}
        {alertError && <p role="alert" className="soc-alert-error mt-3 print:hidden">{alertError}</p>}
        {notice && <p role="status" className="soc-alert-success mt-3 print:hidden">{notice}</p>}
        {updatedAt !== null && <dl aria-label="Compliance summary" className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-border-subtle pt-2 text-xs text-text-secondary print:hidden">
          {summary.map(({ label, value }) => (
            <div key={label} className="flex gap-1">
              <dt>{label}</dt>
              <dd className="font-semibold tabular-nums text-text-primary">{value ?? 'Unavailable'}</dd>
            </div>
          ))}
        </dl>}
        <div className="mt-2 md:hidden print:hidden">
          <button type="button" className="soc-btn-utility" aria-expanded={showFilters} aria-controls="document-report-filters" onClick={() => setShowFilters((open) => !open)}>
            <DisclosureArrow expanded={showFilters} /> Filters
          </button>
        </div>
        <form id="document-report-filters"
          aria-label="Report filters"
          className={`${showFilters ? 'grid' : 'hidden'} my-3 max-w-3xl grid-cols-2 items-end gap-3 border-b border-border-subtle pb-3 md:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] print:hidden`}
          onSubmit={(event) => { event.preventDefault(); onApply() }}
        >
          <label className="text-xs font-semibold text-text-secondary">Compliance status
            <select value={filters.status} onChange={(event) => onFilterChange({ ...filters, status: event.target.value })} className={filterControl}>
              {statusOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-text-secondary">Expiration window (days)
            <input type="number" required min="1" max="365" value={filters.windowDays} onChange={(event) => onFilterChange({ ...filters, windowDays: event.target.value })} className={filterControl} />
          </label>
          <div className="col-span-2 flex items-end gap-2 lg:col-auto">
            <button type="submit" className="soc-btn-primary min-h-11 px-4">Apply filters</button>
            <button type="button" onClick={onClear} className={toolbarButton}>Clear filters</button>
          </div>
        </form>

        {children}

        {totalPages > 1 || page > 1 ? (
          <nav aria-label="Report pages" className="mt-4 flex flex-wrap items-center justify-end gap-2 print:hidden">
            <button type="button" disabled={loading || page <= 1} onClick={() => onPageChange(page - 1)} className={toolbarButton}>Previous</button>
            <span className="text-sm text-text-secondary">Page {page} of {totalPages}</span>
            <button type="button" disabled={loading || page >= totalPages} onClick={() => onPageChange(page + 1)} className={toolbarButton}>Next</button>
          </nav>
        ) : null}
      </section>
  )
}
