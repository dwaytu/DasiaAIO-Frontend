import { startTransition, useState, useEffect, useMemo, useCallback, FC, Suspense, lazy } from 'react'
import { useNavigate } from 'react-router'
import EditUserModal from '../EditUserModal'
import EditScheduleModal from '../EditScheduleModal'
import AnalyticsDashboard from '../AnalyticsDashboard'
import TripManagement from '../TripManagement'
import NotificationCenter, { Notification, createNotification } from '../NotificationCenter'
import { API_BASE_URL } from '../../config'
import type { User as AppUser } from '../../context/AuthContext'
import { getSidebarNav } from '../../config/navigation'
import { normalizeRole } from '../../types/auth'
import CommandCenterDashboard from '../dashboard/CommandCenterDashboard'
import OperationalMapPanel from '../dashboard/OperationalMapPanel'
import PostCheckOperations from '../dashboard/PostCheckOperations'
import ErrorBoundary from '../ErrorBoundary'
import ResourceManagementPanel from './ResourceManagementPanel'
import { OperationalEventProvider } from '../../context/OperationalEventContext'
import AssignmentPicker from '../dashboard/AssignmentPicker'
import AttendanceReviewAction from '../dashboard/AttendanceReviewAction'
import { TableLoadingState } from '../dashboard/ui/DashboardLoadingState'
import EmptyState from '../shared/EmptyState'
import SentinelModal from '../shared/SentinelModal'
import ConfirmationDialog from '../shared/ConfirmationDialog'
import RejectApprovalDialog from '../shared/RejectApprovalDialog'
import { CalendarPlus, ClipboardX, CalendarX2, Target } from 'lucide-react'
import OperationalShell from '../layout/OperationalShell'
import { ROUTES, VIEW_TO_ROUTE } from '../../router/routes'
import { fetchJsonOrThrow, getAuthHeaders } from '../../utils/api'
import { formatVehicleIdentifier } from '../../utils/vehicleIdentifier'
import { shiftStatusLabel, shiftStatusTone } from '../../utils/shiftRelief'
import { fetchOpsShifts, type OpsShift } from '../../hooks/useOpsShifts'
import { can } from '../../utils/permissions'
import { isTripInProgress, saveTripStatus } from '../../utils/tripManagement'
import {
  getPersonRecencyMinutes,
  getTrackingAccuracyMode,
  getVehicleRecencyMinutes,
  TrackingAccuracyMode,
} from '../../utils/trackingPolicy'
import { logError } from '../../utils/logger'
import { SupervisorInboxPanel } from '../inbox/SupervisorInboxPanel'
import { AdminInboxPanel } from '../inbox/AdminInboxPanel'
import { SuperadminInboxPanel } from '../inbox/SuperadminInboxPanel'
import { useOperationalMapData } from '../../hooks/useOperationalMapData'
import CreateGuardAccountModal from './CreateGuardAccountModal'
import GuardPasswordModal from './GuardPasswordModal'
import { manilaScheduleToUtc, MANILA_TIME_ZONE, toManilaDateInputValue } from '../../utils/scheduleDateTime'
import OperationalRequestsPanel from '../requests/OperationalRequestsPanel'
import GuardSearchSelect from '../shared/GuardSearchSelect'
import SearchableSelect from '../shared/SearchableSelect'

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

type MissionField = 'mission-name' | 'mission-date' | 'mission-start-time' | 'mission-end-time'
  | 'mission-firearm' | 'mission-vehicle' | `mission-guard-${number}`
type MissionFieldErrors = Partial<Record<MissionField, string>>

interface MissionListEntry {
  id: string
  start_time?: string
  end_time?: string
  vehicle_fleet_number?: string
  vehicle_plate_number?: string
  driver_name?: string
  status?: string
}


const SCHEDULE_PAGE_SIZE = 10
const scheduleDetailTime = new Intl.DateTimeFormat('en-PH', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: MANILA_TIME_ZONE,
})
const manilaClock = new Intl.DateTimeFormat('en-PH', {
  hour: '2-digit', minute: '2-digit', hour12: true, timeZone: MANILA_TIME_ZONE,
})

function formatScheduleDetailTime(value?: string): string {
  const time = value ? Date.parse(value) : NaN
  return Number.isFinite(time) ? scheduleDetailTime.format(time) : 'Unavailable'
}

function formatMissionTimeRange(start?: string, end?: string): string {
  if (!start || !end || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))) return 'Time not recorded'
  const sameDay = toManilaDateInputValue(start) === toManilaDateInputValue(end)
  return `${formatScheduleDetailTime(start)} – ${sameDay ? manilaClock.format(new Date(end)) : formatScheduleDetailTime(end)}`
}

const AuditDashboard = lazy(() => import('../AuditDashboard'))

const rolePriority = { superadmin: 0, admin: 1, supervisor: 2, guard: 3 } as const

interface User {
  id: string
  email: string
  username: string
  role: string
  last_seen_at?: string
  last_activity_at?: string
  full_name?: string
  phone_number?: string
  guard_code?: string | null
  license_number?: string
  license_issued_date?: string
  license_expiry_date?: string
  address?: string
  [key: string]: any
}

interface PendingUserDeletion {
  users: User[]
  bulk: boolean
}

const ONLINE_WINDOW_MS = 3 * 60 * 1000
const USER_PAGE_SIZE = 10

const isUserOnline = (lastSeenAt?: string) => {
  if (!lastSeenAt) return false
  const lastSeen = new Date(lastSeenAt).getTime()
  if (Number.isNaN(lastSeen)) return false
  return Date.now() - lastSeen <= ONLINE_WINDOW_MS
}

const truncateText = (value: string, maxChars: number) => {
  if (value.length <= maxChars) return value
  return `${value.slice(0, maxChars)}...`
}

type UserDerivedStatus = 'active' | 'inactive' | 'pending' | 'suspended'

const getActivityDetail = (lastActivityAt?: string) => {
  if (!lastActivityAt) return 'Never'
  const ts = new Date(lastActivityAt).getTime()
  if (Number.isNaN(ts)) return 'Unknown'
  const diffMs = Math.max(Date.now() - ts, 0)
  const minutes = Math.floor(diffMs / 60000)
  const hours = Math.floor(diffMs / 3600000)
  const days = Math.floor(diffMs / 86400000)

  if (minutes < 1) return 'Just now'
  if (minutes === 1) return '1m ago'
  if (minutes < 60) return `${minutes}m ago`
  if (hours < 24) return `${hours}h ago`
  if (days === 1) return 'Yesterday'
  if (days < 7) return `${days}d ago`
  return new Date(ts).toLocaleDateString()
}

const getUserDerivedStatus = (user: User, pendingIds: Set<string>): UserDerivedStatus => {
  if (pendingIds.has(user.id)) return 'pending'
  if (user.suspended === true || user.status === 'suspended' || user.verified === false) return 'suspended'
  return isUserOnline(user.last_seen_at) ? 'active' : 'inactive'
}

const UserAvatar: FC<{ user: User }> = ({ user }) => {
  const normalizedRole = user.role === 'user' ? 'guard' : normalizeRole(user.role)
  const initial = (user.full_name || user.username || '?').charAt(0).toUpperCase()
  const avatarColor = normalizedRole === 'superadmin' || normalizedRole === 'admin'
    ? 'bg-info-bg text-info-text'
    : normalizedRole === 'supervisor'
      ? 'bg-warning-bg text-warning-text'
      : 'bg-success-bg text-success-text'

  return (
    <div className={`h-9 w-9 rounded-full flex items-center justify-center text-sm font-bold shrink-0 ${avatarColor}`} aria-hidden="true">
      {initial}
    </div>
  )
}

const RoleBadge: FC<{ roleRaw: string }> = ({ roleRaw }) => {
  const role = normalizeRole(roleRaw)
  const rolePill = role === 'superadmin' || role === 'admin'
    ? 'border border-(--color-info-border) bg-(--color-info-bg) text-(--color-info-text)'
    : role === 'supervisor'
      ? 'border border-(--color-warning-border) bg-(--color-warning-bg) text-(--color-warning-text)'
      : 'border border-(--color-success-border) bg-(--color-success-bg) text-(--color-success-text)'

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium uppercase tracking-wide ${rolePill}`}>
      <svg className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <path d="M10 2a4 4 0 110 8 4 4 0 010-8zM3 16a7 7 0 0114 0v1H3v-1z" />
      </svg>
      {role}
    </span>
  )
}

const StatusIndicator: FC<{ status: UserDerivedStatus }> = ({ status }) => {
  const statusConfig: Record<UserDerivedStatus, { dot: string; glow: string; label: string; pill: string }> = {
    active: {
      dot: 'bg-(--color-success)',
      glow: '0 0 6px rgba(52,211,153,0.7)',
      label: 'Active',
      pill: 'border border-(--color-success-border) bg-(--color-success-bg) text-(--color-success-text)',
    },
    inactive: {
      dot: 'bg-text-tertiary',
      glow: '0 0 6px rgba(161,161,170,0.7)',
      label: 'Inactive',
      pill: 'border border-(--color-border-elevated) bg-(--color-surface-elevated) text-text-secondary',
    },
    pending: {
      dot: 'bg-(--color-warning)',
      glow: '0 0 6px rgba(251,191,36,0.7)',
      label: 'Pending',
      pill: 'border border-(--color-warning-border) bg-(--color-warning-bg) text-(--color-warning-text)',
    },
    suspended: {
      dot: 'bg-(--color-danger)',
      glow: '0 0 6px rgba(248,113,113,0.7)',
      label: 'Suspended',
      pill: 'border border-(--color-danger-border) bg-(--color-danger-bg) text-(--color-danger-text)',
    },
  }

  const current = statusConfig[status]

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${current.pill}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${current.dot}`} style={{ boxShadow: current.glow }} aria-hidden="true" />
      {current.label}
    </span>
  )
}

interface PendingApprovalUser {
  id: string
  email: string
  username: string
  role: string
  full_name?: string
  phone_number?: string
  license_number?: string
  license_issued_date?: string
  license_expiry_date?: string
  verified: boolean
  approval_status: string
  created_by_name?: string
  created_at: string
}

interface ClientSiteOption {
  id: string
  name: string
  address?: string | null
  isActive?: boolean
}

interface SuperadminDashboardProps {
  user: AppUser
  onLogout: () => void
  onViewChange?: (view: string) => void
  activeView?: string
}

interface SuperadminOperationsMapSectionProps {
  trackingAccuracyMode: TrackingAccuracyMode
}

const SuperadminOperationsMapSection: FC<SuperadminOperationsMapSectionProps> = ({ trackingAccuracyMode }) => {
  const { trackingPoints, hasTrackingAccess } = useOperationalMapData()

  const mapCounts = useMemo(() => {
    if (!hasTrackingAccess || trackingPoints.length === 0) {
      return { recentVehicleReports: 0, recentGuardReports: 0 }
    }

    const personRecencyMinutes = getPersonRecencyMinutes(trackingAccuracyMode)
    const vehicleRecencyMinutes = getVehicleRecencyMinutes(trackingAccuracyMode)
    const now = Date.now()
    const recentGuardReportIds = new Set<string>()
    const recentVehicleReportIds = new Set<string>()

    for (const point of trackingPoints) {
      const recordedAt = new Date(point.recordedAt).getTime()
      if (Number.isNaN(recordedAt)) continue

      const pointAgeMinutes = (now - recordedAt) / 60000
      const pointKey = point.entityId || point.userId || point.id
      if (!pointKey) continue

      if (point.entityType.toLowerCase() === 'vehicle') {
        const movementStatus = point.movementStatus?.trim().toLowerCase()
        if (pointAgeMinutes <= vehicleRecencyMinutes && movementStatus !== 'offline') {
          recentVehicleReportIds.add(pointKey)
        }
        continue
      }

      if (pointAgeMinutes <= personRecencyMinutes) {
        recentGuardReportIds.add(pointKey)
      }
    }

    return {
      recentVehicleReports: recentVehicleReportIds.size,
      recentGuardReports: recentGuardReportIds.size,
    }
  }, [hasTrackingAccess, trackingAccuracyMode, trackingPoints])

  return (
    <div className="w-full min-w-0 space-y-4 animate-fade-in">
      <ErrorBoundary sectionLabel="Operations Map" inline>
        <OperationalEventProvider>
          <OperationalMapPanel
            recentVehicleReports={mapCounts.recentVehicleReports}
            recentGuardReports={mapCounts.recentGuardReports}
          />
        </OperationalEventProvider>
      </ErrorBoundary>
      <ErrorBoundary sectionLabel="Post checks" inline>
        <PostCheckOperations />
      </ErrorBoundary>
    </div>
  )
}

