import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchNotificationPage, type InboxNotification } from './notificationFeed'

type RequestScope = {
  owner: string
  abort: AbortController
  busy: boolean
}

type NotificationHistoryState = {
  owner: string
  notifications: InboxNotification[]
  nextCursor: string | null
  initialLoading: boolean
  loadingMore: boolean
  error: string
  hadMore: boolean
}

function initialState(owner: string): NotificationHistoryState {
  return {
    owner,
    notifications: [],
    nextCursor: null,
    initialLoading: Boolean(owner),
    loadingMore: false,
    error: '',
    hadMore: false,
  }
}

export function useNotificationHistory(userId: string) {
  const scope = useRef<RequestScope | null>(null)
  const [state, setState] = useState(() => initialState(userId))
  const current = state.owner === userId ? state : initialState(userId)

  const loadPage = useCallback(async (request: RequestScope, cursor: string | null) => {
    if (request.busy || request.abort.signal.aborted) return
    request.busy = true
    setState((previous) => ({
      ...(cursor ? previous : initialState(request.owner)),
      error: '',
      loadingMore: Boolean(cursor),
    }))

    try {
      const page = await fetchNotificationPage(request.owner, cursor, request.abort.signal)
      if (request.abort.signal.aborted) return
      setState((previous) => {
        const notifications = cursor ? [...previous.notifications] : []
        const known = new Set(notifications.map(({ id }) => id))
        for (const row of page.notifications) {
          if (known.has(row.id)) continue
          known.add(row.id)
          notifications.push(row)
        }
        return {
          ...previous,
          notifications,
          nextCursor: page.nextCursor,
          initialLoading: false,
          loadingMore: false,
          hadMore: previous.hadMore || Boolean(page.nextCursor),
        }
      })
    } catch {
      if (request.abort.signal.aborted) return
      setState((previous) => ({
        ...previous,
        initialLoading: false,
        loadingMore: false,
        error: cursor ? 'Unable to load older notifications.' : 'Unable to load notifications.',
      }))
    } finally {
      request.busy = false
    }
  }, [])

  useEffect(() => {
    const request = { owner: userId, abort: new AbortController(), busy: false }
    scope.current = request
    if (userId) void loadPage(request, null)
    return () => request.abort.abort()
  }, [loadPage, userId])

  const loadMore = () => {
    const request = scope.current
    if (request && request.owner === userId && (current.nextCursor || current.error)) {
      void loadPage(request, current.nextCursor)
    }
  }
  return { ...current, loadMore }
}
