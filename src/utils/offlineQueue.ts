/**
 * Offline action queue — stores failed API calls in IndexedDB and
 * replays them via Background Sync when connectivity is restored.
 *
 * Usage:
 *   import { enqueueOfflineAction } from './offlineQueue'
 *
 *   await enqueueOfflineAction({ url: '/api/attendance/check-in', method: 'POST', body: payload })
 */

import { getAuthTokenSubject } from './jwtPayload'

export interface OfflineAction {
  url: string
  method: string
  /** Optional headers merged with Content-Type: application/json */
  headers?: Record<string, string>
  body?: unknown
  /** Optional operation type for UI diagnostics */
  actionType?: 'check_in' | 'check_out' | 'incident' | 'sos' | 'tracking_consent' | 'other'
  /** ISO timestamp when the action was queued */
  queuedAt: string
  attempts: number
  maxAttempts: number
  nextRetryAt: string
  lastAttemptAt?: string
  lastError?: string
}

export interface OfflineActionInput {
  url: string
  method: string
  headers?: Record<string, string>
  body?: unknown
  actionType?: OfflineAction['actionType']
  attempts?: number
  maxAttempts?: number
  nextRetryAt?: string
  lastAttemptAt?: string
  lastError?: string
}

const DB_NAME = 'sentinel-offline'
const STORE_NAME = 'action-queue'
const SYNC_TAG = 'sentinel-action-queue'
const DEFAULT_MAX_ATTEMPTS = 5
const BASE_RETRY_DELAY_MS = 15_000
const MAX_RETRY_DELAY_MS = 5 * 60_000

type SyncRegistration = ServiceWorkerRegistration & { sync?: { register: (tag: string) => Promise<void> } }

export async function requestOfflineReplay(): Promise<void> {
  if (!('serviceWorker' in navigator)) return

  try {
    const registration: SyncRegistration | undefined = await navigator.serviceWorker.getRegistration()
    if (!registration?.active) return
    if (registration.sync) {
      try {
        await registration.sync.register(SYNC_TAG)
        return
      } catch {
        // Some WebViews expose the API but cannot schedule a background sync.
      }
    }
    if (navigator.onLine) registration.active.postMessage({ type: SYNC_TAG })
  } catch {
    // Keep the durable queue for the next startup or reconnection.
  }
}

export interface OfflineQueueHealth {
  pendingCount: number
  failedCount: number
}

function getActionSubject(action: Pick<OfflineAction, 'headers'>): string | null {
  const bearer = action.headers?.Authorization?.match(/^Bearer (.+)$/i)
  return bearer ? getAuthTokenSubject(bearer[1]) : null
}

type OfflineActionIdentity = Pick<OfflineActionInput, 'url' | 'method' | 'body'>

function stableJsonStringify(value: unknown): string | undefined | null {
  try {
    return JSON.stringify(value, (_key, nestedValue: unknown) => {
      if (nestedValue === null || typeof nestedValue !== 'object' || Array.isArray(nestedValue)) {
        return nestedValue
      }

      const record = nestedValue as Record<string, unknown>
      return Object.keys(record)
        .sort()
        .reduce<Record<string, unknown>>((sorted, key) => {
          sorted[key] = record[key]
          return sorted
        }, {})
    })
  } catch {
    return null
  }
}

export function areOfflineActionsEquivalent(
  left: OfflineActionIdentity,
  right: OfflineActionIdentity,
): boolean {
  if (left.url !== right.url || left.method.toUpperCase() !== right.method.toUpperCase()) {
    return false
  }

  if (Object.is(left.body, right.body)) {
    return true
  }

  const leftBody = stableJsonStringify(left.body)
  const rightBody = stableJsonStringify(right.body)
  return leftBody !== null && rightBody !== null && leftBody === rightBody
}

function computeBackoffMs(attempts: number): number {
  const exponential = BASE_RETRY_DELAY_MS * 2 ** Math.max(0, attempts - 1)
  return Math.min(exponential, MAX_RETRY_DELAY_MS)
}

function openQueue(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = (e) => {
      ;(e.target as IDBOpenDBRequest).result.createObjectStore(STORE_NAME, {
        keyPath: 'id',
        autoIncrement: true,
      })
    }
    req.onsuccess = (e) => resolve((e.target as IDBOpenDBRequest).result)
    req.onerror = (e) => reject((e.target as IDBOpenDBRequest).error)
  })
}

/**
 * Confirms the IndexedDB write independently of delivery scheduling.
 */
