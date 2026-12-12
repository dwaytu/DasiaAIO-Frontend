import { FC, useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, MessageSquareText, RefreshCcw, Star } from 'lucide-react'
import ReportUpdateStatus from '../shared/ReportUpdateStatus'
import { API_BASE_URL } from '../../config'
import { getApiErrorMessage, getAuthToken } from '../../utils/api'
import { sanitizeErrorMessage } from '../../utils/sanitize'
import { getSidebarNav } from '../../config/navigation'
import type { User } from '../../context/AuthContext'
import OperationalShell from '../layout/OperationalShell'
import EmptyState from '../shared/EmptyState'
import CompactRecord from '../shared/CompactRecord'
import Pagination from '../shared/Pagination'

type FeedbackRecord = {
  id: string
  user_name: string
  user_role: string
  rating: number | null
  comments: string
  created_at: string
}

type FeedbackDashboardProps = {
  user: User
  onLogout: () => void
  onViewChange?: (view: string) => void
  activeView?: string
}

const STAR_VALUES = [1, 2, 3, 4, 5] as const
const PAGE_SIZE = 20

function formatDateTime(value: string): string {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    return 'Unknown date'
  }

  return parsed.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function normalizeRoleLabel(value: string): string {
  const normalized = value.trim().toLowerCase()
  if (normalized === 'superadmin') return 'Superadmin'
  if (normalized === 'supervisor') return 'Supervisor'
  if (normalized === 'admin') return 'Admin'
  if (normalized === 'guard') return 'Guard'
  return value || 'Unknown'
}

function roleBadgeTone(role: string): string {
  const normalized = role.trim().toLowerCase()

  if (normalized === 'superadmin') {
    return 'border-info-border bg-info-bg text-info-text'
  }

  if (normalized === 'admin') {
    return 'border-success-border bg-success-bg text-success-text'
  }

  if (normalized === 'supervisor') {
    return 'border-warning-border bg-warning-bg text-warning-text'
  }

  return 'border-border-subtle bg-surface-elevated text-text-secondary'
}

function RatingStars({ rating }: { rating: number }) {
  const safeRating = Math.max(0, Math.min(5, Math.round(rating)))

  return (
    <div className="inline-flex items-center gap-1" aria-label={`${safeRating} out of 5 stars`}>
      {STAR_VALUES.map((value) => (
        <Star
          key={value}
          className={`h-4 w-4 ${value <= safeRating ? 'fill-(--color-warning-text) text-(--color-warning-text)' : 'text-(--color-text-tertiary)'}`}
          aria-hidden="true"
        />
      ))}
      <span className="ml-1 text-xs font-semibold text-text-secondary">{safeRating}/5</span>
    </div>
  )
}

const feedbackRole = (record: FeedbackRecord) => (
  <span className={`inline-flex rounded border px-2 py-0.5 text-xs font-semibold ${roleBadgeTone(record.user_role)}`}>
    {normalizeRoleLabel(record.user_role)}
  </span>
)

