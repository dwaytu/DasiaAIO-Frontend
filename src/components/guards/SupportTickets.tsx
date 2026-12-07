import { FC, FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, MessageSquare } from 'lucide-react'
import { API_BASE_URL } from '../../config'
import { fetchJsonOrThrow, getAuthToken } from '../../utils/api'
import { sanitizeErrorMessage } from '../../utils/sanitize'
import DashboardCard from '../dashboard/ui/DashboardCard'
import SectionHeader from '../dashboard/ui/SectionHeader'
import EmptyState from '../shared/EmptyState'
import LoadingSkeleton from '../shared/LoadingSkeleton'
import Pagination from '../shared/Pagination'

interface SupportTicket {
  id: string
  guard_id: string
  requester_name?: string
  subject: string
  message: string
  status: string
  created_at: string
  updated_at?: string
}

interface TicketListResponse {
  total: number
  tickets: SupportTicket[]
}

interface TicketQueueResponse {
  total: number
  items: SupportTicket[]
}

interface CreateTicketResponse {
  message: string
  ticketId: string
}

interface SupportTicketsProps {
  userId: string
  staffQueue?: { ownerId?: string }
}

const PAGE_SIZE = 10
const QUEUE_STATUSES = ['', 'open', 'in_progress', 'resolved', 'closed'] as const
type TicketUpdate = 'in_progress' | 'resolved'

const CATEGORIES = ['Equipment', 'Schedule', 'Safety', 'General', 'Other'] as const
type Category = (typeof CATEGORIES)[number]

function statusBadgeClasses(status: string): string {
  const s = status.toLowerCase()
  if (s === 'open' || s === 'submitted') {
    return 'bg-warning-bg text-warning-text border border-warning-border'
  }
  if (s === 'in_progress') {
    return 'bg-info-bg text-info-text border border-info-border'
  }
  if (s === 'resolved') {
    return 'bg-success-bg text-success-text border border-success-border'
  }
  return 'bg-surface-elevated text-text-tertiary border border-border-subtle'
}

function statusLabel(status: string): string {
  const s = status.toLowerCase()
  if (s === 'in_progress') return 'In Progress'
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function truncateMessage(msg: string, max = 80): string {
  if (msg.length <= max) return msg
  return msg.slice(0, max) + '...'
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  } catch {
    return iso
  }
}

function extractCategory(subject: string): string | null {
  const match = subject.match(/^\[([^\]]+)\]\s*/)
  return match ? match[1] : null
}

function stripCategoryPrefix(subject: string): string {
  return subject.replace(/^\[[^\]]+\]\s*/, '')
}

