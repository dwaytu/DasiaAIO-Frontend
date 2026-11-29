import { useState, useEffect, useRef, FC } from 'react'
import { Shield, Wrench, CircleCheck, ClipboardCheck, Search, ChevronLeft, ChevronRight } from 'lucide-react'
import { API_BASE_URL } from '../config'
import { logError } from '../utils/logger'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'
import OperationalShell from './layout/OperationalShell'
import EmptyState from './shared/EmptyState'
import LoadingSkeleton from './shared/LoadingSkeleton'
import { getSidebarNav } from '../config/navigation'
import OperationalPageHeader from './shared/OperationalPageHeader'
import OperationalSummaryBand from './shared/OperationalSummaryBand'
import CompactRecord from './shared/CompactRecord'
import FirearmCustodyReviewAction, { applyFirearmCustodyReview } from './shared/FirearmCustodyReviewAction'
import { useFirearmInventorySummary } from '../hooks/useFirearmInventorySummary'

interface Firearm {
  id: string
  serialNumber: string
  model: string
  caliber: string
  status: string
  make?: string | null
  licenseExpiryDate?: string | null
  lastMaintenance?: string
  activeCustody?: boolean
  custodyReview?: boolean
  returnedToHeadquarters?: boolean
  custodyReviewApprovedAt?: string | null
  updatedAt?: string
  mdrBatchId?: string | null
  mdrRowRef?: string | null
  sourceGuardText?: string | null
  directGuardMatch?: boolean
  [key: string]: any
}

const PAGE_SIZE = 25

const normalizeManufacturer = (value?: string | null) => {
  const normalized = value?.trim().toLowerCase()
  if (!normalized) return 'Not specified'
  if (normalized === 'armscor' || normalized === 'amscor') return 'Armscor'
  if (normalized === 's&w') return 'Smith & Wesson'
  return value?.trim() || 'Not specified'
}

interface Props {
  user: any
  onLogout: () => void
  onViewChange?: (view: string) => void
  activeView?: string
}

