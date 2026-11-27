import { API_BASE_URL } from '../config'
import { fetchJsonOrThrow, getAuthHeaders } from './api'
import { MANILA_TIME_ZONE } from './scheduleDateTime'

export interface PostCheck {
  id: string
  shiftId: string
  guardId: string
  guardName: string
  siteId: string
  siteName: string
  shiftStartAt?: string | null
  shiftEndAt?: string | null
  sentAt: string
  dueAt: string
  respondedAt: string | null
  missedAt: string | null
  cancelledAt: string | null
  resolvedAt: string | null
  resolvedBy: string | null
  resolvedByName?: string | null
  method: string | null
  outcome: string | null
  notes: string | null
}

export function requestPostChecks<T>(path: string, fallback: string, init?: RequestInit): Promise<T> {
  return fetchJsonOrThrow<T>(`${API_BASE_URL}/api/post-checks${path}`, {
    cache: 'no-store',
    ...init,
    headers: getAuthHeaders(init?.body ? { 'Content-Type': 'application/json' } : {}),
  }, fallback)
}

const postCheckDateFormatter = new Intl.DateTimeFormat('en-PH', {
  dateStyle: 'medium',
  timeStyle: 'medium',
  timeZone: MANILA_TIME_ZONE,
})

export function formatPostCheckDate(value: string | null): string {
  return value ? postCheckDateFormatter.format(new Date(value)) : '—'
}

export function isLatePostCheck(check: PostCheck): boolean {
  return check.respondedAt !== null && Date.parse(check.respondedAt) > Date.parse(check.dueAt)
}