function StatusTimeline({ status }: { status: string }) {
  const steps = ['Submitted', 'In Progress', 'Resolved']
  const s = status.toLowerCase()
  const activeIndex = s === 'resolved' || s === 'closed' ? 2 : s === 'in_progress' ? 1 : 0

  return (
    <div className="mt-4">
      <h4 className="text-sm font-semibold text-text-primary mb-3">Status Timeline</h4>
      <ol className="relative ml-3 border-l-2 border-border-subtle" aria-label="Ticket status timeline">
        {steps.map((step, i) => {
          const active = i <= activeIndex
          return (
            <li key={step} className="mb-4 ml-4 last:mb-0" aria-current={i === activeIndex ? 'step' : undefined}>
              <div
                className={`absolute -left-[9px] h-4 w-4 rounded-full border-2 ${
                  active ? 'border-success-text bg-success-bg' : 'border-border-subtle bg-surface'
                }`}
                aria-hidden="true"
              />
              <p className={`text-sm font-medium ${active ? 'text-text-primary' : 'text-text-tertiary'}`}>
                {step}
                {i === activeIndex && <span className="ml-2 text-xs text-text-secondary">Current step</span>}
              </p>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

const SupportTickets: FC<SupportTicketsProps> = ({ userId, staffQueue }) => {
  const isQueue = !!staffQueue
  const ownerId = staffQueue?.ownerId
  const canCreate = !ownerId || ownerId === userId
  const [tickets, setTickets] = useState<SupportTicket[]>([])
  const [statusFilter, setStatusFilter] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [hasLoaded, setHasLoaded] = useState(false)
  const [listRevision, setListRevision] = useState(0)
  const [view, setView] = useState<'list' | 'create' | 'detail'>('list')
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null)
  const [updatingTicket, setUpdatingTicket] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  const [category, setCategory] = useState<Category | ''>('')
  const [subject, setSubject] = useState('')
  const [description, setDescription] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [submitSuccess, setSubmitSuccess] = useState('')
  const [touched, setTouched] = useState({ category: false, subject: false, description: false })

  const listRef = useRef<HTMLDivElement>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  const categoryRef = useRef<HTMLSelectElement>(null)
  const submitPending = useRef(false)
  const updateRequest = useRef<AbortController | null>(null)

  const changeQueuePage = useCallback((nextPage: number) => {
    setPage(nextPage)
    setTickets([])
    setError('')
    setHasLoaded(false)
    setLoading(true)
  }, [])

  const fetchTickets = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    try {
      const token = getAuthToken()
      const options = { headers: { Authorization: `Bearer ${token}` }, signal }
      const endpoint = `${API_BASE_URL}/api/support-tickets`
      const query = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE) })
      if (ownerId) query.set('owner_id', ownerId)
      if (statusFilter) query.set('status', statusFilter)
      const data = isQueue
        ? await fetchJsonOrThrow<TicketQueueResponse>(`${endpoint}?${query}`, options, 'Unable to load support tickets')
        : await fetchJsonOrThrow<TicketListResponse>(`${endpoint}/${encodeURIComponent(userId)}`, options, 'Unable to load support tickets')
      if (signal?.aborted) return
      const items = data && ('items' in data ? data.items : data.tickets)
      if (!Array.isArray(items)) throw new Error('The support ticket list is unavailable.')
      const count = data.total ?? items.length
      const lastPage = Math.max(1, Math.ceil(count / PAGE_SIZE))
      if (isQueue && page > lastPage) {
        changeQueuePage(lastPage)
        return
      }
      setTickets(items)
      setSelectedTicket(current => current && (items.find(ticket => ticket.id === current.id) ?? current))
      setTotal(count)
      setHasLoaded(true)
      setError('')
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
      setError(sanitizeErrorMessage(err instanceof Error ? err.message : 'Failed to load tickets.'))
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [changeQueuePage, isQueue, ownerId, page, statusFilter, userId])

  useEffect(() => {
    const controller = new AbortController()
    fetchTickets(controller.signal)
    return () => controller.abort()
  }, [fetchTickets, listRevision])

  useEffect(() => () => updateRequest.current?.abort(), [])

  const updateStatus = async (ticket: SupportTicket, status: TicketUpdate) => {
    if (!isQueue || loading || updateRequest.current) return
    const controller = new AbortController()
    updateRequest.current = controller
    setUpdatingTicket(ticket.id)
    setActionNotice(null)
    try {
      const updated = await fetchJsonOrThrow<SupportTicket>(
        `${API_BASE_URL}/api/support-tickets/${encodeURIComponent(ticket.id)}/status`,
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${getAuthToken()}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ status }),
          signal: controller.signal,
        },
        'Unable to update the ticket',
      )
      if (controller.signal.aborted) return
      setTickets(current => current.map(item => item.id === ticket.id ? { ...item, ...updated } : item))
      setSelectedTicket(current => current?.id === ticket.id ? { ...current, ...updated } : current)
      setActionNotice({ type: 'success', message: status === 'resolved' ? 'Ticket resolved.' : 'Ticket marked in progress.' })
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) (detailRef.current ?? listRef.current)?.focus()
      })
    } catch (err) {
      if (controller.signal.aborted) return
      setActionNotice({ type: 'error', message: sanitizeErrorMessage(err instanceof Error ? err.message : 'Unable to update the ticket.') })
    } finally {
      updateRequest.current = null
      if (!controller.signal.aborted) {
        setUpdatingTicket(null)
        setListRevision(revision => revision + 1)
      }
    }
  }

  const renderActions = (ticket: SupportTicket) => {
    if (!isQueue) return null
    const canStart = ['open', 'submitted'].includes(ticket.status)
    if (!canStart && ticket.status !== 'in_progress') return null
    return (
      <div className="flex flex-wrap items-center gap-2">
        {canStart && (
          <button type="button" className="soc-btn-primary aria-disabled:opacity-60" onClick={() => void updateStatus(ticket, 'in_progress')}
            aria-label={`Start progress: ${stripCategoryPrefix(ticket.subject)}`} aria-disabled={!!updatingTicket || loading}>
            Start progress
          </button>
        )}
        <button type="button" className="soc-btn soc-btn-success aria-disabled:opacity-60" onClick={() => void updateStatus(ticket, 'resolved')}
          aria-label={`Resolve: ${stripCategoryPrefix(ticket.subject)}`} aria-disabled={!!updatingTicket || loading}>
          Resolve
        </button>
        {updatingTicket === ticket.id && <span role="status" className="text-sm text-text-secondary">Updating…</span>}
      </div>
    )
  }

  const categoryInvalid = touched.category && !category
  const subjectInvalid = touched.subject && !subject.trim()
  const descriptionInvalid = touched.description && description.trim().length < 10

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setTouched({ category: true, subject: true, description: true })

    if (!canCreate || submitPending.current) return
    if (!category || !subject.trim() || description.trim().length < 10) {
      const invalidField = !category ? 'category' : !subject.trim() ? 'subject' : 'description'
      const form = e.currentTarget
      requestAnimationFrame(() => form.querySelector<HTMLElement>(`#ticket-${invalidField}`)?.focus())
      return
    }

    submitPending.current = true
    setSubmitting(true)
    setSubmitError('')
    setSubmitSuccess('')

    const formattedSubject = `[${category}] ${subject.trim()}`

    try {
      const token = getAuthToken()
      await fetchJsonOrThrow<CreateTicketResponse>(
        `${API_BASE_URL}/api/support-tickets`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ guard_id: userId, subject: formattedSubject, message: description.trim() }),
        },
        'Failed to create support ticket',
      )

      setSubmitSuccess('Ticket submitted successfully.')
      setCategory('')
      setSubject('')
      setDescription('')
      setTouched({ category: false, subject: false, description: false })

      setListRevision((revision) => revision + 1)
      setPage(1)
      setView('list')
      requestAnimationFrame(() => listRef.current?.focus())
    } catch (err) {
      setSubmitError(sanitizeErrorMessage(err instanceof Error ? err.message : 'Failed to submit ticket.'))
    } finally {
      submitPending.current = false
      setSubmitting(false)
    }
  }

  const switchToCreate = () => {
    setSubmitError('')
    setSubmitSuccess('')
    setView('create')
    requestAnimationFrame(() => categoryRef.current?.focus())
  }

  const switchToList = () => {
    setSubmitError('')
    setSubmitSuccess('')
    setSelectedTicket(null)
    setView('list')
    requestAnimationFrame(() => listRef.current?.focus())
  }

  const switchToDetail = (ticket: SupportTicket) => {
    setSelectedTicket(ticket)
    setView('detail')
    requestAnimationFrame(() => detailRef.current?.focus())
  }

  return (
    <div className="guard-section-frame">
      <SectionHeader
        title="Support Tickets"
        subtitle={isQueue && ownerId !== userId ? 'Review support requests and update their status' : 'Submit and track support requests'}
        actions={
          view === 'list' ? canCreate && (
            <button
              type="button"
              onClick={switchToCreate}
              className="soc-btn-primary min-h-11 px-4 py-2"
            >
              New Ticket
            </button>
          ) : (
            <button
              type="button"
              onClick={switchToList}
              className="soc-btn-neutral"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to tickets
            </button>
          )
        }
      />

      {view !== 'create' && actionNotice && (
        <p className={actionNotice.type === 'error' ? 'soc-alert-error mb-4' : 'soc-alert-success mb-4'}
          role={actionNotice.type === 'error' ? 'alert' : 'status'}>{actionNotice.message}</p>
      )}

      {view === 'detail' && selectedTicket ? (
        <div ref={detailRef} tabIndex={-1} aria-label="Ticket detail">
          <DashboardCard>
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {extractCategory(selectedTicket.subject) && (
                  <span className="rounded border border-border-subtle bg-surface px-2 py-0.5 text-xs text-text-secondary">
                    {extractCategory(selectedTicket.subject)}
                  </span>
                )}
                <span className={`rounded px-2.5 py-1 text-xs font-semibold ${statusBadgeClasses(selectedTicket.status)}`}>
                  {statusLabel(selectedTicket.status)}
                </span>
              </div>

              <h3 className="wrap-anywhere text-base font-semibold text-text-primary">
                {stripCategoryPrefix(selectedTicket.subject)}
              </h3>

              <p className="whitespace-pre-wrap wrap-anywhere text-sm text-text-secondary">{selectedTicket.message}</p>

              <div className="flex flex-wrap gap-4 text-xs text-text-tertiary">
                {selectedTicket.requester_name && <span>Submitted by {selectedTicket.requester_name}</span>}
                <span>Created: {formatDate(selectedTicket.created_at)}</span>
                {selectedTicket.updated_at && selectedTicket.updated_at !== selectedTicket.created_at && (
                  <span>Updated: {formatDate(selectedTicket.updated_at)}</span>
                )}
              </div>

              {selectedTicket.status.toLowerCase() === 'resolved' && (
                <div className="soc-alert-success" role="status">
                  This ticket has been resolved.
                </div>
              )}

              <StatusTimeline status={selectedTicket.status} />
              {renderActions(selectedTicket)}
            </div>
          </DashboardCard>
        </div>
      ) : view === 'list' ? (
        <div ref={listRef} tabIndex={-1} aria-label="Ticket list">
          {submitSuccess && (
            <div className="soc-alert-success mb-4" role="status">
              {submitSuccess}
            </div>
          )}
          {isQueue && (
            <div className="mb-4 max-w-xs">
              <label htmlFor="support-ticket-status" className="soc-form-label">Status</label>
              <select id="support-ticket-status" className="soc-form-control w-full" value={statusFilter}
                onChange={event => {
                  setStatusFilter(event.target.value)
                  setTotal(0)
                  changeQueuePage(1)
                }}>
                {QUEUE_STATUSES.map(status => <option key={status} value={status}>{status ? statusLabel(status) : 'All statuses'}</option>)}
              </select>
            </div>
          )}

          {error && (
            <DashboardCard>
              <div className="flex flex-wrap items-center gap-3">
                <p className="soc-alert-error flex-1" role="alert">{error}</p>
                <button
                  type="button"
                  onClick={() => setListRevision((revision) => revision + 1)}
                  disabled={loading}
                  className="soc-btn-secondary"
                >
                  Retry support tickets
                </button>
              </div>
            </DashboardCard>
          )}
          {loading && !hasLoaded ? (
            <LoadingSkeleton variant="table" />
          ) : tickets.length === 0 ? !error && (
            <EmptyState
              icon={MessageSquare}
              title="No support tickets"
              subtitle={statusFilter ? 'Try a different status.' : isQueue && ownerId !== userId ? 'There are no tickets for this selection.' : 'Use New Ticket to ask for help.'}
            />
          ) : (
            <ul className="space-y-2" aria-label="Support tickets">
              {tickets.map((ticket) => {
                const cat = extractCategory(ticket.subject)
                const displaySubject = stripCategoryPrefix(ticket.subject)
                return (
                  <li key={ticket.id} className={isQueue ? 'rounded-lg border border-border bg-surface' : undefined}>
                    <button
                      type="button"
                      onClick={() => switchToDetail(ticket)}
                      className={`flex w-full items-start gap-3 rounded-lg bg-surface p-3 text-left transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${isQueue ? '' : 'border border-border hover:border-border-elevated'}`}
                    >
                      <span className="min-w-0 flex-1 space-y-2">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="wrap-anywhere text-sm font-semibold text-text-primary">{displaySubject}</span>
                          {cat && (
                            <span className="rounded border border-border-subtle bg-surface px-2 py-0.5 text-xs text-text-secondary">
                              {cat}
                            </span>
                          )}
                          <span className={`rounded px-2 py-0.5 text-xs font-semibold ${statusBadgeClasses(ticket.status)}`}>
                            {statusLabel(ticket.status)}
                          </span>
                        </span>
                        <span className="block wrap-anywhere text-sm text-text-secondary">{truncateMessage(ticket.message)}</span>
                        {ticket.requester_name && <span className="block wrap-anywhere text-xs text-text-secondary">Submitted by {ticket.requester_name}</span>}
                        <time className="block text-xs tabular-nums text-text-secondary" dateTime={ticket.created_at}>{formatDate(ticket.created_at)}</time>
                      </span>
                      <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
                    </button>
                    {isQueue && <div className="px-3 pb-2 empty:hidden">{renderActions(ticket)}</div>}
                  </li>
                )
              })}
            </ul>
          )}
          {isQueue && total > PAGE_SIZE && (
            <Pagination label="Support ticket pages" page={page} pageCount={Math.ceil(total / PAGE_SIZE)}
              loading={loading} onPageChange={changeQueuePage} summary={`${total} tickets`} className="mt-4" />
          )}
        </div>
      ) : (
        <DashboardCard title="Create Support Ticket">
          <form onSubmit={handleSubmit} noValidate>
            <div className="space-y-4">
              {submitError && (
                <div className="soc-alert-error" role="alert">
                  {submitError}
                </div>
              )}

              <div>
                <label htmlFor="ticket-category" className="soc-form-label">
                  Category <span aria-hidden="true">*</span>
                </label>
                <select
                  id="ticket-category"
                  ref={categoryRef}
                  value={category}
                  onChange={(e) => setCategory(e.target.value as Category)}
                  onBlur={() => setTouched((p) => ({ ...p, category: true }))}
                  aria-required="true"
                  aria-invalid={categoryInvalid || undefined}
                  aria-describedby={categoryInvalid ? 'category-error' : undefined}
                  className="soc-form-control w-full aria-invalid:border-danger-border"
                >
                  <option value="">Select a category</option>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                {categoryInvalid && (
                  <p id="category-error" className="mt-1 text-sm text-danger-text">Please select a category.</p>
                )}
              </div>

              <div>
                <label htmlFor="ticket-subject" className="soc-form-label">
                  Subject <span aria-hidden="true">*</span>
                </label>
                <input
                  id="ticket-subject"
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  onBlur={() => setTouched((p) => ({ ...p, subject: true }))}
                  aria-required="true"
                  aria-invalid={subjectInvalid || undefined}
                  aria-describedby={subjectInvalid ? 'subject-error' : undefined}
                  className="soc-form-control w-full aria-invalid:border-danger-border"
                />
                {subjectInvalid && (
                  <p id="subject-error" className="mt-1 text-sm text-danger-text">Subject is required.</p>
                )}
              </div>

              <div>
                <label htmlFor="ticket-description" className="soc-form-label">
                  Description <span aria-hidden="true">*</span>
                </label>
                <textarea
                  id="ticket-description"
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  onBlur={() => setTouched((p) => ({ ...p, description: true }))}
                  aria-required="true"
                  aria-invalid={descriptionInvalid || undefined}
                  aria-describedby={descriptionInvalid ? 'description-error' : undefined}
                  className="soc-form-control w-full aria-invalid:border-danger-border"
                />
                {descriptionInvalid && (
                  <p id="description-error" className="mt-1 text-sm text-danger-text">Description must be at least 10 characters.</p>
                )}
              </div>

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="soc-btn soc-btn-primary"
                >
                  {submitting ? 'Submitting...' : 'Submit Ticket'}
                </button>
                <button
                  type="button"
                  onClick={switchToList}
                  disabled={submitting}
                  className="soc-btn soc-btn-neutral"
                >
                  Cancel
                </button>
              </div>
            </div>
          </form>
        </DashboardCard>
      )}
    </div>
  )
}

export default SupportTickets
