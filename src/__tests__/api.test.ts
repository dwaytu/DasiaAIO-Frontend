jest.mock('../config', () => ({
  API_BASE_URL: 'https://backend-production-0c47.up.railway.app',
}))

import { waitFor } from '@testing-library/react'
import {
  clearAuthSession,
  fetchJsonOrThrow,
  fetchWithTimeout,
  getApiErrorMessage,
  getAuthToken,
  getRefreshToken,
  hydrateAuthSession,
  parseResponseBody,
  refreshAuthSessionIfNeeded,
  storeAuthSession,
} from '../utils/api'

function mockResponse(body: string, ok = true): Response {
  return {
    ok,
    text: async () => body,
  } as Response
}

function abortAwareFetch(): typeof fetch {
  return jest.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal
      const rejectForAbort = () => {
        reject(signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError'))
      }

      if (signal?.aborted) {
        rejectForAbort()
      } else {
        signal?.addEventListener('abort', rejectForAbort, { once: true })
      }
    })
  }) as unknown as typeof fetch
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

describe('api utils', () => {
  const originalFetch = globalThis.fetch
  const originalCapacitor = Object.getOwnPropertyDescriptor(window, 'Capacitor')
  const originalTauri = Object.getOwnPropertyDescriptor(window, '__TAURI__')
  const originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')

  function mockNativeStorage(storage: { set: jest.Mock; remove: jest.Mock; get?: jest.Mock }) {
    Object.defineProperty(window, 'Capacitor', {
      configurable: true,
      value: {
        isNativePlatform: () => true,
        Plugins: { SecureStoragePlugin: storage },
      },
    })
  }

  afterEach(() => {
    if (originalCapacitor) {
      Object.defineProperty(window, 'Capacitor', originalCapacitor)
    } else {
      Reflect.deleteProperty(window, 'Capacitor')
    }
    if (originalLocks) {
      Object.defineProperty(navigator, 'locks', originalLocks)
    } else {
      Reflect.deleteProperty(navigator, 'locks')
    }
    if (originalTauri) {
      Object.defineProperty(window, '__TAURI__', originalTauri)
    } else {
      Reflect.deleteProperty(window, '__TAURI__')
    }
    clearAuthSession()
    globalThis.fetch = originalFetch
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('parseResponseBody parses JSON responses', async () => {
    const response = mockResponse(JSON.stringify({ ok: true }))

    await expect(parseResponseBody(response)).resolves.toEqual({ ok: true })
  })

  it('parseResponseBody provides fallback for non-JSON responses', async () => {
    const response = mockResponse('service unavailable')
    await expect(parseResponseBody(response)).resolves.toMatchObject({
      message: 'service unavailable',
      error: 'service unavailable',
    })
  })

  it('getApiErrorMessage returns fallback when response has no message', async () => {
    const response = mockResponse('{}', false)

    await expect(getApiErrorMessage(response, 'default error')).resolves.toBe('default error')
  })

  it('fetchJsonOrThrow returns parsed body for successful requests', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(
      mockResponse(JSON.stringify({ id: '123' }), true),
    ) as unknown as typeof fetch

    await expect(fetchJsonOrThrow<{ id: string }>('https://example.com', undefined, 'fallback')).resolves.toEqual({ id: '123' })
  })

  it('fetchJsonOrThrow throws API error details on non-OK responses', async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(
      mockResponse(JSON.stringify({ error: 'bad request' }), false),
    ) as unknown as typeof fetch

    await expect(fetchJsonOrThrow('https://example.com', undefined, 'fallback')).rejects.toThrow('bad request')
  })

  it('discards an old refresh response after replacing the session and coalesces refresh for the replacement', async () => {
    const originalRefresh = deferred<Response>()
    const replacementRefresh = deferred<Response>()
    globalThis.fetch = jest.fn()
      .mockReturnValueOnce(originalRefresh.promise)
      .mockReturnValueOnce(replacementRefresh.promise)

    storeAuthSession('original-access', 'original-refresh')
    const stale = refreshAuthSessionIfNeeded(true)
    storeAuthSession('new-access', 'new-refresh')
    const active = refreshAuthSessionIfNeeded(true)

    originalRefresh.resolve(mockResponse(JSON.stringify({ token: 'old-rotation', refreshToken: 'old-rotated-refresh' })))
    await expect(stale).resolves.toBe(false)
    expect(getAuthToken()).toBe('new-access')
    expect(getRefreshToken()).toBe('new-refresh')

    const coalesced = refreshAuthSessionIfNeeded(true)
    replacementRefresh.resolve(mockResponse(JSON.stringify({ token: 'new-rotation', refreshToken: 'new-rotated-refresh' })))
    await expect(Promise.all([active, coalesced])).resolves.toEqual([true, true])
    expect(globalThis.fetch).toHaveBeenCalledTimes(2)
    expect(getAuthToken()).toBe('new-rotation')
    expect(getRefreshToken()).toBe('new-rotated-refresh')
  })

  it('does not restore credentials after logout while refresh is pending', async () => {
    const refresh = deferred<Response>()
    globalThis.fetch = jest.fn().mockReturnValueOnce(refresh.promise)
    storeAuthSession('original-access', 'original-refresh')
    const pending = refreshAuthSessionIfNeeded(true)

    clearAuthSession()
    refresh.resolve(mockResponse(JSON.stringify({ token: 'old-rotation', refreshToken: 'old-rotated-refresh' })))

    await expect(pending).resolves.toBe(false)
    expect(getAuthToken()).toBe('')
    expect(getRefreshToken()).toBe('')
  })

  it('retains the refresh token for an access-only consent update during concurrent refresh', async () => {
    const refresh = deferred<Response>()
    globalThis.fetch = jest.fn().mockReturnValueOnce(refresh.promise)
    const access = (jti: string) => `e30.${btoa(JSON.stringify({ sub: 'fixture-user', session_family: 'fixture-family', jti }))}.fixture`
    const consentToken = access('consent')
    storeAuthSession(access('original'), 'original-refresh')
    const pending = refreshAuthSessionIfNeeded(true)

    storeAuthSession(consentToken)
    expect(getRefreshToken()).toBe('original-refresh')

    refresh.resolve(mockResponse(JSON.stringify({ token: 'previous-access', refreshToken: 'rotated-refresh' })))
    await expect(pending).resolves.toBe(true)
    expect(getAuthToken()).toBe(consentToken)
    expect(getRefreshToken()).toBe('rotated-refresh')
  })

  it('does not expire a replacement session when a previous API request was awaiting refresh', async () => {
    const refresh = deferred<Response>()
    const refreshStarted = deferred<void>()
    globalThis.fetch = jest.fn((input: RequestInfo | URL) => {
      if (String(input).endsWith('/api/refresh')) {
        refreshStarted.resolve(undefined)
        return refresh.promise
      }
      return Promise.resolve(new Response('{"error":"Session expired"}', { status: 401 }))
    })
    const dispatchEvent = jest.spyOn(window, 'dispatchEvent')
    storeAuthSession('original-access', 'original-refresh')

    const request = fetchJsonOrThrow(
      'https://backend-production-0c47.up.railway.app/api/users',
      { method: 'GET' },
      'fallback',
    )
    const rejection = expect(request).rejects.toThrow('Your session changed.')
    await refreshStarted.promise
    storeAuthSession('replacement-access', 'replacement-refresh')
    refresh.resolve(mockResponse(JSON.stringify({ token: 'old-rotation', refreshToken: 'old-rotated-refresh' })))
    await rejection

    expect(dispatchEvent.mock.calls.some(([event]) => event.type === 'auth:token-expired')).toBe(false)
    expect(getAuthToken()).toBe('replacement-access')
    expect(getRefreshToken()).toBe('replacement-refresh')
  })

  it('retries a protected request after its own legacy refresh with Web Locks available', async () => {
    const request = jest.fn(async (_name: string, run: () => Promise<string | null>) => run())
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } })
    storeAuthSession('legacy-access', 'legacy-refresh')
    const fetchMock = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/api/refresh')) {
        return Promise.resolve(mockResponse('{"token":"rotated-access","refreshToken":"rotated-refresh"}'))
      }
      const authorization = new Headers(init?.headers).get('Authorization')
      return Promise.resolve(authorization === 'Bearer rotated-access'
        ? new Response('{"id":"fixture"}')
        : new Response('{"error":"Session expired"}', { status: 401 }))
    })
    globalThis.fetch = fetchMock

    await expect(fetchJsonOrThrow('/api/fixture', undefined, 'fallback')).resolves.toEqual({ id: 'fixture' })
    expect(request).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(getRefreshToken()).toBe('rotated-refresh')
  })

  it.each(['Capacitor', 'Tauri'])('keeps %s refresh in its local flow even with Web Locks', async (runtime) => {
    const request = jest.fn()
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } })
    if (runtime === 'Capacitor') {
      mockNativeStorage({
        set: jest.fn().mockResolvedValue(undefined),
        remove: jest.fn().mockResolvedValue(undefined),
      })
    } else {
      Object.defineProperty(window, '__TAURI__', { configurable: true, value: {} })
    }
    storeAuthSession('native-access', 'native-refresh')
    globalThis.fetch = jest.fn().mockResolvedValue(mockResponse('{"token":"native-rotated","refreshToken":"next-native-refresh"}'))

    await expect(refreshAuthSessionIfNeeded(true)).resolves.toBe(true)
    expect(request).not.toHaveBeenCalled()
    expect(getRefreshToken()).toBe('next-native-refresh')
  })

  it('does not restore a native refresh token to web storage after a delayed write fails during logout', async () => {
    const pendingWrite = deferred<void>()
    const writeStarted = deferred<void>()
    const removed = deferred<void>()
    mockNativeStorage({
      set: jest.fn(() => {
        writeStarted.resolve(undefined)
        return pendingWrite.promise
      }),
      remove: jest.fn(() => {
        removed.resolve(undefined)
        return Promise.resolve()
      }),
    })

    storeAuthSession('original-access', 'original-refresh')
    await writeStarted.promise
    clearAuthSession()
    pendingWrite.reject(new Error('Secure write unavailable'))
    await removed.promise

    expect(getRefreshToken()).toBe('')
    expect(localStorage.getItem('refreshToken')).toBeNull()
  })

  it('preserves replacement credentials when a previous native cleanup and the replacement write fail', async () => {
    const pendingRemove = deferred<void>()
    const removeStarted = deferred<void>()
    const readSecure = jest.fn().mockResolvedValue({ value: 'older-secure-refresh' })
    const set = jest.fn().mockRejectedValue(new Error('Secure write unavailable'))
    mockNativeStorage({
      set,
      remove: jest.fn(() => {
        removeStarted.resolve(undefined)
        return pendingRemove.promise
      }),
      get: readSecure,
    })

    clearAuthSession()
    await removeStarted.promise
    storeAuthSession('replacement-access', 'replacement-refresh')
    expect(set).not.toHaveBeenCalled()
    pendingRemove.reject(new Error('Secure cleanup unavailable'))

    await waitFor(() => expect(localStorage.getItem('refreshToken')).toBe('replacement-refresh'))
    await hydrateAuthSession()
    expect(getAuthToken()).toBe('replacement-access')
    expect(getRefreshToken()).toBe('replacement-refresh')
    expect(readSecure).not.toHaveBeenCalled()
  })

  it('fetchWithTimeout preserves caller cancellation and clears its timeout', async () => {
    jest.useFakeTimers()
    globalThis.fetch = abortAwareFetch()
    const callerController = new AbortController()
    const removeListenerSpy = jest.spyOn(callerController.signal, 'removeEventListener')

    const request = fetchWithTimeout(
      'https://example.com',
      { signal: callerController.signal },
      1_000,
    )
    callerController.abort()

    await expect(request).rejects.toMatchObject({ name: 'AbortError' })
    expect(jest.getTimerCount()).toBe(0)
    expect(removeListenerSpy).toHaveBeenCalledWith('abort', expect.any(Function))
  })

  it('fetchWithTimeout distinguishes its deadline from caller cancellation', async () => {
    jest.useFakeTimers()
    globalThis.fetch = abortAwareFetch()
    const callerController = new AbortController()

    const request = fetchWithTimeout(
      'https://example.com',
      { signal: callerController.signal },
      100,
    )
    const rejection = expect(request).rejects.toMatchObject({
      name: 'TimeoutError',
      message: 'Request timed out after 100ms',
    })

    await jest.advanceTimersByTimeAsync(100)
    await rejection

    expect(callerController.signal.aborted).toBe(false)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('fetchJsonOrThrow forwards caller aborts without retrying', async () => {
    jest.useFakeTimers()
    const fetchMock = abortAwareFetch()
    globalThis.fetch = fetchMock
    const callerController = new AbortController()

    const request = fetchJsonOrThrow(
      'https://example.com',
      { signal: callerController.signal },
      'fallback',
      1_000,
    )
    callerController.abort()

    await expect(request).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('fetchJsonOrThrow still enforces a timeout when a caller signal exists', async () => {
    jest.useFakeTimers()
    globalThis.fetch = abortAwareFetch()
    const callerController = new AbortController()

    const request = fetchJsonOrThrow(
      'https://example.com',
      { method: 'POST', signal: callerController.signal },
      'fallback',
      100,
    )
    const rejection = expect(request).rejects.toMatchObject({
      name: 'TimeoutError',
      message: 'Request timed out after 100ms',
    })

    await jest.advanceTimersByTimeAsync(100)
    await rejection

    expect(callerController.signal.aborted).toBe(false)
    expect(jest.getTimerCount()).toBe(0)
  })
})