const FeedbackDashboard: FC<FeedbackDashboardProps> = ({ user, onLogout, onViewChange, activeView }) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [records, setRecords] = useState<FeedbackRecord[]>([])
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const [revision, setRevision] = useState(0)

  const currentView = activeView || 'feedback-dashboard'
  const navItems = useMemo(() => getSidebarNav(user.role, { homeView: 'dashboard' }), [user.role])

  const loadFeedback = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError('')

    try {
      const token = getAuthToken().trim()
      if (!token) {
        throw new Error('Session expired. Please log in again.')
      }

      const response = await fetch(`${API_BASE_URL}/api/feedback`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        signal,
      })

      if (!response.ok) {
        const message = await getApiErrorMessage(response, 'Unable to load feedback records.')
        throw new Error(message)
      }

      const payload = await response.json()
      if (!Array.isArray(payload) || !payload.every((record) => typeof record?.id === 'string' || typeof record?.id === 'number')) throw new Error('Feedback records are unavailable.')
      if (!signal?.aborted) {
        const normalizedRecords: FeedbackRecord[] = payload.map((record) => ({
          id: String(record.id),
          user_name: typeof record.user_name === 'string' ? record.user_name.trim() : '',
          user_role: typeof record.user_role === 'string' ? record.user_role.trim() : '',
          rating: typeof record.rating === 'number' && record.rating >= 1 && record.rating <= 5 ? record.rating : null,
          comments: typeof record.comments === 'string' ? record.comments.trim() : '',
          created_at: typeof record.created_at === 'string' ? record.created_at : '',
        }))
        setRecords(normalizedRecords)
        setPage(current => Math.min(current, Math.max(1, Math.ceil(payload.length / PAGE_SIZE))))
        setUpdatedAt(Date.now())
      }
    } catch (fetchError) {
      if (signal?.aborted || (fetchError instanceof DOMException && fetchError.name === 'AbortError')) {
        return
      }

      setError(sanitizeErrorMessage(fetchError instanceof Error ? fetchError.message : 'Unable to load feedback records.'))
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadFeedback(controller.signal)

    return () => {
      controller.abort()
    }
  }, [loadFeedback, revision])

  const totalSubmissions = records.length
  const pageCount = Math.ceil(totalSubmissions / PAGE_SIZE)
  const pageStart = (page - 1) * PAGE_SIZE
  const visibleRecords = records.slice(pageStart, pageStart + PAGE_SIZE)
  const validRatings = records.map(({ rating }) => rating).filter((rating) => rating !== null)
  const averageRating = validRatings.length ? validRatings.reduce((sum, rating) => sum + rating, 0) / validRatings.length : null

  return (
    <OperationalShell
      user={user}
      title="Feedback Intelligence"
      navItems={navItems}
      activeView={currentView}
      onNavigate={(view) => onViewChange?.(view)}
      onLogout={onLogout}
      mobileMenuOpen={mobileMenuOpen}
      onMenuOpen={() => setMobileMenuOpen(true)}
      onMenuClose={() => setMobileMenuOpen(false)}
      onLogoClick={() => onViewChange?.('dashboard')}
    >
      <section className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <div className="command-panel flex flex-wrap items-center justify-between gap-2 p-3 md:px-4">
          <div>
            <h2 className="soc-section-title">Submissions</h2>
            {updatedAt !== null && <p className="text-sm text-text-secondary">{totalSubmissions} submissions · {averageRating === null ? 'No ratings yet' : `${averageRating.toFixed(1)} / 5 average`}</p>}
            <ReportUpdateStatus updatedAt={updatedAt} loading={loading} error={error} />
          </div>
          {!error && <button type="button" disabled={loading} onClick={() => setRevision((value) => value + 1)} className="soc-btn-utility">
            <RefreshCcw className="h-4 w-4" aria-hidden="true" /> Check for new feedback
          </button>}
        </div>

        {loading && updatedAt === null ? (
          <section className="command-panel soc-panel-pad" aria-live="polite">
            <div className="flex items-center gap-2 text-sm text-text-secondary">
              <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
              Loading feedback records...
            </div>
          </section>
        ) : null}

        {!loading && error ? (
          <section className="command-panel soc-panel-pad space-y-3" role="alert">
            <p className="rounded border border-danger-border bg-danger-bg p-3 text-sm text-danger-text">{error}</p>
            <div>
              <button
                type="button"
                onClick={() => setRevision((value) => value + 1)}
                className="soc-btn-secondary"
              >
                Retry feedback
              </button>
            </div>
          </section>
        ) : null}

        {!loading && !error && records.length === 0 ? (
          <section className="command-panel soc-panel-pad">
            <EmptyState
              icon={MessageSquareText}
              title="No feedback submissions yet"
              subtitle="Feedback entries will appear here after users submit ratings."
            />
          </section>
        ) : null}

        {records.length > 0 ? (
          <section className="command-panel overflow-hidden p-0">
            <ul className="space-y-2 p-3 lg:hidden" aria-label="Feedback submissions">
              {visibleRecords.map((record) => (
                <CompactRecord key={record.id} title={record.user_name || 'Unknown user'} status={feedbackRole(record)} fields={[
                  { label: 'Rating', value: record.rating === null ? 'Not recorded' : `${record.rating}/5` },
                  { label: 'Submitted', value: formatDateTime(record.created_at) },
                ]}>
                  <p className="whitespace-pre-wrap wrap-anywhere text-sm text-text-secondary">{record.comments || 'No comment provided.'}</p>
                </CompactRecord>
              ))}
            </ul>
            <div className="hidden lg:block">
              <table className="soc-register-table">
                <thead className="bg-surface-elevated">
                  <tr>
                    <th className="border-b border-border px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-text-secondary">User</th>
                    <th className="border-b border-border px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-text-secondary">Role</th>
                    <th className="border-b border-border px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-text-secondary">Rating</th>
                    <th className="border-b border-border px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-text-secondary">Comments</th>
                    <th className="border-b border-border px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-text-secondary">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRecords.map((record) => (
                    <tr key={record.id} className="border-b border-border-subtle align-top last:border-b-0">
                      <td className="px-4 py-3 text-sm text-text-primary">{record.user_name || 'Unknown user'}</td>
                      <td className="px-4 py-3 text-sm">
                        {feedbackRole(record)}
                      </td>
                      <td className="px-4 py-3 text-sm text-text-primary">
                        {record.rating === null ? 'Not recorded' : <RatingStars rating={record.rating} />}
                      </td>
                      <td className="px-4 py-3 text-sm text-text-secondary">
                        {record.comments ? (
                          <p className="max-w-xl whitespace-pre-wrap wrap-anywhere">{record.comments}</p>
                        ) : (
                          <p className="italic text-text-tertiary">No comment provided.</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-sm text-text-secondary">{formatDateTime(record.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {pageCount > 1 && (
              <Pagination
                label="Feedback submission pages"
                className="border-t border-border-subtle px-4 py-3"
                page={page}
                pageCount={pageCount}
                loading={loading}
                onPageChange={setPage}
                summary={`Showing ${pageStart + 1}–${pageStart + visibleRecords.length} of ${totalSubmissions} submissions`}
              />
            )}
          </section>
        ) : null}
      </section>
    </OperationalShell>
  )
}

export default FeedbackDashboard
