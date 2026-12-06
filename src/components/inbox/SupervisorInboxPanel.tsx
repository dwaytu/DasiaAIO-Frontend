import React, { useEffect, useState } from 'react';
import { API_BASE_URL } from '../../config';
import { InboxItem } from './ActionInbox';
import { getAuthHeaders } from '../../utils/api';
import { fetchArrayPayload } from './inboxPayloads';
import { fetchOperationalRequestInboxItems } from './operationalRequestInbox';
import { NotificationTriage } from './NotificationTriage';
import { NotificationHistoryControls } from './NotificationHistoryControls';
import { persistedInboxItems } from './notificationInboxItems';
import { useNotificationHistory } from './useNotificationHistory';

export interface SupervisorInboxPanelProps {
  userId: string;
  onAction?: (type: string, id: string) => void;
}

interface Incident {
  id: string;
  title?: string;
  type?: string;
  status?: string;
  location?: string;
  created_at?: string;
  reported_at?: string;
}

interface Shift {
  id: string;
  guard_id?: string | null;
  start_time?: string;
  end_time?: string;
  created_at?: string;
}

function toInboxItems(
  incidents: Incident[],
  shifts: Shift[],
  operationalRequests: InboxItem[],
  onAction?: (type: string, id: string) => void,
): InboxItem[] {
  const items: InboxItem[] = [];
  items.push(...operationalRequests);

  for (const inc of incidents) {
    if (inc.status === 'closed') continue;
    items.push({
      id: `incident-${inc.id}`,
      priority: 'high',
      category: 'incident',
      title: inc.title ?? inc.type ?? 'Incident',
      description: inc.location ?? 'No location specified',
      timestamp: inc.created_at ?? inc.reported_at ?? new Date().toISOString(),
      actionLabel: 'Open map',
      onAction: onAction ? () => onAction('operations-map', inc.id) : undefined,
    });
  }

  for (const shift of shifts) {
    if (shift.guard_id) continue;
    const range =
      shift.start_time && shift.end_time
        ? `${shift.start_time} – ${shift.end_time}`
        : 'Time unspecified';
    items.push({
      id: `shift-${shift.id}`,
      priority: 'high',
      category: 'shift',
      title: 'Unassigned Shift',
      description: range,
      timestamp: shift.created_at ?? new Date().toISOString(),
      actionLabel: 'View schedule',
      onAction: onAction ? () => onAction('shift', shift.id) : undefined,
    });
  }

  return items;
}

export const SupervisorInboxPanel = ({
  userId,
  onAction,
}: SupervisorInboxPanelProps): React.ReactElement => {
  const [inboxItems, setInboxItems] = useState<InboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const history = useNotificationHistory(userId);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    const headers = getAuthHeaders({ 'Content-Type': 'application/json' });

    const fetchAll = async () => {
      setLoading(true);

      const [incidentsResult, shiftsResult, requestsResult] =
        await Promise.allSettled([
          fetchArrayPayload<Incident>(
            `${API_BASE_URL}/api/incidents`,
            headers,
            ['incidents'],
            controller.signal,
          ),
          fetchArrayPayload<Shift>(
            `${API_BASE_URL}/api/guard-replacement/shifts`,
            headers,
            ['shifts'],
            controller.signal,
          ),
          fetchOperationalRequestInboxItems(false, controller.signal, onAction),
        ]);

      if (cancelled) return;

      const incidentsRaw: Incident[] =
        incidentsResult.status === 'fulfilled'
          ? incidentsResult.value.slice(0, 10)
          : [];

      const shifts: Shift[] =
        shiftsResult.status === 'fulfilled'
          ? shiftsResult.value
          : [];

      const operationalRequests =
        requestsResult.status === 'fulfilled' ? requestsResult.value : [];

      setInboxItems(toInboxItems(incidentsRaw, shifts, operationalRequests, onAction));
      setLoading(false);
    };

    fetchAll();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [userId, onAction]);

  return (
    <div role="region" aria-label="Field Control Inbox">
      <NotificationTriage
        key={userId}
        items={[...inboxItems, ...persistedInboxItems(history.notifications, 'supervisor', onAction)]}
        isLoading={loading || history.initialLoading}
        emptyMessage="No notifications require attention."
        historyControls={<NotificationHistoryControls {...history} />}
      />
    </div>
  );
};
