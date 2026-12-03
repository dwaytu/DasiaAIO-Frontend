import { API_BASE_URL } from '../config'
import { detectRuntimePlatform } from './platform'
import { sanitizeErrorMessage } from './sanitize'

let authExpiryNotified = false
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504])
const TOKEN_STORAGE_KEY = 'token'
export const AUTH_ACCESS_TOKEN_CHANGED_EVENT = 'auth:access-token-changed'
const REFRESH_TOKEN_STORAGE_KEY = 'refreshToken'
const REFRESH_LOCK_NAME = 'sentinel-auth-refresh'
const PEER_REFRESH_TIMEOUT_MS = 1500
const PUBLIC_API_PATHS = new Set([
  '/api/login',
  '/api/verify',
  '/api/resend-code',
  '/api/forgot-password',
  '/api/verify-reset-code',
  '/api/reset-password',
  '/api/refresh',
  '/api/auth/login',
  '/api/auth/verify',
  '/api/auth/resend-code',
  '/api/auth/forgot-password',
  '/api/auth/verify-reset-code',
  '/api/auth/reset-password',
  '/api/auth/refresh',
  '/api/health',
  '/api/health/system',
])

let authSessionRevision = 0
let refreshInFlight: { revision: number; refreshToken: string; promise: Promise<string | null> } | null = null
let lastBrowserRefresh: { before: BrowserSession; after: BrowserSession } | null = null
let refreshTokenCache = readLocalStorage(REFRESH_TOKEN_STORAGE_KEY)
let refreshStorageRevision = 0
let nativeRefreshStorage = Promise.resolve()

type SecureStoragePlugin = {
  set: (options: { key: string; value: string }) => Promise<void>
  get: (options: { key: string }) => Promise<{ value?: string | null }>
  remove: (options: { key: string }) => Promise<void>
}

type CapacitorWindow = Window & {
  Capacitor?: {
    isNativePlatform?: () => boolean
    Plugins?: {
      SecureStoragePlugin?: SecureStoragePlugin
    }
  }
}

type JwtPayload = {
  exp?: number
  sub?: string
  session_family?: string
  jti?: string
  credential_epoch?: number
}

type BrowserSession = { accessToken: string; refreshToken: string }

function browserRefreshLocks(): LockManager | undefined {
  return detectRuntimePlatform() === 'web' && typeof navigator !== 'undefined' &&
    typeof navigator.locks?.request === 'function' ? navigator.locks : undefined
}

function readBrowserSession(): BrowserSession | null {
  if (detectRuntimePlatform() !== 'web') return null
  try {
    return {
      accessToken: localStorage.getItem(TOKEN_STORAGE_KEY) ?? '',
      refreshToken: localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY) ?? '',
    }
  } catch {
    return null
  }
}

function sameBrowserPair(previous: BrowserSession, current: BrowserSession): boolean {
  return previous.accessToken === current.accessToken && previous.refreshToken === current.refreshToken
}

function sameBrowserSession(previous: BrowserSession, current: BrowserSession | null): boolean {
  if (!current) return false
  if (sameBrowserPair(previous, current)) return true
  if (lastBrowserRefresh && sameBrowserPair(previous, lastBrowserRefresh.before) &&
    sameBrowserPair(current, lastBrowserRefresh.after)) return true
  const previousAccess = decodeJwtPayload(previous.accessToken)
  const currentAccess = decodeJwtPayload(current.accessToken)
  if (!previousAccess?.sub || previousAccess.sub !== currentAccess?.sub) return false
  if ((previousAccess.credential_epoch ?? 0) !== (currentAccess.credential_epoch ?? 0)) return false
  if (previous.refreshToken && previous.refreshToken === current.refreshToken) {
    return previousAccess.session_family === currentAccess.session_family
  }

  const previousRefresh = decodeJwtPayload(previous.refreshToken)
  const currentRefresh = decodeJwtPayload(current.refreshToken)
  const previousFamily = previousRefresh?.session_family ?? previousRefresh?.jti
  return Boolean(previousFamily && currentRefresh?.session_family === previousFamily &&
    previousRefresh?.sub === previousAccess.sub && currentRefresh.sub === currentAccess.sub &&
    currentAccess.session_family === previousFamily &&
    (previousRefresh.credential_epoch ?? 0) === (currentRefresh.credential_epoch ?? 0))
}

