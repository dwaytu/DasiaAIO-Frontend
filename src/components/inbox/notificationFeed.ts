import { API_BASE_URL } from '../../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../../utils/api'

export interface NotificationFeed<T> {
  notifications?: T[]
  unreadCount?: number
  currentUnreadCount?: number
}

const pending = new Map<string, Promise<unknown>>()
const feedKey = (userId: string, authorization?: string) => JSON.stringify([userId, authorization])

export function invalidateNotificationFeed(userId: string) {
  pending.delete(feedKey(userId, getAuthHeaders().Authorization))
}

// The header preview and role inbox can request the same feed during navigation.
export function fetchNotificationFeed<T>(userId: string): Promise<NotificationFeed<T> | T[]> {
  const headers = getAuthHeaders()
  const key = feedKey(userId, headers.Authorization)
  const current = pending.get(key)
  if (current) return current as Promise<NotificationFeed<T> | T[]>

  const request = fetchJsonOrThrow<NotificationFeed<T> | T[]>(
    `${API_BASE_URL}/api/users/${encodeURIComponent(userId)}/notifications`,
    { headers },
    'Unable to load notifications.',
  ).finally(() => {
    if (pending.get(key) === request) pending.delete(key)
  })
  pending.set(key, request)
  return request
}

export function fetchNotificationRows<T>(userId: string): Promise<T[]> {
  return fetchNotificationFeed<T>(userId).then((payload) => {
    const rows = Array.isArray(payload) ? payload : payload?.notifications
    if (!Array.isArray(rows)) throw new Error('The notification feed returned an incomplete response.')
    return rows
  })
}
