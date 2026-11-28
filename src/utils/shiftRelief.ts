import { API_BASE_URL } from '../config'
import { fetchJsonOrThrow, getAuthHeaders } from './api'
import { MANILA_TIME_ZONE } from './scheduleDateTime'

export interface ReliefRequest {
  id: string
  shiftId: string
  guardId: string
  guardName: string
  siteName: string
  shiftEndAt: string
  reason: string
  status: 'pending' | 'assigned' | 'completed' | 'expired'
  requestedAt: string
  reportedDepartureAt: string | null
  receivedDepartureAt: string | null
  relieverId: string | null
  relieverName: string | null
  reliefShiftId: string | null
  handedOffAt: string | null
  coverageNeeded: boolean
}

export interface ReliefInput {
  shiftId: string
  reason: string
  immediateDeparture: boolean
  reportedDepartureAt?: string
  requestId: string
}

export function requestShiftRelief<T>(path: string, init?: RequestInit) {
  return fetchJsonOrThrow<T>(`${API_BASE_URL}/api/shift-relief${path}`, {
    cache: 'no-store',
    ...init,
    headers: getAuthHeaders(init?.body ? { 'Content-Type': 'application/json' } : {}),
  }, 'Could not reach shift relief.')
}

export const reliefTime = new Intl.DateTimeFormat('en-PH', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: MANILA_TIME_ZONE,
})

export function reliefLabel(request: ReliefRequest) {
  if (request.coverageNeeded) return 'Coverage needed'
  if (request.status === 'completed') return 'Handoff complete'
  if (request.status === 'assigned') return 'Reliever assigned'
  if (request.status === 'expired') return 'Shift ended'
  return 'Reliever requested'
}

const attendanceLabels: Record<string, string> = {
  scheduled: 'Scheduled',
  awaiting_check_in: 'Awaiting check-in',
  missed_check_in: 'Missed check-in',
  attendance_unverified: 'Attendance unverified',
  in_progress: 'In progress',
  completed: 'Completed',
  absent: 'Absent',
  no_show: 'No-show',
  cancelled: 'Cancelled',
  canceled: 'Cancelled',
  partial_shift_worked: 'Partial shift worked',
  authorized_early_release: 'Authorized early release',
  emergency_departure: 'Emergency departure awaiting review',
  early_checkout_review: 'Early checkout needs review',
}

export function shiftStatusLabel(status: string) {
  return attendanceLabels[status] || status.replace(/_/g, ' ')
}

const shiftStatusTones: Record<string, string> = {
  scheduled: 'soc-status-info',
  awaiting_check_in: 'soc-status-info',
  in_progress: 'soc-status-info',
  completed: 'soc-status-success',
  absent: 'soc-status-danger',
  no_show: 'soc-status-danger',
  missed_check_in: 'soc-status-warning',
  attendance_unverified: 'soc-status-warning',
  early_checkout_review: 'soc-status-warning',
  emergency_departure: 'soc-status-warning',
  partial_shift_worked: 'soc-status-info',
  authorized_early_release: 'soc-status-info',
}

export function shiftStatusTone(status: string) {
  return shiftStatusTones[status] || 'soc-status-neutral'
}
