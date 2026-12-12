import { FC, FormEvent, type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { KeyRound, MapPin, Pencil, Plus, Search, Shield, Trash2, Truck, Users } from 'lucide-react'
import { API_BASE_URL } from '../../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../../utils/api'
import { ACCOUNT_PASSWORD_RULES, accountPasswordError } from '../../utils/accountPassword'
import { logError } from '../../utils/logger'
import { useOperationalMapData, ClientSiteInput } from '../../hooks/useOperationalMapData'
import { useAuth } from '../../hooks/useAuth'
import { useFirearmInventorySummary } from '../../hooks/useFirearmInventorySummary'
import { normalizeRole, Role } from '../../types/auth'
import EmptyState from '../shared/EmptyState'
import ConfirmationDialog from '../shared/ConfirmationDialog'
import LoadingSkeleton from '../shared/LoadingSkeleton'
import SentinelModal from '../shared/SentinelModal'
import Pagination from '../shared/Pagination'
import CompactRecord from '../shared/CompactRecord'
import FirearmCustodyReviewAction, { applyFirearmCustodyReview } from '../shared/FirearmCustodyReviewAction'
import EditUserModal from '../EditUserModal'
import CreateGuardAccountModal from './CreateGuardAccountModal'
import GuardPasswordModal from './GuardPasswordModal'
import WorkbookExportButton from '../shared/WorkbookExportButton'
import { downloadResourceWorkbook, RESOURCE_WORKBOOKS, ResourceWorkbookRecord } from '../../utils/mdrResourceWorkbook'

type ManageTab = 'guards' | 'accounts' | 'firearms' | 'vehicles' | 'clients'

interface ResourceManagementPanelProps {
  users: any[]
  accountDirectory?: React.ReactNode
  directoryLoading?: boolean
  directoryError?: string
  onRetryDirectory?: () => void
  onDeleteUser: (id: string, email: string) => void
  onUsersChanged?: () => Promise<void> | void
  canManageGuardAccounts: boolean
  canDeleteGuardAccounts: boolean
  isSupervisorViewer: boolean
}

interface Firearm {
  id: string
  serialNumber: string
  model: string
  caliber: string
  status: string
  custodyReview?: boolean
  returnedToHeadquarters?: boolean
  custodyReviewApprovedAt?: string | null
  updatedAt?: string
  activeCustody?: boolean
  licenseExpiryDate?: string | null
  lastMaintenance?: string
}

interface FirearmListResponse {
  total?: number
  page?: number
  pageSize?: number
  firearms?: Firearm[]
}

interface ArmoredCar {
  id: string
  license_plate: string
  plate_number?: string | null
  model: string
  manufacturer: string
  status: string
}

type UserCreateRole = 'guard' | 'supervisor' | 'admin' | 'superadmin'

const CREATABLE_ROLES_BY_VIEWER: Record<Role, UserCreateRole[]> = {
  superadmin: ['admin', 'supervisor', 'guard'],
  admin: ['supervisor', 'guard'],
  supervisor: ['guard'],
  guard: [],
}

const USER_ROLE_LABEL: Record<UserCreateRole, string> = {
  superadmin: 'Superadmin',
  admin: 'Admin',
  supervisor: 'Supervisor',
  guard: 'Guard',
}

type UserCreationFormState = {
  fullName: string
  username: string
  email: string
  password: string
  phoneNumber: string
  role: UserCreateRole
  licenseNumber: string
  licenseIssuedDate: string
  licenseExpiryDate: string
}

type UserCreationField = keyof UserCreationFormState

type UserCreationErrors = Partial<Record<UserCreationField, string>>

const GUARD_PAGE_SIZE = 10
const FIREARM_PAGE_SIZE = 50

const toDateInputValue = (value?: string | null) => value ? value.slice(0, 10) : ''
const emptyClientSite = (): ClientSiteInput => ({ name: '', latitude: 7.4478, longitude: 125.8078, address: '' })

const TAB_CONFIG: { key: ManageTab; label: string; icon: FC<{ className?: string }> }[] = [
  { key: 'guards', label: 'Guards', icon: Users },
  { key: 'accounts', label: 'Accounts', icon: KeyRound },
  { key: 'firearms', label: 'Firearms', icon: Shield },
  { key: 'vehicles', label: 'Vehicles', icon: Truck },
  { key: 'clients', label: 'Client Sites', icon: MapPin },
]

const ResourceManagementPanel: FC<ResourceManagementPanelProps> = ({
  users,
  accountDirectory,
  directoryLoading,
  directoryError,
  onRetryDirectory,
  onDeleteUser,
  onUsersChanged,
  canManageGuardAccounts,
  canDeleteGuardAccounts,
  isSupervisorViewer,
}) => {
  const [selectedTab, setSelectedTab] = useState<ManageTab>('guards')
  const [focusedTab, setFocusedTab] = useState<ManageTab | null>(null)
  const tabGroupId = useId()
  const tabs = TAB_CONFIG.filter(({ key }) => key !== 'accounts' || Boolean(accountDirectory))
  const activeTab = tabs.some(({ key }) => key === selectedTab) ? selectedTab : 'guards'
  const focusableTab = tabs.some(({ key }) => key === focusedTab) ? focusedTab : activeTab
  const tabId = (key: ManageTab) => `${tabGroupId}-tab-${key}`
  const panelId = (key: ManageTab) => `${tabGroupId}-panel-${key}`

  const moveTabFocus = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1
    const nextIndex = {
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowRight: index === last ? 0 : index + 1,
      Home: 0,
      End: last,
    }[event.key]
    if (nextIndex === undefined) return
    event.preventDefault()
    document.getElementById(tabId(tabs[nextIndex].key))?.focus()
  }
  const { user } = useAuth()
  const role = normalizeRole(user?.role)
  const canExport = role === 'admin' || role === 'superadmin'
  const directoryTab = activeTab === 'guards' || activeTab === 'accounts'
  const workbookKind = activeTab === 'clients' ? 'client_sites' : activeTab
  const exportTab = async () => {
    const records = await fetchJsonOrThrow<ResourceWorkbookRecord[]>(
      `${API_BASE_URL}/api/mdr/resource-workbook/${workbookKind}`,
      { headers: getAuthHeaders(), cache: 'no-store' },
      'Unable to export these resource records.',
    )
    await downloadResourceWorkbook(workbookKind, records)
  }

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border-subtle pb-2">
        <div role="tablist" className="grid w-full grid-cols-3 gap-1 sm:flex sm:w-auto sm:flex-wrap" aria-label="Resource tabs"
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusedTab(null) }}>
          {tabs.map(({ key, label, icon: Icon }, index) => (
            <button
              key={key}
              type="button"
              id={tabId(key)}
              role="tab"
              tabIndex={focusableTab === key ? 0 : -1}
              aria-selected={activeTab === key}
              aria-controls={panelId(key)}
              onFocus={() => setFocusedTab(key)}
              onKeyDown={(event) => moveTabFocus(event, index)}
              onClick={() => setSelectedTab(key)}
              className="soc-btn-utility soc-resource-tab min-w-0 px-1.5 text-xs sm:px-3 sm:text-sm"
            >
              <Icon className="hidden h-4 w-4 sm:block" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
        {canExport && (
          <div key={activeTab} className="flex flex-wrap items-center gap-2">
            <WorkbookExportButton
              className="soc-btn-secondary"
              title={`Export ${RESOURCE_WORKBOOKS[workbookKind].label} for MDR import`}
              onExport={exportTab}
            />
          </div>
        )}
      </div>
      {tabs.map(({ key }) => (
        <div key={key} role="tabpanel" id={panelId(key)} aria-labelledby={tabId(key)} hidden={activeTab !== key}
          tabIndex={activeTab === key ? 0 : undefined} className="space-y-3 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
          {activeTab === key && <>
            {isSupervisorViewer && directoryTab && <p className="text-sm text-text-secondary">Limited management access: supervisors can update guard accounts. Account deletion requires an administrator.</p>}
            {directoryTab && directoryError && <div className="soc-alert-error flex flex-wrap items-center justify-between gap-2" role="alert">
              <p>{directoryError}</p>
              {onRetryDirectory && <button type="button" className="soc-btn-secondary" onClick={onRetryDirectory} disabled={directoryLoading}>Retry accounts</button>}
            </div>}
            {directoryTab && directoryLoading && <LoadingSkeleton variant="table" />}
            {key === 'guards' && !directoryLoading && (!directoryError || users.length > 0) && (
              <GuardsTab
                users={users}
                onDeleteUser={onDeleteUser}
                onUsersChanged={onUsersChanged}
                canManageGuardAccounts={canManageGuardAccounts}
                canDeleteGuardAccounts={canDeleteGuardAccounts}
              />
            )}
            {key === 'accounts' && !directoryLoading && (!directoryError || users.length > 0) && accountDirectory}
            {key === 'firearms' && <FirearmsTab />}
            {key === 'vehicles' && <VehiclesTab />}
            {key === 'clients' && <ClientSitesTab />}
          </>}
        </div>
      ))}
    </div>
  )
}

const GuardsTab: FC<{
  users: any[]
  onDeleteUser: (id: string, email: string) => void
  onUsersChanged?: () => Promise<void> | void
  canManageGuardAccounts: boolean
  canDeleteGuardAccounts: boolean
}> = ({ users, onDeleteUser, onUsersChanged, canManageGuardAccounts, canDeleteGuardAccounts }) => {
  const { user: currentUser } = useAuth()
  const guards = users.filter(
    (u) => (u.role || '').toLowerCase() === 'guard' || (u.role || '').toLowerCase() === 'user'
  )
  const [searchInput, setSearchInput] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const filteredGuards = useMemo(() => {
    const normalizedSearch = searchTerm.trim().toLowerCase()
    if (!normalizedSearch) return guards

    return guards.filter((guard) => [
      guard.full_name,
      guard.username,
      guard.email,
      guard.phone_number,
      guard.guard_code,
      guard.guard_number,
      guard.license_number,
    ].some((value) => String(value ?? '').toLowerCase().includes(normalizedSearch)))
  }, [guards, searchTerm])
  const pageCount = Math.max(1, Math.ceil(filteredGuards.length / GUARD_PAGE_SIZE))
  const visibleGuards = filteredGuards.slice(
    (currentPage - 1) * GUARD_PAGE_SIZE,
    currentPage * GUARD_PAGE_SIZE,
  )
  const firstVisibleGuard = filteredGuards.length === 0 ? 0 : (currentPage - 1) * GUARD_PAGE_SIZE + 1
  const lastVisibleGuard = Math.min(currentPage * GUARD_PAGE_SIZE, filteredGuards.length)
  const viewerRole = useMemo(() => normalizeRole(currentUser?.role), [currentUser?.role])
  const canManageGuardPassword = viewerRole === 'admin' || viewerRole === 'superadmin'
  const creatableRoles: UserCreateRole[] = viewerRole == null ? [] : CREATABLE_ROLES_BY_VIEWER[viewerRole]
  const nonGuardCreatableRoles = useMemo<UserCreateRole[]>(
    () => creatableRoles.filter((role) => role !== 'guard'),
    [creatableRoles],
  )
  const canCreateGuardAccount = creatableRoles.includes('guard')
  const [isAddUserOpen, setIsAddUserOpen] = useState(false)
  const [isCreateGuardOpen, setIsCreateGuardOpen] = useState(false)
  const [isSubmittingUser, setIsSubmittingUser] = useState(false)
  const [formErrors, setFormErrors] = useState<UserCreationErrors>({})
  const [createError, setCreateError] = useState('')
  const [createSuccess, setCreateSuccess] = useState('')
  const [editUser, setEditUser] = useState<any>(null)
  const [passwordUser, setPasswordUser] = useState<any>(null)
  const [selectedGuard, setSelectedGuard] = useState<any>(null)
  const hasExplicitAccountStatus = typeof selectedGuard?.status === 'string' && selectedGuard.status.trim().length > 0
  const accountStatus = hasExplicitAccountStatus ? selectedGuard.status.trim() : ''
  // Authentication treats a NULL status as active for legacy user records.
  const accountStatusLabel = !hasExplicitAccountStatus
    ? selectedGuard?.status == null ? 'Active (legacy default)' : 'Unknown'
    : accountStatus[0].toUpperCase() + accountStatus.slice(1).toLowerCase()
  const [guardPendingRemoval, setGuardPendingRemoval] = useState<any>(null)
  const [newUser, setNewUser] = useState<UserCreationFormState>({
    fullName: '',
    username: '',
    email: '',
    password: '',
    phoneNumber: '',
    role: nonGuardCreatableRoles[0] || 'guard',
    licenseNumber: '',
    licenseIssuedDate: '',
    licenseExpiryDate: '',
  })
  const nameInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (nonGuardCreatableRoles.length > 0 && !nonGuardCreatableRoles.includes(newUser.role)) {
      setNewUser((prev) => ({ ...prev, role: nonGuardCreatableRoles[0] }))
    }
  }, [nonGuardCreatableRoles, newUser.role])

  useEffect(() => {
    setCurrentPage((page) => Math.min(page, pageCount))
  }, [pageCount])

  const handleSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSearchTerm(searchInput)
    setCurrentPage(1)
  }

  const clearSearch = () => {
    setSearchInput('')
    setSearchTerm('')
    setCurrentPage(1)
  }

  useEffect(() => {
    if (!isAddUserOpen) return

    const previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const focusTimer = window.setTimeout(() => {
      nameInputRef.current?.focus()
    }, 0)

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmittingUser) {
        setIsAddUserOpen(false)
      }
    }

    window.addEventListener('keydown', handleEscape)

    return () => {
      window.clearTimeout(focusTimer)
      window.removeEventListener('keydown', handleEscape)
      document.body.style.overflow = previousBodyOverflow
    }
  }, [isAddUserOpen, isSubmittingUser])

  const openAddUserModal = () => {
    if (nonGuardCreatableRoles.length === 0) return
    setFormErrors({})
    setCreateError('')
    setNewUser({
      fullName: '',
      username: '',
      email: '',
      password: '',
      phoneNumber: '',
      role: nonGuardCreatableRoles[0],
      licenseNumber: '',
      licenseIssuedDate: '',
      licenseExpiryDate: '',
    })
    setIsAddUserOpen(true)
  }

  const closeAddUserModal = () => {
    if (isSubmittingUser) return
    setIsAddUserOpen(false)
    setFormErrors({})
    setCreateError('')
  }

  const validateAddUserForm = (): UserCreationErrors => {
    const nextErrors: UserCreationErrors = {}
    const trimmedFullName = newUser.fullName.trim()
    const trimmedUsername = newUser.username.trim()
    const trimmedEmail = newUser.email.trim()
    const trimmedPhoneNumber = newUser.phoneNumber.trim()
    const trimmedLicenseNumber = newUser.licenseNumber.trim()

    if (!trimmedFullName) {
      nextErrors.fullName = 'Full name is required.'
    }

    if (!trimmedUsername) {
      nextErrors.username = 'Username is required.'
    } else if (trimmedUsername.length < 3) {
      nextErrors.username = 'Username must be at least 3 characters.'
    } else if (!/^[A-Za-z0-9_]+$/.test(trimmedUsername)) {
      nextErrors.username = 'Username can only include letters, numbers, and underscores.'
    }

    if (!trimmedEmail) {
      nextErrors.email = 'Email is required.'
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      nextErrors.email = 'Enter a valid email address.'
    }

    if (!trimmedPhoneNumber) {
      nextErrors.phoneNumber = 'Phone number is required.'
    }

    const passwordError = accountPasswordError(newUser.password)
    if (passwordError) nextErrors.password = passwordError

    if (!creatableRoles.includes(newUser.role)) {
      nextErrors.role = 'Select an allowed role for your account permissions.'
    }

    if (newUser.role === 'guard') {
      if (!trimmedLicenseNumber) {
        nextErrors.licenseNumber = 'License number is required for guard accounts.'
      }

      if (!newUser.licenseIssuedDate) {
        nextErrors.licenseIssuedDate = 'License issue date is required for guard accounts.'
      }

      if (!newUser.licenseExpiryDate) {
        nextErrors.licenseExpiryDate = 'License expiry date is required for guard accounts.'
      }
    }

    return nextErrors
  }

  const handleCreateUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setCreateError('')
    setCreateSuccess('')

    const nextErrors = validateAddUserForm()
    if (Object.keys(nextErrors).length > 0) {
      setFormErrors(nextErrors)
      return
    }

    setFormErrors({})
    setIsSubmittingUser(true)

    try {
      await fetchJsonOrThrow<any>(
        `${API_BASE_URL}/api/users`,
        {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            fullName: newUser.fullName.trim(),
            username: newUser.username.trim(),
            email: newUser.email.trim(),
            password: newUser.password,
            phoneNumber: newUser.phoneNumber.trim(),
            role: newUser.role,
            ...(newUser.role === 'guard' && {
              licenseNumber: newUser.licenseNumber.trim(),
              licenseIssuedDate: new Date(newUser.licenseIssuedDate).toISOString(),
              licenseExpiryDate: new Date(newUser.licenseExpiryDate).toISOString(),
            }),
          }),
        },
        'Failed to create user',
      )

      if (onUsersChanged) {
        await Promise.resolve(onUsersChanged())
      }

      setCreateSuccess('User created successfully.')
      setIsAddUserOpen(false)
      setNewUser({
        fullName: '',
        username: '',
        email: '',
        password: '',
        phoneNumber: '',
        role: nonGuardCreatableRoles[0] || 'guard',
        licenseNumber: '',
        licenseIssuedDate: '',
        licenseExpiryDate: '',
      })
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create user')
    } finally {
      setIsSubmittingUser(false)
    }
  }

  const handleSaveEditUser = async (updatedData: Record<string, unknown>) => {
    if (!editUser) return

    await fetchJsonOrThrow<any>(
      `${API_BASE_URL}/api/users/${editUser.id}`,
      {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(updatedData),
      },
      'Failed to update user',
    )

    if (onUsersChanged) {
      await Promise.resolve(onUsersChanged())
    }

    setEditUser(null)
  }

  if (!canManageGuardAccounts) {
    return (
      <section className="table-glass rounded p-6">
        <EmptyState icon={Users} title="Insufficient permissions" subtitle="You do not have permission to manage users" />
      </section>
    )
  }

  const canViewGuardDetails = canManageGuardAccounts || canManageGuardPassword || canDeleteGuardAccounts
  const guardLicense = (guard: typeof visibleGuards[number]) => guard.license_number ? (
    <span className="block">
      {guard.license_number}
      {guard.license_expiry_date && (
        <span className="mt-1 block text-xs text-text-tertiary">Expires {new Date(guard.license_expiry_date).toLocaleDateString()}</span>
      )}
    </span>
  ) : 'Not provided'
  const guardActions = (guard: typeof visibleGuards[number]) => canViewGuardDetails && (
    <button type="button" onClick={() => setSelectedGuard(guard)} className="soc-btn soc-btn-neutral min-h-11 px-3"
      aria-label={`View details for ${guard.full_name || guard.username}`}>
      View details
    </button>
  )

  return (
    <section className="soc-surface overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-border-subtle bg-surface-elevated/30 p-3 md:flex-row md:items-end md:justify-between md:p-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="soc-section-title">Guard roster</h2>
            <span className="soc-chip border border-info-border bg-info-bg text-info-text">{guards.length} guard {guards.length === 1 ? 'account' : 'accounts'}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {createSuccess && (
            <span className="rounded border border-success-border bg-success-bg px-3 py-2 text-xs font-semibold text-success-text" role="status">
              {createSuccess}
            </span>
          )}
          {canCreateGuardAccount && (
            <button
              type="button"
              onClick={() => setIsCreateGuardOpen(true)}
              className="soc-btn soc-btn-primary"
            >
              <Plus size={16} aria-hidden="true" />
              Add guard
            </button>
          )}
          {nonGuardCreatableRoles.length > 0 && (
            <button
              type="button"
              onClick={openAddUserModal}
              className="soc-btn-utility"
            >
              <Plus size={16} aria-hidden="true" />
              Add staff account
            </button>
          )}
        </div>
      </div>

      <div className="p-3 md:p-4">
        {createError && (
          <div className="soc-alert-error mb-4 text-sm" role="alert">
            {createError}
          </div>
        )}

        {guards.length > 0 && (
          <form onSubmit={handleSearch} className="mb-3 flex items-center gap-2 border-b border-border-subtle pb-3" role="search">
            <label className="min-w-0 flex-1">
              <span className="sr-only">Search guard roster</span>
              <input
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Name, Guard ID, phone, email, or license"
                className="soc-field"
              />
            </label>
            <button type="submit" className="soc-btn-secondary min-w-11 p-2" aria-label="Search" title="Search guard roster">
              <Search size={18} aria-hidden="true" />
            </button>
            {searchTerm && (
              <button type="button" onClick={clearSearch} className="soc-btn soc-btn-neutral min-h-11">
                Clear
              </button>
            )}
          </form>
        )}

        {guards.length === 0 ? (
          <EmptyState icon={Users} title="No guards registered" subtitle="New accounts appear here as soon as they are registered." />
        ) : filteredGuards.length === 0 ? (
          <EmptyState icon={Search} title="No guards match your search" subtitle="Try a Guard ID, name, email, phone number, or license." actionLabel="Clear search" onAction={clearSearch} />
        ) : (
          <>
            <ul className="space-y-2 xl:hidden" aria-label="Registered guard personnel">
              {visibleGuards.map((guard) => (
                <CompactRecord key={guard.id} title={guard.full_name || guard.username} fields={[
                  { label: 'Guard ID', value: guard.guard_code || 'Pending assignment' },
                  { label: 'Email', value: guard.email || 'Not provided' },
                  { label: 'Phone', value: guard.phone_number || 'Not provided' },
                  { label: 'License', value: guardLicense(guard) },
                ]} actions={guardActions(guard)} />
              ))}
            </ul>
            <div className="soc-table-scroll hidden rounded-md border border-border-subtle xl:block"
              role="region" aria-label="Scroll guard personnel" tabIndex={0}>
              <table className="soc-register-table">
                <caption className="sr-only">Registered guard personnel</caption>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Email</th>
                    <th scope="col">Phone</th>
                    <th scope="col">License</th>
                    {canViewGuardDetails && <th scope="col">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {visibleGuards.map((guard) => (
                    <tr key={guard.id} className="border-b border-border-subtle last:border-b-0 hover:bg-surface-hover">
                      <td className="px-3 py-4">
                        <div className="flex items-center gap-3">
                          <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-info-border bg-info-bg text-xs font-black text-info-text">
                            {(guard.full_name || guard.username || '?').slice(0, 1).toUpperCase()}
                          </span>
                          <div className="min-w-0">
                            <p className="wrap-anywhere font-semibold text-text-primary">{guard.full_name || guard.username}</p>
                            <p className="mt-0.5 text-xs text-text-tertiary">{guard.guard_code ? `Guard ID: ${guard.guard_code}` : 'Guard ID pending assignment'}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-4 text-sm wrap-anywhere">{guard.email || 'Not provided'}</td>
                      <td className="px-3 py-4 text-sm tabular-nums wrap-anywhere">{guard.phone_number || 'Not provided'}</td>
                      <td className="px-3 py-4 text-sm wrap-anywhere">{guardLicense(guard)}</td>
                      {canViewGuardDetails && <td className="px-3 py-4 text-right">{guardActions(guard)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {pageCount > 1 ? (
              <Pagination label="Guard roster pagination" className="mt-4 border-t border-border-subtle pt-4"
                page={currentPage} pageCount={pageCount} onPageChange={setCurrentPage}
                previousLabel="Previous guard page" nextLabel="Next guard page"
                summary={`Showing ${firstVisibleGuard}–${lastVisibleGuard} of ${filteredGuards.length} guards`} />
            ) : (
              <p className="mt-4 border-t border-border-subtle pt-4 text-sm text-text-secondary">
                Showing {firstVisibleGuard}–{lastVisibleGuard} of {filteredGuards.length} guards
              </p>
            )}
          </>
        )}
      </div>

      <SentinelModal
        open={isAddUserOpen}
        onClose={closeAddUserModal}
        title="Add Account"
        subtitle="Create a non-guard account for personnel access."
      >
        <form onSubmit={handleCreateUser} className="space-y-4" noValidate>
              <div>
                <label htmlFor="add-user-name" className="mb-1 block text-sm font-semibold text-text-secondary">
                  Full Name <span aria-hidden="true" className="text-danger-text">*</span>
                </label>
                <input
                  id="add-user-name"
                  ref={nameInputRef}
                  type="text"
                  required
                  aria-required="true"
                  aria-invalid={formErrors.fullName ? 'true' : undefined}
                  aria-describedby={formErrors.fullName ? 'add-user-name-error' : undefined}
                  autoComplete="name"
                  value={newUser.fullName}
                  onChange={(event) => setNewUser((prev) => ({ ...prev, fullName: event.target.value }))}
                  className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)"
                />
                {formErrors.fullName && (
                  <p id="add-user-name-error" className="mt-1 text-xs text-danger-text">{formErrors.fullName}</p>
                )}
              </div>

              <div>
                <label htmlFor="add-user-username" className="mb-1 block text-sm font-semibold text-text-secondary">
                  Username <span aria-hidden="true" className="text-danger-text">*</span>
                </label>
                <input
                  id="add-user-username"
                  type="text"
                  required
                  aria-required="true"
                  aria-invalid={formErrors.username ? 'true' : undefined}
                  aria-describedby={formErrors.username ? 'add-user-username-error' : undefined}
                  autoComplete="username"
                  value={newUser.username}
                  onChange={(event) => setNewUser((prev) => ({ ...prev, username: event.target.value }))}
                  className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)"
                />
                {formErrors.username && (
                  <p id="add-user-username-error" className="mt-1 text-xs text-danger-text">{formErrors.username}</p>
                )}
              </div>

              <div>
                <label htmlFor="add-user-email" className="mb-1 block text-sm font-semibold text-text-secondary">
                  Email <span aria-hidden="true" className="text-danger-text">*</span>
                </label>
                <input
                  id="add-user-email"
                  type="email"
                  required
                  aria-required="true"
                  aria-invalid={formErrors.email ? 'true' : undefined}
                  aria-describedby={formErrors.email ? 'add-user-email-error' : undefined}
                  autoComplete="email"
                  value={newUser.email}
                  onChange={(event) => setNewUser((prev) => ({ ...prev, email: event.target.value }))}
                  className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)"
                />
                {formErrors.email && (
                  <p id="add-user-email-error" className="mt-1 text-xs text-danger-text">{formErrors.email}</p>
                )}
              </div>

              <div>
                <label htmlFor="add-user-password" className="mb-1 block text-sm font-semibold text-text-secondary">
                  Password <span aria-hidden="true" className="text-danger-text">*</span>
                </label>
                <input
                  id="add-user-password"
                  type="password"
                  required
                  aria-required="true"
                  aria-invalid={formErrors.password ? 'true' : undefined}
                  aria-describedby="add-user-password-description"
                  autoComplete="new-password"
                  value={newUser.password}
                  onChange={(event) => setNewUser((prev) => ({ ...prev, password: event.target.value }))}
                  className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)"
                />
                <p id="add-user-password-description" className={`mt-1 text-xs ${formErrors.password ? 'text-danger-text' : 'text-text-tertiary'}`}>
                  {formErrors.password ?? ACCOUNT_PASSWORD_RULES}
                </p>
              </div>

              <div>
                <label htmlFor="add-user-phone" className="mb-1 block text-sm font-semibold text-text-secondary">
                  Phone Number <span aria-hidden="true" className="text-danger-text">*</span>
                </label>
                <input
                  id="add-user-phone"
                  type="tel"
                  required
                  aria-required="true"
                  aria-invalid={formErrors.phoneNumber ? 'true' : undefined}
                  aria-describedby={formErrors.phoneNumber ? 'add-user-phone-error' : undefined}
                  autoComplete="tel"
                  value={newUser.phoneNumber}
                  onChange={(event) => setNewUser((prev) => ({ ...prev, phoneNumber: event.target.value }))}
                  className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)"
                />
                {formErrors.phoneNumber && (
                  <p id="add-user-phone-error" className="mt-1 text-xs text-danger-text">{formErrors.phoneNumber}</p>
                )}
              </div>

              <div>
                <label htmlFor="add-user-role" className="mb-1 block text-sm font-semibold text-text-secondary">
                  Role <span aria-hidden="true" className="text-danger-text">*</span>
                </label>
                <select
                  id="add-user-role"
                  required
                  aria-required="true"
                  aria-invalid={formErrors.role ? 'true' : undefined}
                  aria-describedby={formErrors.role ? 'add-user-role-error' : undefined}
                  value={newUser.role}
                  onChange={(event) => setNewUser((prev) => ({ ...prev, role: event.target.value as UserCreateRole }))}
                  className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)"
                >
                  {nonGuardCreatableRoles.map((role: UserCreateRole) => (
                    <option key={role} value={role}>
                      {USER_ROLE_LABEL[role]}
                    </option>
                  ))}
                </select>
                {formErrors.role && (
                  <p id="add-user-role-error" className="mt-1 text-xs text-danger-text">{formErrors.role}</p>
                )}
              </div>

              {newUser.role === 'guard' && (
                <>
                  <div>
                    <label htmlFor="add-user-license" className="mb-1 block text-sm font-semibold text-text-secondary">
                      License Number <span aria-hidden="true" className="text-danger-text">*</span>
                    </label>
                    <input
                      id="add-user-license"
                      type="text"
                      required
                      aria-required="true"
                      aria-invalid={formErrors.licenseNumber ? 'true' : undefined}
                      aria-describedby={formErrors.licenseNumber ? 'add-user-license-error' : undefined}
                      value={newUser.licenseNumber}
                      onChange={(e) => setNewUser((prev) => ({ ...prev, licenseNumber: e.target.value }))}
                      className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)"
                    />
                    {formErrors.licenseNumber && (
                      <p id="add-user-license-error" className="mt-1 text-xs text-danger-text">{formErrors.licenseNumber}</p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="add-user-license-issued" className="mb-1 block text-sm font-semibold text-text-secondary">
                      License Issued Date <span aria-hidden="true" className="text-danger-text">*</span>
                    </label>
                    <input
                      id="add-user-license-issued"
                      type="date"
                      required
                      aria-required="true"
                      aria-invalid={formErrors.licenseIssuedDate ? 'true' : undefined}
                      aria-describedby={formErrors.licenseIssuedDate ? 'add-user-license-issued-error' : undefined}
                      value={newUser.licenseIssuedDate}
                      onChange={(e) => setNewUser((prev) => ({ ...prev, licenseIssuedDate: e.target.value }))}
                      className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)"
                    />
                    {formErrors.licenseIssuedDate && (
                      <p id="add-user-license-issued-error" className="mt-1 text-xs text-danger-text">{formErrors.licenseIssuedDate}</p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="add-user-license-expiry" className="mb-1 block text-sm font-semibold text-text-secondary">
                      License Expiry Date <span aria-hidden="true" className="text-danger-text">*</span>
                    </label>
                    <input
                      id="add-user-license-expiry"
                      type="date"
                      required
                      aria-required="true"
                      aria-invalid={formErrors.licenseExpiryDate ? 'true' : undefined}
                      aria-describedby={formErrors.licenseExpiryDate ? 'add-user-license-expiry-error' : undefined}
                      value={newUser.licenseExpiryDate}
                      onChange={(e) => setNewUser((prev) => ({ ...prev, licenseExpiryDate: e.target.value }))}
                      className="w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)"
                    />
                    {formErrors.licenseExpiryDate && (
                      <p id="add-user-license-expiry-error" className="mt-1 text-xs text-danger-text">{formErrors.licenseExpiryDate}</p>
                    )}
                  </div>
                </>
              )}

              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={closeAddUserModal}
                  className="inline-flex min-h-11 items-center justify-center rounded border border-border px-4 py-2 text-sm font-semibold text-text-primary transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-focus-ring)"
                  disabled={isSubmittingUser}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="soc-btn soc-btn-primary"
                  disabled={isSubmittingUser}
                >
                  {isSubmittingUser ? 'Creating...' : 'Create User'}
                </button>
              </div>
        </form>
      </SentinelModal>

      <CreateGuardAccountModal
        isOpen={isCreateGuardOpen}
        onClose={() => setIsCreateGuardOpen(false)}
        viewerRole={viewerRole}
        onCreated={async () => {
          if (onUsersChanged) await Promise.resolve(onUsersChanged())
          setCreateSuccess('Guard account submitted successfully.')
        }}
      />

      <EditUserModal
        user={editUser}
        viewerRole={viewerRole ?? ''}
        onClose={() => setEditUser(null)}
        onSave={handleSaveEditUser}
      />

      <GuardPasswordModal
        user={passwordUser}
        onClose={() => setPasswordUser(null)}
        onSuccess={onUsersChanged}
      />
      <SentinelModal
        open={Boolean(selectedGuard)}
        onClose={() => setSelectedGuard(null)}
        title={selectedGuard ? `Guard details: ${selectedGuard.full_name || selectedGuard.username}` : 'Guard details'}
        subtitle="Review the available account and license details before taking an action."
        size="md"
      >
        {selectedGuard ? <div className="space-y-5">
          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            {[
              ['Guard number', selectedGuard.guard_code || selectedGuard.guard_number || 'Not provided'],
              ['Email', selectedGuard.email || 'Not provided'],
              ['Phone', selectedGuard.phone_number || 'Not provided'],
              ['License', selectedGuard.license_number || 'Not provided'],
              ['License expiry', selectedGuard.license_expiry_date ? new Date(selectedGuard.license_expiry_date).toLocaleDateString() : 'Not provided'],
              ['Account status', accountStatusLabel],
            ].map(([label, value]) => <div key={label} className="rounded border border-border-subtle bg-surface-elevated p-3"><dt className="text-xs font-semibold text-text-tertiary">{label}</dt><dd className="mt-1 break-words font-medium text-text-primary">{value}</dd></div>)}
          </dl>
          <div className="flex flex-wrap justify-end gap-2 border-t border-border-subtle pt-4">
            {canManageGuardPassword ? <button type="button" className="soc-btn soc-btn-neutral min-h-11" onClick={() => { setPasswordUser(selectedGuard); setSelectedGuard(null) }}><KeyRound size={15} aria-hidden="true" />Reset password</button> : null}
            {canManageGuardAccounts ? <button type="button" className="soc-btn soc-btn-neutral min-h-11" onClick={() => { setEditUser(selectedGuard); setSelectedGuard(null) }}><Pencil size={15} aria-hidden="true" />Edit details</button> : null}
            {canDeleteGuardAccounts ? <button type="button" className="soc-btn soc-btn-danger min-h-11" onClick={() => setGuardPendingRemoval(selectedGuard)}><Trash2 size={15} aria-hidden="true" />Remove guard</button> : null}
          </div>
        </div> : null}
      </SentinelModal>
      <ConfirmationDialog open={Boolean(guardPendingRemoval)} onClose={() => setGuardPendingRemoval(null)} onConfirm={() => { if (guardPendingRemoval) onDeleteUser(guardPendingRemoval.id, guardPendingRemoval.email); setGuardPendingRemoval(null); setSelectedGuard(null) }} title="Remove guard account?" description={guardPendingRemoval ? `Remove ${guardPendingRemoval.full_name || guardPendingRemoval.username}${guardPendingRemoval.guard_code ? ` (Guard ID ${guardPendingRemoval.guard_code})` : ''}? This removes the account using the existing account-removal process.` : ''} confirmLabel="Remove guard" tone="danger" />
    </section>
  )
}

const FirearmsTab: FC = () => {
  const { user: currentUser } = useAuth()
  const [firearms, setFirearms] = useState<Firearm[]>([])
  const [totalFirearms, setTotalFirearms] = useState(0)
  const { summary: firearmSummary, pendingReviewCount, summaryUnavailable, refreshSummary } = useFirearmInventorySummary()
  const listRequest = useRef<AbortController | null>(null)
  const [listUnavailable, setListUnavailable] = useState(false)
  const [stockConfirmation, setStockConfirmation] = useState('')
  const stockConfirmationRef = useRef<HTMLParagraphElement>(null)
  const [inventoryRevision, setInventoryRevision] = useState(0)
  const [currentPage, setCurrentPage] = useState(1)
  const [stateFilter, setStateFilter] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [showAddModal, setShowAddModal] = useState(false)
  const [newFirearm, setNewFirearm] = useState({ serialNumber: '', model: '', caliber: '', licenseExpiryDate: '' })
  const [submitting, setSubmitting] = useState(false)
  const [firearmPendingRemoval, setFirearmPendingRemoval] = useState<Firearm | null>(null)
  const [editingFirearm, setEditingFirearm] = useState<Firearm | null>(null)
  const [firearmEdit, setFirearmEdit] = useState({ serialNumber: '', model: '', caliber: '', licenseExpiryDate: '', status: 'available' })

  const fetchFirearms = async (page = currentPage) => {
    listRequest.current?.abort()
    const controller = new AbortController()
    listRequest.current = controller
    try {
      setLoading(true)
      const [response] = await Promise.all([
        fetch(`${API_BASE_URL}/api/firearms?${new URLSearchParams({ page: String(page), page_size: String(FIREARM_PAGE_SIZE), ...(stateFilter ? { state: stateFilter } : {}), ...(search ? { search } : {}) }).toString()}`, { headers: getAuthHeaders(), signal: controller.signal, cache: 'no-store' }),
        refreshSummary(),
      ])
      if (controller.signal.aborted) return
      if (!response.ok) throw new Error('Unable to load firearm inventory')
      const data = await response.json() as Firearm[] | FirearmListResponse
      if (controller.signal.aborted) return
      const pageItems = Array.isArray(data) ? data : (data.firearms || [])
      const matchingTotal = Array.isArray(data) ? pageItems.length : (data.total ?? pageItems.length)
      setFirearms(pageItems)
      setTotalFirearms(matchingTotal)
      setCurrentPage((current) => Math.min(current, Math.max(1, Math.ceil(matchingTotal / FIREARM_PAGE_SIZE))))
      setListUnavailable(false)
    } catch (err) {
      if (!controller.signal.aborted) {
        logError('Error fetching firearms:', err)
        setListUnavailable(true)
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false)
      if (listRequest.current === controller) listRequest.current = null
    }
  }

  useEffect(() => {
    void fetchFirearms(currentPage)
    return () => listRequest.current?.abort()
  }, [currentPage, search, stateFilter, inventoryRevision])

  useEffect(() => {
    if (stockConfirmation) stockConfirmationRef.current?.focus()
  }, [stockConfirmation, inventoryRevision])

  const pageCount = Math.max(1, Math.ceil(totalFirearms / FIREARM_PAGE_SIZE))
  const firstVisibleFirearm = totalFirearms === 0 ? 0 : ((currentPage - 1) * FIREARM_PAGE_SIZE) + 1
  const lastVisibleFirearm = Math.min(currentPage * FIREARM_PAGE_SIZE, totalFirearms)

  const addFirearm = async (e: FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      const response = await fetch(`${API_BASE_URL}/api/firearms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify(newFirearm),
      })
      if (!response.ok) throw new Error('Failed to add firearm')
      setSuccess('Firearm added successfully')
       setNewFirearm({ serialNumber: '', model: '', caliber: '', licenseExpiryDate: '' })
      setShowAddModal(false)
      if (currentPage === 1) {
        await fetchFirearms(1)
      } else {
        setCurrentPage(1)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add firearm')
    } finally {
      setSubmitting(false)
    }
  }

  const deleteFirearm = async (id: string) => {
    setError('')
    try {
      const response = await fetch(`${API_BASE_URL}/api/firearms/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      })
      if (!response.ok) throw new Error('Failed to remove firearm')
      setSuccess('Firearm removed successfully')
      if (firearms.length === 1 && currentPage > 1) {
        setCurrentPage((page) => page - 1)
      } else {
        await fetchFirearms(currentPage)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove firearm')
    }
  }

  const openFirearmEditor = (firearm: Firearm) => {
    setError('')
    setEditingFirearm(firearm)
    setFirearmEdit({
      serialNumber: firearm.serialNumber,
      model: firearm.model,
      caliber: firearm.caliber,
      licenseExpiryDate: toDateInputValue(firearm.licenseExpiryDate),
      status: firearm.status,
    })
  }

  const updateFirearm = async (event: FormEvent) => {
    event.preventDefault()
    if (!editingFirearm) return
    if (!firearmEdit.serialNumber.trim() || !firearmEdit.model.trim() || !firearmEdit.caliber.trim()) {
      setError('Serial number, model, and caliber are required.')
      return
    }

    setSubmitting(true)
    setError('')
    try {
      const response = await fetch(`${API_BASE_URL}/api/firearms/${editingFirearm.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          serialNumber: firearmEdit.serialNumber.trim(),
          model: firearmEdit.model.trim(),
          caliber: firearmEdit.caliber.trim(),
          licenseExpiryDate: firearmEdit.licenseExpiryDate,
          status: firearmEdit.status,
        }),
      })
      if (!response.ok) throw new Error('Failed to update firearm')
      setSuccess('Firearm updated successfully')
      setEditingFirearm(null)
      await fetchFirearms(currentPage)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update firearm')
    } finally {
      setSubmitting(false)
    }
  }

  if (loading && !totalFirearms && !stockConfirmation) return <LoadingSkeleton variant="table" />

  const recordActions = (f: typeof firearms[number]) => (
    <>
      {f.custodyReview ? (
        <FirearmCustodyReviewAction firearm={f} viewerRole={currentUser?.role} onApproved={(result) => {
          setFirearms((items) => applyFirearmCustodyReview(items, f, result, stateFilter === 'custody_review'))
          if (result.returnedToStock) {
            setStockConfirmation(`Firearm ${f.serialNumber} confirmed in stock and marked available.`)
            setInventoryRevision((revision) => revision + 1)
          } else {
            void refreshSummary()
          }
        }} />
      ) : null}
      <button type="button" onClick={() => openFirearmEditor(f)} className="soc-btn soc-btn-neutral">
        <Pencil size={15} aria-hidden="true" />
        Edit
      </button>
      <button type="button" onClick={() => setFirearmPendingRemoval(f)} className="soc-btn soc-btn-danger">
        <Trash2 size={15} aria-hidden="true" />
        Remove
      </button>
    </>
  )
  const recordStatus = (f: typeof firearms[number]) => (
    <span title={f.custodyReview ? 'No verified active custody record' : undefined} className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold ${
      f.status === 'available' ? 'bg-success-bg text-success-text ring-1 ring-success-border' :
      f.status === 'deployed' ? 'bg-info-bg text-info-text ring-1 ring-info-border' :
      f.status === 'maintenance' ? 'bg-warning-bg text-warning-text ring-1 ring-warning-border' :
      'soc-status-neutral'
    }`}>
      {f.custodyReview ? 'Custody review' : f.activeCustody ? 'Active custody' : f.returnedToHeadquarters ? 'Returned to HQ' : f.status === 'available' ? 'Available' : f.status}
    </span>
  )

  return (
    <section className="table-glass rounded p-4 md:p-6 space-y-4">
      <div className="flex flex-col gap-4 border-b border-border-subtle pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-text-tertiary">Armory</p>
            <span className="soc-chip border border-info-border bg-info-bg text-info-text">{firearmSummary?.totalFirearms ?? totalFirearms} registered</span>
          </div>
          <h2 className="soc-section-title">Firearm inventory</h2>
          <p className="mt-1 text-sm text-text-secondary">Registered firearms, verified custody, and equipment availability.</p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {firearmSummary ? <>
              <span className="soc-chip status-success">{firearmSummary.availableFirearms} available</span>
              <span className="soc-chip status-info">{firearmSummary.activeCustody} verified custody</span>
              <span className="soc-chip border border-warning-border bg-warning-bg text-warning-text">{firearmSummary.custodyReviewFirearms} unverified custody record{firearmSummary.custodyReviewFirearms === 1 ? '' : 's'}</span>
            </> : null}
            <span className="soc-chip border border-warning-border bg-warning-bg text-warning-text">
              {pendingReviewCount === undefined ? 'Pending custody reviews unavailable' : `${pendingReviewCount} pending custody review${pendingReviewCount === 1 ? '' : 's'}`}
            </span>
            {firearmSummary ? <span className="soc-chip border border-warning-border bg-warning-bg text-warning-text">{firearmSummary.maintenanceFirearms} maintenance</span> : null}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowAddModal(true)}
          className="soc-btn soc-btn-primary"
        >
          <Plus size={16} aria-hidden="true" />
          Add Firearm
        </button>
      </div>

      {error && <div className="p-3 bg-danger-bg border border-danger-border rounded text-danger-text text-sm">{error}</div>}
      {success && <div className="p-3 bg-success-bg border border-success-border rounded text-success-text text-sm">{success}</div>}
      {stockConfirmation ? (
        <p ref={stockConfirmationRef} tabIndex={-1} role="status" className="p-3 bg-success-bg border border-success-border rounded text-success-text text-sm">
          {stockConfirmation}
        </p>
      ) : null}
      {listUnavailable || summaryUnavailable ? (
        <p className="text-sm text-warning-text" role="status">
          {listUnavailable ? 'Firearm inventory could not be refreshed.' : 'Firearm inventory totals could not be refreshed.'}
        </p>
      ) : null}

      <form onSubmit={(event) => { event.preventDefault(); setCurrentPage(1); setSearch(searchInput.trim()) }} className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_190px_auto_auto]" role="search">
        <label className="relative"><span className="sr-only">Search firearm inventory</span><Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary" aria-hidden="true" /><input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Serial, manufacturer, or model" className="soc-form-control w-full pl-10" /></label>
        <select value={stateFilter} onChange={(event) => { setStateFilter(event.target.value); setCurrentPage(1) }} className="soc-form-control" aria-label="Filter firearm inventory state"><option value="">All inventory</option><option value="available">Available</option><option value="active_custody">Active custody</option><option value="custody_review">Custody review</option><option value="maintenance">Maintenance</option></select>
        <button type="submit" className="soc-btn soc-btn-neutral">Search</button>
        <button type="button" onClick={() => { setSearchInput(''); setSearch(''); setStateFilter(''); setCurrentPage(1) }} className="soc-btn soc-btn-neutral">Clear</button>
      </form>

      <SentinelModal
        open={showAddModal}
        onClose={() => {
          if (!submitting) setShowAddModal(false)
        }}
        title="Add Firearm"
        subtitle="Register a new firearm in the armory"
      >
        <form onSubmit={addFirearm} noValidate className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="firearm-serial" className="soc-form-label">Serial Number</label>
              <input id="firearm-serial" type="text" required value={newFirearm.serialNumber} onChange={(e) => setNewFirearm({ ...newFirearm, serialNumber: e.target.value })} className="soc-form-control w-full" />
            </div>
            <div>
              <label htmlFor="firearm-model" className="soc-form-label">Model</label>
              <input id="firearm-model" type="text" required value={newFirearm.model} onChange={(e) => setNewFirearm({ ...newFirearm, model: e.target.value })} className="soc-form-control w-full" />
            </div>
            <div>
              <label htmlFor="firearm-caliber" className="soc-form-label">Caliber</label>
              <input id="firearm-caliber" type="text" required value={newFirearm.caliber} onChange={(e) => setNewFirearm({ ...newFirearm, caliber: e.target.value })} className="soc-form-control w-full" placeholder="e.g., 9mm" />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="firearm-license-expiry" className="soc-form-label">License Expiration Date <span className="font-normal text-text-tertiary">(required for compliance)</span></label>
              <input id="firearm-license-expiry" type="date" value={newFirearm.licenseExpiryDate} onChange={(e) => setNewFirearm({ ...newFirearm, licenseExpiryDate: e.target.value })} className="soc-form-control w-full" />
            </div>
          </div>
          <button type="submit" disabled={submitting} className="soc-btn-primary w-full disabled:cursor-not-allowed disabled:opacity-60">
            {submitting ? 'Adding...' : 'Add Firearm'}
          </button>
        </form>
      </SentinelModal>

      <SentinelModal
        open={Boolean(editingFirearm)}
        onClose={() => {
          if (!submitting) setEditingFirearm(null)
        }}
        title="Edit Firearm"
        subtitle={editingFirearm ? `Update armory record ${editingFirearm.serialNumber}` : undefined}
      >
        <form onSubmit={updateFirearm} noValidate className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="edit-firearm-serial" className="soc-form-label">Serial Number</label>
              <input id="edit-firearm-serial" type="text" required value={firearmEdit.serialNumber} onChange={(event) => setFirearmEdit({ ...firearmEdit, serialNumber: event.target.value })} className="soc-form-control w-full" />
            </div>
            <div>
              <label htmlFor="edit-firearm-model" className="soc-form-label">Model</label>
              <input id="edit-firearm-model" type="text" required value={firearmEdit.model} onChange={(event) => setFirearmEdit({ ...firearmEdit, model: event.target.value })} className="soc-form-control w-full" />
            </div>
            <div>
              <label htmlFor="edit-firearm-caliber" className="soc-form-label">Caliber</label>
              <input id="edit-firearm-caliber" type="text" required value={firearmEdit.caliber} onChange={(event) => setFirearmEdit({ ...firearmEdit, caliber: event.target.value })} className="soc-form-control w-full" />
            </div>
            <div>
              <label htmlFor="edit-firearm-status" className="soc-form-label">Status</label>
              <select id="edit-firearm-status" value={firearmEdit.status} onChange={(event) => setFirearmEdit({ ...firearmEdit, status: event.target.value })} className="soc-form-control w-full">
                <option value="available">Available</option>
                <option value="allocated">Allocated</option>
                <option value="maintenance">Maintenance</option>
                <option value="deployed">Deployed</option>
                <option value="lost">Lost</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="edit-firearm-license-expiry" className="soc-form-label">License Expiration Date</label>
              <input id="edit-firearm-license-expiry" type="date" value={firearmEdit.licenseExpiryDate} onChange={(event) => setFirearmEdit({ ...firearmEdit, licenseExpiryDate: event.target.value })} className="soc-form-control w-full" />
            </div>
          </div>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => setEditingFirearm(null)} disabled={submitting} className="soc-btn soc-btn-neutral">Cancel</button>
            <button type="submit" disabled={submitting} className="soc-btn soc-btn-primary">{submitting ? 'Saving...' : 'Save Changes'}</button>
          </div>
        </form>
      </SentinelModal>

      {loading ? (
        <LoadingSkeleton variant="table" />
      ) : firearms.length === 0 ? (
        <EmptyState icon={Shield} title={search || stateFilter ? 'No firearms match the selected filters' : 'No firearms registered'} subtitle={search || stateFilter ? 'Try a different search or inventory state.' : 'Add firearms to the inventory to get started'} />
      ) : (
        <>
          <ul className="space-y-2 md:hidden" aria-label="Firearm records">
            {firearms.map((f) => (
              <CompactRecord key={f.id} title={f.serialNumber} status={recordStatus(f)} fields={[
                { label: 'Model', value: f.model },
                { label: 'Caliber', value: f.caliber || 'Unavailable' },
                { label: 'License expiry', value: f.licenseExpiryDate ? new Date(f.licenseExpiryDate).toLocaleDateString() : 'N/A' },
              ]} actions={recordActions(f)} />
            ))}
          </ul>
          <div className="soc-table-scroll hidden md:block" role="region" aria-label="Scroll firearm records" tabIndex={0}>
            <table className="w-full border-collapse">
            <caption className="sr-only">Firearm records</caption>
            <thead className="thead-glass">
              <tr>
                <th scope="col" className="px-4 py-3 text-left font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider">Serial</th>
                <th scope="col" className="px-4 py-3 text-left font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider">Model</th>
                <th scope="col" className="px-4 py-3 text-left font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider hidden sm:table-cell">Caliber</th>
                <th scope="col" className="px-4 py-3 text-left font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider">License Expiry</th>
                <th scope="col" className="px-4 py-3 text-left font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider">Status</th>
                <th scope="col" className="px-4 py-3 text-right font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody>
              {firearms.map((f) => (
                <tr key={f.id} className="border-b border-border hover:bg-surface-hover">
                  <td className="px-4 py-3 text-text-primary text-sm wrap-anywhere">{f.serialNumber}</td>
                  <td className="px-4 py-3 text-text-primary text-sm wrap-anywhere">{f.model}</td>
                  <td className="px-4 py-3 text-text-secondary text-sm wrap-anywhere">{f.caliber || 'Unavailable'}</td>
                  <td className="px-4 py-3 text-text-primary text-sm">{f.licenseExpiryDate ? new Date(f.licenseExpiryDate).toLocaleDateString() : 'N/A'}</td>
                  <td className="px-4 py-3">
                    {recordStatus(f)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex flex-wrap justify-end gap-2">{recordActions(f)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
        </>
      )}
      {totalFirearms > 0 && (
        <Pagination label="Firearm register pagination" className="border-t border-border-subtle pt-4"
          page={currentPage} pageCount={pageCount} onPageChange={setCurrentPage} loading={loading}
          previousLabel="Previous firearm page" nextLabel="Next firearm page"
          summary={`Showing ${firstVisibleFirearm}–${lastVisibleFirearm} of ${totalFirearms} firearms`} />
      )}
      <ConfirmationDialog
        open={Boolean(firearmPendingRemoval)}
        onClose={() => setFirearmPendingRemoval(null)}
        onConfirm={() => firearmPendingRemoval ? deleteFirearm(firearmPendingRemoval.id) : undefined}
        title="Remove firearm?"
        description={firearmPendingRemoval ? `Firearm ${firearmPendingRemoval.serialNumber} will be removed from the active inventory.` : ''}
        confirmLabel="Remove firearm"
        confirmingLabel="Removing firearm..."
      />
    </section>
  )
}

const VehiclesTab: FC = () => {
  const [cars, setCars] = useState<ArmoredCar[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [showAddModal, setShowAddModal] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [newCar, setNewCar] = useState({ licensePlate: '', plateNumber: '' })
  const [vehiclePendingRemoval, setVehiclePendingRemoval] = useState<ArmoredCar | null>(null)
  const [editingVehicle, setEditingVehicle] = useState<ArmoredCar | null>(null)
  const [vehicleEdit, setVehicleEdit] = useState({ licensePlate: '', plateNumber: '', status: 'available' })

  useEffect(() => {
    fetchCars()
  }, [])

  const fetchCars = async () => {
    try {
      setLoading(true)
      const data = await fetchJsonOrThrow<ArmoredCar[]>(
        `${API_BASE_URL}/api/armored-cars`,
        { headers: getAuthHeaders() },
        'Failed to fetch vehicles'
      )
      setCars(data)
    } catch (err) {
      logError('Error fetching vehicles:', err)
    } finally {
      setLoading(false)
    }
  }

  const addCar = async (e: FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      const response = await fetch(`${API_BASE_URL}/api/armored-cars`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify(newCar),
      })
      if (!response.ok) throw new Error('Failed to add vehicle')
      setSuccess('Vehicle added successfully')
      setNewCar({ licensePlate: '', plateNumber: '' })
      setShowAddModal(false)
      await fetchCars()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add vehicle')
    } finally {
      setSubmitting(false)
    }
  }

  const deleteVehicle = async (id: string) => {
    setError('')
    try {
      const response = await fetch(`${API_BASE_URL}/api/armored-cars/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      })
      if (!response.ok) throw new Error('Failed to remove vehicle')
      setSuccess('Vehicle removed successfully')
      await fetchCars()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove vehicle')
    }
  }

  const openVehicleEditor = (vehicle: ArmoredCar) => {
    setError('')
    setEditingVehicle(vehicle)
    setVehicleEdit({ licensePlate: vehicle.license_plate, plateNumber: vehicle.plate_number || '', status: vehicle.status })
  }

  const updateVehicle = async (event: FormEvent) => {
    event.preventDefault()
    if (!editingVehicle) return
    if (!vehicleEdit.licensePlate.trim() || !vehicleEdit.plateNumber.trim()) {
      setError('A/C number and plate number are required.')
      return
    }

    setSubmitting(true)
    setError('')
    try {
      const response = await fetch(`${API_BASE_URL}/api/armored-cars/${editingVehicle.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          licensePlate: vehicleEdit.licensePlate.trim(),
          plateNumber: vehicleEdit.plateNumber.trim(),
          status: vehicleEdit.status,
        }),
      })
      if (!response.ok) throw new Error('Failed to update vehicle')
      setSuccess('Vehicle updated successfully')
      setEditingVehicle(null)
      await fetchCars()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update vehicle')
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) return <LoadingSkeleton variant="table" />

  const recordActions = (car: typeof cars[number]) => (
    <>
      <button type="button" onClick={() => openVehicleEditor(car)} className="soc-btn soc-btn-neutral">
        <Pencil size={15} aria-hidden="true" />
        Edit
      </button>
      <button type="button" onClick={() => setVehiclePendingRemoval(car)} className="soc-btn soc-btn-danger">Remove</button>
    </>
  )
  const recordStatus = (car: typeof cars[number]) => (
    <span className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold ${
      car.status === 'available' ? 'bg-success-bg text-success-text ring-1 ring-success-border' :
      car.status === 'allocated' ? 'bg-warning-bg text-warning-text ring-1 ring-warning-border' :
      car.status === 'maintenance' ? 'bg-info-bg text-info-text ring-1 ring-info-border' :
      'soc-status-neutral'
    }`}>
      {car.status}
    </span>
  )

  return (
    <section className="table-glass rounded p-4 md:p-6 space-y-4">
      <div className="flex flex-col gap-4 border-b border-border-subtle pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-text-tertiary">Fleet</p>
            <span className="soc-chip border border-info-border bg-info-bg text-info-text">{cars.length} registered</span>
          </div>
          <h2 className="soc-section-title">Vehicle fleet</h2>
          <p className="mt-1 text-sm text-text-secondary">Armored vehicles are added manually with an internal A/C number and road plate number.</p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddModal(true)}
          className="soc-btn soc-btn-primary"
        >
          <Plus size={16} aria-hidden="true" />
          Add Vehicle
        </button>
      </div>

      {error && <div className="p-3 bg-danger-bg border border-danger-border rounded text-danger-text text-sm">{error}</div>}
      {success && <div className="p-3 bg-success-bg border border-success-border rounded text-success-text text-sm">{success}</div>}

      <SentinelModal
        open={showAddModal}
        onClose={() => {
          if (!submitting) setShowAddModal(false)
        }}
        title="Add Vehicle"
        subtitle="Register an armored vehicle by A/C number and plate number"
      >
        <form onSubmit={addCar} noValidate className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="vehicle-ac-number" className="block text-xs font-semibold text-text-secondary mb-1">A/C number</label>
              <input id="vehicle-ac-number" type="text" required autoFocus value={newCar.licensePlate} onChange={(e) => setNewCar((previous) => ({ ...previous, licensePlate: e.target.value }))} className="w-full px-3 py-2 text-sm border border-border rounded bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)" />
            </div>
            <div>
              <label htmlFor="vehicle-plate-number" className="block text-xs font-semibold text-text-secondary mb-1">Plate number</label>
              <input id="vehicle-plate-number" type="text" required value={newCar.plateNumber} onChange={(e) => setNewCar((previous) => ({ ...previous, plateNumber: e.target.value }))} className="w-full px-3 py-2 text-sm border border-border rounded bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)" />
            </div>
          </div>
          <button type="submit" disabled={submitting} className="soc-btn-primary w-full disabled:cursor-not-allowed disabled:opacity-60">
            {submitting ? 'Adding...' : 'Add Vehicle'}
          </button>
        </form>
      </SentinelModal>

      <SentinelModal
        open={Boolean(editingVehicle)}
        onClose={() => {
          if (!submitting) setEditingVehicle(null)
        }}
        title="Edit Vehicle"
        subtitle={editingVehicle ? `Update vehicle ${editingVehicle.plate_number || editingVehicle.license_plate}` : undefined}
      >
        <form onSubmit={updateVehicle} noValidate className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="edit-vehicle-ac-number" className="soc-form-label">A/C Number</label>
              <input id="edit-vehicle-ac-number" type="text" required value={vehicleEdit.licensePlate} onChange={(event) => setVehicleEdit({ ...vehicleEdit, licensePlate: event.target.value })} className="soc-form-control w-full" />
            </div>
            <div>
              <label htmlFor="edit-vehicle-plate-number" className="soc-form-label">Plate Number</label>
              <input id="edit-vehicle-plate-number" type="text" required value={vehicleEdit.plateNumber} onChange={(event) => setVehicleEdit({ ...vehicleEdit, plateNumber: event.target.value })} className="soc-form-control w-full" />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="edit-vehicle-status" className="soc-form-label">Status</label>
              <select id="edit-vehicle-status" value={vehicleEdit.status} onChange={(event) => setVehicleEdit({ ...vehicleEdit, status: event.target.value })} className="soc-form-control w-full">
                <option value="available">Available</option>
                <option value="allocated">Allocated</option>
                <option value="maintenance">Maintenance</option>
                <option value="in_transit">In transit</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => setEditingVehicle(null)} disabled={submitting} className="soc-btn soc-btn-neutral">Cancel</button>
            <button type="submit" disabled={submitting} className="soc-btn soc-btn-primary">{submitting ? 'Saving...' : 'Save Changes'}</button>
          </div>
        </form>
      </SentinelModal>

      {cars.length === 0 ? (
        <EmptyState icon={Truck} title="No vehicles in fleet" subtitle="Register armored vehicles to manage the fleet" />
      ) : (
        <>
          <ul className="space-y-2 md:hidden" aria-label="Vehicle records">
            {cars.map((car) => (
              <CompactRecord key={car.id} title={car.license_plate} status={recordStatus(car)} fields={[
                { label: 'Plate number', value: car.plate_number || 'Not provided' },
              ]} actions={recordActions(car)} />
            ))}
          </ul>
          <div className="soc-table-scroll hidden md:block" role="region" aria-label="Scroll vehicle records" tabIndex={0}>
            <table className="w-full border-collapse">
              <caption className="sr-only">Vehicle records</caption>
              <thead className="thead-glass">
                <tr>
                  <th scope="col" className="px-4 py-3 text-left font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider">A/C number</th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider">Plate number</th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider">Status</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody>
                {cars.map((car) => (
                  <tr key={car.id} className="border-b border-border hover:bg-surface-hover">
                    <td className="px-4 py-3 text-text-primary text-sm wrap-anywhere">{car.license_plate}</td>
                    <td className="px-4 py-3 text-text-primary text-sm wrap-anywhere">{car.plate_number || 'Not provided'}</td>
                    <td className="px-4 py-3">
                      {recordStatus(car)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex flex-wrap justify-end gap-2">{recordActions(car)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <ConfirmationDialog
        open={Boolean(vehiclePendingRemoval)}
        onClose={() => setVehiclePendingRemoval(null)}
        onConfirm={() => vehiclePendingRemoval ? deleteVehicle(vehiclePendingRemoval.id) : undefined}
        title="Remove vehicle?"
        description={vehiclePendingRemoval ? `Vehicle ${vehiclePendingRemoval.plate_number || vehiclePendingRemoval.license_plate} will be removed from the active fleet list.` : ''}
        confirmLabel="Remove vehicle"
        confirmingLabel="Removing vehicle..."
      />
    </section>
  )
}

const ClientSitesTab: FC = () => {
  const { clientSites, createClientSite, updateClientSite, deleteClientSite } = useOperationalMapData()
  const [showAddModal, setShowAddModal] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [sitePendingRemoval, setSitePendingRemoval] = useState<{ id: string; name: string } | null>(null)
  const [editingSite, setEditingSite] = useState<typeof clientSites[number] | null>(null)
  const [newSite, setNewSite] = useState<ClientSiteInput>(emptyClientSite)

  const addSite = async (e: FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      await createClientSite(newSite)
      setSuccess('Client site created')
      setNewSite({ name: '', latitude: 7.4478, longitude: 125.8078, address: '' })
      setShowAddModal(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create site')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async (id: string) => {
    try {
      await deleteClientSite(id)
      setSuccess('Site deleted')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete site')
    }
  }

  const openSiteEditor = (site: typeof clientSites[number]) => {
    setError('')
    setEditingSite(site)
    setNewSite({
      name: site.name,
      address: site.address || '',
      latitude: site.latitude,
      longitude: site.longitude,
      isActive: site.isActive,
    })
  }

  const closeSiteEditor = () => {
    setEditingSite(null)
    setNewSite(emptyClientSite())
  }

  const updateSite = async (event: FormEvent) => {
    event.preventDefault()
    if (!editingSite) return
    if (!newSite.name.trim()) {
      setError('Site name is required.')
      return
    }

    setSubmitting(true)
    setError('')
    try {
      await updateClientSite(editingSite.id, { ...newSite, name: newSite.name.trim() })
      setSuccess('Client site updated successfully')
      closeSiteEditor()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update site')
    } finally {
      setSubmitting(false)
    }
  }

  const recordActions = (site: typeof clientSites[number]) => (
    <>
      <button type="button" onClick={() => openSiteEditor(site)} className="soc-btn soc-btn-neutral">
        <Pencil size={15} aria-hidden="true" />
        Edit
      </button>
      <button type="button" onClick={() => setSitePendingRemoval({ id: site.id, name: site.name })} className="soc-btn soc-btn-danger">
        <Trash2 size={15} aria-hidden="true" />
        Remove
      </button>
    </>
  )

  return (
    <section className="table-glass rounded p-4 md:p-6 space-y-4">
      <div className="flex flex-col gap-4 border-b border-border-subtle pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-text-tertiary">Locations</p>
            <span className="soc-chip border border-info-border bg-info-bg text-info-text">{clientSites.length} registered</span>
          </div>
          <h2 className="soc-section-title">Client sites</h2>
          <p className="mt-1 text-sm text-text-secondary">Geofenced sites used for assignments, attendance, and tracking.</p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddModal(true)}
          className="soc-btn soc-btn-primary"
        >
          <Plus size={16} aria-hidden="true" />
          Add Site
        </button>
      </div>

      {error && <div className="p-3 bg-danger-bg border border-danger-border rounded text-danger-text text-sm">{error}</div>}
      {success && <div className="p-3 bg-success-bg border border-success-border rounded text-success-text text-sm">{success}</div>}

      <SentinelModal
        open={showAddModal}
        onClose={() => {
          if (!submitting) setShowAddModal(false)
        }}
        title="Add Client Site"
        subtitle="Register a geofenced site for guard tracking"
      >
        <form onSubmit={addSite} noValidate className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="sm:col-span-2 lg:col-span-1">
              <label htmlFor="site-name" className="block text-xs font-semibold text-text-secondary mb-1">Site Name</label>
              <input id="site-name" type="text" required value={newSite.name} onChange={(e) => setNewSite({ ...newSite, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-border rounded bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)" />
            </div>
            <div>
              <label htmlFor="site-lat" className="block text-xs font-semibold text-text-secondary mb-1">Latitude</label>
              <input id="site-lat" type="number" step="any" required value={newSite.latitude} onChange={(e) => setNewSite({ ...newSite, latitude: parseFloat(e.target.value) || 0 })} className="w-full px-3 py-2 text-sm border border-border rounded bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)" />
            </div>
            <div>
              <label htmlFor="site-lng" className="block text-xs font-semibold text-text-secondary mb-1">Longitude</label>
              <input id="site-lng" type="number" step="any" required value={newSite.longitude} onChange={(e) => setNewSite({ ...newSite, longitude: parseFloat(e.target.value) || 0 })} className="w-full px-3 py-2 text-sm border border-border rounded bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)" />
            </div>
            <div className="sm:col-span-2 lg:col-span-1">
              <label htmlFor="site-address" className="block text-xs font-semibold text-text-secondary mb-1">Address</label>
              <input id="site-address" type="text" value={newSite.address || ''} onChange={(e) => setNewSite({ ...newSite, address: e.target.value })} className="w-full px-3 py-2 text-sm border border-border rounded bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-(--color-focus-ring)" />
            </div>
          </div>
          <button type="submit" disabled={submitting} className="soc-btn-primary w-full disabled:cursor-not-allowed disabled:opacity-60">
            {submitting ? 'Creating...' : 'Create Site'}
          </button>
        </form>
      </SentinelModal>

      <SentinelModal
        open={Boolean(editingSite)}
        onClose={() => {
          if (!submitting) closeSiteEditor()
        }}
        title="Edit Client Site"
        subtitle={editingSite ? `Update the site location for ${editingSite.name}` : undefined}
      >
        <form onSubmit={updateSite} noValidate className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="sm:col-span-2 lg:col-span-1">
              <label htmlFor="edit-site-name" className="soc-form-label">Site Name</label>
              <input id="edit-site-name" type="text" required value={newSite.name} onChange={(event) => setNewSite({ ...newSite, name: event.target.value })} className="soc-form-control w-full" />
            </div>
            <div>
              <label htmlFor="edit-site-lat" className="soc-form-label">Latitude</label>
              <input id="edit-site-lat" type="number" step="any" required value={newSite.latitude} onChange={(event) => setNewSite({ ...newSite, latitude: parseFloat(event.target.value) || 0 })} className="soc-form-control w-full" />
            </div>
            <div>
              <label htmlFor="edit-site-lng" className="soc-form-label">Longitude</label>
              <input id="edit-site-lng" type="number" step="any" required value={newSite.longitude} onChange={(event) => setNewSite({ ...newSite, longitude: parseFloat(event.target.value) || 0 })} className="soc-form-control w-full" />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="edit-site-address" className="soc-form-label">Address</label>
              <input id="edit-site-address" type="text" value={newSite.address || ''} onChange={(event) => setNewSite({ ...newSite, address: event.target.value })} className="soc-form-control w-full" />
            </div>
          </div>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={closeSiteEditor} disabled={submitting} className="soc-btn soc-btn-neutral">Cancel</button>
            <button type="submit" disabled={submitting} className="soc-btn soc-btn-primary">{submitting ? 'Saving...' : 'Save Changes'}</button>
          </div>
        </form>
      </SentinelModal>

      {clientSites.length === 0 ? (
        <EmptyState icon={MapPin} title="No client sites" subtitle="Add geofenced client sites for guard tracking" />
      ) : (
        <>
          <ul className="space-y-2 md:hidden" aria-label="Client sites">
            {clientSites.map((site) => (
              <CompactRecord key={site.id} title={site.name} fields={[
                { label: 'Address', value: site.address || 'Address unavailable' },
                { label: 'Coordinates', value: `${site.latitude.toFixed(4)}, ${site.longitude.toFixed(4)}` },
              ]} actions={recordActions(site)} />
            ))}
          </ul>
          <div className="soc-table-scroll hidden md:block" role="region" aria-label="Scroll client sites" tabIndex={0}>
            <table className="w-full border-collapse">
              <caption className="sr-only">Client sites</caption>
              <thead className="thead-glass">
                <tr>
                  <th scope="col" className="px-4 py-3 text-left font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider">Name</th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider hidden sm:table-cell">Address</th>
                  <th scope="col" className="px-4 py-3 text-left font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider hidden md:table-cell">Coordinates</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold text-text-secondary border-b-2 border-border text-sm uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody>
                {clientSites.map((site) => (
                  <tr key={site.id} className="border-b border-border hover:bg-surface-hover">
                    <td className="px-4 py-3 text-text-primary text-sm wrap-anywhere">{site.name}</td>
                    <td className="px-4 py-3 text-text-secondary text-sm wrap-anywhere">{site.address || 'Address unavailable'}</td>
                    <td className="px-4 py-3 text-text-secondary text-xs font-mono">{site.latitude.toFixed(4)}, {site.longitude.toFixed(4)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex flex-wrap justify-end gap-2">{recordActions(site)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <ConfirmationDialog
        open={Boolean(sitePendingRemoval)}
        onClose={() => setSitePendingRemoval(null)}
        onConfirm={() => sitePendingRemoval ? handleDelete(sitePendingRemoval.id) : undefined}
        title="Remove client site?"
        description={sitePendingRemoval ? `${sitePendingRemoval.name} will no longer be available for new site assignments or check-in-area configuration.` : ''}
        confirmLabel="Remove client site"
        confirmingLabel="Removing client site..."
      />
    </section>
  )
}

export default ResourceManagementPanel