const SuperadminDashboard: FC<SuperadminDashboardProps> = ({ user, onLogout, onViewChange, activeView }) => {
  const [users, setUsers] = useState<User[]>([])
  const [loading, setLoading] = useState<boolean>(true)
  const [, setStats] = useState<any>({})
  const [editingUser, setEditingUser] = useState<User | null>(null)
  const [passwordResetUser, setPasswordResetUser] = useState<User | null>(null)
  const [editingShift, setEditingShift] = useState<any | null>(null)
  const [error, setError] = useState<string>('')
  const [activeSection, setActiveSection] = useState<'inbox' | 'dashboard' | 'approvals' | 'requests' | 'schedule' | 'missions' | 'analytics' | 'trips' | 'audit-log' | 'manage' | 'operations-map'>('dashboard')
  const [shifts, setShifts] = useState<OpsShift[]>([])
  const [schedulePage, setSchedulePage] = useState(1)
  const schedulePageCount = Math.max(1, Math.ceil(shifts.length / SCHEDULE_PAGE_SIZE))
  const schedulePageStart = (schedulePage - 1) * SCHEDULE_PAGE_SIZE
  const visibleShifts = shifts.slice(schedulePageStart, schedulePageStart + SCHEDULE_PAGE_SIZE)
  const [shiftsLoading, setShiftsLoading] = useState<boolean>(false)
  const [missions, setMissions] = useState<MissionListEntry[]>([])
  const [missionsLoading, setMissionsLoading] = useState<boolean>(false)
  const [missionStatusBusy, setMissionStatusBusy] = useState(false)
  const [missionStatusError, setMissionStatusError] = useState('')
  const [assignmentResourcesError, setAssignmentResourcesError] = useState('')
  const [pendingApprovals, setPendingApprovals] = useState<PendingApprovalUser[]>([])
  const [approvalLoadError, setApprovalLoadError] = useState('')
  const [selectedApproval, setSelectedApproval] = useState<PendingApprovalUser | null>(null)
  const [rejectionApproval, setRejectionApproval] = useState<PendingApprovalUser | null>(null)
  const [approvalsLoading, setApprovalsLoading] = useState<boolean>(false)
  const [processingApprovalId, setProcessingApprovalId] = useState<string | null>(null)
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false)
  const [missionFormData, setMissionFormData] = useState({
    mission_name: '',
    date: '',
    start_time: '',
    end_time: '',
    priority: 'medium',
    special_requirements: ''
  })
  const [missionResponse, setMissionResponse] = useState<any>(null)
  const [missionFieldErrors, setMissionFieldErrors] = useState<MissionFieldErrors>({})
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [searchQuery, setSearchQuery] = useState<string>('')
  const [quickUserFilter, setQuickUserFilter] = useState<'all' | 'active' | 'pending' | 'supervisor' | 'guard'>('all')
  const [trackingAccuracyMode] = useState<TrackingAccuracyMode>(getTrackingAccuracyMode())
  const [userPage, setUserPage] = useState(1)
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([])
  const [bulkProcessing, setBulkProcessing] = useState<boolean>(false)
  const [pendingUserDeletion, setPendingUserDeletion] = useState<PendingUserDeletion | null>(null)
  const [availableGuards, setAvailableGuards] = useState<User[]>([])
  const [availableClientSites, setAvailableClientSites] = useState<ClientSiteOption[]>([])
  const [availableFirearms, setAvailableFirearms] = useState<any[]>([])
  const [availableVehicles, setAvailableVehicles] = useState<any[]>([])
  const [selectedGuards, setSelectedGuards] = useState([''])
  const [selectedFirearms, setSelectedFirearms] = useState<string>('')
  const [selectedVehicles, setSelectedVehicles] = useState<string>('')
  const [showAddScheduleForm, setShowAddScheduleForm] = useState<boolean>(false)
  const [, setRefreshing] = useState<boolean>(false)
  const [clientSitesLoading, setClientSitesLoading] = useState<boolean>(false)
  const [clientSitesError, setClientSitesError] = useState<string>('')
  const [createGuardModalOpen, setCreateGuardModalOpen] = useState<boolean>(false)
  const [scheduleFormData, setScheduleFormData] = useState({
    guard_id: '',
    client_site: '',
    date: '',
    start_time: '',
    end_time: ''
  })
  const normalizedViewerRole = normalizeRole(user.role)
  const isSuperadminViewer = normalizedViewerRole === 'superadmin'
  const isAdminViewer = normalizedViewerRole === 'admin'
  const isSupervisorViewer = normalizedViewerRole === 'supervisor'
  const canManageUsers = can(normalizedViewerRole, 'manage_users')
  const canApproveGuards = normalizedViewerRole === 'admin' || normalizedViewerRole === 'superadmin'
  const canCreateGuardAccounts = can(normalizedViewerRole, 'create_guard_accounts')
  const canViewUserDirectory = canManageUsers || canCreateGuardAccounts
  const navItems = getSidebarNav(user.role)
  const navigate = useNavigate()
  const handleInboxAction = useCallback((type: string) => {
    if (type === 'operational-request') {
      navigate(ROUTES.REQUESTS)
    } else if (type === 'approval') {
      navigate(ROUTES.APPROVALS)
    } else if (type === 'firearm') {
      navigate(ROUTES.FIREARMS)
    } else if (type === 'shift') {
      navigate(ROUTES.SCHEDULE)
    } else if (type === 'incident-review' || type === 'operations-map') {
      navigate(ROUTES.OPERATIONS_MAP)
    } else if (type === 'guard-compliance') {
      navigate(ROUTES.GUARD_COMPLIANCE)
    } else if (type === 'firearm-compliance') {
      navigate(ROUTES.FIREARM_COMPLIANCE)
    }
  }, [navigate])

  const canViewUserRow = (targetRoleRaw: string) => {
    const targetRole = normalizeRole(targetRoleRaw)
    if (isSuperadminViewer) return true
    if (isAdminViewer) return targetRole !== 'superadmin'
    if (isSupervisorViewer) return targetRole === 'guard'
    return false
  }
  const canEditUserRow = (target: User) => {
    const targetRole = normalizeRole(target.role)
    if (!normalizedViewerRole || !targetRole) return false
    return target.id === user.id || rolePriority[normalizedViewerRole] < rolePriority[targetRole]
  }
  const canDeleteUserRow = (target: User) => canManageUsers && target.id !== user.id && canEditUserRow(target)
  const sectionTitle =
    activeSection === 'inbox' ? 'Inbox' :
    activeSection === 'dashboard' ? 'Dashboard' :
    activeSection === 'approvals' ? 'Guard Approvals' :
    activeSection === 'requests' ? 'Operational Requests' :
    activeSection === 'schedule' ? 'Guard Schedules' :
    activeSection === 'missions' ? 'Mission Assignment' :
    activeSection === 'analytics' ? 'Analytics & Reports' :
    activeSection === 'trips' ? 'Trip Management' :
    activeSection === 'audit-log' ? 'System Audit Log' :
    activeSection === 'manage' ? 'Resource Management' :
    activeSection === 'operations-map' ? 'Operations Map' : 'Dashboard'
  const badgeLabel =
    activeSection === 'dashboard' ? 'Overview' :
    activeSection === 'approvals' ? 'Approvals' :
    activeSection === 'requests' ? 'Requests' :
    activeSection === 'trips' ? 'Trips' :
    activeSection === 'audit-log' ? 'Audit Log' :
    activeSection === 'manage' ? 'Management' :
    activeSection === 'operations-map' ? 'Ops Map' :
    activeSection.replace('-', ' ')

  const addNotification = (type: 'success' | 'error' | 'info' | 'warning', title: string, message: string) => {
    const notification = createNotification(type, title, message)
    setNotifications(prev => [...prev, notification])
  }

  const dismissNotification = (id: string) => {
    setNotifications(prev => prev.filter(n => n.id !== id))
  }

  useEffect(() => {
    const controller = new AbortController()

    if (canViewUserDirectory) {
      void fetchData(controller.signal)
    } else {
      setLoading(false)
      setUsers([])
      setStats({
        totalUsers: 0,
        superadmins: 0,
        admins: 0,
        supervisors: 0,
        guards: 0,
      })
    }
    if (activeSection === 'dashboard') {
      if (canApproveGuards) fetchPendingApprovals()
    } else if (activeSection === 'approvals') {
      if (canApproveGuards) fetchPendingApprovals()
    } else if (activeSection === 'schedule') {
      void fetchAssignmentResources(false, controller.signal)
      void fetchShifts(true, controller.signal)
      fetchClientSites()
    } else if (activeSection === 'missions') {
      void fetchAssignmentResources(true, controller.signal)
      void fetchMissions(controller.signal)
    }

    return () => controller.abort()
  }, [activeSection, canViewUserDirectory, canApproveGuards])

  useEffect(() => {
    if (!activeView) return
    const viewToSection: Record<string, 'inbox' | 'dashboard' | 'approvals' | 'requests' | 'schedule' | 'missions' | 'analytics' | 'trips' | 'audit-log' | 'manage' | 'operations-map'> = {
      inbox: 'inbox',
      users: 'dashboard',
      dashboard: 'dashboard',
      approvals: 'approvals',
      requests: 'requests',
      schedule: 'schedule',
      missions: 'missions',
      analytics: 'analytics',
      trips: 'trips',
      'audit-log': 'audit-log',
      manage: 'manage',
      'operations-map': 'operations-map',
    }
    const nextSection = viewToSection[activeView]
    if (nextSection) {
      setActiveSection((previousSection) => previousSection === nextSection ? previousSection : nextSection)
    }
  }, [activeView])

  const fetchData = async (signal?: AbortSignal) => {
    try {
      setLoading(true)
      const data = await fetchJsonOrThrow<any>(
        `${API_BASE_URL}/api/users?page_size=200`,
        { headers: getAuthHeaders(), signal },
        'Failed to fetch users',
      )
      const users = Array.isArray(data) ? data : (data.users || data || [])
      setUsers(users)
      
      // Calculate stats
      const superadminCount = users.filter((u: User) => u.role === 'superadmin').length
      const adminCount = users.filter((u: User) => u.role === 'admin').length
      const supervisorCount = users.filter((u: User) => u.role === 'supervisor').length
      const guardCount = users.filter((u: User) => normalizeRole(u.role) === 'guard').length
      
      setStats({
        totalUsers: users.length,
        superadmins: superadminCount,
        admins: adminCount,
        supervisors: supervisorCount,
        guards: guardCount,
      })
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) return
      logError('Error fetching data:', err)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  const fetchShifts = async (showLoading = true, signal?: AbortSignal) => {
    try {
      if (showLoading) setShiftsLoading(true)
      const roster = await fetchOpsShifts('all', signal)
      if (signal?.aborted) return
      setShifts(roster)
      setSchedulePage((page) => Math.min(page, Math.max(1, Math.ceil(roster.length / SCHEDULE_PAGE_SIZE))))
      setError('')
    } catch (err) {
      if (signal?.aborted) return
      setError('Error loading shifts: ' + (err instanceof Error ? err.message : String(err)))
    } finally {
      if (showLoading && !signal?.aborted) setShiftsLoading(false)
    }
  }

  const fetchMissions = async (signal?: AbortSignal) => {
    try {
      setMissionsLoading(true)
      const data = await fetchJsonOrThrow<{ missions?: MissionListEntry[] }>(
        `${API_BASE_URL}/api/missions`,
        { headers: getAuthHeaders(), signal, cache: 'no-store' },
        'Failed to fetch missions',
      )
      if (signal?.aborted) return
      setMissions(data.missions || [])
      setError('')
    } catch (err) {
      if (!signal?.aborted) setError('Error loading missions: ' + (err instanceof Error ? err.message : String(err)))
    } finally {
      if (!signal?.aborted) setMissionsLoading(false)
    }
  }

  const handleMissionStatus = async (missionId: string, status: 'in_progress' | 'completed', expectedStatus: string) => {
    setMissionStatusBusy(true)
    setMissionStatusError('')
    try {
      await saveTripStatus(missionId, status, expectedStatus)
      await fetchMissions()
    } catch (err) {
      setMissionStatusError(err instanceof Error ? err.message : 'Failed to update mission status')
    } finally {
      setMissionStatusBusy(false)
    }
  }

  const fetchClientSites = async () => {
    try {
      setClientSitesLoading(true)
      setClientSitesError('')
      const data = await fetchJsonOrThrow<any>(
        `${API_BASE_URL}/api/tracking/client-sites`,
        { headers: getAuthHeaders() },
        'Failed to fetch client sites',
      )
      const sites = Array.isArray(data?.sites) ? data.sites : []
      const normalizedSites = sites
        .filter((site: any) => typeof site?.name === 'string' && site.name.trim().length > 0)
        .filter((site: any) => site.isActive !== false)
        .map((site: any) => ({
          id: String(site.id || site.name),
          name: String(site.name),
          address: typeof site.address === 'string' && site.address.trim().length > 0 ? site.address : null,
          isActive: site.isActive !== false,
        }))
      setAvailableClientSites(normalizedSites)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch client sites'
      setClientSitesError(message)
      logError('Error fetching client sites:', err)
    } finally {
      setClientSitesLoading(false)
    }
  }

  const fetchPendingApprovals = async () => {
    try {
      setApprovalsLoading(true)
      const data = await fetchJsonOrThrow<any>(
        `${API_BASE_URL}/api/users/pending-approvals`,
        { headers: getAuthHeaders() },
        'Failed to fetch pending approvals',
      )
      const pendingList = Array.isArray(data) ? data : data?.users
      if (!Array.isArray(pendingList)) throw new Error('Approval response was unavailable.')
      setPendingApprovals(pendingList)
      setApprovalLoadError('')
    } catch (err) {
      setApprovalLoadError(err instanceof Error ? err.message : 'Approval response was unavailable.')
    } finally {
      setApprovalsLoading(false)
    }
  }

  const fetchAssignmentResources = async (includeEquipment: boolean, signal?: AbortSignal) => {
    try {
      setAssignmentResourcesError('')
      const options = { headers: getAuthHeaders(), signal, cache: 'no-store' as const }
      const guardsData = await fetchJsonOrThrow<any>(`${API_BASE_URL}/api/guards`, options, 'Failed to fetch guards')
      if (signal?.aborted) return
      const guards = Array.isArray(guardsData) ? guardsData : (guardsData?.guards || [])
      setAvailableGuards(guards)
      if (!includeEquipment) return

      const fetchAvailableFirearms = async () => {
        const firearms: any[] = []
        let page = 1
        while (!signal?.aborted) {
          const params = new URLSearchParams({ state: 'available', page: String(page), page_size: '200' })
          const data = await fetchJsonOrThrow<{ firearms?: any[]; total?: number } | any[]>(
            `${API_BASE_URL}/api/firearms?${params}`, options, 'Failed to fetch available firearms',
          )
          const batch = Array.isArray(data) ? data : (data.firearms || [])
          firearms.push(...batch)
          if (Array.isArray(data) || !data.total || firearms.length >= data.total || !batch.length) break
          page += 1
        }
        return firearms
      }

      const [firearms, vehiclesData, driverAssignments] = await Promise.all([
        fetchAvailableFirearms(),
        fetchJsonOrThrow<any>(`${API_BASE_URL}/api/armored-cars`, options, 'Failed to fetch armored cars'),
        fetchJsonOrThrow<Array<{ car_id: string; guard_id: string; guard_name?: string; status: string }>>(
          `${API_BASE_URL}/api/driver-assignments`, options, 'Failed to load vehicle drivers',
        ),
      ])
      if (signal?.aborted) return
      setAvailableFirearms(firearms.filter((f: any) => {
        const expiry = f.licenseExpiryDate || f.license_expiry_date
        return f.status === 'available' && expiry && new Date(expiry).getTime() > Date.now()
      }))

      const vehicles = Array.isArray(vehiclesData)
        ? vehiclesData
        : (vehiclesData?.armored_cars || vehiclesData?.vehicles || [])
      const drivers = new Map(driverAssignments.filter((driver) => driver.status === 'active').map((driver) => [driver.car_id, driver]))
      const eligibleVehicles = vehicles
        .filter((vehicle: any) => ['available', 'operational'].includes(String(vehicle.status).toLowerCase()) && drivers.has(vehicle.id))
        .map((vehicle: any) => ({ ...vehicle, driverName: drivers.get(vehicle.id)?.guard_name || drivers.get(vehicle.id)?.guard_id }))
      setAvailableVehicles(eligibleVehicles)
      setSelectedVehicles((current) => eligibleVehicles.some((vehicle: { id: string }) => vehicle.id === current) ? current : '')
    } catch (err) {
      if (signal?.aborted) return
      setAssignmentResourcesError(err instanceof Error ? err.message : 'Failed to load assignment resources')
    }
  }

  const showMissionFieldErrors = (errors: MissionFieldErrors) => {
    setMissionFieldErrors(errors)
    const [firstField] = Object.keys(errors)
    if (firstField) requestAnimationFrame(() => document.getElementById(firstField)?.focus())
  }

  const missionControlA11y = (id: MissionField, description?: string) => ({
    'aria-invalid': missionFieldErrors[id] ? true : undefined,
    'aria-describedby': [description, missionFieldErrors[id] && `${id}-error`].filter(Boolean).join(' ') || undefined,
  })

  const missionFieldError = (id: MissionField) => missionFieldErrors[id] && (
    <p id={`${id}-error`} className="mt-1 text-sm text-danger-text">{missionFieldErrors[id]}</p>
  )

  const handleMissionSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError('')
    const errors: MissionFieldErrors = {}
    if (!missionFormData.mission_name) errors['mission-name'] = 'Enter a mission name.'
    selectedGuards.forEach((guard, index) => {
      const field: MissionField = `mission-guard-${index + 1}`
      if (!guard) errors[field] = 'Select a guard for this slot.'
      else if (selectedGuards.indexOf(guard) !== index) errors[field] = 'Select a different guard for this slot.'
    })
    if (!selectedFirearms) errors['mission-firearm'] = 'Select a firearm.'
    if (!availableVehicles.some((vehicle) => vehicle.id === selectedVehicles)) {
      errors['mission-vehicle'] = 'Select a vehicle with an assigned driver.'
    }
    if (!missionFormData.date) errors['mission-date'] = 'Enter the mission date.'
    if (!missionFormData.start_time) errors['mission-start-time'] = 'Enter a start time.'
    if (!missionFormData.end_time) errors['mission-end-time'] = 'Enter an end time.'
    else if (missionFormData.start_time && missionFormData.end_time <= missionFormData.start_time) {
      errors['mission-end-time'] = 'End time must be later than start time.'
    }
    showMissionFieldErrors(errors)
    if (Object.keys(errors).length > 0) return

    try {
      setMissionsLoading(true)
      const data = await fetchJsonOrThrow<any>(`${API_BASE_URL}/api/missions/assign`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          ...missionFormData,
          guards_required: selectedGuards.length,
          firearms_required: selectedFirearms ? 1 : 0,
          vehicles_required: selectedVehicles ? 1 : 0,
          guard_ids: selectedGuards,
          firearm_id: selectedFirearms,
          vehicle_id: selectedVehicles,
        })
      }, 'Failed to assign mission')
      setMissionResponse(data)
      
      // Add success notification
      addNotification(
        'success',
        'Mission Assigned Successfully',
        `Mission ${missionFormData.mission_name} assigned with ${data.allocated_resources?.guards?.length || 0} guards, ${data.allocated_resources?.firearms?.length || 0} firearms, and ${data.allocated_resources?.vehicles?.length || 0} vehicles`
      )
      
      // Reset form
      setMissionFormData({
        mission_name: '',
        date: '',
        start_time: '',
        end_time: '',
        priority: 'medium',
        special_requirements: ''
      })
      setSelectedGuards([''])
      setSelectedFirearms('')
      setSelectedVehicles('')

      // Refresh missions list
      await Promise.all([fetchMissions(), fetchAssignmentResources(true)])
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to assign mission'
      if (message.includes('Insufficient guards available')) showMissionFieldErrors({ 'mission-guard-1': message })
      else if (message.includes('Insufficient firearms available')) showMissionFieldErrors({ 'mission-firearm': message })
      else if (message.includes('Insufficient available vehicles')) showMissionFieldErrors({ 'mission-vehicle': message })
      else {
        setError(message)
        addNotification('error', 'Mission Assignment Failed', message)
      }
    } finally {
      setMissionsLoading(false)
    }
  }

  const handleNavigate = (view: string) => {
    if (view === 'approvals' && !canApproveGuards) return
    const route = VIEW_TO_ROUTE[view]
    if (route) {
      startTransition(() => { void navigate(route) })
    } else if (onViewChange) {
      onViewChange(view)
    }
  }

  const handleScheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const hasRequiredFields = scheduleFormData.guard_id
      && scheduleFormData.client_site
      && scheduleFormData.date
      && scheduleFormData.start_time
      && scheduleFormData.end_time

    if (!hasRequiredFields) {
      const message = 'Select a guard, client site, date, start time, and end time before creating a schedule.'
      setError(message)
      addNotification('error', 'Schedule Incomplete', message)
      return
    }

    try {
      setShiftsLoading(true)
      setError('')

      const { startTime, endTime } = manilaScheduleToUtc(
        scheduleFormData.date,
        scheduleFormData.start_time,
        scheduleFormData.end_time,
      )
      
      const payload = {
        guardId: scheduleFormData.guard_id,
        clientSite: scheduleFormData.client_site,
        startTime,
        endTime,
        status: 'scheduled'
      }

      await fetchJsonOrThrow<any>(`${API_BASE_URL}/api/guard-replacement/shifts`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload)
      }, 'Failed to create schedule')

      addNotification('success', 'Schedule Created', 'Guard schedule created successfully')
      
      // Reset form
      setScheduleFormData({
        guard_id: '',
        client_site: '',
        date: '',
        start_time: '',
        end_time: ''
      })
      setShowAddScheduleForm(false)

      // Refresh shifts list
      await fetchShifts()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create schedule'
      setError(message)
      addNotification('error', 'Schedule Creation Failed', message)
    } finally {
      setShiftsLoading(false)
    }
  }

  const handleEditUser = (target: User) => {
    if (canEditUserRow(target)) setEditingUser(target)
  }

  const handleSaveUser = async (updatedData: Partial<User>) => {
    if (!editingUser || !canEditUserRow(editingUser)) return

    try {
      await fetchJsonOrThrow<any>(`${API_BASE_URL}/api/user/${editingUser.id}`, {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(updatedData),
      }, 'Failed to update user')

      // Refresh user list
      await fetchData()
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user')
      throw err
    }
  }

  const deleteUser = async (userId: string) => {
    try {
      await fetchJsonOrThrow<any>(`${API_BASE_URL}/api/user/${userId}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      }, 'Failed to delete user')

      // Refresh user list
      await fetchData()
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete user')
    }
  }

  const requestDeleteUser = (userId: string) => {
    const targetUser = users.find((candidate) => candidate.id === userId)
    if (!targetUser || !canDeleteUserRow(targetUser)) return
    setPendingUserDeletion({
      users: [targetUser],
      bulk: false,
    })
  }

  const roleScopedUsers = users.filter(u => canViewUserRow(u.role))

  const pendingApprovalIds = useMemo(() => new Set(pendingApprovals.map(p => p.id)), [pendingApprovals])

  const userStatusById = useMemo(() => {
    const map = new Map<string, UserDerivedStatus>()
    for (const userRow of roleScopedUsers) {
      map.set(userRow.id, getUserDerivedStatus(userRow, pendingApprovalIds))
    }
    return map
  }, [roleScopedUsers, pendingApprovalIds])

  const filteredUsers = roleScopedUsers.filter((u) => {
    if (quickUserFilter === 'active') return userStatusById.get(u.id) === 'active'
    if (quickUserFilter === 'pending') return userStatusById.get(u.id) === 'pending'
    if (quickUserFilter === 'supervisor' || quickUserFilter === 'guard') return normalizeRole(u.role) === quickUserFilter
    return true
  }).filter((u) => {
    if (!searchQuery) return true
    const normalizedQuery = searchQuery.toLowerCase()
    const email = (u.email || '').toLowerCase()
    const username = (u.username || '').toLowerCase()
    const fullName = (u.full_name || '').toLowerCase()
    return email.includes(normalizedQuery) || username.includes(normalizedQuery) || fullName.includes(normalizedQuery)
  })
    .sort((a, b) => {
      const roleA = normalizeRole(a.role)
      const roleB = normalizeRole(b.role)
      const roleOrderA = roleA == null ? Number.MAX_SAFE_INTEGER : rolePriority[roleA]
      const roleOrderB = roleB == null ? Number.MAX_SAFE_INTEGER : rolePriority[roleB]
      const roleDelta = roleOrderA - roleOrderB
      if (roleDelta !== 0) return roleDelta

      const nameA = (a.full_name || a.username || a.email || '').toLowerCase()
      const nameB = (b.full_name || b.username || b.email || '').toLowerCase()
      return nameA.localeCompare(nameB)
    })

  const totalVisibleUsers = filteredUsers.length
  const totalUserPages = Math.max(1, Math.ceil(totalVisibleUsers / USER_PAGE_SIZE))
  const pagedUsers = filteredUsers.slice((userPage - 1) * USER_PAGE_SIZE, userPage * USER_PAGE_SIZE)

  useEffect(() => {
    setUserPage((page) => Math.min(page, totalUserPages))
  }, [totalUserPages])

  const summaryStats = useMemo(() => {
    const active = roleScopedUsers.filter(u => getUserDerivedStatus(u, pendingApprovalIds) === 'active').length
    const pending = roleScopedUsers.filter(u => getUserDerivedStatus(u, pendingApprovalIds) === 'pending').length
    const supervisors = roleScopedUsers.filter(u => normalizeRole(u.role) === 'supervisor').length
    return {
      total: roleScopedUsers.length,
      active,
      pending,
      supervisors,
    }
  }, [roleScopedUsers, pendingApprovalIds])

  const selectableUserIds = pagedUsers
    .filter(canDeleteUserRow)
    .map(u => u.id)

  const allSelectableChecked = selectableUserIds.length > 0 && selectableUserIds.every(id => selectedUserIds.includes(id))

  const toggleUserSelection = (targetId: string) => {
    setSelectedUserIds((prev) => prev.includes(targetId) ? prev.filter(id => id !== targetId) : [...prev, targetId])
  }

  const toggleSelectAllVisible = () => {
    if (allSelectableChecked) {
      setSelectedUserIds((prev) => prev.filter(id => !selectableUserIds.includes(id)))
      return
    }
    setSelectedUserIds((prev) => Array.from(new Set([...prev, ...selectableUserIds])))
  }

  const canResetGuardPassword = normalizeRole(user.role) === 'admin' || normalizeRole(user.role) === 'superadmin'

  const handleResetPasswordAction = (targetUser: User) => {
    if (!canResetGuardPassword || normalizeRole(targetUser.role) !== 'guard') return
    setPasswordResetUser(targetUser)
  }

  const handleApproveIfPending = async (targetUser: User) => {
    if (!pendingApprovalIds.has(targetUser.id)) return
    await handleApprovalAction(targetUser.id, 'approve')
  }

  const handleBulkApproveSelected = async () => {
    const pendingSelected = selectedUserIds.filter(id => pendingApprovalIds.has(id))
    if (pendingSelected.length === 0) {
      addNotification('info', 'No Pending Accounts Selected', 'Select at least one pending account to approve.')
      return
    }

    try {
      setBulkProcessing(true)
      const approvedIds: string[] = []
      for (const id of pendingSelected) {
        if (await handleApprovalAction(id, 'approve')) approvedIds.push(id)
      }
      if (approvedIds.length > 0) {
        const title = approvedIds.length === pendingSelected.length ? 'Bulk Approval Complete' : 'Bulk Approval Partially Complete'
        addNotification('success', title, `${approvedIds.length} of ${pendingSelected.length} accounts approved.`)
        setSelectedUserIds((previous) => previous.filter((id) => !approvedIds.includes(id)))
      }
    } finally {
      setBulkProcessing(false)
    }
  }

  const handleBulkDeleteSelected = () => {
    if (!canManageUsers) {
      addNotification('info', 'Delete Not Available', 'Supervisors can edit guard records but cannot delete accounts.')
      return
    }

    const deletableUsers = filteredUsers.filter(u => selectedUserIds.includes(u.id) && canDeleteUserRow(u))
    if (deletableUsers.length === 0) {
      addNotification('info', 'No Deletable Users Selected', 'Select users you are allowed to remove.')
      return
    }

    setPendingUserDeletion({ users: deletableUsers, bulk: true })
  }

  const confirmUserDeletion = async () => {
    if (!pendingUserDeletion) return

    if (!pendingUserDeletion.bulk) {
      const targetUser = pendingUserDeletion.users[0]
      await deleteUser(targetUser.id)
      return
    }

    try {
      setBulkProcessing(true)
      await Promise.all(
        pendingUserDeletion.users.map((targetUser) =>
          fetchJsonOrThrow<any>(`${API_BASE_URL}/api/user/${targetUser.id}`, {
            method: 'DELETE',
            headers: getAuthHeaders(),
          }, `Failed to delete ${targetUser.email}`)
        )
      )
      addNotification('success', 'Bulk Delete Complete', `${pendingUserDeletion.users.length} account(s) deleted.`)
      await fetchData()
      setSelectedUserIds([])
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bulk delete failed'
      setError(message)
      addNotification('error', 'Bulk Delete Failed', message)
    } finally {
      setBulkProcessing(false)
    }
  }

  const handleRefresh = async () => {
    try {
      setRefreshing(true)
      const tasks: Promise<any>[] = [fetchData()]
      if (canApproveGuards && (activeSection === 'dashboard' || activeSection === 'approvals')) tasks.push(fetchPendingApprovals())
      if (activeSection === 'schedule') tasks.push(fetchShifts(), fetchAssignmentResources(false))
      if (activeSection === 'missions') tasks.push(fetchMissions(), fetchAssignmentResources(true))
      await Promise.all(tasks)
    } finally {
      window.setTimeout(() => setRefreshing(false), 500)
    }
  }

  const handleApprovalAction = async (targetUserId: string, action: 'approve' | 'reject', reason?: string): Promise<boolean> => {
    try {
      setProcessingApprovalId(targetUserId)
      await fetchJsonOrThrow<any>(`${API_BASE_URL}/api/users/${targetUserId}/approval`, {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ action, reason }),
      }, `Failed to ${action} account`)

      addNotification(
        'success',
        action === 'approve' ? 'Guard Approved' : 'Guard Rejected',
        action === 'approve' ? 'Guard account approved successfully' : 'Guard account rejected successfully'
      )
      setSelectedApproval((current) => current?.id === targetUserId ? null : current)
      await fetchPendingApprovals()
      await fetchData()
      setError('')
      return true
    } catch (err) {
      const message = `Unable to ${action} this guard account. Try again.`
      setError(message)
      addNotification('error', 'Approval Action Failed', message)
      return false
    } finally {
      setProcessingApprovalId(null)
    }
  }

  const openRejectionDialog = (approval: PendingApprovalUser) => {
    setRejectionApproval(approval)
    setError('')
  }

  const missionStatus = (mission: MissionListEntry) => (
    <span className={mission.status === 'completed' ? 'soc-status-success' : isTripInProgress(mission.status) ? 'soc-status-warning' : 'soc-status-info'}>
      {mission.status?.replace(/_/g, ' ') || 'Unknown'}
    </span>
  )
  const missionAction = (mission: MissionListEntry) => {
    const status = mission.status
    if (status !== 'scheduled' && !isTripInProgress(status)) return null
    return (
      <button type="button" disabled={missionStatusBusy} className="soc-btn-primary whitespace-nowrap"
        onClick={() => void handleMissionStatus(mission.id, status === 'scheduled' ? 'in_progress' : 'completed', status)}>
        {status === 'scheduled' ? 'Start Mission' : 'End Mission'}
      </button>
    )
  }

  const approvalStatus = (registration: PendingApprovalUser) => (
    <span className={registration.verified ? 'soc-status-warning' : 'soc-status-danger'}>
      {registration.verified ? 'Pending approval' : 'Pending verification'}
    </span>
  )

  const approvalActions = (registration: PendingApprovalUser, showDetails = true) => (
    <div className="flex flex-wrap gap-2">
      {showDetails && <button type="button" className="soc-btn-secondary" aria-haspopup="dialog" onClick={() => setSelectedApproval(registration)}>Details</button>}
      <button type="button" className="soc-btn-primary" disabled={processingApprovalId === registration.id} onClick={() => void handleApprovalAction(registration.id, 'approve')}>Approve</button>
      <button type="button" className="soc-btn-danger" aria-haspopup="dialog" disabled={processingApprovalId === registration.id} onClick={() => openRejectionDialog(registration)}>Reject</button>
    </div>
  )

  return (
    <>
      <NotificationCenter notifications={notifications} onDismiss={dismissNotification} />
      <OperationalShell
        user={user}
        title={sectionTitle}
        badgeLabel={badgeLabel}
        navItems={navItems}
        activeView={activeSection}
        onNavigate={handleNavigate}
        onLogout={onLogout}
        mobileMenuOpen={mobileMenuOpen}
        onMenuOpen={() => setMobileMenuOpen(true)}
        onMenuClose={() => setMobileMenuOpen(false)}
        onLogoClick={() => navigate(ROUTES.DASHBOARD)}
        error={error}
      >

        {activeSection === 'inbox' ? (
          <div className="min-w-0">
            {isSuperadminViewer ? (
              <SuperadminInboxPanel userId={user.id} onAction={handleInboxAction} />
            ) : isAdminViewer ? (
              <AdminInboxPanel userId={user.id} onAction={handleInboxAction} />
            ) : (
              <SupervisorInboxPanel userId={user.id} onAction={handleInboxAction} />
            )}
          </div>
        ) : activeSection === 'dashboard' && error ? (
          <div className="flex flex-1 items-center justify-center py-8">
            <section className="w-full max-w-7xl rounded border border-danger-border bg-danger-bg/70 p-6 text-left shadow-lg backdrop-blur-sm">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-danger-text/80">Command Overview Unavailable</p>
              <h2 className="mt-2 text-2xl font-bold text-danger-text">SENTINEL cannot reach the backend services.</h2>
              <p className="mt-3 text-sm leading-6 text-danger-text/90">
                Core command-center data is temporarily unavailable. Check the backend connection, then retry to restore analytics, mission status, and live operational summaries.
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={handleRefresh}
                  className="inline-flex min-h-11 items-center justify-center rounded border border-danger-border bg-surface px-4 py-2 text-sm font-semibold text-text-primary transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-focus-ring)"
                >
                  Retry Dashboard
                </button>
                {canApproveGuards && (
                  <button
                    type="button"
                    onClick={() => handleNavigate('approvals')}
                    className="inline-flex min-h-11 items-center justify-center rounded border border-border bg-surface-elevated px-4 py-2 text-sm font-semibold text-text-primary transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-focus-ring)"
                  >
                    Open Approvals
                  </button>
                )}
              </div>
            </section>
          </div>
        ) : activeSection === 'dashboard' && loading ? (
          <div className="flex-1 flex flex-col gap-6 animate-pulse" aria-busy="true" aria-label="Loading dashboard">
            {/* Command center skeleton */}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="rounded border border-border-subtle bg-surface-elevated px-3 py-4">
                  <div className="h-3 w-20 rounded bg-border-subtle" />
                  <div className="mt-2 h-6 w-12 rounded bg-border-subtle" />
                </div>
              ))}
            </div>
            {/* Table skeleton */}
            <div className="rounded border border-border-subtle bg-surface overflow-hidden">
              <div className="flex items-center justify-between p-5 border-b border-border-subtle">
                <div className="h-5 w-40 rounded bg-border-subtle" />
                <div className="h-8 w-44 rounded bg-border-subtle" />
              </div>
              <div className="divide-y divide-border-subtle">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="flex items-center gap-3 px-5 py-4">
                    <div className="h-9 w-9 rounded-full bg-border-subtle shrink-0" />
                    <div className="flex-1 space-y-2">
                      <div className="h-4 w-32 rounded bg-border-subtle" />
                      <div className="h-3 w-48 rounded bg-border-subtle" />
                    </div>
                    <div className="h-6 w-16 rounded-full bg-border-subtle" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : activeSection === 'dashboard' ? (
          <div className="w-full animate-fade-in space-y-4 md:space-y-6">
            <CommandCenterDashboard
              onNavigate={handleNavigate}
              quickActions={[
                { label: 'Assign Shift', tone: 'primary', onClick: () => handleNavigate('schedule') },
                ...(canApproveGuards ? [{ label: 'Approve Guard', tone: 'approval' as const, onClick: () => handleNavigate('approvals') }] : []),
                { label: 'Allocate Firearm', tone: 'resource', onClick: () => onViewChange?.('allocation') },
                { label: 'Assign Vehicle', tone: 'resource', onClick: () => onViewChange?.('armored-cars') },
                { label: 'Start Trip', tone: 'primary', onClick: () => handleNavigate('trips') },
                { label: 'End Trip', tone: 'caution', onClick: () => handleNavigate('trips') },
                { label: 'Create Mission', tone: 'primary', onClick: () => handleNavigate('missions') },
              ]}
            />

            <section className="w-full bento-card p-0! overflow-hidden table-glass">
              {/* Table header â€” static, never scrolls */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-5 border-b border-border-subtle shrink-0">
                <div>
                  <h2 className="soc-section-title">{isSupervisorViewer ? 'Guard Account Management' : 'User Management'}</h2>
                  <p className="text-xs text-text-tertiary mt-0.5">
                    {isSupervisorViewer ? 'Create and update guard accounts.' : 'Manage guard and staff accounts.'}
                  </p>
                  {isSupervisorViewer ? (
                    <p className="mt-2 text-xs text-text-secondary">
                      Limited management access: you can create and update guard accounts, but only administrators can delete accounts.
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  {canCreateGuardAccounts ? (
                    <button
                      type="button"
                      onClick={() => setCreateGuardModalOpen(true)}
                      className="soc-btn soc-btn-primary"
                    >
                      Create Guard Account
                    </button>
                  ) : null}
                  <div className="relative">
                    <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-tertiary" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                    <input
                      type="text"
                      aria-label="Search users"
                      placeholder={isSupervisorViewer ? 'Search guards...' : 'Search users...'}
                      value={searchQuery}
                      onChange={e => {
                        setSearchQuery(e.target.value)
                        setUserPage(1)
                      }}
                      className="pl-9 pr-9 py-2 text-sm bg-background border border-border-subtle rounded text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-(--color-focus-ring) w-44"
                    />
                    {searchQuery ? <button type="button" onClick={() => { setSearchQuery(''); setUserPage(1) }} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-text-tertiary hover:text-text-primary focus-visible:outline-2 focus-visible:outline-(--color-focus-ring)" aria-label="Clear user search">×</button> : null}
                  </div>
                </div>
              </div>
              <div className={`grid grid-cols-2 gap-3 border-b border-border-subtle px-5 py-4 ${isSupervisorViewer ? 'md:grid-cols-3' : 'md:grid-cols-4'}`}>
                <div className="rounded border border-border-subtle bg-background px-3 py-3">
                  <div className="text-xs font-semibold uppercase tracking-wider text-text-tertiary">{isSupervisorViewer ? 'Total Guards' : 'Total Users'}</div>
                  <div className="mt-1 text-xl font-bold text-text-primary">{summaryStats.total}</div>
                </div>
                <div className="rounded border border-border-subtle bg-background px-3 py-3">
                  <div className="text-xs font-semibold uppercase tracking-wider text-text-tertiary">Active</div>
                  <div className="mt-1 text-xl font-bold text-success-text">{summaryStats.active}</div>
                </div>
                <div className="rounded border border-border-subtle bg-background px-3 py-3">
                  <div className="text-xs font-semibold uppercase tracking-wider text-text-tertiary">Pending</div>
                  <div className="mt-1 text-xl font-bold text-warning-text">{summaryStats.pending}</div>
                </div>
                {!isSupervisorViewer ? (
                  <div className="rounded border border-border-subtle bg-background px-3 py-3">
                    <div className="text-xs font-semibold uppercase tracking-wider text-text-tertiary">Supervisors</div>
                    <div className="mt-1 text-xl font-bold text-info-text">{summaryStats.supervisors}</div>
                  </div>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2 border-b border-border-subtle px-5 py-3" role="group" aria-label="Quick user filters">
                {([
                  ['all', 'All Users'], ['active', 'Active'], ['pending', 'Pending Approval'], ['supervisor', 'Supervisors'], ['guard', 'Guards'],
                ] as const).filter(([value]) => !isSupervisorViewer || (value !== 'supervisor' && value !== 'guard')).map(([value, label]) => (
                  <button key={value} type="button" onClick={() => { setQuickUserFilter(value); setUserPage(1) }} className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${quickUserFilter === value ? 'border-primary bg-primary text-white shadow-xs' : 'border-border-subtle bg-surface text-text-secondary hover:bg-surface-hover'}`}>
                    {label}
                  </button>
                ))}
              </div>
              {canManageUsers && selectedUserIds.length > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-background px-5 py-3">
                  <p className="text-sm font-medium text-text-secondary">
                    {selectedUserIds.length} user{selectedUserIds.length === 1 ? '' : 's'} selected
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {canApproveGuards ? (
                      <button
                        type="button"
                        onClick={handleBulkApproveSelected}
                        disabled={bulkProcessing}
                        className="soc-btn soc-btn-success"
                      >
                        Approve Selected
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={handleBulkDeleteSelected}
                      disabled={bulkProcessing}
                      className="soc-btn soc-btn-danger"
                    >
                      Delete Selected
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedUserIds([])}
                      disabled={bulkProcessing}
                      className="rounded border border-border-subtle bg-background px-3 py-1.5 text-xs font-semibold text-text-secondary disabled:opacity-60"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              ) : null}
              {filteredUsers.length > 0 ? (
                <div className="soc-scroll-area flex-1 min-h-0 overflow-auto">
                  <table className="hidden w-full min-w-[980px] xl:table">
                    <thead className="h-11 border-b border-border-subtle bg-surface-elevated/50 text-xs font-semibold uppercase tracking-wider text-text-tertiary">
                      <tr>
                        {canManageUsers ? <th className="px-4 py-3.5 text-left">
                          <label className="inline-flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={allSelectableChecked}
                              disabled={selectableUserIds.length === 0}
                              onChange={toggleSelectAllVisible}
                              className="h-4 w-4 rounded border-border-subtle bg-background"
                              aria-label="Select all visible users"
                            />
                            <span>Select</span>
                          </label>
                        </th> : null}
                        <th className="px-4 py-3.5 text-left">User Details</th>
                        <th className="px-4 py-3.5 text-left">Username</th>
                        <th className="px-4 py-3.5 text-left">Role</th>
                        <th className="px-4 py-3.5 text-left">Status</th>
                        <th className="px-4 py-3.5 text-left">Last Activity</th>
                        <th className="px-4 py-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedUsers.map((u: User) => {
                        const derivedStatus = userStatusById.get(u.id) || 'inactive'
                        const rowSelected = selectedUserIds.includes(u.id)
                        const canEdit = canEditUserRow(u)
                        const canDelete = canDeleteUserRow(u)
                        const pendingApproval = canApproveGuards && pendingApprovalIds.has(u.id)
                        return (
                          <tr key={u.id} className="border-b border-border-subtle/80 transition-colors hover:bg-surface-hover/50">
                            {canManageUsers ? <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                              {canDelete ? <input
                                type="checkbox"
                                checked={rowSelected}
                                onChange={() => toggleUserSelection(u.id)}
                                className="h-4 w-4 rounded border-border-subtle bg-background"
                                aria-label={`Select ${u.full_name || u.username || u.email}`}
                              /> : null}
                            </td> : null}
                            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                              <div className="flex items-center gap-3">
                                <UserAvatar user={u} />
                                <div className="min-w-0">
                                  <div
                                    className="text-sm font-medium text-text-primary truncate"
                                    title={u.full_name || u.username}
                                  >
                                    {truncateText(u.full_name || u.username, 26)}
                                  </div>
                                  <div className="text-xs text-text-tertiary truncate" title={u.email}>{truncateText(u.email, 30)}</div>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3.5 align-middle text-sm text-text-secondary" title={u.username}>{truncateText(u.username, 22)}</td>
                            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                              <RoleBadge roleRaw={u.role} />
                            </td>
                            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                              <StatusIndicator status={derivedStatus} />
                            </td>
                            <td className="px-4 py-3.5 align-middle text-sm text-text-secondary">
                              {getActivityDetail(u.last_activity_at ?? u.last_seen_at)}
                            </td>
                            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                              <div className="flex items-center justify-end gap-1">
                                {pendingApproval && (
                                  <button
                                    type="button"
                                    onClick={() => handleApproveIfPending(u)}
                                    title="Approve pending user"
                                    aria-label={`Approve ${u.full_name || u.username || u.email}`}
                                    className="min-h-11 min-w-11 rounded p-2 text-text-tertiary transition-colors hover:bg-success-bg hover:text-success-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-focus-ring)"
                                  >
                                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                    </svg>
                                  </button>
                                )}
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => handleEditUser(u)}
                                    title="Edit user"
                                    aria-label={`Edit ${u.full_name || u.username || u.email}`}
                                    className="min-h-11 min-w-11 rounded p-2 text-text-tertiary transition-colors hover:bg-info-bg hover:text-info-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-focus-ring)"
                                  >
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                                  </button>
                                )}
                                {canResetGuardPassword && normalizeRole(u.role) === 'guard' && (
                                  <button
                                    type="button"
                                    onClick={() => handleResetPasswordAction(u)}
                                    title="Set temporary password"
                                    aria-label={`Set temporary password for ${u.full_name || u.username || u.email}`}
                                    className="min-h-11 min-w-11 rounded p-2 text-text-tertiary transition-colors hover:bg-info-bg hover:text-info-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-focus-ring)"
                                  >
                                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-5a2 2 0 00-2-2H6a2 2 0 00-2 2v5a2 2 0 002 2zm10-12V7a4 4 0 00-8 0v3h8z" />
                                    </svg>
                                  </button>
                                )}
                                {canDelete && (
                                  <button
                                    type="button"
                                    onClick={() => requestDeleteUser(u.id)}
                                    title="Delete user"
                                    aria-label={`Delete ${u.full_name || u.username || u.email}`}
                                    className="min-h-11 min-w-11 rounded p-2 text-text-tertiary transition-colors hover:bg-danger-bg hover:text-danger-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-focus-ring)"
                                  >
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  <div className="space-y-3 p-4 xl:hidden">
                    {pagedUsers.map((u: User) => {
                      const derivedStatus = userStatusById.get(u.id) || 'inactive'
                      const rowSelected = selectedUserIds.includes(u.id)
                      const pendingApproval = canApproveGuards && pendingApprovalIds.has(u.id)
                      const canEdit = canEditUserRow(u)
                      const canDelete = canDeleteUserRow(u)

                      return (
                        <article key={`mobile-${u.id}`} className="rounded border border-border-subtle bg-background p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              {canDelete ? <input
                                type="checkbox"
                                checked={rowSelected}
                                onChange={() => toggleUserSelection(u.id)}
                                className="h-4 w-4 rounded border-border-subtle bg-background"
                                aria-label={`Select ${u.full_name || u.username || u.email}`}
                              /> : null}
                              <UserAvatar user={u} />
                              <div className="min-w-0">
                                <h3 className="truncate text-sm font-semibold text-text-primary">{u.full_name || u.username}</h3>
                                <p className="truncate text-xs text-text-tertiary">{u.email}</p>
                              </div>
                            </div>
                            <StatusIndicator status={derivedStatus} />
                          </div>
                          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                            <div>
                              <p className="text-text-tertiary">Role</p>
                              <div className="mt-1"><RoleBadge roleRaw={u.role} /></div>
                            </div>
                            <div>
                              <p className="text-text-tertiary">Last Activity</p>
                              <p className="mt-1 font-medium text-text-secondary">{getActivityDetail(u.last_activity_at ?? u.last_seen_at)}</p>
                            </div>
                          </div>
                          <div className="mt-3 flex flex-wrap gap-2">
                            {pendingApproval ? (
                              <button
                                type="button"
                                onClick={() => handleApproveIfPending(u)}
                                className="soc-btn soc-btn-success"
                              >
                                Approve
                              </button>
                            ) : null}
                            {canEdit ? <button
                              type="button"
                              onClick={() => handleEditUser(u)}
                              className="soc-btn soc-btn-neutral"
                            >
                              Edit
                            </button> : null}
                            {canResetGuardPassword && normalizeRole(u.role) === 'guard' && (
                              <button
                                type="button"
                                onClick={() => handleResetPasswordAction(u)}
                                className="soc-btn soc-btn-neutral"
                              >
                                Set password
                              </button>
                            )}
                            {canDelete ? (
                              <button
                                type="button"
                                onClick={() => requestDeleteUser(u.id)}
                                className="soc-btn soc-btn-danger"
                              >
                                Delete
                              </button>
                            ) : null}
                          </div>
                        </article>
                      )
                    })}
                  </div>
                </div>
              ) : (
                <div className="text-center py-12">
                  <p className="text-sm text-text-secondary">No users found.</p>
                  <p className="mt-1 text-xs text-text-tertiary">Try a different search term.</p>
                </div>
              )}
              <div className="flex items-center justify-between px-5 py-3 border-t border-border-subtle">
                <p className="text-xs text-text-tertiary">
                  Showing {totalVisibleUsers === 0 ? 0 : (userPage - 1) * USER_PAGE_SIZE + 1}-{Math.min(userPage * USER_PAGE_SIZE, totalVisibleUsers)} of {totalVisibleUsers} users
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setUserPage((page) => Math.max(1, page - 1))}
                    disabled={userPage === 1}
                    className="soc-btn soc-btn-neutral disabled:cursor-not-allowed disabled:opacity-50"
                    aria-label="Previous user page"
                  >
                    Previous
                  </button>
                  <span className="px-2 text-xs font-semibold text-text-secondary" aria-live="polite">
                    Page {userPage} of {totalUserPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setUserPage((page) => Math.min(totalUserPages, page + 1))}
                    disabled={userPage === totalUserPages}
                    className="soc-btn soc-btn-neutral disabled:cursor-not-allowed disabled:opacity-50"
                    aria-label="Next user page"
                  >
                    Next
                  </button>
                </div>
              </div>
            </section>
          </div>
        ) : activeSection === 'requests' ? (
          <div className="flex-1 overflow-y-auto">
            <OperationalRequestsPanel user={user} />
          </div>
        ) : activeSection === 'approvals' ? (
          <div className="flex-1 space-y-6 overflow-y-auto w-full animate-fade-in">
            {approvalsLoading ? (
              <TableLoadingState
                title="Pending Guard Registrations"
                subtitle="Loading approval queue and verification state."
                rows={4}
                columns={5}
              />
            ) : (
              <section className="command-panel soc-panel-pad" aria-labelledby="approval-list-title">
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id="approval-list-title" className="soc-section-title">Pending Guard Registrations</h2>
                  {!approvalLoadError && <p className="text-sm tabular-nums text-text-secondary">{pendingApprovals.length} waiting</p>}
                </div>
                {approvalLoadError && (
                  <div className="mb-3 rounded-md border border-warning-border bg-warning-bg p-3 text-sm text-warning-text">
                    <p role="alert">Approvals could not refresh. {approvalLoadError}</p>
                    <button type="button" onClick={() => void fetchPendingApprovals()} className="soc-btn-secondary mt-2">Retry approvals</button>
                  </div>
                )}
                {pendingApprovals.length === 0 ? (
                  !approvalLoadError && <EmptyState icon={ClipboardX} title="No pending approvals" subtitle="New guard registrations will appear here." />
                ) : (
                  <>
                    <ul className="space-y-2 lg:hidden">
                      {pendingApprovals.map((registration) => (
                        <li key={registration.id} className="space-y-3 rounded-lg border border-border p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h3 className="break-words font-semibold text-text-primary">{registration.full_name || registration.username}</h3>
                              <p className="break-all text-xs text-text-secondary">{registration.email}</p>
                            </div>
                            {approvalStatus(registration)}
                          </div>
                          <p className="text-sm text-text-secondary"><span className="capitalize">{normalizeRole(registration.role)}</span> ? {new Date(registration.created_at).toLocaleString([], { timeZone: MANILA_TIME_ZONE })}</p>
                          {approvalActions(registration)}
                        </li>
                      ))}
                    </ul>
                    <div className="hidden overflow-x-auto lg:block">
                      <table className="w-full border-collapse">
                        <thead className="h-11 border-b border-border-subtle bg-surface-elevated text-xs font-semibold uppercase tracking-wider text-text-tertiary">
                          <tr>
                            {['Guard Name', 'Requested Role', 'Submitted (Manila)', 'Status', 'Actions'].map((label) => (
                              <th key={label} scope="col" className="px-3 py-2.5 text-left">{label}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {pendingApprovals.map((registration) => (
                            <tr key={registration.id} className="border-b border-border-subtle text-sm text-text-primary hover:bg-surface-hover">
                              <td className="px-3 py-3">
                                <div className="break-words font-medium">{registration.full_name || registration.username}</div>
                                <div className="break-all text-xs text-text-secondary">{registration.email}</div>
                              </td>
                              <td className="px-3 py-3 capitalize">{normalizeRole(registration.role)}</td>
                              <td className="px-3 py-3 tabular-nums">{new Date(registration.created_at).toLocaleString([], { timeZone: MANILA_TIME_ZONE })}</td>
                              <td className="px-3 py-3">{approvalStatus(registration)}</td>
                              <td className="px-3 py-3">{approvalActions(registration)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </section>
            )}
          </div>
        ) : activeSection === 'schedule' ? (
          <div className="flex-1 flex flex-col overflow-hidden w-full animate-fade-in">
            {shiftsLoading ? (
              <TableLoadingState
                title="All Guard Schedules"
                subtitle="Loading current deployment roster."
                rows={5}
                columns={7}
              />
            ) : (
              <>
                <section className="flex flex-col flex-1 min-h-0 w-full rounded overflow-hidden table-glass mb-4">
                  <div className="shrink-0 px-6 py-5 border-b border-border-subtle flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h2 className="text-xl font-bold text-text-primary">All Guard Schedules</h2>
                      <p className="mt-1 text-sm text-text-secondary" role="status" aria-live="polite">
                        {shifts.length} schedule{shifts.length === 1 ? '' : 's'} in the current roster. Select Edit to update an existing assignment.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void fetchClientSites()
                        setShowAddScheduleForm(true)
                      }}
                      className="soc-btn soc-btn-primary w-full shrink-0 sm:w-auto"
                      title="Add a new guard schedule"
                    >
                      <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                      Add Schedule
                    </button>
                  </div>
                  {shifts.length > 0 ? (
                  <div className="flex-1 min-h-0 overflow-y-auto xl:overflow-auto">
                    <ul className="divide-y divide-border-subtle xl:hidden" aria-label="Guard schedules">
                      {visibleShifts.map((shift) => (
                        <li key={shift.id} className="space-y-2 px-4 py-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 break-words">
                              <p className="font-semibold text-text-primary">{shift.guard_name || shift.guard_username || 'Guard'}</p>
                              <p className="text-sm text-text-secondary">{shift.client_site || 'Unassigned site'}</p>
                            </div>
                            <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-medium ${shiftStatusTone(shift.status ?? 'scheduled')}`}>
                              {shiftStatusLabel(shift.status ?? 'scheduled')}
                            </span>
                          </div>
                          {shift.coverage_needed && <p className="text-sm font-semibold text-warning-text">Coverage needed</p>}
                          <div className="flex flex-wrap gap-2">
                            {shift.reviewable && can(user.role, 'manage_schedules') && (
                              <AttendanceReviewAction shiftId={shift.id} guardName={shift.guard_name || shift.guard_username || 'guard'} onSaved={() => { void fetchShifts(false) }} />
                            )}
                            <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3 text-sm" onClick={() => setEditingShift(shift)}>
                              Edit schedule<span className="sr-only"> for {shift.guard_name || shift.guard_username || 'guard'}</span>
                            </button>
                          </div>
                          <details className="rounded border border-border-subtle">
                            <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-medium text-text-primary">Shift details</summary>
                            <dl className="grid gap-2 border-t border-border-subtle px-3 py-2 text-sm text-text-secondary">
                              <div><dt className="font-medium text-text-primary">Start</dt><dd>{formatScheduleDetailTime(shift.start_time ?? shift.startTime)}</dd></div>
                              <div><dt className="font-medium text-text-primary">End</dt><dd>{formatScheduleDetailTime(shift.end_time)}</dd></div>
                              {shift.guard_username && <div><dt className="font-medium text-text-primary">Username</dt><dd className="break-all">{shift.guard_username}</dd></div>}
                            </dl>
                          </details>
                        </li>
                      ))}
                    </ul>
                    <div className="hidden xl:block">
                    <table className="w-full border-collapse min-w-[600px]">
                      <thead className="h-11 border-b border-border-subtle bg-surface-elevated/50 text-xs font-semibold uppercase tracking-wider text-text-tertiary">
                        <tr>
                          <th scope="col" className="px-4 py-3.5 text-left">Guard</th>
                          <th scope="col" className="px-4 py-3.5 text-left">Site</th>
                          <th scope="col" className="px-4 py-3.5 text-left">Date</th>
                          <th scope="col" className="px-4 py-3.5 text-left">Start Time</th>
                          <th scope="col" className="px-4 py-3.5 text-left">End Time</th>
                          <th scope="col" className="px-4 py-3.5 text-left">Status</th>
                          <th scope="col" className="px-4 py-3.5 text-left">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleShifts.map((shift) => (
                          <tr key={shift.id} className="border-b border-border-subtle/80 transition-colors hover:bg-surface-hover/50">
                            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                              <div className="font-medium">{shift.guard_name || shift.guard_username}</div>
                              <div className="text-xs text-text-tertiary">{shift.guard_username}</div>
                            </td>
                            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{shift.client_site}</td>
                            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">{shift.start_time ? new Date(shift.start_time).toLocaleDateString([], { timeZone: MANILA_TIME_ZONE }) : 'Unavailable'}</td>
                            <td className="px-4 py-3.5 align-middle whitespace-nowrap tabular-nums text-sm text-text-primary">{shift.start_time ? new Date(shift.start_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: MANILA_TIME_ZONE }) : 'Unavailable'}</td>
                            <td className="px-4 py-3.5 align-middle whitespace-nowrap tabular-nums text-sm text-text-primary">{shift.end_time ? new Date(shift.end_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: MANILA_TIME_ZONE }) : 'Unavailable'}</td>
                            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                              <span className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium ${shiftStatusTone(shift.status ?? 'scheduled')}`}>
                                {shiftStatusLabel(shift.status ?? 'scheduled')}
                              </span>
                              {shift.coverage_needed && <p className="mt-1 text-xs font-semibold text-warning-text">Coverage needed</p>}
                            </td>
                            <td className="px-4 py-3.5 align-middle text-sm text-text-primary">
                              <div className="flex flex-wrap gap-2">
                              {shift.reviewable && can(user.role, 'manage_schedules') && (
                                <AttendanceReviewAction shiftId={shift.id} guardName={shift.guard_name || shift.guard_username || 'guard'} onSaved={() => { void fetchShifts(false) }} />
                              )}
                              <button
                                className="soc-btn soc-btn-neutral min-h-10 px-3 text-sm"
                                onClick={() => setEditingShift(shift)}
                                title="Edit shift"
                              >
                                Edit schedule
                              </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  </div>
                ) : (
                  <EmptyState icon={CalendarX2} title="No schedules found" subtitle="No assignments match the current roster. Create a schedule to assign a guard to a client site." />
                )}
                {schedulePageCount > 1 && !shiftsLoading && (
                  <nav aria-label="Guard schedule pages" className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm text-text-secondary">
                    <span role="status">Showing {schedulePageStart + 1}–{schedulePageStart + visibleShifts.length} of {shifts.length} schedules</span>
                    <div className="flex items-center gap-2">
                      <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3" disabled={schedulePage === 1} onClick={() => setSchedulePage((page) => Math.max(1, page - 1))}>Previous</button>
                      <span>Page {schedulePage} of {schedulePageCount}</span>
                      <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3" disabled={schedulePage === schedulePageCount} onClick={() => setSchedulePage((page) => Math.min(schedulePageCount, page + 1))}>Next</button>
                    </div>
                  </nav>
                )}
              </section>

              <SentinelModal
                open={showAddScheduleForm}
                onClose={() => setShowAddScheduleForm(false)}
                title="Add New Schedule"
                subtitle="Assign a guard shift to a client site. All times are Philippine time."
                size="lg"
              >
                {error && (
                  <div className="mb-4 p-3 bg-danger-bg border border-danger-border text-danger-text rounded text-sm">
                    {error}
                  </div>
                )}
                {clientSitesError && (
                  <div className="mb-4 p-3 bg-warning-bg border border-warning-border text-warning-text rounded text-sm">
                    {clientSitesError}
                  </div>
                )}

                <form onSubmit={handleScheduleSubmit} noValidate className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="md:col-span-2">
                    <GuardSearchSelect
                      id="schedule-guard"
                      label="Select Guard"
                      required
                      value={scheduleFormData.guard_id}
                      onChange={(value) => setScheduleFormData({ ...scheduleFormData, guard_id: value })}
                      guards={availableGuards.map((guard) => ({
                        id: guard.id,
                        fullName: guard.full_name,
                        username: guard.username,
                        guardCode: guard.guard_code,
                      }))}
                    />
                  </div>

                  <div className="md:col-span-2">
                    <SearchableSelect
                      id="schedule-client-site"
                      label="Select Client Site"
                      required
                      value={scheduleFormData.client_site}
                      onChange={(value) => setScheduleFormData({ ...scheduleFormData, client_site: value })}
                      disabled={clientSitesLoading || availableClientSites.length === 0}
                      options={availableClientSites.map((site) => ({
                        id: site.id,
                        value: site.name,
                        label: site.name,
                        description: site.address,
                        searchValues: [site.name, site.address],
                      }))}
                      placeholder={clientSitesLoading ? 'Loading client sites...' : 'Search by site name or address...'}
                      helperText={clientSitesLoading ? 'Loading available client sites.' : 'Search by site name or address.'}
                      emptyMessage="No client sites are available."
                      noResultsMessage={(query) => `No client sites match "${query}". Try searching by site name or address.`}
                    />
                    {availableClientSites.length === 0 && !clientSitesLoading ? (
                      <p className="mt-1 text-xs text-text-tertiary">
                        No active client sites found. Add client sites in Operations Map or Resource Management first.
                      </p>
                    ) : null}
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-text-primary mb-1">Date</label>
                    <input
                      type="date"
                      required
                      value={scheduleFormData.date}
                      onChange={(e) => setScheduleFormData({...scheduleFormData, date: e.target.value})}
                      className="w-full px-3 py-2 border border-border rounded bg-background text-text-primary focus:outline-none focus:ring-1 focus:ring-(--color-focus-ring) focus:border-(--color-focus-ring)"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-text-primary mb-1">Start Time</label>
                    <input
                      type="time"
                      required
                      value={scheduleFormData.start_time}
                      onChange={(e) => setScheduleFormData({...scheduleFormData, start_time: e.target.value})}
                      className="w-full px-3 py-2 border border-border rounded bg-background text-text-primary focus:outline-none focus:ring-1 focus:ring-(--color-focus-ring) focus:border-(--color-focus-ring)"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-text-primary mb-1">End Time</label>
                    <input
                      type="time"
                      required
                      value={scheduleFormData.end_time}
                      onChange={(e) => setScheduleFormData({...scheduleFormData, end_time: e.target.value})}
                      className="w-full px-3 py-2 border border-border rounded bg-background text-text-primary focus:outline-none focus:ring-1 focus:ring-(--color-focus-ring) focus:border-(--color-focus-ring)"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <button
                      type="submit"
                      disabled={shiftsLoading || clientSitesLoading || availableClientSites.length === 0}
                      className="soc-btn-primary w-full min-h-12 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {shiftsLoading ? 'Creating Schedule...' : 'Create Schedule'}
                    </button>
                  </div>
                </form>
              </SentinelModal>
            </>
            )}
          </div>
        ) : activeSection === 'missions' ? (
          <div className="flex-1 overflow-y-auto w-full animate-fade-in">
            <nav aria-label="Mission sections" className="mb-4 flex flex-wrap gap-2">
              <a href="#mission-assignment" className="soc-btn soc-btn-neutral min-h-11">Assign mission</a>
              <a href="#mission-history" className="soc-btn soc-btn-neutral min-h-11">View mission history</a>
            </nav>
            <section id="mission-assignment" tabIndex={-1} aria-labelledby="mission-assignment-heading" className="command-panel soc-panel-pad mb-4 scroll-mt-4">
              <h2 id="mission-assignment-heading" className="soc-section-title mb-3">Assign New Mission</h2>
              {error && (
                <div className="mb-4 p-3 bg-danger-bg border border-danger-border text-danger-text rounded text-sm">
                  {error}
                </div>
              )}
              {assignmentResourcesError && (
                <div role="alert" className="mb-4 rounded border border-danger-border bg-danger-bg p-3 text-sm text-danger-text">
                  <p>{assignmentResourcesError}</p>
                  <button type="button" className="soc-btn soc-btn-neutral mt-2" onClick={() => void fetchAssignmentResources(true)}>
                    Retry resources
                  </button>
                </div>
              )}
              {missionResponse && (
                <div className="mb-4 p-4 bg-success-bg border border-success-border rounded">
                  <h3 className="font-bold text-success-text mb-2">Mission Assigned Successfully!</h3>
                  <p className="text-sm text-text-primary mb-2">Mission ID: {missionResponse.mission_id}</p>
                  <div className="text-sm text-text-primary">
                    <p className="font-semibold">Allocated Resources:</p>
                    <ul className="ml-4 mt-1">
                      <li>Guards: {missionResponse.allocated_resources?.guards?.length || 0}</li>
                      <li>Firearms: {missionResponse.allocated_resources?.firearms?.length || 0}</li>
                      <li>Vehicles: {missionResponse.allocated_resources?.vehicles?.length || 0}</li>
                    </ul>
                  </div>
                  <button 
                    onClick={() => setMissionResponse(null)}
                    className="mt-2 text-sm text-success-text underline"
                  >
                    Dismiss
                  </button>
                </div>
              )}
              <form
                onSubmit={handleMissionSubmit}
                onChange={(event) => {
                  const id = (event.target as HTMLInputElement).id as MissionField
                  if (missionFieldErrors[id] || (id === 'mission-start-time' && missionFieldErrors['mission-end-time'])) {
                    setMissionFieldErrors((current) => {
                      const next = { ...current }
                      delete next[id]
                      if (id === 'mission-start-time') delete next['mission-end-time']
                      return next
                    })
                  }
                }}
                noValidate
                className="grid grid-cols-1 gap-5 md:grid-cols-2"
              >
                <p id="mission-time-zone" className="text-sm text-text-secondary md:col-span-2">Enter the mission date and times in Philippine time (UTC+8).</p>
                <div className="md:col-span-2">
                  <label className="soc-form-label" htmlFor="mission-name">Mission Name</label>
                  <input
                    id="mission-name"
                    {...missionControlA11y('mission-name')}
                    type="text"
                    required
                    value={missionFormData.mission_name}
                    onChange={(e) => setMissionFormData({...missionFormData, mission_name: e.target.value})}
                    placeholder="Enter mission name"
                    className="soc-form-control w-full"
                  />
                  {missionFieldError('mission-name')}
                </div>

                <fieldset className="min-w-0 space-y-3 md:col-span-2">
                  <legend className="mb-2 text-sm font-semibold text-text-primary">Mission guards (1–3)</legend>
                  <div className="grid gap-3 md:grid-cols-3">
                    {selectedGuards.map((selected, index) => (
                      <div key={index} className="min-w-0">
                        <AssignmentPicker
                          id={`mission-guard-${index + 1}`}
                          error={missionFieldErrors[`mission-guard-${index + 1}`]}
                          label={`Guard ${index + 1}`}
                          required
                          tone="teal"
                          value={selected}
                          onChange={(value) => setSelectedGuards((guards) => guards.map((guard, slot) => slot === index ? value : guard))}
                          placeholder="Select a guard"
                          emptyMessage="No other approved guards are available."
                          options={availableGuards.filter((guard) => guard.id === selected || !selectedGuards.includes(guard.id))
                            .map((guard) => ({ value: guard.id, label: guard.full_name || guard.username }))}
                        />
                        {index > 0 && (
                          <button type="button" className="soc-btn soc-btn-neutral mt-2" onClick={() => {
                            setSelectedGuards((guards) => guards.filter((_, slot) => slot !== index))
                            setMissionFieldErrors((current) => {
                              const next = { ...current }
                              for (let slot = index; slot < selectedGuards.length; slot++) delete next[`mission-guard-${slot + 1}`]
                              return next
                            })
                          }}>
                            Remove guard {index + 1}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  {selectedGuards.length < 3 && (
                    <button type="button" className="soc-btn soc-btn-neutral" onClick={() => setSelectedGuards((guards) => [...guards, ''])}>
                      Add guard
                    </button>
                  )}
                </fieldset>

                <AssignmentPicker
                  id="mission-firearm"
                  error={missionFieldErrors['mission-firearm']}
                  label="Select Firearm"
                  required
                  tone="indigo"
                  value={selectedFirearms}
                  onChange={setSelectedFirearms}
                  placeholder="-- Select a firearm --"
                  emptyMessage="No available firearms have a valid license."
                  options={availableFirearms.map((firearm) => ({
                    value: firearm.id,
                    label: `${firearm.serialNumber || firearm.serial_number || 'Unknown serial'} - ${firearm.model || 'Unknown model'} (${firearm.caliber || 'Unknown caliber'})`,
                  }))}
                />

                <AssignmentPicker
                  id="mission-vehicle"
                  error={missionFieldErrors['mission-vehicle']}
                  label="Select Vehicle"
                  required
                  tone="amber"
                  value={selectedVehicles}
                  onChange={setSelectedVehicles}
                  placeholder="-- Select a vehicle --"
                  emptyMessage="No available vehicles have an assigned driver. Assign a driver in Armored Cars."
                  options={availableVehicles.map((vehicle) => ({
                    value: vehicle.id,
                    label: `${formatVehicleIdentifier(vehicle.license_plate, vehicle.plate_number)} · Driver: ${vehicle.driverName}`,
                  }))}
                />

                <div>
                  <label className="soc-form-label" htmlFor="mission-date">Date</label>
                  <input
                    id="mission-date"
                    {...missionControlA11y('mission-date', 'mission-time-zone')}
                    type="date"
                    required
                    value={missionFormData.date}
                    onChange={(e) => setMissionFormData({...missionFormData, date: e.target.value})}
                    className="soc-form-control w-full"
                  />
                  {missionFieldError('mission-date')}
                </div>

                <div>
                  <label className="soc-form-label" htmlFor="mission-start-time">Start Time</label>
                  <input
                    id="mission-start-time"
                    {...missionControlA11y('mission-start-time', 'mission-time-zone')}
                    type="time"
                    required
                    value={missionFormData.start_time}
                    onChange={(e) => setMissionFormData({...missionFormData, start_time: e.target.value})}
                    className="soc-form-control w-full"
                  />
                  {missionFieldError('mission-start-time')}
                </div>

                <div>
                  <label className="soc-form-label" htmlFor="mission-end-time">End Time</label>
                  <input
                    id="mission-end-time"
                    {...missionControlA11y('mission-end-time', 'mission-time-zone')}
                    type="time"
                    required
                    value={missionFormData.end_time}
                    onChange={(e) => setMissionFormData({...missionFormData, end_time: e.target.value})}
                    className="soc-form-control w-full"
                  />
                  {missionFieldError('mission-end-time')}
                </div>

                <div>
                  <label className="soc-form-label" htmlFor="mission-priority">Priority</label>
                  <select
                    id="mission-priority"
                    value={missionFormData.priority}
                    onChange={(e) => setMissionFormData({...missionFormData, priority: e.target.value})}
                    className="soc-form-control w-full"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label className="soc-form-label" htmlFor="mission-special-requirements">Special Requirements (Optional)</label>
                  <textarea
                    id="mission-special-requirements"
                    value={missionFormData.special_requirements}
                    onChange={(e) => setMissionFormData({...missionFormData, special_requirements: e.target.value})}
                    placeholder="Enter any special requirements"
                    rows={3}
                    className="soc-form-control w-full"
                  />
                </div>

                <div className="md:col-span-2">
                  <button
                    type="submit"
                    disabled={missionsLoading || missionStatusBusy || Boolean(assignmentResourcesError)}
                    className="soc-btn-primary w-full min-h-12 sm:w-auto"
                  >
                    <Target size={18} aria-hidden="true" />
                    {missionsLoading ? 'Assigning Mission...' : 'Assign Mission'}
                  </button>
                </div>
              </form>
            </section>

            <section id="mission-history" tabIndex={-1} aria-labelledby="mission-history-heading" className="command-panel soc-panel-pad scroll-mt-4">
              <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
                <h2 id="mission-history-heading" className="soc-section-title">Mission History</h2>
                <a href="#mission-assignment" className="soc-btn soc-btn-neutral min-h-11">Back to assignment</a>
              </div>
              {missionStatusError && (
                <div role="alert" className="mb-4 rounded border border-danger-border bg-danger-bg p-3 text-sm text-danger-text">
                  <p>{missionStatusError}</p>
                  <button type="button" className="soc-btn soc-btn-neutral mt-2" onClick={() => {
                    setMissionStatusError('')
                    void fetchMissions()
                  }}>Refresh missions</button>
                </div>
              )}
              {missionsLoading ? (
                <TableLoadingState
                  title="Mission History"
                  subtitle="Loading assignments, priorities, and field status."
                  rows={5}
                  columns={6}
                />
              ) : missions.length > 0 ? (
                <>
                  <ul className="space-y-2 lg:hidden">
                    {missions.map((mission) => (
                      <li key={mission.id} className="space-y-2 rounded-lg border border-border p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <p className="font-semibold text-text-primary">{formatVehicleIdentifier(mission.vehicle_fleet_number, mission.vehicle_plate_number) || 'Vehicle not recorded'}</p>
                          {missionStatus(mission)}
                        </div>
                        <p className="text-sm text-text-secondary">Driver: {mission.driver_name || 'Not recorded'}</p>
                        <p className="text-sm tabular-nums text-text-secondary">
                          {formatMissionTimeRange(mission.start_time, mission.end_time)} Philippine time
                        </p>
                        {missionAction(mission)}
                      </li>
                    ))}
                  </ul>
                  <div className="hidden overflow-x-auto lg:block">
                    <table className="w-full border-collapse">
                      <thead className="h-11 border-b border-border-subtle bg-surface-elevated text-xs font-semibold uppercase tracking-wider text-text-tertiary">
                        <tr>
                          {['Time (Manila)', 'Vehicle', 'Driver', 'Status', 'Action'].map((label) => (
                            <th key={label} scope="col" className="px-3 py-2.5 text-left">{label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {missions.map((mission) => (
                          <tr key={mission.id} className="border-b border-border-subtle text-sm text-text-primary hover:bg-surface-hover">
                            <td className="px-3 py-3 tabular-nums">{formatMissionTimeRange(mission.start_time, mission.end_time)}</td>
                            <td className="px-3 py-3">{formatVehicleIdentifier(mission.vehicle_fleet_number, mission.vehicle_plate_number) || 'Not recorded'}</td>
                            <td className="px-3 py-3">{mission.driver_name || 'Not recorded'}</td>
                            <td className="px-3 py-3">{missionStatus(mission)}</td>
                            <td className="px-3 py-3">{missionAction(mission)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <EmptyState icon={Target} title="No missions found" subtitle="Missions will appear here once assigned" />
              )}
            </section>
          </div>
        ) : activeSection === 'analytics' ? (
          <div className="flex-1 overflow-y-auto w-full animate-fade-in">
            <AnalyticsDashboard user={user} onLogout={onLogout} onViewChange={onViewChange ?? (() => undefined)} activeView={activeView ?? 'analytics'} />
          </div>
        ) : activeSection === 'trips' ? (
          <div className="flex-1 overflow-y-auto w-full animate-fade-in">
            <TripManagement />
          </div>
        ) : activeSection === 'audit-log' ? (
          <Suspense
            fallback={
              <section
                className="flex-1 overflow-y-auto w-full animate-fade-in"
                aria-live="polite"
              >
                <div className="table-glass rounded p-6 md:p-8">
                  <p className="text-sm text-text-secondary">Loading audit intelligence...</p>
                </div>
              </section>
            }
          >
            <AuditDashboard user={user} onLogout={onLogout} onViewChange={onViewChange ?? (() => undefined)} activeView={activeView ?? 'audit-log'} />
          </Suspense>
        ) : activeSection === 'manage' ? (
          <ResourceManagementPanel
            users={users}
            onDeleteUser={requestDeleteUser}
            onUsersChanged={fetchData}
            canManageGuardAccounts={canCreateGuardAccounts}
            canDeleteGuardAccounts={canManageUsers}
            isSupervisorViewer={isSupervisorViewer}
          />
        ) : activeSection === 'operations-map' ? (
          <SuperadminOperationsMapSection trackingAccuracyMode={trackingAccuracyMode} />
        ) : null}

        <RejectApprovalDialog
          approval={rejectionApproval ? {
            id: rejectionApproval.id,
            fullName: rejectionApproval.full_name,
            username: rejectionApproval.username,
            email: rejectionApproval.email,
          } : null}
          submitting={processingApprovalId === rejectionApproval?.id}
          onClose={() => setRejectionApproval(null)}
          onSubmit={(reason) => rejectionApproval ? handleApprovalAction(rejectionApproval.id, 'reject', reason) : Promise.resolve(false)}
        />

        <ConfirmationDialog
          open={Boolean(pendingUserDeletion)}
          onClose={() => setPendingUserDeletion(null)}
          onConfirm={confirmUserDeletion}
          title={pendingUserDeletion?.bulk ? 'Delete selected accounts?' : 'Delete user account?'}
          description={pendingUserDeletion?.bulk
            ? `${pendingUserDeletion.users.length} selected user account${pendingUserDeletion.users.length === 1 ? '' : 's'} will be deleted. This action cannot be undone.`
            : pendingUserDeletion ? `${pendingUserDeletion.users[0]?.email} will lose access to SENTINEL. This action cannot be undone.` : ''}
          confirmLabel={pendingUserDeletion?.bulk ? 'Delete accounts' : 'Delete account'}
          confirmingLabel="Deleting..."
        />

        {editingUser && (
          <EditUserModal 
            user={editingUser}
            viewerRole={user.role}
            onClose={() => setEditingUser(null)}
            onSave={handleSaveUser}
          />
        )}

        <GuardPasswordModal
          user={passwordResetUser}
          onClose={() => setPasswordResetUser(null)}
          onSuccess={fetchData}
        />

        {editingShift && (
          <EditScheduleModal
            shift={editingShift}
            onClose={() => setEditingShift(null)}
            onSave={fetchShifts}
            onDelete={fetchShifts}
          />
        )}

        <SentinelModal
          open={selectedApproval !== null}
          onClose={() => setSelectedApproval(null)}
          title="Approval Details"
          subtitle={selectedApproval?.full_name || selectedApproval?.username}
          closeDisabled={selectedApproval?.id === processingApprovalId}
        >
          {selectedApproval && (
            <div className="space-y-4">
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div className="min-w-0"><dt className="text-text-secondary">Email</dt><dd className="break-all font-medium text-text-primary">{selectedApproval.email}</dd></div>
                <div><dt className="text-text-secondary">Phone</dt><dd className="font-medium text-text-primary">{selectedApproval.phone_number || 'Not recorded'}</dd></div>
                <div><dt className="text-text-secondary">License</dt><dd className="font-medium text-text-primary">{selectedApproval.license_number || 'Not recorded'}</dd></div>
                <div><dt className="text-text-secondary">License expiry</dt><dd className="font-medium text-text-primary">{selectedApproval.license_expiry_date ? new Date(selectedApproval.license_expiry_date).toLocaleDateString() : 'Not recorded'}</dd></div>
                <div><dt className="text-text-secondary">Submitted (Manila)</dt><dd className="font-medium text-text-primary">{new Date(selectedApproval.created_at).toLocaleString([], { timeZone: MANILA_TIME_ZONE })}</dd></div>
              </dl>
              {error && <p role="alert" className="soc-alert-error p-3 text-sm">{error}</p>}
              {approvalActions(selectedApproval, false)}
            </div>
          )}
        </SentinelModal>

        <CreateGuardAccountModal
          isOpen={createGuardModalOpen}
          onClose={() => setCreateGuardModalOpen(false)}
          viewerRole={normalizedViewerRole}
          onCreated={() => fetchData()}
        />
      </OperationalShell>
    </>
  )
}

export default SuperadminDashboard
