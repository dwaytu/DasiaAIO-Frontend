import type { InboxItem } from './ActionInbox'
import type { InboxNotification } from './notificationFeed'
import { getNotificationCategory, getNotificationPriority } from './roleInboxSummary'

export function persistedInboxItems(
  notifications: InboxNotification[],
  role: 'guard' | 'supervisor' | 'admin' | 'superadmin',
  onAction?: (type: string, id: string) => void,
): InboxItem[] {
  return notifications.map((notification) => {
    const isGuard = role === 'guard'
    const category = isGuard ? 'notification' : getNotificationCategory(notification)
    const showComplianceAction = category === 'compliance'
      && (role !== 'admin' || notification.type === 'guard_compliance' || notification.type === 'firearm_compliance')
    const complianceAction = notification.type === 'firearm_compliance' ? 'firearm-compliance' : 'guard-compliance'
    return {
      id: `${isGuard || role === 'admin' ? 'notif' : 'notification'}-${notification.id}`,
      notificationId: notification.id,
      priority: isGuard
        ? notification.type === 'shift' ? 'high' : 'normal'
        : getNotificationPriority(notification),
      category,
      title: notification.title ?? (role === 'admin' ? 'Admin Notification' : 'Notification'),
      description: notification.message ?? '',
      timestamp: notification.created_at,
      isRead: notification.is_read,
      actionLabel: showComplianceAction ? 'Open compliance' : undefined,
      onAction: showComplianceAction && onAction
        ? () => onAction(complianceAction, notification.id)
        : undefined,
    }
  })
}