function waitForPeerRefresh(previous: BrowserSession, revision: number): Promise<string | null> {
  return new Promise((resolve) => {
    const finish = (token: string | null) => {
      clearTimeout(timeout)
      window.removeEventListener('storage', check)
      resolve(token)
    }
    const check = () => {
      const current = readBrowserSession()
      if (authSessionRevision !== revision || !current) {
        finish(null)
      } else if (current.refreshToken !== previous.refreshToken) {
        const canAdopt = sameBrowserSession(previous, current) && !isAuthTokenExpired(current.accessToken)
        finish(canAdopt ? current.accessToken : null)
      }
    }
    const timeout = setTimeout(() => finish(null), PEER_REFRESH_TIMEOUT_MS)
    window.addEventListener('storage', check)
    check()
  })
}

function readLocalStorage(key: string): string {
  try {
    return localStorage.getItem(key) || ''
  } catch {
    return ''
  }
}

function writeLocalStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Ignore persistence failures in restricted environments.
  }
}

function removeLocalStorage(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    // Ignore persistence failures in restricted environments.
  }
}

function isCapacitorRuntime(): boolean {
  if (typeof window === 'undefined') return false
  const runtimeWindow = window as CapacitorWindow
  return runtimeWindow.Capacitor?.isNativePlatform?.() === true
}

function getSecureStoragePlugin(): SecureStoragePlugin | null {
  if (!isCapacitorRuntime() || typeof window === 'undefined') return null
  const runtimeWindow = window as CapacitorWindow
  return runtimeWindow.Capacitor?.Plugins?.SecureStoragePlugin || null
}

function persistRefreshToken(refreshToken: string): void {
  const revision = ++refreshStorageRevision
  const secureStorage = getSecureStoragePlugin()
  if (refreshToken && !secureStorage) {
    writeLocalStorage(REFRESH_TOKEN_STORAGE_KEY, refreshToken)
    return
  }

  removeLocalStorage(REFRESH_TOKEN_STORAGE_KEY)
  if (!secureStorage) return

  nativeRefreshStorage = nativeRefreshStorage.then(async () => {
    if (refreshStorageRevision !== revision) return

    try {
      if (refreshToken) {
        await secureStorage.set({ key: REFRESH_TOKEN_STORAGE_KEY, value: refreshToken })
      } else {
        await secureStorage.remove({ key: REFRESH_TOKEN_STORAGE_KEY })
      }
    } catch {
      if (refreshToken && refreshStorageRevision === revision) {
        writeLocalStorage(REFRESH_TOKEN_STORAGE_KEY, refreshToken)
      }
    }
  })
}

async function loadSecureRefreshToken(): Promise<string> {
  const fallback = readLocalStorage(REFRESH_TOKEN_STORAGE_KEY)
  const secureStorage = getSecureStoragePlugin()
  if (!secureStorage || fallback) return fallback

  try {
    const result = await secureStorage.get({ key: REFRESH_TOKEN_STORAGE_KEY })
    return (result?.value || '').trim()
  } catch {
    return ''
  }
}

const IDEMPOTENCY_HEADER = 'Idempotency-Key'

class RequestTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Request timed out after ${timeoutMs}ms`)
    this.name = 'TimeoutError'
  }
}

class NetworkRequestError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NetworkError'
  }
}

export function isOfflineRequestError(error: unknown): boolean {
  const name = error instanceof Error ? error.name : ''
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase()
  return (
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    name === 'NetworkError' ||
    name === 'TimeoutError' ||
    message.includes('network') ||
    message.includes('offline') ||
    message.includes('failed to fetch') ||
    message.includes('timed out')
  )
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, ms))
  }

  if (signal.aborted) {
    return Promise.reject(abortReason(signal))
  }

  return new Promise((resolve, reject) => {
    const handleAbort = () => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', handleAbort)
      reject(abortReason(signal))
    }
    const timeout = setTimeout(() => {
      signal.removeEventListener('abort', handleAbort)
      resolve()
    }, ms)

    signal.addEventListener('abort', handleAbort, { once: true })
  })
}

function notifyAuthExpired(message: string): void {
  if (authExpiryNotified) return
  authExpiryNotified = true

  try {
    window.dispatchEvent(new CustomEvent('auth:token-expired', { detail: { message } }))
  } catch {
    // Ignore environments without window support.
  }
}

function ensureCurrentAuthSession(revision: number, browserSession: BrowserSession | null): void {
  if (authSessionRevision !== revision || (browserSession && !sameBrowserSession(browserSession, readBrowserSession()))) {
    throw new Error('Your session changed. Please try again.')
  }
}

function isAuthExpired(response: Response, message: string): boolean {
  const normalized = message.toLowerCase()
  const tokenExpiredMessage =
    normalized.includes('invalidtoken') ||
    normalized.includes('invalid or expired token') ||
    normalized.includes('expired token') ||
    normalized.includes('expiredsignature') ||
    normalized.includes('jwt')

  if (response.status === 401) return true
  if (response.status === 403) return tokenExpiredMessage
  return tokenExpiredMessage
}

function hasAuthorizationHeader(headers: HeadersInit | undefined): boolean {
  if (!headers) return false

  if (headers instanceof Headers) {
    return headers.has('Authorization')
  }

  if (Array.isArray(headers)) {
    return headers.some(([key]) => key.toLowerCase() === 'authorization')
  }

  return Object.keys(headers).some((key) => key.toLowerCase() === 'authorization')
}

function withAuthorizationHeader(init: RequestInit | undefined, token: string): RequestInit {
  const nextInit: RequestInit = { ...(init || {}) }
  const headers = new Headers(init?.headers)
  headers.set('Authorization', `Bearer ${token}`)
  nextInit.headers = headers
  return nextInit
}

function requestUrlString(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.toString()
  return input.url
}

function isRefreshEndpoint(url: string): boolean {
  return url.includes('/api/refresh') || url.includes('/api/auth/refresh')
}

function decodeBase64UrlSegment(segment: string): string | null {
  if (!segment) return null

  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/')
    const padding = (4 - (normalized.length % 4)) % 4
    const base64 = normalized.padEnd(normalized.length + padding, '=')
    return atob(base64)
  } catch {
    return null
  }
}

function decodeJwtPayload(token: string): JwtPayload | null {
  const parts = token.split('.')
  if (parts.length < 2) return null

  const payload = decodeBase64UrlSegment(parts[1])
  if (!payload) return null

  try {
    return JSON.parse(payload) as JwtPayload
  } catch {
    return null
  }
}

function isProtectedApiEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url, typeof window !== 'undefined' ? window.location.origin : 'http://localhost')
    const path = parsed.pathname.toLowerCase()

    if (!path.startsWith('/api/')) {
      return false
    }

    return !PUBLIC_API_PATHS.has(path)
  } catch {
    const normalized = url.toLowerCase()
    return normalized.includes('/api/') && !Array.from(PUBLIC_API_PATHS).some((path) => normalized.includes(path))
  }
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  timeoutMs: number,
): Promise<Response> {
  const abortController = new AbortController()
  const callerSignal = init?.signal
  let abortSource: 'caller' | 'timeout' | null = null

  const abortFromCaller = () => {
    if (abortSource !== null) return
    abortSource = 'caller'
    abortController.abort(callerSignal ? abortReason(callerSignal) : undefined)
  }

  if (callerSignal?.aborted) {
    abortFromCaller()
  } else {
    callerSignal?.addEventListener('abort', abortFromCaller, { once: true })
  }

  const timeout = setTimeout(() => {
    if (abortSource !== null) return
    abortSource = 'timeout'
    abortController.abort()
  }, timeoutMs)

  try {
    return await fetch(input, {
      ...init,
      signal: abortController.signal,
    })
  } catch (error) {
    if (abortSource === 'timeout') {
      throw new RequestTimeoutError(timeoutMs)
    }
    throw error
  } finally {
    clearTimeout(timeout)
    callerSignal?.removeEventListener('abort', abortFromCaller)
  }
}

async function refreshAccessToken(): Promise<string | null> {
  const revision = authSessionRevision
  const browserSession = readBrowserSession()
  const refreshToken = (browserSession?.refreshToken ?? getRefreshToken()).trim()
  if (!refreshToken) return null

  if (refreshInFlight?.revision === revision && refreshInFlight.refreshToken === refreshToken) {
    return refreshInFlight.promise
  }

  const originalAccessToken = browserSession?.accessToken ?? getAuthToken()
  const refresh = async (hasLock: boolean): Promise<string | null> => {
    if (authSessionRevision !== revision) return null

    if (browserSession) {
      const current = readBrowserSession()
      if (!current || !sameBrowserSession(browserSession, current)) return null
      if (current.refreshToken !== browserSession.refreshToken) {
        return isAuthTokenExpired(current.accessToken) ? null : current.accessToken
      }
    }

    const refreshEndpoints = [`${API_BASE_URL}/api/refresh`, `${API_BASE_URL}/api/auth/refresh`]

    for (const endpoint of refreshEndpoints) {
      if (authSessionRevision !== revision) return null
      if (browserSession && readBrowserSession()?.refreshToken !== browserSession.refreshToken) return null

      try {
        const response = await fetchWithTimeout(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        }, 15_000)

        if (!response.ok) {
          // A concurrent browser refresh can rotate first and publish its result after this 401.
          if (response.status === 401 && browserSession && !hasLock) {
            return waitForPeerRefresh(browserSession, revision)
          }
          continue
        }

        const data = await parseResponseBody(response)
        if (authSessionRevision !== revision) return null
        if (browserSession) {
          const current = readBrowserSession()
          if (current?.refreshToken !== browserSession.refreshToken || !sameBrowserSession(browserSession, current)) return null
        }

        if (typeof data?.token === 'string' && data.token.trim() !== '') {
          const currentAccessToken = getAuthToken()
          // A consent response can update the access token while keeping this refresh session.
          const accessToken = currentAccessToken === originalAccessToken ? data.token : currentAccessToken
          const rotatedRefreshToken = typeof data.refreshToken === 'string' ? data.refreshToken.trim() : undefined
          if (browserSession) {
            lastBrowserRefresh = {
              before: browserSession,
              after: { accessToken, refreshToken: rotatedRefreshToken || browserSession.refreshToken },
            }
          }
          applyAuthTokens(accessToken, rotatedRefreshToken)

          authExpiryNotified = false
          return accessToken
        }
      } catch {
        continue
      }
    }

    return null
  }

  const locks = browserSession ? browserRefreshLocks() : undefined
  const promise = (async (): Promise<string | null> => {
    if (!locks) return refresh(false)

    let enteredLock = false
    try {
      return await locks.request(REFRESH_LOCK_NAME, () => {
        enteredLock = true
        return refresh(true)
      })
    } catch {
      return enteredLock ? null : refresh(false)
    }
  })()
  refreshInFlight = { revision, refreshToken, promise }

  try {
    return await promise
  } finally {
    if (refreshInFlight?.promise === promise) refreshInFlight = null
  }
}

export async function parseResponseBody(response: Response): Promise<any> {
  const raw = await response.text()
  if (!raw) return {}

  try {
    return JSON.parse(raw)
  } catch {
    const trimmed = raw.trim()
    return {
      message: trimmed || 'Received a non-JSON response from the server.',
      error: trimmed || 'non_json_response',
      raw,
    }
  }
}

export async function getApiErrorMessage(
  response: Response,
  fallback: string,
): Promise<string> {
  const body = await parseResponseBody(response)
  const raw = body.error || body.message || fallback
  return sanitizeErrorMessage(raw)
}

export async function fetchJsonOrThrow<T>(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  fallbackError: string,
  timeoutMs = 15000,
): Promise<T> {
  const revision = authSessionRevision
  const browserSession = readBrowserSession()
  let requestInit = init
  const inputUrl = requestUrlString(input)
  const protectedRequest = isProtectedApiEndpoint(inputUrl)
  const readResult = async (response: Response): Promise<T> => {
    const body = await parseResponseBody(response) as T
    if (browserSession && protectedRequest) ensureCurrentAuthSession(revision, browserSession)
    return body
  }

  if (protectedRequest && !hasAuthorizationHeader(requestInit?.headers)) {
    const token = getAuthToken().trim()
    if (!token) {
      notifyAuthExpired('Missing authentication token.')
      throw new Error('Session expired. Please log in again.')
    }

    requestInit = withAuthorizationHeader(requestInit, token)
  }

  const headers = new Headers(requestInit?.headers)
  requestInit = {
    ...(requestInit || {}),
    headers,
  }

  const method = (requestInit?.method || 'GET').toUpperCase()
  const idempotentMutation =
    (method === 'PUT' || method === 'DELETE') &&
    headers.has(IDEMPOTENCY_HEADER)
  const retryableByMethod =
    method === 'GET' ||
    method === 'HEAD' ||
    method === 'OPTIONS' ||
    idempotentMutation
  const maxAttempts = retryableByMethod ? 2 : 1

  let response: Response | null = null
  let lastNetworkError: Error | null = null

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      response = await fetchWithTimeout(input, requestInit, timeoutMs)
      lastNetworkError = null
    } catch (error) {
      if (requestInit?.signal?.aborted) {
        throw error
      }
      if (error instanceof RequestTimeoutError) {
        lastNetworkError = error
      } else {
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false
        lastNetworkError = new NetworkRequestError(
          offline ? 'You appear to be offline. Reconnect and try again.' : fallbackError,
        )
      }
    }

    if (response?.ok) {
      break
    }

    const shouldRetry =
      attempt < maxAttempts &&
      retryableByMethod &&
      (lastNetworkError !== null || (response !== null && RETRYABLE_STATUS.has(response.status)))

    if (shouldRetry) {
      const backoffMs = 400 * 2 ** (attempt - 1)
      await wait(backoffMs, requestInit?.signal || undefined)
      if (browserSession && protectedRequest) ensureCurrentAuthSession(revision, browserSession)
      continue
    }

    if (lastNetworkError) {
      throw lastNetworkError
    }
    break
  }

  if (!response) {
    throw new Error(lastNetworkError?.message || fallbackError)
  }

  if (!response.ok) {
    const message = await getApiErrorMessage(response, fallbackError)

    if (isAuthExpired(response, message)) {
      ensureCurrentAuthSession(revision, browserSession)
      const requestedToken = headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
      if (browserSession && requestedToken && requestedToken !== browserSession.accessToken) {
        throw new Error('Your session changed. Please try again.')
      }

      const isCandidateForRefresh =
        !isRefreshEndpoint(inputUrl) &&
        hasAuthorizationHeader(requestInit?.headers) &&
        getRefreshToken().trim().length > 0

      if (isCandidateForRefresh) {
        const activeToken = getAuthToken()
        const refreshedToken = browserSession && activeToken !== browserSession.accessToken && !isAuthTokenExpired(activeToken)
          ? activeToken
          : await refreshAccessToken()
        ensureCurrentAuthSession(revision, browserSession)

        if (refreshedToken) {
          const retryResponse = await fetchWithTimeout(
            input,
            withAuthorizationHeader(requestInit, refreshedToken),
            timeoutMs,
          )
          ensureCurrentAuthSession(revision, browserSession)

          if (retryResponse.ok) {
            return readResult(retryResponse)
          }

          const retryMessage = await getApiErrorMessage(retryResponse, fallbackError)
          if (!isAuthExpired(retryResponse, retryMessage)) {
            throw new Error(retryMessage)
          }
        }
      }

      ensureCurrentAuthSession(revision, browserSession)
      notifyAuthExpired(message)
      throw new Error('Session expired. Please log in again.')
    }

    throw new Error(message)
  }

  return readResult(response)
}

export async function changeOwnPassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  fallbackError: string,
): Promise<void> {
  const revision = authSessionRevision
  const browserSession = readBrowserSession()
  const session = await fetchJsonOrThrow<{ token?: unknown; refreshToken?: unknown } | null>(
    `${API_BASE_URL}/api/users/${userId}/password/change`,
    {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ currentPassword, newPassword }),
    },
    fallbackError,
  )

  ensureCurrentAuthSession(revision, browserSession)

  const token = session?.token
  const refreshToken = session?.refreshToken
  if (typeof token === 'string' && token.trim() && typeof refreshToken === 'string' && refreshToken.trim()) {
    storeAuthSession(token, refreshToken)
  }
}

export function getAuthToken(): string {
  return readLocalStorage(TOKEN_STORAGE_KEY)
}

export function isAuthTokenExpired(token: string, clockSkewSeconds = 30): boolean {
  const trimmedToken = token.trim()
  if (!trimmedToken) return true

  const payload = decodeJwtPayload(trimmedToken)
  if (!payload || typeof payload.exp !== 'number') {
    return false
  }

  const expiresAtMs = payload.exp * 1000
  const skewMs = Math.max(0, clockSkewSeconds) * 1000
  return Date.now() >= expiresAtMs - skewMs
}

export function getRefreshToken(): string {
  const browserSession = readBrowserSession()
  if (browserSession) return browserSession.refreshToken

  if (refreshTokenCache) {
    return refreshTokenCache
  }

  const localFallback = readLocalStorage(REFRESH_TOKEN_STORAGE_KEY)
  if (localFallback) {
    refreshTokenCache = localFallback
  }

  return refreshTokenCache
}

export async function hydrateAuthSession(): Promise<void> {
  const revision = refreshStorageRevision
  const secureRefreshToken = await loadSecureRefreshToken()
  if (refreshStorageRevision === revision) {
    refreshTokenCache = secureRefreshToken
  }
}

export async function refreshAuthSessionIfNeeded(forceRefresh = false): Promise<boolean> {
  const token = getAuthToken().trim()
  if (!token) return false

  if (!forceRefresh && !isAuthTokenExpired(token)) {
    return true
  }

  const refreshedToken = await refreshAccessToken()
  return typeof refreshedToken === 'string' && refreshedToken.trim() !== ''
}

export function storeAuthSession(token: string, refreshToken?: string): void {
  if (refreshToken?.trim()) {
    authSessionRevision += 1
    lastBrowserRefresh = null
  }
  authExpiryNotified = false
  applyAuthTokens(token, refreshToken)
}

function applyAuthTokens(token: string, refreshToken?: string): void {
  const previousToken = readLocalStorage(TOKEN_STORAGE_KEY)
  writeLocalStorage(TOKEN_STORAGE_KEY, token)
  if (refreshToken && refreshToken.trim() !== '') {
    refreshTokenCache = refreshToken.trim()
    persistRefreshToken(refreshTokenCache)
  }
  if (typeof window !== 'undefined' && token !== previousToken) {
    window.dispatchEvent(new Event(AUTH_ACCESS_TOKEN_CHANGED_EVENT))
  }
}

export function clearAuthSession(): void {
  authSessionRevision += 1
  lastBrowserRefresh = null
  const previousToken = readLocalStorage(TOKEN_STORAGE_KEY)
  removeLocalStorage(TOKEN_STORAGE_KEY)
  refreshTokenCache = ''
  persistRefreshToken('')
  if (typeof window !== 'undefined' && previousToken) {
    window.dispatchEvent(new Event(AUTH_ACCESS_TOKEN_CHANGED_EVENT))
  }
}

export function getAuthHeaders(extraHeaders: Record<string, string> = {}): Record<string, string> {
  const token = getAuthToken()
  if (!token) {
    return { ...extraHeaders }
  }

  return {
    Authorization: `Bearer ${token}`,
    ...extraHeaders,
  }
}
