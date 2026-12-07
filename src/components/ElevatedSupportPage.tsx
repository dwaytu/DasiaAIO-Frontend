import { useEffect, useState } from 'react'
import { API_BASE_URL } from '../config'
import { getSidebarNav } from '../config/navigation'
import type { User } from '../context/AuthContext'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'
import SupportTickets from './guards/SupportTickets'
import OperationalShell from './layout/OperationalShell'
import SearchableSelect from './shared/SearchableSelect'

interface GuardTicketOwner {
  id: string
  username: string
  full_name?: string
  guard_code?: string | null
}

interface Props {
  user: User
  onLogout: () => void
  onViewChange: (view: string) => void
}

const ALL_TICKETS = 'all'

export default function ElevatedSupportPage({ user, onLogout, onViewChange }: Props) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [ownerId, setOwnerId] = useState(ALL_TICKETS)
  const [guards, setGuards] = useState<GuardTicketOwner[]>([])
  const [error, setError] = useState('')
  const [loadingRoster, setLoadingRoster] = useState(true)
  const [rosterVersion, setRosterVersion] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setLoadingRoster(true)
    setError('')
    void fetchJsonOrThrow<GuardTicketOwner[]>(`${API_BASE_URL}/api/guards`, {
      headers: getAuthHeaders(),
      signal: controller.signal,
    }, 'Unable to load the guard roster.').then((result) => {
      if (controller.signal.aborted) return
      if (!Array.isArray(result)) throw new Error('Guard roster unavailable.')
      setGuards(result)
    }).catch(() => {
      if (!controller.signal.aborted) setError('Unable to load the guard roster.')
    }).finally(() => {
      if (!controller.signal.aborted) setLoadingRoster(false)
    })
    return () => controller.abort()
  }, [rosterVersion])

  return (
    <OperationalShell
      user={user}
      title="Support Tickets"
      navItems={getSidebarNav(user.role)}
      activeView="support"
      onNavigate={onViewChange}
      onLogout={onLogout}
      mobileMenuOpen={mobileMenuOpen}
      onMenuOpen={() => setMobileMenuOpen(true)}
      onMenuClose={() => setMobileMenuOpen(false)}
      onLogoClick={() => onViewChange('dashboard')}
    >
      <div className="mx-auto w-full max-w-5xl space-y-5">
        <section className="space-y-2 border-b border-border-subtle pb-3" aria-label="Ticket owner filter">
          <div className="max-w-lg">
          <SearchableSelect
            id="ticket-owner"
            label="View tickets for"
            placeholder="Search by guard name or ID"
            helperText="View the full queue, your own tickets, or tickets from a specific guard."
            emptyMessage="No accounts available."
            noResultsMessage={() => 'No matching guards.'}
            value={ownerId}
            onChange={setOwnerId}
            options={[
              { id: ALL_TICKETS, value: ALL_TICKETS, label: 'All tickets' },
              { id: user.id, value: user.id, label: 'My tickets' },
              ...guards.map((guard) => ({
                id: guard.id,
                value: guard.id,
                label: guard.full_name || guard.username,
                searchValues: [guard.guard_code, guard.username],
              })),
            ]}
          />
          </div>
          {loadingRoster && <p className="text-sm text-text-secondary" role="status">Loading guard roster…</p>}
          {error && (
            <div className="space-y-2">
              <p className="soc-alert-error text-sm" role="alert">{error} All tickets and My tickets are still available.</p>
              <button type="button" disabled={loadingRoster} className="soc-btn-secondary" onClick={() => setRosterVersion((version) => version + 1)}>Retry guard roster</button>
            </div>
          )}
        </section>
        <SupportTickets
          key={ownerId}
          userId={user.id}
          staffQueue={{ ownerId: ownerId === ALL_TICKETS ? undefined : ownerId }}
        />
      </div>
    </OperationalShell>
  )
}
