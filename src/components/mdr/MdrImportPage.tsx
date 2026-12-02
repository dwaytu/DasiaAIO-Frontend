import { FC, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Download, Loader2, Trash2 } from 'lucide-react'
import { useNavigate, useParams } from 'react-router'
import { getSidebarNav } from '../../config/navigation'
import { normalizeRole } from '../../types/auth'
import { API_BASE_URL } from '../../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../../utils/api'
import { mdrWorkbookSheets } from '../../utils/mdrWorkbook'
import { downloadWorkbook, workbookDateStamp } from '../../utils/spreadsheetWorkbook'
import OperationalShell from '../layout/OperationalShell'
import SentinelModal from '../shared/SentinelModal'
import MdrBatchList from './MdrBatchList'
import MdrBatchReview from './MdrBatchReview'
import MdrUploader from './MdrUploader'

interface MdrImportPageProps {
  user: any
  onLogout: () => void
  onViewChange: (view: string) => void
  activeView: string
}

type MdrWorkspaceTab = 'import' | 'history'
const CLEAR_CONFIRMATION = 'DELETE MDR RESOURCES'

const MdrImportPage: FC<MdrImportPageProps> = ({ user, onLogout, onViewChange, activeView }) => {
  const navigate = useNavigate()
  const { batchId } = useParams<{ batchId: string }>()

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [tab, setTab] = useState<MdrWorkspaceTab>('import')
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0)
  const [isExporting, setIsExporting] = useState(false)
  const [isClearing, setIsClearing] = useState(false)
  const [showClearModal, setShowClearModal] = useState(false)
  const [clearConfirmation, setClearConfirmation] = useState('')
  const [actionMessage, setActionMessage] = useState('')
  const [actionError, setActionError] = useState('')
  const [clearError, setClearError] = useState('')
  const clearInFlight = useRef(false)

  const normalizedRole = normalizeRole(user?.role)
  const canManageMdr = normalizedRole === 'superadmin' || normalizedRole === 'admin'
  const resolvedActiveView = activeView.startsWith('mdr-import') ? 'mdr-import' : activeView

  const openBatch = (targetBatchId: string) => {
    navigate(`/mdr-import/${encodeURIComponent(targetBatchId)}`)
  }

  const returnToHistory = () => {
    setTab('history')
    navigate('/mdr-import')
  }

  const handleExport = async (): Promise<void> => {
    setIsExporting(true)
    setActionMessage('')
    setActionError('')

    try {
      const response = await fetch(`${API_BASE_URL}/api/mdr/export`, {
        headers: getAuthHeaders(),
      })

      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: string } | null
        throw new Error(body?.error || 'Unable to export current MDR data.')
      }

      const sheets = mdrWorkbookSheets(await response.text())
      await downloadWorkbook(`sentinel-mdr-resources-${workbookDateStamp()}`, sheets)
      setActionMessage('Current MDR guard, firearm, and vehicle data was exported successfully.')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to export current MDR data.')
    } finally {
      setIsExporting(false)
    }
  }

  const handleClearResources = async (): Promise<void> => {
    if (!canManageMdr || !showClearModal || clearConfirmation !== CLEAR_CONFIRMATION || clearInFlight.current) return

    clearInFlight.current = true
    setIsClearing(true)
    setActionMessage('')
    setClearError('')

    try {
      const response = await fetchJsonOrThrow<{
        status: string
        deleted: { guards: number; firearms: number; vehicles: number }
      }>(
        `${API_BASE_URL}/api/mdr/resources`,
        {
          method: 'DELETE',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ confirmation: clearConfirmation }),
        },
        'Unable to clear current MDR resources.',
      )

      setShowClearModal(false)
      setClearConfirmation('')
      setActionMessage(
        `MDR resources cleared: ${response.deleted.guards} guards, ${response.deleted.firearms} firearms, and ${response.deleted.vehicles} vehicles deleted.`,
      )
      setHistoryRefreshKey((current) => current + 1)
    } catch (error) {
      setClearError(error instanceof Error ? error.message : 'Unable to clear current MDR resources.')
    } finally {
      clearInFlight.current = false
      setIsClearing(false)
    }
  }

  return (
    <OperationalShell
      user={user}
      title="Import Agency Records"
      badgeLabel="MDR"
      navItems={getSidebarNav(user.role)}
      activeView={resolvedActiveView}
      onNavigate={onViewChange}
      onLogout={onLogout}
      mobileMenuOpen={mobileMenuOpen}
      onMenuOpen={() => setMobileMenuOpen(true)}
      onMenuClose={() => setMobileMenuOpen(false)}
      onLogoClick={() => onViewChange('dashboard')}
    >
      <div className="space-y-4">
        {canManageMdr ? (
          <>
            <section className="soc-surface p-4 md:p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="soc-page-title">Import agency records (MDR)</h2>
                  <p className="max-w-2xl text-sm text-text-secondary">
                    Select a workbook, review the changes, and import valid guard, firearm, and vehicle records.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="soc-btn soc-btn-neutral inline-flex min-h-11 items-center gap-2"
                    onClick={() => { void handleExport() }}
                    disabled={isExporting || isClearing}
                    title="Export current MDR resource data as an Excel workbook"
                  >
                    {isExporting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                    {isExporting ? 'Exporting...' : 'Export current records'}
                  </button>
                </div>
              </div>
            </section>

            {actionError ? (
              <div className="soc-alert-error flex items-start gap-2 p-3 text-sm" role="alert">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{actionError}</span>
              </div>
            ) : null}

            {actionMessage ? (
              <div className="soc-alert-success flex items-start gap-2 p-3 text-sm" role="status">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{actionMessage}</span>
              </div>
            ) : null}

            {!batchId ? (
              <div role="group" aria-label="MDR views" className="inline-flex flex-wrap gap-1 rounded-md border border-border bg-surface p-1">
                <button
                  type="button"
                  aria-pressed={tab === 'import'}
                  className={tab === 'import' ? 'soc-btn-secondary border-info-border bg-info-bg text-info-text' : 'soc-btn-neutral'}
                  onClick={() => setTab('import')}
                >
                  Import New
                </button>
                <button
                  type="button"
                  aria-pressed={tab === 'history'}
                  className={tab === 'history' ? 'soc-btn-secondary border-info-border bg-info-bg text-info-text' : 'soc-btn-neutral'}
                  onClick={() => setTab('history')}
                >
                  Batch History
                </button>
              </div>
            ) : null}

            {batchId ? (
              <MdrBatchReview
                batchId={batchId}
                userRole={user.role}
                onBackToHistory={returnToHistory}
                onBatchUpdated={() => {
                  setHistoryRefreshKey((current) => current + 1)
                }}
              />
            ) : tab === 'import' ? (
              <MdrUploader
                onUploadSuccess={(targetBatchId) => {
                  setHistoryRefreshKey((current) => current + 1)
                  openBatch(targetBatchId)
                }}
              />
            ) : (
              <MdrBatchList
                onSelectBatch={(targetBatchId) => {
                  openBatch(targetBatchId)
                }}
                refreshKey={historyRefreshKey}
              />
            )}
            <details className="rounded-lg border border-danger-border bg-surface">
              <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold text-danger-text">Danger zone</summary>
              <div className="border-t border-danger-border px-4 py-3">
                <p className="max-w-2xl text-sm text-text-secondary">This deletes all imported guard accounts, firearms, and armored vehicle records. Export any records you need first.</p>
                <button type="button" className="soc-btn-danger mt-3" disabled={isExporting || isClearing} onClick={() => {
                  setActionMessage('')
                  setActionError('')
                  setClearError('')
                  setClearConfirmation('')
                  setShowClearModal(true)
                }}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Delete imported resource records
                </button>
              </div>
            </details>
          </>
        ) : (
          <section className="soc-alert-warning p-4 text-sm">
            Import agency records is available for admin and superadmin roles.
          </section>
        )}
      </div>

      <SentinelModal
        open={showClearModal}
        onClose={() => {
          if (!clearInFlight.current) setShowClearModal(false)
        }}
        title="Delete All MDR Resources?"
        subtitle="This action cannot be undone."
        size="sm"
        closeDisabled={isClearing}
      >
        <div className="space-y-4">
          <div className="rounded border border-danger-border bg-danger-bg p-3 text-sm text-text-primary">
            <p className="font-semibold text-danger-text">Permanent deletion</p>
            <p className="mt-1 text-text-secondary">
              This will delete every guard account, firearm, and armored vehicle record. Admin, superadmin, supervisor, client, MDR batch history, and audit records will remain.
            </p>
          </div>
          <label className="block text-sm font-semibold text-text-primary" htmlFor="mdr-clear-confirmation">
            Type <span className="font-mono">{CLEAR_CONFIRMATION}</span> to confirm
            <input
              id="mdr-clear-confirmation"
              value={clearConfirmation}
              onChange={(event) => setClearConfirmation(event.target.value)}
              className="soc-input mt-2 w-full"
              autoComplete="off"
              readOnly={isClearing}
            />
          </label>
          {clearError ? (
            <p className="rounded border border-danger-border bg-danger-bg p-3 text-sm text-danger-text" role="alert">
              {clearError}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className="soc-btn soc-btn-neutral"
              onClick={() => setShowClearModal(false)}
              disabled={isClearing}
            >
              Cancel
            </button>
            <button
              type="button"
              className="soc-btn soc-btn-danger inline-flex items-center gap-2"
              onClick={() => { void handleClearResources() }}
              disabled={isClearing || clearConfirmation !== CLEAR_CONFIRMATION}
            >
              {isClearing ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
              {isClearing ? 'Deleting...' : 'Delete All'}
            </button>
          </div>
        </div>
      </SentinelModal>
    </OperationalShell>
  )
}

export default MdrImportPage
