import ControlTooltip from './shared/ControlTooltip'
import React, { useEffect, useMemo, useState } from 'react'
import { Bell, MailOpen } from 'lucide-react'
import { API_BASE_URL } from '../config'
import type { User } from '../context/AuthContext'
import type { InboxItem } from './inbox/ActionInbox'
import { fetchRoleInboxSummary } from './inbox/roleInboxSummary'
import { fetchJsonOrThrow, getAuthHeaders } from '../utils/api'
import { formatInboxTimestamp } from './inbox/inboxFormatting'
import { fetchNotificationFeed, invalidateNotificationFeed } from './inbox/notificationFeed'

interface NotificationPanelProps {
  user?: User | null
  isOpen: boolean
  onToggle: () => void
  onClose: () => void
  onViewAll?: () => void
}

interface PersistentNotificationPayload {
  id: string
  title: string
  message: string
  type?: string
  read?: boolean
  is_read?: boolean
  createdAt?: string
  created_at?: string
}

type PersistentNotification = PersistentNotificationPayload & {
  read: boolean
  createdAt: string
}

const FALLBACK_ITEM_TITLE = 'Inbox Update'
const FALLBACK_ITEM_DESCRIPTION = 'Additional details unavailable.'
const RECENT_WINDOW = 7 * 24 * 60 * 60 * 1000

function isInboxPriority(value: unknown): value is InboxItem['priority'] {
  return value === 'urgent' || value === 'high' || value === 'normal' || value === 'low'
}

function isInboxCategory(value: unknown): value is InboxItem['category'] {
  return value === 'approval'
    || value === 'incident'
    || value === 'shift'
    || value === 'notification'
    || value === 'mission'
    || value === 'request'
    || value === 'firearm'
    || value === 'compliance'
}

const PRIORITY_BADGE_CLASS: Record<InboxItem['priority'], string> = {
  urgent: 'soc-status-danger',
  high: 'soc-status-warning',
  normal: 'soc-status-success',
}

function sanitizeInboxItem(item: Partial<InboxItem> | null | undefined, index: number): InboxItem | null {
  if (!item || typeof item !== 'object') {
    return null
  }

  const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `quick-inbox-item-${index}`
  const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : FALLBACK_ITEM_TITLE
  const description = typeof item.description === 'string' && item.description.trim() ? item.description.trim() : FALLBACK_ITEM_DESCRIPTION
  const timestamp = typeof item.timestamp === 'string' ? item.timestamp.trim() : ''

  return {
    ...item,
    id,
    title,
    description,
    timestamp,
    priority: isInboxPriority(item.priority) ? item.priority : 'normal',
    category: isInboxCategory(item.category) ? item.category : 'notification',
    isRead: Boolean(item.isRead),
  }
}

function sanitizeInboxItems(items: InboxItem[]): InboxItem[] {
  return items
    .map((item, index) => sanitizeInboxItem(item, index))
    .filter((item): item is InboxItem => item !== null)
}

function normalizePersistentNotification(notification: PersistentNotificationPayload): PersistentNotification {
  return {
    ...notification,
    read: notification.read ?? notification.is_read ?? false,
    createdAt: notification.createdAt ?? notification.created_at ?? '',
  }
}