const FirearmInventory: FC<Props> = ({ user, onLogout, onViewChange, activeView }) => {
  const [firearms, setFirearms] = useState<Firearm[]>([])
  const { summary, pendingReviewCount, summaryUnavailable, refreshSummary } = useFirearmInventorySummary()
  const [loading, setLoading] = useState<boolean>(true)
  const [readWarning, setReadWarning] = useState<string>('')
  const [stockConfirmation, setStockConfirmation] = useState('')
  const stockConfirmationRef = useRef<HTMLParagraphElement>(null)
  const [inventoryRevision, setInventoryRevision] = useState(0)
  const [stateFilter, setStateFilter] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false)
  const currentView = activeView || 'firearms'

  useEffect(() => {
    const controller = new AbortController()
    void fetchFirearms(controller.signal)
    void refreshSummary()
    return () => controller.abort()
  }, [currentPage, search, stateFilter, refreshSummary, inventoryRevision])

  useEffect(() => {
    if (stockConfirmation) stockConfirmationRef.current?.focus()
  }, [stockConfirmation, inventoryRevision])

  const fetchFirearms = async (signal?: AbortSignal) => {
    try {
      setLoading(true)
      const params = new URLSearchParams({
        page: String(currentPage),
        page_size: String(PAGE_SIZE),
        ...(stateFilter ? { state: stateFilter } : {}),
        ...(search ? { search } : {}),
      })
      const data = await fetchJsonOrThrow<any>(`${API_BASE_URL}/api/firearms?${params.toString()}`, {
        headers: getAuthHeaders(),
        signal,
        cache: 'no-store',
      }, 'Unable to load firearm inventory')
      if (signal?.aborted) return
      const firearmsList = Array.isArray(data) ? data : (data.firearms || [])
      const matchingTotal = typeof data?.total === 'number' ? data.total : firearmsList.length
      setFirearms(firearmsList)
      setTotal(matchingTotal)
      setCurrentPage((page) => Math.min(page, Math.max(1, Math.ceil(matchingTotal / PAGE_SIZE))))
      setReadWarning('')
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (signal?.aborted) return
      logError('Error fetching firearms:', err)
      setReadWarning('Firearm inventory is temporarily unavailable. Reads are degraded; write actions remain server-protected.')
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  const getStatusBadgeColor = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'available': return 'border-success-border bg-success-bg text-success-text'
      case 'deployed': return 'border-info-border bg-info-bg text-info-text'
      case 'maintenance': return 'border-warning-border bg-warning-bg text-warning-text'
      case 'lost': return 'border-danger-border bg-danger-bg text-danger-text'
      default: return 'border-border-subtle bg-surface-elevated text-text-secondary'
    }
  }

  const statusLabel = (firearm: Firearm) => {
    if (firearm.custodyReview) return 'Custody review'
    if (firearm.activeCustody) return 'Active custody'
    if (firearm.returnedToHeadquarters) return 'Returned to HQ'
    if (firearm.status === 'available') return 'Available'
    return firearm.status
  }

  const firearmStatus = (firearm: Firearm) => (
    <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${firearm.custodyReview ? 'border-warning-border bg-warning-bg text-warning-text' : getStatusBadgeColor(firearm.status)}`}>
      {statusLabel(firearm)}
    </span>
  )

  const firearmVerification = (firearm: Firearm) => {
    if (!firearm.custodyReview) {
      if (firearm.activeCustody) return 'Verified active custody'
      return firearm.returnedToHeadquarters ? 'MDR return · Inventory hold' : 'No active custody'
    }

    return (
      <div className="space-y-1 wrap-anywhere">
        <p className="font-medium text-warning-text">No verified active custody record</p>
        <p className="text-xs">Imported status: {firearm.status}. Active custody: No.</p>
        <p className="text-xs">MDR source: {firearm.mdrRowRef || 'Not linked'}{firearm.sourceGuardText ? `; source guard: ${firearm.sourceGuardText}` : ''}. Direct guard match: {firearm.directGuardMatch ? 'Yes' : 'No'}.</p>
        <div className="pt-1">
          <FirearmCustodyReviewAction firearm={firearm} viewerRole={user.role} onApproved={(result) => {
            setFirearms((items) => applyFirearmCustodyReview(items, firearm, result, stateFilter === 'custody_review'))
            if (result.returnedToStock) {
              setStockConfirmation(`Firearm ${firearm.serialNumber} confirmed in stock and marked available.`)
              setInventoryRevision((revision) => revision + 1)
            } else {
              void refreshSummary()
            }
          }} />
        </div>
      </div>
    )
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const applySearch = (event: React.FormEvent) => {
    event.preventDefault()
    setCurrentPage(1)
    setSearch(searchInput.trim())
  }

  const clearFilters = () => {
    setSearchInput('')
    setSearch('')
    setStateFilter('')
    setCurrentPage(1)
  }

  const totalCount = summary?.totalFirearms

  return (
    <OperationalShell
      user={user}
      title="FIREARMS"
      navItems={getSidebarNav(user.role)}
      activeView={currentView}
      onNavigate={(view) => onViewChange?.(view)}
      onLogout={onLogout}
      mobileMenuOpen={mobileMenuOpen}
      onMenuOpen={() => setMobileMenuOpen(true)}
      onMenuClose={() => setMobileMenuOpen(false)}
      onLogoClick={() => onViewChange?.('dashboard')}
    >
        {loading && !stockConfirmation ? (
          <div className="flex-1 p-4 md:p-8">
            <LoadingSkeleton variant="table" />
          </div>
        ) : (
          <div className="flex-1 p-4 md:p-8 overflow-y-auto w-full animate-fade-in">
            
            <section className="soc-surface p-4 md:p-5">
              <OperationalPageHeader
                eyebrow="Resource register"
                title="Firearm Inventory"
                description="Separate current inventory status from verified custody before assigning or servicing a firearm."
                icon={Shield}
                status={totalCount !== undefined ? <span className="soc-status-neutral">{totalCount} registered firearm{totalCount === 1 ? '' : 's'}</span> : undefined}
              />

              {stockConfirmation ? (
                <p ref={stockConfirmationRef} tabIndex={-1} role="status" className="mt-4 rounded border border-success-border bg-success-bg p-3 text-sm text-success-text">
                  {stockConfirmation}
                </p>
              ) : null}
              {readWarning ? (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded border border-warning-border bg-warning-bg p-3 text-sm text-warning-text">
                  <p role="alert">{readWarning}</p>
                  <button type="button" className="soc-btn-secondary" onClick={() => setInventoryRevision((revision) => revision + 1)}>Retry inventory</button>
                </div>
              ) : null}
              {summaryUnavailable ? (
                <p className="mt-4 text-sm text-warning-text" role="status">Firearm inventory totals could not be refreshed.</p>
              ) : null}

              {summary && <div className="mt-4">
                <OperationalSummaryBand
                  items={[
                    { label: 'Total firearms', value: summary.totalFirearms, tone: 'info', icon: Shield },
                    { label: 'Available', value: summary.availableFirearms, tone: 'success', icon: CircleCheck },
                    { label: 'Active custody', value: summary.activeCustody, tone: 'info', icon: ClipboardCheck },
                    { label: 'Pending custody reviews', value: pendingReviewCount ?? 'Unavailable', detail: 'Documentation approvals remaining', tone: (pendingReviewCount ?? 0) > 0 ? 'warning' : 'neutral', icon: Search },
                    { label: 'Maintenance', value: summary.maintenanceFirearms, tone: summary.maintenanceFirearms > 0 ? 'warning' : 'neutral', icon: Wrench },
                  ]}
                />
              </div>}

              {summary?.custodyReviewFirearms ? (
                <div className="mt-4 rounded border border-warning-border bg-warning-bg p-3 text-sm text-warning-text" role="status">
                  {summary.custodyReviewFirearms} imported firearm {summary.custodyReviewFirearms === 1 ? 'record has' : 'records have'} no verified active custody record.
                </div>
              ) : null}

              <form onSubmit={applySearch} className="mt-4 grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(10rem,0.5fr)_auto]" role="search">
                <label>
                  <span className="sr-only">Search firearm inventory</span>
                  <input type="search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} className="soc-form-control w-full" placeholder="Serial, manufacturer, or model" />
                </label>
                <select value={stateFilter} onChange={(event) => { setStateFilter(event.target.value); setCurrentPage(1) }} className="soc-form-control" aria-label="Filter firearm inventory state">
                  <option value="">All inventory</option><option value="available">Available</option><option value="active_custody">Active custody</option><option value="custody_review">Custody review</option><option value="maintenance">Maintenance</option>
                </select>
                <div className="flex flex-wrap gap-2">
                  <button type="submit" className="soc-btn-primary">Search</button>
                  <button type="button" onClick={clearFilters} className="soc-btn-neutral">Clear</button>
                </div>
              </form>

              {loading ? (
                <div className="mt-5"><LoadingSkeleton variant="table" /></div>
              ) : firearms.length > 0 ? (
                <>
                <ul className="mt-4 space-y-2 xl:hidden" aria-label="Firearm inventory">
                  {firearms.map((firearm) => (
                    <CompactRecord key={firearm.id} title={firearm.serialNumber} status={firearmStatus(firearm)} fields={[
                      { label: 'Model', value: firearm.model || 'Not specified' },
                      { label: 'Manufacturer', value: normalizeManufacturer(firearm.make) },
                      { label: 'Caliber', value: firearm.caliber || 'Not specified' },
                      { label: 'License expiry', value: firearm.licenseExpiryDate ? new Date(firearm.licenseExpiryDate).toLocaleDateString() : 'Not recorded' },
                      { label: 'Last maintenance', value: firearm.lastMaintenance ? new Date(firearm.lastMaintenance).toLocaleDateString() : 'Not recorded' },
                    ]}>
                      <div className="border-t border-border-subtle pt-2 text-sm text-text-secondary">{firearmVerification(firearm)}</div>
                    </CompactRecord>
                  ))}
                </ul>
                <div className="mt-4 hidden overflow-x-auto xl:block">
                  <table className="w-full min-w-[760px] border-collapse">
                    <caption className="sr-only">Registered firearms and their current operational status.</caption>
                    <thead className="sticky top-0 z-10 h-11 border-b border-border-subtle bg-surface-elevated/60 text-xs font-semibold uppercase tracking-wider text-text-tertiary backdrop-blur-xs">
                      <tr>
                        <th scope="col" className="px-4 py-3.5 text-left">Serial Number</th>
                        <th scope="col" className="px-4 py-3.5 text-left">Model</th>
                        <th scope="col" className="px-4 py-3.5 text-left">Manufacturer</th>
                        <th scope="col" className="px-4 py-3.5 text-left">Caliber</th>
                        <th scope="col" className="px-4 py-3.5 text-left">License Expiry</th>
                        <th scope="col" className="px-4 py-3.5 text-left">Status</th>
                        <th scope="col" className="px-4 py-3.5 text-left">Verification</th>
                        <th scope="col" className="px-4 py-3.5 text-left">Last Maintenance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {firearms.map((f) => (
                        <tr key={f.id} className="border-b border-border-subtle/80 transition-colors hover:bg-surface-hover/50">
                          <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{f.serialNumber}</td>
                          <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{f.model}</td>
                          <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{normalizeManufacturer(f.make)}</td>
                          <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{f.caliber}</td>
                          <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{f.licenseExpiryDate ? new Date(f.licenseExpiryDate).toLocaleDateString() : 'N/A'}</td>
                          <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                            {firearmStatus(f)}
                          </td>
                          <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                            {firearmVerification(f)}
                          </td>
                          <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{f.lastMaintenance ? new Date(f.lastMaintenance).toLocaleDateString() : 'N/A'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
              ) : !readWarning && (
                <div className="mt-5">
                  <EmptyState icon={Shield} title={search || stateFilter ? 'No firearms match the selected filters' : 'No firearms registered'} subtitle={search || stateFilter ? 'Try a different search or inventory state.' : 'Use the Management panel to register firearms'} />
                </div>
              )}
              {!loading && !readWarning && total > 0 && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-3 text-sm text-text-secondary">
                  <p>Showing {((currentPage - 1) * PAGE_SIZE) + 1}-{Math.min(currentPage * PAGE_SIZE, total)} of {total} {total === 1 ? 'firearm' : 'firearms'}</p>
                  {pageCount > 1 && <nav aria-label="Firearm inventory pages" className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => setCurrentPage((page) => Math.max(1, page - 1))} disabled={currentPage === 1} className="soc-btn-secondary" aria-label="Previous firearm page"><ChevronLeft size={16} aria-hidden="true" />Previous</button>
                    <span className="font-semibold text-text-primary" aria-live="polite">Page {currentPage} of {pageCount}</span>
                    <button type="button" onClick={() => setCurrentPage((page) => Math.min(pageCount, page + 1))} disabled={currentPage === pageCount} className="soc-btn-secondary" aria-label="Next firearm page">Next<ChevronRight size={16} aria-hidden="true" /></button>
                  </nav>}
                </div>
              )}
            </section>
          </div>
        )}
    </OperationalShell>
  )
}

export default FirearmInventory

