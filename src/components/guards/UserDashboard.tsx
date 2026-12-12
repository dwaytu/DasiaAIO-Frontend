import { FC, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ClipboardList, LifeBuoy, MapPin, MapPinned, PackageCheck, Target, TriangleAlert, type LucideIcon } from 'lucide-react'
import { API_BASE_URL, detectRuntimePlatform, isAllocationPresentationEnabled } from '../../config'
import { EMERGENCY_CONTACTS, phoneToTelHref } from '../../constants/emergencyContacts'
import type { User as AppUser } from '../../context/AuthContext'
import { logError } from '../../utils/logger'
import { getGuardDemoFirearmAllocations } from '../../utils/demoFirearmAllocations'
import { sanitizeErrorMessage } from '../../utils/sanitize'
import { fetchJsonOrThrow, getAuthToken, isOfflineRequestError, refreshAuthSessionIfNeeded } from '../../utils/api'
import { getAuthTokenSubject } from '../../utils/jwtPayload'
import { resolveDeviceLocation } from '../../utils/location'
import { heartbeatRejectionMessage, sendLocationHeartbeat } from '../../utils/locationHeartbeat'
import { MANILA_TIME_ZONE } from '../../utils/scheduleDateTime'
import { reliefTime, shiftStatusLabel } from '../../utils/shiftRelief'
import {
  enqueueOfflineAction,
  getQueueHealth,
  retryFailedActions,
} from '../../utils/offlineQueue'
import { useUI } from '../../hooks/useUI'
import { useLocationConsent } from '../../hooks/useLocationConsent'
import GuardResourcesTab from '../dashboard/GuardResourcesTab'
import GuardMapTab from '../dashboard/GuardMapTab'
import SupportTickets from './SupportTickets'
import OperationalRequestsPanel from '../requests/OperationalRequestsPanel'
import GuardEmergencyDock from './GuardEmergencyDock'
import DashboardCard from '../dashboard/ui/DashboardCard'
import { GuardInboxPanel } from '../inbox/GuardInboxPanel'
import ProfileModalContent from '../profile/ProfileModalContent'
import HeaderGlobalActions from '../shared/HeaderGlobalActions'
import DisclosureArrow from '../shared/DisclosureArrow'
import LoadingSkeleton from '../shared/LoadingSkeleton'
import OffDutyPanel from './OffDutyPanel'
import GuardPostChecks from './GuardPostChecks'
import GuardShiftRelief from './GuardShiftRelief'
import { buildGuardMapLinks } from './mapLinks'
import { getGuardGuidePreference, saveGuardGuidePreference } from '../../utils/guardGuide'
import {
  deriveCheckedInAttendance,
  findActiveAttendanceForShift,
  shiftsOverlappingLocalDay,
} from './attendanceUtils'

interface UserDashboardProps {
  user: AppUser
  onLogout: () => void
  onViewChange?: (view: string) => void
  activeView?: string
}

interface AttendanceRecord {
  id: string
  shift_id: string
  check_in_time: string
  check_out_time?: string
  status: string
}

interface ShiftItem {
  id: string
  client_site: string
  start_time: string
  end_time: string
  status: string
}

interface AllocationItem {
  id: string
  firearmId: string
  firearmModel: string
  firearmCaliber: string
  firearmSerialNumber: string
  allocationDate: string
  status: string
}

interface PermitItem {
  id: string
  permitType: string
  issuedDate: string
  expiryDate: string
  status: string
}

type GuardSection = 'inbox' | 'mission' | 'resources' | 'requests' | 'support' | 'map'

type IncidentPriority = 'low' | 'medium' | 'high' | 'critical'

interface IncidentFormState {
  description: string
  priority: IncidentPriority
}

interface LastKnownLocation {
  latitude: number
  longitude: number
  accuracyMeters: number | null
  recordedAt: string
  source: string
}

const GUARD_GUIDE_STEPS = [
  {
    title: 'Check In starts a routine shift',
    body: 'Open Mission, confirm the assigned post, and use Check In only after arriving. Check In is attendance for an assigned shift; it is not an emergency action.',
  },
  {
    title: 'Use Inbox for operational updates',
    body: 'Review messages and updates from the command desk. Return to Mission when you need to act on your current shift.',
  },
  {
    title: 'Use Requests for non-emergency needs',
    body: 'Submit routine requests and follow their status here. Do not use a request when immediate emergency help is needed.',
  },
  {
    title: 'Live Map uses your location permission',
    body: 'The map can show your available location after you consent and your device grants permission. Availability and accuracy depend on the device and connection.',
  },
  {
    title: 'SOS is for emergencies only',
    body: 'Use the always-available SOS control only for an immediate emergency or threat. It is separate from Check In and routine communication.',
  },
] as const

function resolveSectionFromView(activeView?: string): GuardSection {
  if (activeView === 'inbox') return 'inbox'
  if (activeView === 'support') return 'support'
  if (activeView === 'requests') return 'requests'
  if (activeView === 'firearms' || activeView === 'permits') return 'resources'
  if (activeView === 'map') return 'map'
  return 'mission'
}