export async function enqueueOfflineAction(action: OfflineActionInput): Promise<void> {
  const db = await openQueue()

  const isDuplicate = await new Promise<boolean>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const store = tx.objectStore(STORE_NAME)
    const cursorReq = store.openCursor(null, 'prev')
    cursorReq.onsuccess = (e) => {
      const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result
      if (!cursor) {
        resolve(false)
        return
      }

      const queuedAction = cursor.value as OfflineAction
      if (getActionSubject(queuedAction) === getActionSubject(action) && areOfflineActionsEquivalent(queuedAction, action)) {
        resolve(true)
        return
      }

      cursor.continue()
    }
    cursorReq.onerror = (e) => reject((e.target as IDBRequest).error)
  })

  if (isDuplicate) {
    void requestOfflineReplay()
    return
  }

  const now = new Date().toISOString()
  const actionType = action.actionType || inferActionType(action.url)
  const record: OfflineAction = {
    ...action,
    actionType,
    queuedAt: now,
    attempts: typeof action.attempts === 'number' && Number.isFinite(action.attempts) ? action.attempts : 0,
    maxAttempts:
      typeof action.maxAttempts === 'number' && Number.isFinite(action.maxAttempts)
        ? action.maxAttempts
        : DEFAULT_MAX_ATTEMPTS,
    nextRetryAt: action.nextRetryAt || now,
    lastAttemptAt: action.lastAttemptAt,
    lastError: action.lastError,
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).add(record)
    tx.oncomplete = () => resolve()
    tx.onerror = (e) => reject((e.target as IDBRequest).error)
  })

  void requestOfflineReplay()
}

/**
 * Returns all queued actions without removing them.
 * Useful for showing a pending-actions badge in the UI.
 */
export async function getPendingCount(): Promise<number> {
  const db = await openQueue()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const req = tx.objectStore(STORE_NAME).count()
    req.onsuccess = (e) => resolve((e.target as IDBRequest<number>).result)
    req.onerror = (e) => reject((e.target as IDBRequest).error)
  })
}

export async function getQueueHealth(accessToken: string): Promise<OfflineQueueHealth> {
  const subject = getAuthTokenSubject(accessToken)
  if (!subject) return { pendingCount: 0, failedCount: 0 }
  const db = await openQueue()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const store = tx.objectStore(STORE_NAME)
    const req = store.openCursor()
    let pendingCount = 0
    let failedCount = 0
    req.onsuccess = (event) => {
      const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result
      if (!cursor) {
        resolve({ pendingCount, failedCount })
        return
      }
      const value = cursor.value as OfflineAction
      if (getActionSubject(value) !== subject) {
        cursor.continue()
        return
      }
      pendingCount += 1
      if ((value.attempts || 0) >= (value.maxAttempts || DEFAULT_MAX_ATTEMPTS)) {
        failedCount += 1
      }
      cursor.continue()
    }
    req.onerror = (event) => reject((event.target as IDBRequest).error)
  })
}

export async function retryFailedActions(accessToken: string): Promise<number> {
  const subject = getAuthTokenSubject(accessToken)
  if (!subject) return 0
  const db = await openQueue()
  const recovered = await new Promise<number>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const req = store.openCursor()
    let updated = 0
    tx.oncomplete = () => resolve(updated)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)

    req.onsuccess = (event) => {
      const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result
      if (!cursor) return

      const value = cursor.value as OfflineAction
      if (getActionSubject(value) === subject && (value.attempts || 0) >= (value.maxAttempts || DEFAULT_MAX_ATTEMPTS)) {
        const resetValue: OfflineAction = {
          ...value,
          headers: { ...value.headers, Authorization: `Bearer ${accessToken}` },
          attempts: 0,
          nextRetryAt: new Date().toISOString(),
          lastError: undefined,
        }
        cursor.update(resetValue)
        updated += 1
      }
      cursor.continue()
    }

    req.onerror = (event) => reject((event.target as IDBRequest).error)
  })

  if (recovered > 0) void requestOfflineReplay()

  return recovered
}

function inferActionType(url: string): OfflineAction['actionType'] {
  const normalized = url.toLowerCase()
  if (normalized.includes('/attendance/check-in')) return 'check_in'
  if (normalized.includes('/attendance/check-out')) return 'check_out'
  if (normalized.includes('/incidents')) return 'incident'
  if (normalized.includes('/tracking-consent') || normalized.includes('/location-consent')) {
    return 'tracking_consent'
  }
  return 'other'
}

export function annotateRetryMetadata(action: OfflineAction): OfflineAction {
  const attempts = action.attempts + 1
  const delayMs = computeBackoffMs(attempts)
  return {
    ...action,
    attempts,
    lastAttemptAt: new Date().toISOString(),
    nextRetryAt: new Date(Date.now() + delayMs).toISOString(),
  }
}
