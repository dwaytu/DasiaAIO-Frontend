import { useRef, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { API_BASE_URL } from '../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'
import { formatLicenseExpiry } from '../utils/formatLicenseExpiry'
import { downloadWorkbook, excelManilaDate, EXCEL_DATE, workbookDateStamp } from '../utils/spreadsheetWorkbook'
import DocumentReportLayout from './shared/DocumentReportLayout'
import { useComplianceReport } from '../hooks/useComplianceReport'
import CompactRecord from './shared/CompactRecord'
import EmptyState from './shared/EmptyState'
import LoadingSkeleton from './shared/LoadingSkeleton'

interface ComplianceItem {
  guardId: string
  guardNumber?: number | null
  guardName: string
  licenseNumber?: string | null
  licenseIssuedDate?: string | null
  licenseExpiryDate?: string | null
  licenseDaysRemaining?: number | null
  complianceStatus: string
}

interface ComplianceSummary {
  totalGuards: number
  expired: number
  expiringSoon: number
  noLicense: number
  compliant: number
}

interface ComplianceResponse {
  total: number
  page: number
  pageSize: number
  summary: ComplianceSummary
  items: ComplianceItem[]
}

const STATUS_OPTIONS = [
  ['all', 'All records'],
  ['expired', 'Expired'],
  ['expiring_soon', 'Expiring soon'],
  ['no_license', 'No license'],
  ['compliant', 'Compliant'],
]

function statusClass(status: string): string {
  if (status === 'expired' || status === 'no_license') return 'border-danger-border bg-danger-bg text-danger-text'
  if (status === 'expiring_soon') return 'border-warning-border bg-warning-bg text-warning-text'
  return 'border-success-border bg-success-bg text-success-text'
}

export default function GuardLicenseComplianceReport() {
  const [filters, setFilters] = useState({ status: 'all', windowDays: '30' })
  const [appliedFilters, setAppliedFilters] = useState(filters)
  const [page, setPage] = useState(1)
  const [notice, setNotice] = useState('')
  const [alertError, setAlertError] = useState('')
  const [syncing, setSyncing] = useState(false)
  const syncInFlight = useRef(false)
  const params = new URLSearchParams({
    windowDays: appliedFilters.windowDays, page: String(page), pageSize: '50',
  })
  if (appliedFilters.status !== 'all') params.set('status', appliedFilters.status)
  const { report, updatedAt, loading, error, refresh } = useComplianceReport<ComplianceResponse>(
    `${API_BASE_URL}/api/guards/compliance-report?${params.toString()}`,
    'guardId',
    'Unable to load guard license compliance report',
  )

  const today = new Date()
  const totalPages = Math.max(1, Math.ceil((report?.total ?? 0) / (report?.pageSize ?? 50)))
  const summary = [
    { label: 'Guards reviewed', value: report?.summary.totalGuards ?? null },
    { label: 'Expired', value: report?.summary.expired ?? null },
    { label: 'Expiring soon', value: report?.summary.expiringSoon ?? null },
    { label: 'No license', value: report?.summary.noLicense ?? null },
    { label: 'Compliant', value: report?.summary.compliant ?? null },
  ]

  const applyFilters = () => {
    setPage(1)
    setAppliedFilters({ ...filters })
  }

  const exportWorkbook = async () => {
    if (!report) return
    const header = ['Guard', 'Guard number', 'License number', 'Issued', 'Expiry', 'Days remaining', 'Compliance status']
    const rows = report.items.map((item) => [
      item.guardName,
      item.guardNumber == null ? null : String(item.guardNumber),
      item.licenseNumber ?? '',
      excelManilaDate(item.licenseIssuedDate),
      excelManilaDate(item.licenseExpiryDate),
      item.licenseDaysRemaining ?? '',
      item.complianceStatus,
    ])
    const dates = ["Issued","Expiry"]
    await downloadWorkbook(`sentinel-guard-license-compliance-${workbookDateStamp()}-page-${report.page}`, [{
      name: 'Guard license compliance',
      title: 'SENTINEL | Guard license compliance',
      context: `Page ${report.page} of ${Math.max(1, Math.ceil(report.total / report.pageSize))} | ${report.total} matching records`,
      columns: header.map((label) => dates.includes(label) ? { header: label, format: EXCEL_DATE } : label),
      rows,
    }])
  }

  const syncNotifications = async () => {
    if (syncInFlight.current) return
    syncInFlight.current = true
    setSyncing(true)
    setNotice('')
    setAlertError('')
    try {
      const result = await fetchJsonOrThrow<{ created: number }>(
        `${API_BASE_URL}/api/guards/compliance-notifications`,
        {
          method: 'POST',
          headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ windowDays: Number(appliedFilters.windowDays) }),
        },
        'Unable to synchronize guard license notifications',
      )
      setNotice(`${result.created} guard license alert${result.created === 1 ? '' : 's'} created.`)
    } catch (err) {
      setAlertError(err instanceof Error ? err.message : 'Unable to synchronize guard license notifications')
    } finally {
      syncInFlight.current = false
      setSyncing(false)
    }
  }

  return (
    <DocumentReportLayout
      title="Guard license records"
      summary={summary}
      total={report?.total ?? 0}
      page={page}
      totalPages={totalPages}
      statusOptions={STATUS_OPTIONS}
      filters={filters}
      notice={notice}
      error={error}
      alertError={alertError}
      loading={loading}
      syncing={syncing}
      updatedAt={updatedAt}
      canExport={Boolean(report?.items.length) && !loading && !error}
      onFilterChange={setFilters}
      onApply={applyFilters}
      onClear={() => {
        const defaults = { status: 'all', windowDays: '30' }
        setFilters(defaults)
        setAppliedFilters(defaults)
        setPage(1)
      }}
      onExport={exportWorkbook}
      onSyncAlerts={() => void syncNotifications()}
      onRefresh={refresh}
      onPageChange={setPage}
    >
      {!report && (loading || !error) ? <LoadingSkeleton variant="table" /> : report?.items.length ? (
        <>
        <ul className="space-y-2 lg:hidden print:hidden" aria-label="Guard license records">
          {report.items.map((item) => (
            <CompactRecord key={item.guardId} title={item.guardName}
              status={<span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusClass(item.complianceStatus)}`}>{item.complianceStatus.replace('_', ' ')}</span>}
              fields={[
                { label: 'Guard number', value: item.guardNumber ? `Guard #${item.guardNumber}` : 'Not provided' },
                { label: 'License number', value: item.licenseNumber || 'Not provided' },
                { label: 'Expiry', value: formatLicenseExpiry(item.licenseExpiryDate, today) ?? 'Not provided' },
              ]} />
          ))}
        </ul>
        <div className="hidden lg:block print:block" role="region" aria-label="Guard license records table">
        <table className="w-full border-collapse text-sm [&_td]:wrap-anywhere">
          <thead className="sticky top-0 z-10 h-11 border-b border-border-subtle bg-surface-elevated/60 text-xs font-semibold uppercase tracking-wider text-text-tertiary backdrop-blur-xs"><tr>{['Guard', 'License number', 'Expiry', 'Compliance'].map((heading) => <th key={heading} scope="col" className="px-4 py-3.5 text-left">{heading}</th>)}</tr></thead>
          <tbody>{report.items.map((item) => <tr key={item.guardId} className="border-b border-border-subtle/80 transition-colors hover:bg-surface-hover/50">
            <td className="px-4 py-3.5 align-middle text-sm text-text-primary"><p className="font-semibold text-text-primary">{item.guardName}</p><p className="text-xs text-text-secondary">{item.guardNumber ? `Guard #${item.guardNumber}` : 'Guard number not provided'}</p></td>
            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{item.licenseNumber || 'Not provided'}</td>
            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{formatLicenseExpiry(item.licenseExpiryDate, today) ?? 'Not provided'}</td>
            <td className="px-4 py-3.5 align-middle text-sm text-text-primary"><span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusClass(item.complianceStatus)}`}>{item.complianceStatus.replace('_', ' ')}</span></td>
          </tr>)}</tbody>
        </table>
        </div>
        </>
      ) : !error && <EmptyState icon={ShieldCheck} title="No guard license records" subtitle="No guards match the selected compliance filters." />}
    </DocumentReportLayout>
  )
}
