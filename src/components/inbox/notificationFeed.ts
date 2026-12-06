import { API_BASE_URL } from '../../config'
import { fetchJsonOrThrow, getAuthHeaders } from '../../utils/api'

export interface NotificationFeed<T> {
  notifications?: T[]
  unreadCount?: number
  currentUnreadCount?: number
  nextCursor?: string | null
}

export interface InboxNotification {
  id: string
  type?: string
  title?: string
  message?: string
  created_at: string
  is_read: boolean
}

interface NotificationPage {
  notifications: InboxNotification[]
  nextCursor: string | null
}

type NotificationRow = Partial<InboxNotification> & {
  createdAt?: string
  timestamp?: string
  read?: boolean
}

const pending = new Map<string, Promise<unknown>>()
const feedKey = (userId: string, authorization?: string) => JSON.stringify([userId, authorization])

export function invalidateNotificationFeed(userId: string) {
  pending.delete(feedKey(userId, getAuthHeaders().Authorization))
}

// Keep requests for the header preview and its summary on the original feed.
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

export async function fetchNotificationPage(
  userId: string,
  cursor: string | null,
  signal: AbortSignal,
): Promise<NotificationPage> {
  const params = new URLSearchParams({ pageSize: '50' })
  if (cursor) params.set('cursor', cursor)
  const payload = await fetchJsonOrThrow<NotificationFeed<NotificationRow> | NotificationRow[]>(
    `${API_BASE_URL}/api/users/${encodeURIComponent(userId)}/notifications?${params}`,
    { headers: getAuthHeaders(), signal },
    'Unable to load notifications.',
  )
  const rows = Array.isArray(payload) ? payload : payload?.notifications
  if (!Array.isArray(rows)) throw new Error('The notification feed returned an incomplete response.')
  const notifications = rows.flatMap((row) => row && typeof row.id === 'string' ? [{
    id: row.id,
    type: row.type,
    title: row.title,
    message: row.message,
    created_at: row.createdAt ?? row.created_at ?? row.timestamp ?? '',
    is_read: row.read ?? row.is_read ?? false,
  }] : [])
  const newCursor = !Array.isArray(payload) ? payload.nextCursor : null
  return { notifications, nextCursor: typeof newCursor === 'string' && newCursor !== cursor ? newCursor : null }
}