const NotificationPanel: React.FC<NotificationPanelProps> = ({ user, isOpen, onToggle, onClose, onViewAll }) => {
  const [items, setItems] = useState<InboxItem[]>([])
  const [currentUnreadCount, setCurrentUnreadCount] = useState(0)
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const [panelError, setPanelError] = useState('')
  const [notifications, setNotifications] = useState<PersistentNotification[]>([])
  const [notificationBusy, setNotificationBusy] = useState(false)
  const [notificationError, setNotificationError] = useState('')
  const [notificationActionError, setNotificationActionError] = useState<{ id: string; message: string } | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const resolvedUserId = typeof user?.id === 'string' ? user.id : ''
  const resolvedUserRole = typeof user?.role === 'string' ? user.role : ''

  useEffect(() => {
    setLoading(true)
    setItems([])
    setNotifications([])
    setCurrentUnreadCount(0)
    setPanelError('')
    setNotificationError('')
    setNotificationActionError(null)
    setNotice('')
  }, [resolvedUserId, resolvedUserRole])

  useEffect(() => {
    let cancelled = false
    let reading = false

    const loadSummary = async () => {
      if (!resolvedUserId || !resolvedUserRole) {
        setItems([])
        setCurrentUnreadCount(0)
        setNotice('')
        setPanelError('')
        setNotifications([])
        setNotificationError('')
        setLoading(false)
        return
      }

      if (reading || document.hidden) return
      reading = true

      try {
        const [summaryResult, notificationResult] = await Promise.allSettled([
          fetchRoleInboxSummary(resolvedUserId, resolvedUserRole),
          fetchNotificationFeed<PersistentNotificationPayload>(resolvedUserId),
        ])

        if (cancelled) return

        if (summaryResult.status === 'fulfilled') {
          const sanitizedItems = sanitizeInboxItems(summaryResult.value.items)
          if (!summaryResult.value.hasError || sanitizedItems.length > 0) setItems(sanitizedItems)
          setNotice(typeof summaryResult.value.notice === 'string' ? summaryResult.value.notice : '')
          setPanelError(summaryResult.value.hasError ? 'Unable to load inbox data. Please check your connection and try again.' : '')
        } else {
          setPanelError('Unable to load inbox data. Please check your connection and try again.')
        }

        if (notificationResult.status === 'fulfilled') {
          const payload = notificationResult.value
          const rows = Array.isArray(payload) ? payload : payload?.notifications
          if (!Array.isArray(rows)) throw new Error('The notification feed returned an incomplete response.')
          const nextNotifications = rows.map(normalizePersistentNotification)
          setNotifications(nextNotifications)
          setCurrentUnreadCount(
            !Array.isArray(payload) && typeof payload.currentUnreadCount === 'number'
              ? payload.currentUnreadCount
              : nextNotifications.filter((notification) => !notification.read && Date.now() - Date.parse(notification.createdAt) <= RECENT_WINDOW).length,
          )
          setNotificationError('')
        } else {
          setNotificationError('Unable to load notifications.')
        }
      } catch {
        if (cancelled) return

        setNotificationError('Unable to load notifications.')
      } finally {
        reading = false
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    void loadSummary()
    const intervalId = window.setInterval(() => {
      void loadSummary()
    }, 30_000)
    window.addEventListener('online', loadSummary)
    document.addEventListener('visibilitychange', loadSummary)

    return () => {
      cancelled = true
      window.clearInterval(intervalId)
      window.removeEventListener('online', loadSummary)
      document.removeEventListener('visibilitychange', loadSummary)
    }
  }, [refreshKey, resolvedUserId, resolvedUserRole])

  const topItems = useMemo(() => items.filter((item) => item.category !== 'notification' && item.category !== 'compliance').slice(0, 4), [items])
  const currentNotifications = useMemo(() => notifications
    .filter(({ createdAt }) => !Number.isFinite(Date.parse(createdAt)) || Date.now() - Date.parse(createdAt) <= RECENT_WINDOW)
    .sort((first, second) => (Date.parse(second.createdAt) || 0) - (Date.parse(first.createdAt) || 0)), [notifications])

  const setNotificationReadState = async (notificationId: string, read: boolean) => {
    setNotificationBusy(true)
    setNotificationActionError(null)
    try {
      await fetchJsonOrThrow(
        `${API_BASE_URL}/api/notifications/${encodeURIComponent(notificationId)}/${read ? 'read' : 'unread'}`,
        { method: 'PUT', headers: getAuthHeaders() },
        `Unable to mark notification as ${read ? 'read' : 'unread'}.`,
      )
      invalidateNotificationFeed(resolvedUserId)
      setNotifications((current) => current.map((notification) => notification.id === notificationId ? { ...notification, read } : notification))
      setCurrentUnreadCount((current) => Math.max(0, current + (read ? -1 : 1)))
      setRefreshKey((value) => value + 1)
    } catch (error) {
      setNotificationActionError({ id: notificationId, message: error instanceof Error ? error.message : 'Unable to update notification.' })
    } finally {
      setNotificationBusy(false)
    }
  }

  return (
    <div className="relative z-(--z-floating)">
      <ControlTooltip text="Quick inbox">
        <button
          type="button"
          onClick={onToggle}
          className="soc-header-control relative transition-colors motion-reduce:transition-none"
          aria-label={currentUnreadCount > 0 ? `Open quick inbox (${currentUnreadCount} current unread notifications)` : 'Open quick inbox'}
          aria-expanded={isOpen}
          aria-controls="quick-inbox-panel"
        >
          <Bell className="h-5 w-5" aria-hidden="true" />
          {currentUnreadCount > 0 ? (
            <span className="absolute right-0 top-0 inline-flex translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-danger px-1.5 py-0.5 text-xs font-bold leading-none text-white">
              {currentUnreadCount > 99 ? '99+' : currentUnreadCount}
            </span>
          ) : null}
        </button>
      </ControlTooltip>

      {isOpen ? (
        <div id="quick-inbox-panel" className="soc-dropdown-surface absolute right-0 z-(--z-floating) mt-2 flex max-h-[min(36rem,calc(100dvh-6rem))] w-[min(26rem,calc(100vw-1rem))] flex-col rounded" role="dialog" aria-label="Quick inbox">
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-text-tertiary">Notifications</p>
              <h3 className="text-base font-semibold text-text-primary">{currentUnreadCount} current unread</h3>
            </div>
            <button type="button" onClick={onClose} className="soc-btn-neutral">
              Close
            </button>
          </div>

          {notice ? (
            <div className="border-b border-warning-border bg-warning-bg px-4 py-3 text-sm text-warning-text" role="status" aria-live="polite">
              {notice}
            </div>
          ) : null}

          {panelError ? (
            <div className="border-b border-danger-border bg-danger-bg px-4 py-3 text-sm text-danger-text" role="alert">
              {panelError}
            </div>
          ) : null}

          {notificationError ? <div className="border-b border-danger-border bg-danger-bg px-4 py-3 text-xs text-danger-text" role="alert">{notificationError}</div> : null}
          {(panelError || notificationError) && <button type="button" className="soc-btn-utility mx-2 self-start" onClick={() => setRefreshKey((value) => value + 1)}>Retry inbox data</button>}

          <div className="soc-scroll-area flex-1 overflow-y-auto">
            {loading ? (
              <div className="space-y-3 p-4" role="status" aria-label="Loading quick inbox">
                <div className="h-20 animate-pulse rounded bg-surface-elevated" />
                <div className="h-20 animate-pulse rounded bg-surface-elevated" />
              </div>
            ) : topItems.length > 0 ? (
              <section aria-label="Needs attention">
                <p className="border-b border-border px-4 py-3 text-xs font-semibold uppercase tracking-[0.16em] text-text-tertiary">Needs attention</p>
              <ul className="divide-y divide-border-subtle" role="list">
                {topItems.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={onViewAll}
                      className="w-full px-4 py-4 text-left transition-colors hover:bg-surface-elevated focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(--color-focus-ring)"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-text-primary">{item.title}</p>
                          <p className="mt-1 text-sm text-text-secondary">{item.description}</p>
                        </div>
                        <span className={PRIORITY_BADGE_CLASS[item.priority]}>
                          {item.priority}
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-text-tertiary">{formatInboxTimestamp(item.timestamp)}</p>
                    </button>
                  </li>
                ))}
              </ul>
              </section>
            ) : notifications.length === 0 && !panelError && !notificationError ? (
              <div className="p-8 text-center text-sm text-text-secondary">No unread notifications require review.</div>
            ) : null}

            {!loading && currentNotifications.length > 0 ? (
              <section className="border-t border-border" aria-label="Current notifications">
                <p className="border-b border-border px-4 py-3 text-sm font-semibold text-text-secondary">Recent notifications</p>
                <ul className="divide-y divide-border-subtle" role="list">
                  {currentNotifications.map((notification) => (
                    <li key={notification.id} className={`flex items-start gap-3 px-4 py-3 ${notification.read ? 'bg-surface' : 'bg-primary/5'}`}>
                      {notification.read ? <MailOpen className="mt-0.5 h-4 w-4 shrink-0 text-text-tertiary" aria-hidden="true" /> : <Bell className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
                      <div className="min-w-0 flex-1">
                        <p className={`text-sm text-text-primary ${notification.read ? '' : 'font-semibold'}`}>{notification.title}</p>
                        <p className="mt-1 text-sm text-text-secondary">{notification.message}</p>
                        <p className="mt-1 text-xs text-text-tertiary">{formatInboxTimestamp(notification.createdAt)}</p>
                        {notificationActionError?.id === notification.id && <p role="alert" className="mt-1 text-sm text-danger-text">{notificationActionError.message}</p>}
                      </div>
                      <button type="button" disabled={notificationBusy} onClick={() => void setNotificationReadState(notification.id, !notification.read)} className="soc-btn-utility shrink-0 px-2 text-xs disabled:opacity-50" title={notification.read ? 'Mark notification as unread' : 'Mark notification as read'}>
                        {notification.read ? 'Unread' : 'Read'}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {!loading && notifications.length > 0 && currentNotifications.length === 0 ? <p className="px-4 py-5 text-sm text-text-secondary">No current notifications. Historical messages remain available in the full inbox.</p> : null}
          </div>

          <div className="border-t border-border px-4 py-4">
            <button type="button" onClick={onViewAll} className="soc-btn-neutral w-full">
              View Full Inbox
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default NotificationPanel