function formatTimeWindow(startTime: string, endTime: string): string {
  const start = new Date(startTime)
  const end = new Date(endTime)

  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return 'Shift times unavailable'
  const clock = new Intl.DateTimeFormat('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: MANILA_TIME_ZONE })
  return `${clock.format(start)} – ${clock.format(end)} PHT`
}

const GUARD_RECORDS = ['attendance', 'schedule', 'equipment allocations', 'permits'] as const
type GuardRecord = typeof GUARD_RECORDS[number]


const UserDashboard: FC<UserDashboardProps> = ({ user, onLogout, onViewChange, activeView }) => {
  const [activeSection, setActiveSection] = useState<GuardSection>(() => resolveSectionFromView(activeView))

  const [attendance, setAttendance] = useState<AttendanceRecord[]>([])
  const [scheduleItems, setScheduleItems] = useState<ShiftItem[]>([])
  const [firearmItems, setFirearmItems] = useState<AllocationItem[]>([])
  const [permitItems, setPermitItems] = useState<PermitItem[]>([])

  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(true)
  const [isSyncing, setIsSyncing] = useState<boolean>(false)
  const [unavailableRecords, setUnavailableRecords] = useState<GuardRecord[]>([])
  const [actionStatus, setActionStatus] = useState<string>('')
  const { isNetworkOnline } = useUI()
  const {
    hasLocationConsent,
    geoPermissionState,
    geoNotice,
    locationHeartbeatStatus,
    lastResolvedLocation,
    lastHeartbeatAt,
    lastHeartbeatApproximate,
    grantLocationConsent,
    requestGeoPermission: requestGeoPermissionFromContext,
    retryLocationHeartbeat,
  } = useLocationConsent()

  const [incidentModalOpen, setIncidentModalOpen] = useState<boolean>(false)
  const [incidentForm, setIncidentForm] = useState<IncidentFormState>({
    description: '',
    priority: 'high',
  })
  const [incidentStatus, setIncidentStatus] = useState<string>('')
  const [incidentSubmitting, setIncidentSubmitting] = useState<boolean>(false)
  const workspaceHeaderRef = useRef<HTMLElement>(null)
  const workspaceMainRef = useRef<HTMLElement>(null)
  const workspaceNavRef = useRef<HTMLElement>(null)
  const helpTriggerRef = useRef<HTMLElement | null>(null)
  const helpDetailsRef = useRef<HTMLDetailsElement>(null)
  const incidentDescriptionRef = useRef<HTMLTextAreaElement | null>(null)
  const incidentDialogRef = useRef<HTMLElement | null>(null)
  const incidentTriggerRef = useRef<HTMLElement | null>(null)
  const incidentSubmittingRef = useRef(false)

  const [instructionsOpen, setInstructionsOpen] = useState<boolean>(false)
  const [guardGuideOpen, setGuardGuideOpen] = useState<boolean>(() => !getGuardGuidePreference(user.id))
  const [guardGuideStep, setGuardGuideStep] = useState(0)
  const [hasPendingPostCheck, setHasPendingPostCheck] = useState(false)
  const guidePanelRef = useRef<HTMLElement | null>(null)

  const [checkInStatus, setCheckInStatus] = useState<Record<string, 'idle' | 'checked_in'>>({})
  const [checkInTimes, setCheckInTimes] = useState<Record<string, Date>>({})
  const [elapsedTime, setElapsedTime] = useState<Record<string, string>>({})
  const [checkInSubmitting, setCheckInSubmitting] = useState<Record<string, boolean>>({})
  const [reliefEntry, setReliefEntry] = useState<{ shift: ShiftItem; immediate: boolean } | null>(null)
  const reliefTriggerRef = useRef<HTMLElement | null>(null)

  const [dismissedTrackingNoticeKey, setDismissedTrackingNoticeKey] = useState<string | null>(null)


  const [pendingCount, setPendingCount] = useState<number>(0)
  const [failedOfflineCount, setFailedOfflineCount] = useState<number>(0)

  const [profileModalOpen, setProfileModalOpen] = useState<boolean>(false)
  const workspaceOverlayOpen = profileModalOpen || instructionsOpen || incidentModalOpen

  useEffect(() => {
    if (!workspaceOverlayOpen) return
    const background = [workspaceHeaderRef.current, workspaceMainRef.current, workspaceNavRef.current]
    for (const region of background) {
      if (region) region.inert = true
    }
    return () => {
      for (const region of background) {
        if (region) region.inert = false
      }
    }
  }, [workspaceOverlayOpen])

  useEffect(() => {
    if (!instructionsOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setInstructionsOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      helpTriggerRef.current?.focus()
    }
  }, [instructionsOpen])
  const profileTriggerRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    incidentSubmittingRef.current = incidentSubmitting
  }, [incidentSubmitting])

  function openRelief(shift: ShiftItem, immediate = false, trigger = document.activeElement) {
    reliefTriggerRef.current = trigger instanceof HTMLElement ? trigger : null
    setReliefEntry({ shift, immediate })
  }

  function closeRelief() {
    setReliefEntry(null)
    requestAnimationFrame(() => reliefTriggerRef.current?.focus({ preventScroll: false }))
  }

  useEffect(() => {
    setActiveSection(resolveSectionFromView(activeView))
  }, [activeView])

  const closeGuardGuide = useCallback((preference: 'dismissed' | 'completed') => {
    saveGuardGuidePreference(user.id, preference)
    setGuardGuideOpen(false)
    window.setTimeout(() => helpTriggerRef.current?.focus(), 0)
  }, [user.id])

  const reopenGuardGuide = useCallback(() => {
    if (helpDetailsRef.current) helpDetailsRef.current.open = false
    setGuardGuideStep(0)
    setGuardGuideOpen(true)
    window.setTimeout(() => guidePanelRef.current?.focus(), 0)
  }, [])

  useEffect(() => {
    if (!guardGuideOpen) return undefined
    const handleGuideEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && guidePanelRef.current?.contains(document.activeElement)) closeGuardGuide('dismissed')
    }
    window.addEventListener('keydown', handleGuideEscape)
    return () => window.removeEventListener('keydown', handleGuideEscape)
  }, [closeGuardGuide, guardGuideOpen])

  const lastKnownLocation = useMemo<LastKnownLocation | null>(() => {
    if (!lastResolvedLocation) {
      return null
    }

    const isDeviceSource =
      lastResolvedLocation.source === 'gps' || lastResolvedLocation.source === 'capacitor'

    // Show real device position immediately even before heartbeat persistence
    // completes. Use heartbeat timestamp when available, local time otherwise.
    const recordedAt = lastHeartbeatAt
      ? lastHeartbeatAt
      : isDeviceSource
        ? new Date().toISOString()
        : null

    if (!recordedAt) {
      return null
    }

    return {
      latitude: lastResolvedLocation.latitude,
      longitude: lastResolvedLocation.longitude,
      accuracyMeters: lastResolvedLocation.accuracyMeters,
      recordedAt,
      source: lastHeartbeatApproximate ? 'approximate' : lastResolvedLocation.source,
    }
  }, [lastHeartbeatApproximate, lastHeartbeatAt, lastResolvedLocation])

  const runtimePlatform = useMemo(() => detectRuntimePlatform(), [])

  const closeProfileModal = useCallback(() => {
    setProfileModalOpen(false)
    window.setTimeout(() => {
      profileTriggerRef.current?.focus()
    }, 0)
  }, [])

  useEffect(() => {
    if (!profileModalOpen) {
      return undefined
    }

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeProfileModal()
      }
    }

    window.addEventListener('keydown', handleEscape)
    return () => {
      window.removeEventListener('keydown', handleEscape)
    }
  }, [closeProfileModal, profileModalOpen])

  useEffect(() => {
    let disposed = false
    const poll = async () => {
      try {
        const health = await getQueueHealth(getAuthToken())
        if (!disposed) {
          setPendingCount(health.pendingCount)
          setFailedOfflineCount(health.failedCount)
        }
      } catch { /* ignore */ }
    }
    void poll()
    const interval = window.setInterval(() => void poll(), 5000)
    return () => { disposed = true; window.clearInterval(interval) }
  }, [])

  const handleRetryFailedQueueActions = useCallback(async () => {
    try {
      const subject = getAuthTokenSubject(getAuthToken())
      if (!subject || !(await refreshAuthSessionIfNeeded())) {
        setActionStatus('Sign in again with the same account to resend saved actions.')
        return
      }
      const accessToken = getAuthToken()
      if (getAuthTokenSubject(accessToken) !== subject) return
      const recovered = await retryFailedActions(accessToken)
      if (recovered > 0) {
        setActionStatus(recovered === 1 ? 'Resending 1 saved action.' : `Resending ${recovered} saved actions.`)
      } else {
        setActionStatus('No failed queued actions to retry.')
      }
      const health = await getQueueHealth(getAuthToken())
      setPendingCount(health.pendingCount)
      setFailedOfflineCount(health.failedCount)
    } catch (error) {
      setActionStatus('Unable to retry failed queued actions right now.')
      logError('Failed to retry queued actions:', error)
    }
  }, [])

  const getAuthHeaders = useCallback((extraHeaders: Record<string, string> = {}) => {
    const token = getAuthToken()

    if (!token) return extraHeaders

    return {
      Authorization: `Bearer ${token}`,
      ...extraHeaders,
    }
  }, [])

  const updateAttendance = useCallback((rows: AttendanceRecord[]) => {
    const { checkInStatus, checkInTimes } = deriveCheckedInAttendance(rows)
    setAttendance(rows)
    setCheckInStatus(checkInStatus)
    setCheckInTimes(checkInTimes)
  }, [])

  const refreshData = useCallback(async (initial = false, signal?: AbortSignal, records: readonly GuardRecord[] = GUARD_RECORDS) => {
    if (!user?.id) {
      setIsInitialLoading(false)
      setIsSyncing(false)
      return
    }

    if (initial) {
      setIsInitialLoading(true)
    }

    setIsSyncing(true)
    const endpoints: Record<GuardRecord, string> = {
      attendance: `/api/attendance/${user.id}`,
      schedule: `/api/guard-replacement/guard/${user.id}/shifts`,
      'equipment allocations': `/api/guard-allocations/${user.id}`,
      permits: `/api/guard-firearm-permits/${user.id}`,
    }
    const settled = await Promise.allSettled(records.map((record) => fetchJsonOrThrow<any>(
      `${API_BASE_URL}${endpoints[record]}`,
      { headers: getAuthHeaders(), signal },
      `Unable to load ${record}`,
    )))
    if (signal?.aborted) return
    const failures: GuardRecord[] = []

    settled.forEach((result, index) => {
      const record = records[index]
      if (result.status === 'rejected') {
        failures.push(record)
        return
      }

      const data = result.value
      if (record === 'attendance') updateAttendance(Array.isArray(data?.attendance) ? data.attendance : [])
      if (record === 'schedule') setScheduleItems(Array.isArray(data?.shifts) ? data.shifts : [])
      if (record === 'equipment allocations') setFirearmItems(Array.isArray(data?.allocations) ? data.allocations : [])
      if (record === 'permits') setPermitItems(Array.isArray(data?.permits) ? data.permits : [])
    })

    setUnavailableRecords((previous) => [...previous.filter((record) => !records.includes(record)), ...failures])

    setIsInitialLoading(false)
    setIsSyncing(false)
  }, [getAuthHeaders, updateAttendance, user?.id])

  const refreshAttendance = useCallback(async (signal?: AbortSignal) => {
    if (!user?.id) return

    try {
      const data = await fetchJsonOrThrow<any>(
        `${API_BASE_URL}/api/attendance/${user.id}`,
        { headers: getAuthHeaders(), signal },
        'Unable to refresh attendance records',
      )
      if (signal?.aborted) return
      updateAttendance(Array.isArray(data?.attendance) ? data.attendance : [])
      setUnavailableRecords((previous) => previous.includes('attendance') ? previous.filter((record) => record !== 'attendance') : previous)
    } catch (error) {
      if (signal?.aborted) return
      setUnavailableRecords((previous) => previous.includes('attendance') ? previous : [...previous, 'attendance'])
      logError('Unable to refresh attendance after background tracking:', error)
    }
  }, [getAuthHeaders, updateAttendance, user?.id])

  useEffect(() => {
    const controller = new AbortController()
    void refreshData(true, controller.signal)
    return () => { controller.abort() }
  }, [refreshData])

  useEffect(() => {
    if (isInitialLoading || isSyncing) return
    let activeController: AbortController | null = null
    const pollAttendance = () => {
      activeController?.abort()
      activeController = new AbortController()
      void refreshAttendance(activeController.signal)
    }

    const intervalId = window.setInterval(pollAttendance, 20000)

    return () => {
      window.clearInterval(intervalId)
      activeController?.abort()
    }
  }, [isInitialLoading, isSyncing, refreshAttendance])

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      Object.entries(checkInTimes).forEach(([shiftId, checkInTime]) => {
        if (checkInStatus[shiftId] === 'checked_in') {
          const elapsedSeconds = Math.floor((Date.now() - checkInTime.getTime()) / 1000)
          const hours = Math.floor(elapsedSeconds / 3600)
          const minutes = Math.floor((elapsedSeconds % 3600) / 60)
          setElapsedTime((previous) => ({
            ...previous,
            [shiftId]: `${hours}h ${minutes}m`,
          }))
        }
      })
    }, 1000)

    return () => window.clearInterval(intervalId)
  }, [checkInStatus, checkInTimes])

  const trackingStatusLabel = useMemo(() => {
    if (locationHeartbeatStatus === 'active') {
      return lastHeartbeatApproximate ? 'Tracking Active (Approximate)' : 'Tracking Active'
    }

    if (locationHeartbeatStatus === 'no-consent') return 'Tracking Blocked (Consent Required)'
    if (locationHeartbeatStatus === 'no-toa') return 'Tracking Blocked (Terms Required)'
    if (locationHeartbeatStatus === 'no-permission') return 'Tracking Waiting for Permission'
    return 'Tracking Paused'
  }, [lastHeartbeatApproximate, locationHeartbeatStatus])

  const activeShifts = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    return shiftsOverlappingLocalDay(scheduleItems, today)
  }, [scheduleItems])

  const recordedShiftIds = useMemo(() => new Set(attendance.map((record) => record.shift_id)), [attendance])

  const currentShift = useMemo(() => {
    const checkedInShift = scheduleItems.find((shift) => checkInStatus[shift.id] === 'checked_in')
    if (checkedInShift) return checkedInShift
    if (activeShifts.length === 0) return null

    const now = Date.now()
    const inProgress = activeShifts.find((shift) => {
      const start = new Date(shift.start_time).getTime()
      const end = new Date(shift.end_time).getTime()
      return now >= start && now <= end
    })

    if (inProgress) return inProgress

    const upcoming = activeShifts.find((shift) => now < new Date(shift.start_time).getTime())
    if (upcoming) return upcoming

    return activeShifts[0]
  }, [activeShifts, checkInStatus, scheduleItems])

  const canCheckIn = (shift: ShiftItem) =>
    !recordedShiftIds.has(shift.id) &&
    !['completed', 'cancelled', 'canceled', 'absent'].includes(shift.status.toLowerCase()) &&
    Date.now() < new Date(shift.end_time).getTime()

  const dutyStatus = useMemo(() => {
    if (!currentShift) return 'Off Duty'

    if (['authorized_early_release', 'emergency_departure', 'early_checkout_review', 'partial_shift_worked', 'attendance_unverified', 'absent'].includes(currentShift.status)) {
      return shiftStatusLabel(currentShift.status)
    }
    const shiftState = checkInStatus[currentShift.id]
    if (shiftState === 'checked_in') return 'On Post'
    const closed = attendance.find((record) => record.shift_id === currentShift.id && record.check_out_time)
    if (closed) return shiftStatusLabel(closed.status === 'checked_out' ? 'completed' : closed.status)

    const now = Date.now()
    const start = new Date(currentShift.start_time).getTime()
    const end = new Date(currentShift.end_time).getTime()

    if (now < start) return 'Standby'
    if (now > end) return 'Shift ended'

    return 'Awaiting Check In'
  }, [attendance, checkInStatus, currentShift])

  const dutyStatusConfig = useMemo(() => {
    switch (dutyStatus) {
      case 'On Post':
        return { bannerClass: 'bg-success-bg border-success-border', textClass: 'text-success-text', label: 'ON POST' }
      case 'Standby':
        return { bannerClass: 'bg-info-bg border-info-border', textClass: 'text-info-text', label: 'STANDBY' }
      case 'Awaiting Check In':
        return { bannerClass: 'bg-warning-bg border-warning-border', textClass: 'text-warning-text', label: 'AWAITING CHECK IN' }
      case 'Completed':
        return { bannerClass: 'bg-surface-elevated border-border', textClass: 'text-text-secondary', label: 'SHIFT COMPLETED' }
      case 'Authorized early release':
        return { bannerClass: 'bg-info-bg border-info-border', textClass: 'text-info-text', label: dutyStatus }
      case 'Emergency departure awaiting review':
      case 'Early checkout needs review':
        return { bannerClass: 'bg-warning-bg border-warning-border', textClass: 'text-warning-text', label: dutyStatus }
      case 'Shift ended':
        return { bannerClass: 'bg-surface-elevated border-border', textClass: 'text-text-secondary', label: dutyStatus }
      default:
        return { bannerClass: 'bg-surface border-border', textClass: 'text-text-tertiary', label: 'OFF DUTY' }
    }
  }, [dutyStatus])

  const { mapEmbedUrl, mapExternalUrl } = useMemo(
    () => buildGuardMapLinks(lastKnownLocation),
    [lastKnownLocation],
  )

  const handleCheckIn = async (shift: ShiftItem) => {
    if (!user?.id) return
    if (!canCheckIn(shift)) {
      setActionStatus(recordedShiftIds.has(shift.id) ? 'Attendance is already recorded for this shift.' : 'This shift is closed for check-in.')
      return
    }

    if (!isNetworkOnline) {
      setActionStatus('Reconnect at your assigned post to verify your location and check in.')
      return
    }
    if (!hasLocationConsent) {
      setActionStatus('Allow location tracking to verify your arrival at the assigned post.')
      return
    }
    setActionStatus('Checking your location…')
    setCheckInSubmitting((previous) => ({ ...previous, [shift.id]: true }))

    try {
      const location = await resolveDeviceLocation(runtimePlatform)
      const receipt = await sendLocationHeartbeat(location, {
        id: user.id,
        label: user.full_name || user.username || user.id,
        role: user.role,
      })
      if (receipt.accepted === false || receipt.approximate) {
        throw new Error(heartbeatRejectionMessage(receipt))
      }
      const result = await fetchJsonOrThrow<{ message: string }>(
        `${API_BASE_URL}/api/guard-replacement/attendance/check-in`,
        {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ guardId: user.id, shiftId: shift.id }),
        },
        'Check-in failed',
      )

      setActionStatus(result.message)
      await refreshAttendance()
    } catch (error) {
      if (isOfflineRequestError(error)) {
        setActionStatus('Reconnect at your assigned post to verify your location and check in.')
      } else {
        const message = sanitizeErrorMessage(error instanceof Error ? error.message : 'Check-in failed')
        setActionStatus(message)
      }
      logError('Check-in error:', error)
    } finally {
      setCheckInSubmitting((previous) => ({ ...previous, [shift.id]: false }))
    }
  }

  const handleCheckOut = async (shift: ShiftItem) => {
    if (!user?.id) return

    const shiftEnd = new Date(shift.end_time).getTime()
    if (Number.isFinite(shiftEnd) && Date.now() < shiftEnd) {
      openRelief(shift)
      return
    }
    if (!isNetworkOnline) {
      setActionStatus('Reconnect and check out again to record the end of the shift.')
      return
    }

    const recentAttendance = findActiveAttendanceForShift(attendance, shift.id)

    if (!recentAttendance) {
      setActionStatus('No active check-in found for this shift.')
      return
    }

    setActionStatus('')
    setCheckInSubmitting((previous) => ({ ...previous, [shift.id]: true }))

    try {
      const { checkoutIntent } = await fetchJsonOrThrow<{ checkoutIntent: string | null }>(
        `${API_BASE_URL}/api/guard-replacement/attendance/check-out-intent`,
        {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ attendanceId: recentAttendance.id }),
        },
        'Check-out failed',
      )
      if (checkoutIntent) {
        await fetchJsonOrThrow(
          `${API_BASE_URL}/api/guard-replacement/attendance/check-out`,
          {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ attendanceId: recentAttendance.id, checkoutIntent }),
          },
          'Check-out failed',
        )
      }

      setCheckInStatus((previous) => ({ ...previous, [shift.id]: 'idle' }))
      setCheckInTimes((previous) => {
        const next = { ...previous }
        delete next[shift.id]
        return next
      })
      setElapsedTime((previous) => {
        const next = { ...previous }
        delete next[shift.id]
        return next
      })

      setActionStatus('Checked out successfully.')
      await refreshData(false)
    } catch (error) {
      if (isOfflineRequestError(error)) {
        setActionStatus('Reconnect and check out again to confirm the end of the shift.')
      } else {
        const message = sanitizeErrorMessage(error instanceof Error ? error.message : 'Check-out failed')
        setActionStatus(message)
      }
      logError('Check-out error:', error)
    } finally {
      setCheckInSubmitting((previous) => ({ ...previous, [shift.id]: false }))
    }
  }

  const handlePrimaryCheckAction = async () => {
    if (!currentShift) {
      setActionStatus('No current assignment available for check in or out.')
      return
    }

    if (checkInStatus[currentShift.id] === 'checked_in') {
      await handleCheckOut(currentShift)
      return
    }

    await handleCheckIn(currentShift)
  }

  const openIncidentModal = (trigger?: HTMLElement) => {
    incidentTriggerRef.current = trigger || (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    setIncidentStatus('')
    setIncidentModalOpen(true)
  }

  const closeIncidentModal = () => {
    if (incidentSubmitting) return
    setIncidentModalOpen(false)
  }

  useEffect(() => {
    if (!incidentModalOpen) return

    const frameId = window.requestAnimationFrame(() => incidentDescriptionRef.current?.focus())
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape' && !incidentSubmittingRef.current) {
        event.preventDefault()
        setIncidentModalOpen(false)
        return
      }
      if (event.key !== 'Tab') return

      const dialog = incidentDialogRef.current
      if (!dialog) return
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>('textarea:not([disabled]), button:not([disabled])'))
      const active = document.activeElement
      const first = controls[0]
      const last = controls[controls.length - 1]
      if (!(active instanceof HTMLElement && controls.includes(active)) || active === (event.shiftKey ? first : last)) {
        event.preventDefault()
        const next = event.shiftKey ? last : first
        next?.focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.cancelAnimationFrame(frameId)
      window.removeEventListener('keydown', handleKeyDown)
      if (incidentTriggerRef.current?.isConnected) incidentTriggerRef.current.focus()
    }
  }, [incidentModalOpen])

  const handleIncidentSubmit = async (event: FormEvent) => {
    event.preventDefault()

    if (!incidentForm.description.trim()) {
      setIncidentStatus('Please describe what happened.')
      return
    }

    setIncidentSubmitting(true)
    setIncidentStatus('')

    const description = incidentForm.description.trim()
    const title = description.length > 50 ? description.slice(0, 50).replace(/\s+\S*$/, '') + '\u2026' : description
    const location = lastKnownLocation
      ? `${lastKnownLocation.latitude}, ${lastKnownLocation.longitude}`
      : 'Location unavailable'

    const payload = {
      title,
      description,
      location,
      siteName: currentShift?.client_site,
      priority: incidentForm.priority,
    }

    try {
      await fetchJsonOrThrow<any>(
        `${API_BASE_URL}/api/incidents`,
        {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(payload),
        },
        'Failed to submit incident report',
      )

      setActionStatus('Incident report submitted.')
      setIncidentForm({ description: '', priority: 'high' })
      setIncidentModalOpen(false)
      try { navigator.vibrate?.(40) } catch { /* Vibration is optional device feedback. */ }
    } catch (error) {
      if (isOfflineRequestError(error)) {
        try {
          const token = getAuthToken()
          await enqueueOfflineAction({
            url: `${API_BASE_URL}/api/incidents`,
            method: 'POST',
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
            body: payload,
          })
          setActionStatus('Incident report saved. It will send when you reconnect.')
          setIncidentForm({ description: '', priority: 'high' })
          setIncidentModalOpen(false)
          try { navigator.vibrate?.(40) } catch { /* Vibration is optional device feedback. */ }
        } catch {
          setIncidentStatus('Unable to save the incident offline. Please try again.')
        }
      } else {
        const message = sanitizeErrorMessage(
          error instanceof Error ? error.message : 'Failed to submit incident report',
        )
        setIncidentStatus(message)
      }
    } finally {
      setIncidentSubmitting(false)
    }
  }

  const missionLocation = currentShift?.client_site || 'No active post'
  const missionShiftTime = currentShift ? formatTimeWindow(currentShift.start_time, currentShift.end_time) : 'No shift today'
  const missionElapsed = currentShift ? elapsedTime[currentShift.id] || '0h 0m' : '0h 0m'
  const currentShiftCheckedIn = currentShift ? checkInStatus[currentShift.id] === 'checked_in' : false
  const currentShiftEarly = Boolean(currentShiftCheckedIn && currentShift && Date.now() < Date.parse(currentShift.end_time))
  const currentShiftCanCheckIn = currentShift ? canCheckIn(currentShift) : false
  const dutyProgress = currentShift ? Math.max(0, Math.min(100, ((Date.now() - new Date(currentShift.start_time).getTime()) / Math.max(new Date(currentShift.end_time).getTime() - new Date(currentShift.start_time).getTime(), 1)) * 100)) : 0
  const dutyDurationHours = currentShift ? Math.max(1, Math.round((new Date(currentShift.end_time).getTime() - new Date(currentShift.start_time).getTime()) / 3600000)) : 0
  const isTrackingActiveWithoutSchedule = !currentShift && locationHeartbeatStatus === 'active'
  const trackingExecutionNote = runtimePlatform === 'capacitor'
    ? 'Automatic check-in records when you enter your assigned site geofence up to 1 hour before the shift starts. Android tracking uses a visible foreground service; permission, consent, network access, and device power settings still apply.'
    : 'Automatic check-in records when you enter your assigned site geofence up to 1 hour before the shift starts. Keep this dashboard tab open to continue sending location updates.'
  const trackingLastUpdateLabel = lastKnownLocation
    ? new Date(lastKnownLocation.recordedAt).toLocaleString()
    : 'Waiting for first location heartbeat'
  const trackingAccuracyLabel = lastKnownLocation?.accuracyMeters != null
    ? `${Math.round(lastKnownLocation.accuracyMeters)} m`
    : 'n/a'
  const trackingSourceLabel = lastKnownLocation?.source || 'unavailable'
  const missionReadinessNote = !isNetworkOnline
    ? 'Reconnect before sending mission updates or reporting new activity.'
    : locationHeartbeatStatus === 'no-toa'
      ? 'Accept the Terms of Agreement so location heartbeat can run.'
      : !hasLocationConsent
      ? 'Review location consent so operations can verify your patrol position.'
      : locationHeartbeatStatus === 'no-permission'
        ? 'Allow precise location permission so live heartbeat updates can resume.'
        : locationHeartbeatStatus === 'paused'
          ? 'Heartbeat is paused. Retry location to resume updates.'
          : isTrackingActiveWithoutSchedule
            ? 'Tracking is active without a scheduled shift so command can still monitor readiness.'
            : 'Tracking and sync are ready for this watch.'

  const locationBlockingNotice = useMemo(() => {
    if (locationHeartbeatStatus === 'active' && geoPermissionState === 'granted') {
      return null
    }

    if (locationHeartbeatStatus === 'no-consent') {
      return {
        key: 'no-consent',
        title: 'Location sharing paused',
        message: 'Location consent is required before heartbeat updates can run.',
        action: 'grant-consent' as const,
        actionLabel: 'Enable Consent',
      }
    }

    if (locationHeartbeatStatus === 'no-toa') {
      return {
        key: 'no-toa',
        title: 'Location sharing paused',
        message: 'Accept the Terms of Agreement to enable location heartbeat.',
        action: 'open-profile' as const,
        actionLabel: 'Review Terms',
      }
    }

    if (locationHeartbeatStatus === 'no-permission' || geoPermissionState === 'denied' || geoPermissionState === 'prompt') {
      return {
        key: 'no-permission',
        title: 'Precise location permission required',
        message: geoNotice || (lastHeartbeatAt
          ? 'A previous heartbeat exists, but fresh live tracking needs precise location permission.'
          : 'Allow location access to start heartbeat updates.'),
        action: 'request-permission' as const,
        actionLabel: 'Enable Location',
      }
    }

    if (locationHeartbeatStatus === 'paused') {
      return {
        key: 'paused',
        title: 'Location heartbeat paused',
        message: geoNotice || 'Retry location to resume heartbeat updates.',
        action: 'retry-location' as const,
        actionLabel: 'Retry location sharing',
      }
    }

    return {
      key: 'tracking-warning',
      title: 'Location sharing paused',
      message: 'Heartbeat updates are temporarily unavailable. Retry location to continue sharing your position.',
      action: 'retry-location' as const,
      actionLabel: 'Retry location sharing',
    }
  }, [geoNotice, geoPermissionState, hasLocationConsent, lastHeartbeatAt, locationHeartbeatStatus])

  useEffect(() => {
    if (!locationBlockingNotice) {
      setDismissedTrackingNoticeKey(null)
      return
    }

    if (dismissedTrackingNoticeKey && dismissedTrackingNoticeKey !== locationBlockingNotice.key) {
      setDismissedTrackingNoticeKey(null)
    }
  }, [dismissedTrackingNoticeKey, locationBlockingNotice])

  const navItems: Array<{ key: GuardSection; label: string; icon: LucideIcon }> = [
    { key: 'mission', label: 'Mission', icon: Target },
    { key: 'resources', label: 'Resources', icon: PackageCheck },
    { key: 'requests', label: 'Requests', icon: ClipboardList },
    { key: 'support', label: 'Support', icon: LifeBuoy },
    { key: 'map', label: 'Map', icon: MapPinned },
  ]

  const handleLocationBlockingNoticeAction = () => {
    if (!locationBlockingNotice) return

    if (locationBlockingNotice.action === 'request-permission') {
      void requestGeoPermissionFromContext()
      return
    }

    if (locationBlockingNotice.action === 'open-profile') {
      setProfileModalOpen(true)
      return
    }

    if (locationBlockingNotice.action === 'grant-consent') {
      void grantLocationConsent()
      return
    }

    void retryLocationHeartbeat()
  }

  const locationBlockingNoticePanel = locationBlockingNotice && dismissedTrackingNoticeKey !== locationBlockingNotice.key ? (
    <div className="rounded border border-warning-border bg-warning-bg p-3 text-warning-text" role="status" aria-live="polite">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold">{locationBlockingNotice.title}</p>
          <p className="mt-1 text-xs">{locationBlockingNotice.message}</p>
          <button
            type="button"
            onClick={handleLocationBlockingNoticeAction}
            className="soc-btn-warning mt-2 min-h-10 px-3 py-1.5 text-xs"
          >
            {locationBlockingNotice.actionLabel}
          </button>
        </div>
        <button
          type="button"
          onClick={() => setDismissedTrackingNoticeKey(locationBlockingNotice.key)}
          className="soc-btn-utility px-2 py-1 text-xs"
          aria-label="Dismiss location sharing paused notice"
        >
          Dismiss
        </button>
      </div>
    </div>
  ) : null

  const isMissionReady = !isInitialLoading && activeSection === 'mission'

  return (
    <div className="guard-workspace relative grid h-full w-full grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden bg-background font-sans">
      {!workspaceOverlayOpen && <a href="#maincontent" className="skip-link">Skip to main content</a>}

      <header ref={workspaceHeaderRef} className="guard-mission-header sticky top-0 z-(--z-header) shrink-0 border-b border-border bg-surface/95 px-4 backdrop-blur">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3">
          <div className="guard-mission-identity min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-text-tertiary">Field Operations</p>
            <p className="truncate text-lg font-bold text-text-primary">{user.fullName || user.full_name || user.username}</p>
          </div>
          <HeaderGlobalActions
            user={user}
            onLogout={onLogout}
            onNavigateToInbox={() => onViewChange?.('inbox')}
            onNavigateToProfile={() => setProfileModalOpen(true)}
            onNavigateToSettings={() => onViewChange?.('settings')}
            profileButtonRef={profileTriggerRef}
            guardMode
          />
        </div>
      </header>

      <main
        ref={workspaceMainRef}
        id="maincontent"
        tabIndex={-1}
        className="guard-sticky-main mx-auto min-h-0 w-full max-w-5xl flex-1 overflow-y-auto px-4 pt-4"
      >
        <section className="guard-section-frame" aria-label="Guard mission workspace">
          {!isNetworkOnline ? (
            <div className="rounded border border-danger-border bg-danger-bg p-4 text-danger-text" role="status" aria-live="polite">
              <p className="font-semibold">No connection</p>
              <p className="mt-1 text-sm">Reconnect to check in, check out, or respond to a post check. Saved reports show their delivery status.</p>
            </div>
          ) : null}

          {activeSection === 'map' ? locationBlockingNoticePanel : null}

          {pendingCount > 0 ? (
            <div className="flex items-center gap-2 rounded border border-warning-border bg-warning-bg p-3 text-warning-text text-sm" role="status" aria-live="polite">
              <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-warning-text text-warning-bg text-xs font-bold">{pendingCount}</span>
              <span>{pendingCount === 1 ? '1 action waiting to send' : `${pendingCount} actions waiting to send`}</span>
            </div>
          ) : null}

          {failedOfflineCount > 0 ? (
            <div className="rounded border border-danger-border bg-danger-bg p-3 text-danger-text text-sm" role="status" aria-live="polite">
              <p className="font-semibold">
                {failedOfflineCount === 1
                  ? '1 saved action could not send.'
                  : `${failedOfflineCount} saved actions could not send.`}
              </p>
              <p className="mt-1 text-xs">Reconnect and resend. If it still fails, sign in again with the same account.</p>
              <button
                type="button"
                onClick={() => {
                  void handleRetryFailedQueueActions()
                }}
                disabled={!isNetworkOnline}
                className="soc-btn-secondary mt-2 px-3 py-1.5"
              >
                Resend failed actions
              </button>
            </div>
          ) : null}

          {unavailableRecords.length > 0 ? (
            <div className="rounded border border-warning-border bg-warning-bg p-4 text-warning-text" role="status" aria-live="polite">
              <p className="font-semibold">Some records are unavailable</p>
              <p className="mt-1 text-sm">Couldn’t load {unavailableRecords.join(', ')}. Previously loaded records may be out of date.</p>
              <button
                type="button"
                disabled={isSyncing || !isNetworkOnline}
                onClick={() => { void refreshData(false, undefined, unavailableRecords) }}
                className="soc-btn-secondary mt-3"
              >
                {isSyncing ? 'Loading records…' : unavailableRecords.length === 1 ? `Retry loading ${unavailableRecords[0]}` : 'Retry loading records'}
              </button>
            </div>
          ) : null}

          {actionStatus ? (
            <div className="rounded border border-info-border bg-info-bg p-3 text-sm text-info-text" role="status" aria-live="polite">
              {actionStatus}
            </div>
          ) : null}

          {isInitialLoading ? (
            <LoadingSkeleton variant="card" count={2} />
          ) : null}

          <section
            aria-label={isMissionReady ? 'Current duty status' : undefined}
            className={isMissionReady ? `guard-duty-panel command-panel space-y-2 p-3 sm:p-4 ${dutyStatusConfig.bannerClass}` : 'contents'}
          >
            {isMissionReady && (
              <div className="grid gap-2 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
                <div className="min-w-0 flex-1">
                  <h1 className="soc-label">Mission</h1>
                  <span className={`mt-0.5 inline-flex items-center gap-2 text-xl font-bold leading-tight ${dutyStatusConfig.textClass}`}>
                    {currentShiftCheckedIn ? <span className="h-2.5 w-2.5 rounded-full bg-success" aria-hidden="true" /> : null}
                    {dutyStatusConfig.label}
                  </span>
                  {currentShift ? (
                    <div className="guard-duty-assignment mt-1 space-y-0.5">
                      <p className="flex items-start gap-2 text-lg font-bold wrap-anywhere text-text-primary">
                        <MapPin className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{missionLocation}</span>
                      </p>
                      <p className="text-sm font-medium tabular-nums text-text-secondary">{missionShiftTime}</p>
                      {currentShiftCheckedIn ? (
                        <p className={`text-sm font-semibold ${dutyStatusConfig.textClass}`}>Elapsed: {missionElapsed}</p>
                      ) : null}
                    </div>
                  ) : (
                    <p className="mt-2 text-sm text-text-secondary">No shift assigned. Stand by or contact your supervisor.</p>
                  )}
                </div>
                {currentShift ? (
                  <div className="hidden min-w-0 lg:col-span-2 lg:block">
                    <div className="flex items-center justify-between gap-2 text-xs text-text-secondary">
                      <span>Shift progress</span><span>{missionElapsed} of {dutyDurationHours}h</span>
                    </div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-elevated" aria-label={`Shift progress ${Math.round(dutyProgress)} percent`}>
                      <div className="h-full rounded-full bg-success transition-[width] duration-500" style={{ width: `${dutyProgress}%` }} />
                    </div>
                  </div>
                ) : null}
                <div className="hidden flex-wrap items-center gap-2 lg:col-start-2 lg:row-start-1 lg:flex lg:justify-end">
                  {isSyncing ? (
                    <span className={`rounded-full border border-current px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider opacity-60 ${dutyStatusConfig.textClass}`}>
                      Syncing
                    </span>
                  ) : null}
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${
                      locationHeartbeatStatus === 'active'
                        ? 'border border-success-border bg-success-bg text-success-text'
                        : 'border border-border-subtle bg-surface-elevated text-text-tertiary'
                    }`}
                    aria-label={locationHeartbeatStatus === 'active' ? 'Location tracking active' : 'Location tracking not fully active'}
                  >
                    <span aria-hidden="true">{locationHeartbeatStatus === 'active' ? '●' : '○'}</span>
                    {trackingStatusLabel}
                  </span>
                </div>
              </div>
            )}
            <GuardPostChecks key={user.id} online={isNetworkOnline} showWhenIdle={activeSection === 'mission'} onPendingChange={setHasPendingPostCheck} />
            {isMissionReady && (
              <>
                {missionReadinessNote && !locationBlockingNotice ? (
                  <p className={`mt-3 rounded border border-current/10 px-3 py-2 text-xs font-medium opacity-80 ${dutyStatusConfig.textClass}`}>
                    {missionReadinessNote}
                  </p>
                ) : null}
                <div className="mt-2 space-y-2">
                  {currentShift && (
                    <p className="text-xs text-text-secondary">
                      {currentShiftCheckedIn
                        ? currentShiftEarly ? 'Request a handoff if you need to leave before the shift ends.' : 'Check out when you have finished your shift.'
                        : currentShiftCanCheckIn
                          ? 'Arrive at the assigned post, then check in to start your shift.'
                          : recordedShiftIds.has(currentShift.id)
                            ? 'Attendance is already recorded for this shift.'
                            : 'This shift is closed for check-in.'}
                    </p>
                  )}
                  {currentShift && (currentShiftCheckedIn || currentShiftCanCheckIn) ? (
                    <>
                    <button
                      type="button"
                      onClick={() => { void handlePrimaryCheckAction() }}
                      disabled={checkInSubmitting[currentShift.id]}
                      className={`${hasPendingPostCheck ? 'soc-btn-secondary' : 'soc-btn-primary'} w-full px-4 py-2 sm:w-auto`}
                    >
                      {checkInStatus[currentShift.id] === 'checked_in'
                        ? currentShiftEarly ? 'Request reliever' : '✓ Check Out – End Shift'
                        : 'Check In – Start Shift'}
                    </button>
                    {currentShiftEarly && (
                      <button
                        type="button"
                        className="soc-btn-warning min-h-11 w-full text-sm sm:ml-2 sm:w-auto"
                        onClick={(event) => openRelief(currentShift, true, event.currentTarget)}
                      >
                        I need to leave now
                      </button>
                    )}
                    {currentShiftEarly && <p className="mt-2 text-sm text-text-secondary">
                      Check-out opens at {reliefTime.format(new Date(currentShift.end_time))} Philippine time.
                    </p>}
                    </>
                  ) : null}
                  {locationBlockingNoticePanel}
                </div>
                <details className={`mt-3 rounded border border-current/10 bg-surface/40 px-3 py-2 text-xs ${dutyStatusConfig.textClass}`}>
                  <summary className="cursor-pointer font-semibold">Tracking details</summary>
                  <p className="mt-2 text-sm text-text-secondary lg:hidden">{trackingStatusLabel}</p>
                  <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <dt className="font-semibold uppercase tracking-wide opacity-75">Last update</dt>
                      <dd className="mt-0.5 text-sm font-semibold text-text-primary">{trackingLastUpdateLabel}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold uppercase tracking-wide opacity-75">Accuracy</dt>
                      <dd className="mt-0.5 text-sm font-semibold text-text-primary">{trackingAccuracyLabel}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold uppercase tracking-wide opacity-75">Source</dt>
                      <dd className="mt-0.5 text-sm font-semibold text-text-primary">{trackingSourceLabel}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold uppercase tracking-wide opacity-75">Schedule mode</dt>
                      <dd className="mt-0.5 text-sm font-semibold text-text-primary">
                        {isTrackingActiveWithoutSchedule ? 'Active without schedule' : 'Standard tracking mode'}
                      </dd>
                    </div>
                  </dl>
                  <p className="mt-3 opacity-85">{trackingExecutionNote}</p>
                  {geoNotice ? <p className="mt-2">{geoNotice}</p> : null}
                </details>
              </>
            )}
          </section>
          <GuardShiftRelief
            key={`relief-${user.id}`}
            guardId={user.id}
            online={isNetworkOnline}
            shift={reliefEntry?.shift ?? null}
            initialImmediate={reliefEntry?.immediate}
            onClose={closeRelief}
            onAttendanceChanged={() => { void refreshData(false) }}
          />

          {!isInitialLoading && activeSection === 'inbox' ? (
            <div className="guard-section-frame">
              <GuardInboxPanel
                userId={user.id}
                onAction={(type, _id) => {
                  if (type === 'mission') setActiveSection('mission')
                }}
              />
            </div>
          ) : null}

          {!isInitialLoading && activeSection === 'mission' ? (
            <div className="guard-section-frame">
              {dutyStatus === 'Off Duty' ? <OffDutyPanel guardId={user.id} scheduleItems={scheduleItems} /> : null}
              <>
              {/* Zone 2: Next action */}
              <div className="flex flex-wrap items-start gap-2">
                <button
                  type="button"
                  onClick={(event) => {
                    openIncidentModal(event.currentTarget)
                  }}
                  className="soc-btn-secondary min-h-12 grow"
                >
                  <TriangleAlert className="h-4 w-4" aria-hidden="true" /> Report Incident
                </button>
                <details ref={helpDetailsRef} className="group/help shrink-0">
                  <summary ref={helpTriggerRef} className="soc-btn-utility min-h-12 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                    <DisclosureArrow className="group-open/help:rotate-90" /> Help
                  </summary>
                  <div className="mt-1 flex flex-col items-start gap-1 border-l border-border-subtle pl-2">
                    <button type="button" className="soc-btn-utility justify-start" onClick={() => {
                      if (helpDetailsRef.current) helpDetailsRef.current.open = false
                      setInstructionsOpen(true)
                    }}>Field instructions</button>
                    <button type="button" className="soc-btn-utility justify-start" onClick={reopenGuardGuide}>Quick guide</button>
                  </div>
                </details>
              </div>

              {guardGuideOpen ? (
                <aside ref={guidePanelRef} tabIndex={-1} className="mb-4 rounded-lg border border-info-border bg-info-bg/30 p-4 shadow-sm" aria-labelledby="guard-guide-title">
                  <div aria-live="polite" aria-atomic="true">
                    <p className="text-xs font-semibold uppercase tracking-wider text-info-text">Step {guardGuideStep + 1} of {GUARD_GUIDE_STEPS.length}</p>
                    <h2 id="guard-guide-title" className="mt-2 text-lg font-bold text-text-primary">{GUARD_GUIDE_STEPS[guardGuideStep].title}</h2>
                    <p className="mt-2 text-sm leading-6 text-text-secondary">{GUARD_GUIDE_STEPS[guardGuideStep].body}</p>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-info-border/60 pt-4">
                    <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3 text-sm" onClick={() => closeGuardGuide('dismissed')}>Skip guide</button>
                    <div className="flex gap-2">
                      <button type="button" className="soc-btn soc-btn-neutral min-h-11 px-3 text-sm" disabled={guardGuideStep === 0} onClick={() => setGuardGuideStep((step) => Math.max(0, step - 1))}>Back</button>
                      {guardGuideStep === GUARD_GUIDE_STEPS.length - 1 ? (
                        <button type="button" className="soc-btn soc-btn-primary min-h-11 px-3 text-sm" onClick={() => closeGuardGuide('completed')}>Complete guide</button>
                      ) : (
                        <button type="button" className="soc-btn soc-btn-primary min-h-11 px-3 text-sm" onClick={() => setGuardGuideStep((step) => Math.min(GUARD_GUIDE_STEPS.length - 1, step + 1))}>Next</button>
                      )}
                    </div>
                  </div>
                </aside>
              ) : null}              {/* Zone 3: TodaysSchedule */}
              {activeShifts.length > 0 ? (
                <DashboardCard title="Today's Shifts">
                  <section aria-label="Today's shifts">
                    <ul className="space-y-2">
                      {activeShifts.map((shift) => {
                        const checkedIn = checkInStatus[shift.id] === 'checked_in'
                        const isCurrentShift = currentShift?.id === shift.id
                        return (
                          <li
                            key={shift.id}
                            className={`rounded border p-4 ${
                              checkedIn
                                ? 'border-success-border bg-success-bg'
                                : 'border-border-subtle bg-surface-elevated'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className={`text-sm font-bold ${checkedIn ? 'text-success-text' : 'text-text-primary'}`}>
                                  {shift.client_site}
                                </p>
                                <p className={`text-xs ${checkedIn ? 'text-success-text opacity-70' : 'text-text-secondary'}`}>
                                  {formatTimeWindow(shift.start_time, shift.end_time)}
                                  {checkedIn && elapsedTime[shift.id] ? ` · ${elapsedTime[shift.id]}` : ''}
                                </p>
                              </div>
                              {isCurrentShift ? (
                                <span className={`text-xs font-semibold ${checkedIn ? 'text-success-text' : 'text-text-secondary'}`}>
                                  {checkedIn ? 'Checked in' : canCheckIn(shift) ? 'Use mission action above' : 'Closed for check-in'}
                                </span>
                              ) : checkedIn || canCheckIn(shift) ? (
                                <button
                                  type="button"
                                  disabled={checkInSubmitting[shift.id]}
                                  onClick={() => {
                                    if (checkedIn) {
                                      void handleCheckOut(shift)
                                      return
                                    }
                                    void handleCheckIn(shift)
                                  }}
                                  className={`min-h-10 rounded-md px-3 py-2 text-sm font-semibold ${
                                    checkedIn
                                      ? 'soc-btn-neutral border border-border text-text-secondary'
                                      : 'border border-success-border bg-success-bg text-success-text'
                                  }`}
                                >
                                  {checkInSubmitting[shift.id]
                                    ? 'Processing...'
                                    : checkedIn
                                      ? Date.now() < Date.parse(shift.end_time) ? 'Request reliever' : 'Check Out'
                                      : 'Check In'}
                                </button>
                              ) : (
                                <span className="text-xs font-semibold text-text-secondary">Closed for check-in</span>
                              )}
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </section>
                </DashboardCard>
              ) : (
                <div className="rounded border border-border-subtle bg-surface-elevated p-4 text-center">
                  <p className="text-sm font-semibold text-text-secondary">No shifts scheduled for today</p>
                  <p className="mt-1 text-xs text-text-tertiary">Check the Support tab for schedule requests</p>
                </div>
              )}
              </>
            </div>
          ) : null}

          {!isInitialLoading && activeSection === 'resources' ? (
            <GuardResourcesTab
              key={user.id}
              firearmItems={firearmItems}
              permitItems={permitItems}
              demoAllocations={user.role === 'guard' && isAllocationPresentationEnabled(window.location)
                ? getGuardDemoFirearmAllocations(user.id)
                : undefined}
            />
          ) : null}

          {!isInitialLoading && activeSection === 'support' ? (
            <SupportTickets userId={user.id} />
          ) : null}

          {!isInitialLoading && activeSection === 'requests' ? (
            <OperationalRequestsPanel user={user} />
          ) : null}

          {!isInitialLoading && activeSection === 'map' ? (
            <GuardMapTab
              mapEmbedUrl={mapEmbedUrl}
              mapExternalUrl={mapExternalUrl}
              lastKnownLocation={lastKnownLocation}
              trackingStatusLabel={trackingStatusLabel}
              trackingActiveWithoutSchedule={isTrackingActiveWithoutSchedule}
              onSwitchToMission={() => setActiveSection('mission')}
            />
          ) : null}
        </section>
      </main>

      <div className="guard-sticky-region" data-testid="guard-sticky-region">
        <GuardEmergencyDock
          userId={user.id}
          userDisplayName={user.full_name || user.username || user.id}
          siteName={currentShift?.client_site}
        />
        <section ref={workspaceNavRef} className="guard-sticky-inner">
          <nav aria-label="Guard primary navigation">
            <ul className="guard-sticky-nav">
              {navItems.map((item) => {
                const isActive = activeSection === item.key
                const isDisabled = false

                return (
                  <li key={item.key}>
                    <button
                      type="button"
                      disabled={isDisabled}
                      onClick={() => setActiveSection(item.key)}
                      className={`inline-flex min-h-11 min-w-0 w-full flex-col items-center justify-center gap-0.5 overflow-hidden rounded-md px-0.5 py-1.5 font-semibold transition-colors outline outline-offset-[-2px] outline-transparent sm:flex-row sm:gap-1.5 sm:px-2 sm:py-2 ${
                        isActive
                          ? 'soc-btn-primary forced-colors:text-[ButtonText] forced-colors:outline-2 forced-colors:outline-[Highlight]'
                          : 'soc-btn-neutral'
                      } ${isDisabled ? 'opacity-40' : ''}`}
                      aria-current={isActive ? 'page' : undefined}
                    >
                      <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="min-w-0 max-w-full text-center text-[10px] leading-tight sm:text-xs">{item.label}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </nav>
        </section>
      </div>

      {profileModalOpen ? (
        <div className="guard-workspace-overlay flex items-center justify-center bg-black/50 p-4" role="presentation">
          <section
            role="dialog"
            aria-label="Guard profile settings"
            className="soc-modal-surface flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded border border-border bg-background shadow-xl"
          >
            <div className="soc-scroll-area flex-1 overflow-y-auto p-4 md:p-6">
              <ProfileModalContent
                user={user}
                mode="modal"
                onBack={closeProfileModal}
                onClose={closeProfileModal}
              />
            </div>
          </section>
        </div>
      ) : null}

      {instructionsOpen ? (
        <div className="guard-workspace-overlay flex items-end justify-center bg-black/40 p-4 sm:items-center" role="presentation">
          <section
            role="dialog"
            aria-labelledby="guard-instructions-title"
            className="soc-modal-surface max-h-full w-full max-w-xl overflow-y-auto rounded border border-border bg-surface p-5 shadow-xl"
          >
            <h2 id="guard-instructions-title" className="text-xl font-bold text-text-primary">Field Instructions</h2>
            <ul className="mt-3 space-y-2 text-sm text-text-secondary">
              <li>Confirm assignment details before arrival at your post.</li>
              <li>Check in immediately once on-site and keep location tracking active.</li>
              <li>Describe what happened and choose a priority when reporting an incident. SENTINEL includes your location when it is available.</li>
              <li>Escalate critical threats to the Security Officer without delay.</li>
              <li>Check out only after formal handoff or shift completion.</li>
            </ul>
            <div className="mt-4 rounded border border-border-subtle bg-surface-elevated p-3 text-sm text-text-secondary">
              {EMERGENCY_CONTACTS.map((c, i) => (
                <span key={c.role}>
                  {i > 0 && <br />}
                  {c.label}: <a href={phoneToTelHref(c.phone)} className="underline">{c.phone}</a>
                </span>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setInstructionsOpen(false)}
              autoFocus
              className="mt-4 min-h-11 rounded-md border border-border bg-surface-elevated px-4 py-2 text-sm font-semibold text-text-primary"
            >
              Close Instructions
            </button>
          </section>
        </div>
      ) : null}

      {incidentModalOpen ? (
        <div className="guard-workspace-overlay flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" role="presentation">
          <section
            ref={incidentDialogRef}
            role="dialog"
            aria-labelledby="incident-report-title"
            className="soc-modal-surface max-h-full w-full max-w-xl overflow-y-auto rounded-t-xl border border-border bg-surface p-5 shadow-xl sm:rounded-xl"
          >
            <h2 id="incident-report-title" className="text-xl font-bold text-text-primary">Report Incident</h2>
            <form className="mt-3 space-y-3" onSubmit={handleIncidentSubmit}>
              <label className="block text-sm font-semibold text-text-secondary" htmlFor="incident-description">What happened?</label>
              <textarea
                id="incident-description"
                ref={incidentDescriptionRef}
                value={incidentForm.description}
                onChange={(event) => setIncidentForm((previous) => ({ ...previous, description: event.target.value }))}
                className="soc-field min-h-32"
                placeholder="Describe the situation"
                required
              />

              <fieldset>
                <legend className="mb-2 block text-sm font-semibold text-text-secondary">Priority</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(['critical', 'high', 'medium', 'low'] as IncidentPriority[]).map((priority) => {
                    const selected = incidentForm.priority === priority
                    const selectedClass = priority === 'critical'
                      ? 'border-danger-border bg-danger-bg text-danger-text'
                      : priority === 'high'
                        ? 'border-warning-border bg-warning-bg text-warning-text'
                        : priority === 'medium'
                          ? 'border-border-elevated bg-surface-elevated text-text-primary'
                          : 'border-info-border bg-info-bg text-info-text'
                    return (
                      <button
                        key={priority}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setIncidentForm((previous) => ({ ...previous, priority }))}
                        className={`min-h-11 flex-1 rounded-lg border px-3 py-2 text-xs font-bold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${selected ? selectedClass : 'border-border-subtle bg-surface text-text-secondary hover:bg-surface-hover'}`}
                      >
                        {priority}
                      </button>
                    )
                  })}
                </div>
              </fieldset>

              <p className="flex items-center gap-1 text-xs text-text-secondary" aria-live="polite">
                <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                {lastKnownLocation
                  ? `Location: ${lastKnownLocation.latitude.toFixed(4)}, ${lastKnownLocation.longitude.toFixed(4)} \u2713`
                  : 'Getting your location\u2026'}
              </p>

              {incidentStatus ? <p className="text-sm text-text-secondary" role="status">{incidentStatus}</p> : null}

              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={incidentSubmitting}
                  className="soc-btn-danger min-h-12 w-full px-4 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus sm:w-auto"
                >
                  {incidentSubmitting ? 'Submitting...' : 'Submit Report'}
                </button>
                <button
                  type="button"
                  onClick={closeIncidentModal}
                  disabled={incidentSubmitting}
                  className="soc-btn-neutral min-h-11 px-4 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </div>
  )
}

export default UserDashboard
