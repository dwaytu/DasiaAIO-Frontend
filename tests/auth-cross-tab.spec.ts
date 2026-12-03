import { expect, test, type BrowserContext, type Page } from '@playwright/test'

const fixturePath = '/__sentinel-auth-fixture'

function fixtureToken(sub: string, family: string, variant: string): string {
  const payload = Buffer.from(JSON.stringify({
    sub,
    session_family: family,
    credential_epoch: 0,
    exp: Math.floor(Date.now() / 1000) + 600,
    variant,
  })).toString('base64url')
  return `e30.${payload}.fixture`
}

function gate() {
  let open!: () => void
  const promise = new Promise<void>((resolve) => { open = resolve })
  return { promise, open }
}

async function openTabs(context: BrowserContext, baseURL: string, mockConfig = true, webLocks = true) {
  const fixtureURL = new URL(fixturePath, baseURL).href
  const moduleURL = new URL('/src/utils/api.ts', baseURL).href
  const origin = new URL(baseURL).origin
  if (mockConfig) {
    await context.route((url) => url.origin === origin && url.pathname === '/src/config.ts', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `export const API_BASE_URL = ${JSON.stringify(origin)}`,
    }))
  }
  await context.route(fixtureURL, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>Session fixture</title>',
  }))
  const first = await context.newPage()
  const second = await context.newPage()
  await Promise.all([first.goto(fixtureURL), second.goto(fixtureURL)])
  if (!webLocks) {
    await Promise.all([first, second].map((page) => page.evaluate(() => {
      Object.defineProperty(navigator, 'locks', { value: undefined })
    })))
  }
  expect(await first.evaluate(() => Boolean(navigator.locks))).toBe(webLocks)
  return { first, second, moduleURL }
}

const store = (page: Page, moduleURL: string, token: string, refreshToken: string) =>
  page.evaluate(async ({ moduleURL, token, refreshToken }) => {
    const api = await import(moduleURL)
    api.storeAuthSession(token, refreshToken)
  }, { moduleURL, token, refreshToken })

const renew = (page: Page, moduleURL: string) =>
  page.evaluate(async (url) => (await import(url)).refreshAuthSessionIfNeeded(true), moduleURL)

const currentTokens = (page: Page, moduleURL: string) =>
  page.evaluate(async (url) => {
    const api = await import(url)
    return { access: api.getAuthToken(), refresh: api.getRefreshToken() }
  }, moduleURL)

test.beforeEach(async ({ baseURL, request }) => {
  const host = baseURL ? new URL(baseURL).hostname : ''
  test.skip(host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]', 'This fixture uses the loopback Vite module server.')
  const module = await request.get(new URL('/src/utils/api.ts', baseURL).href)
  test.skip(!module.ok() || !module.headers()['content-type']?.includes('javascript'), 'The loopback server must expose Vite source modules.')
})

test('coalesces refresh across browser tabs and shares the rotated pair', async ({ context, baseURL }) => {
  const { first, second, moduleURL } = await openTabs(context, baseURL!)
  const previous = { access: fixtureToken('user-a', 'family-a', 'access-1'), refresh: fixtureToken('user-a', 'family-a', 'refresh-1') }
  const rotated = { access: fixtureToken('user-a', 'family-a', 'access-2'), refresh: fixtureToken('user-a', 'family-a', 'refresh-2') }
  const started = gate()
  const respond = gate()
  const submitted: string[] = []
  await context.route((url) => /^\/api\/(?:auth\/)?refresh$/.test(url.pathname), async (route) => {
    submitted.push(route.request().postDataJSON().refreshToken)
    started.open()
    await respond.promise
    await route.fulfill({ json: { token: rotated.access, refreshToken: rotated.refresh } })
  })

  await store(first, moduleURL, previous.access, previous.refresh)
  await expect(currentTokens(second, moduleURL)).resolves.toEqual(previous)
  const firstRenewal = renew(first, moduleURL)
  await started.promise
  const secondRenewal = renew(second, moduleURL)
  try {
    await expect.poll(() => second.evaluate(async () => (await navigator.locks.query()).pending?.length ?? 0)).toBe(1)
  } finally {
    respond.open()
  }

  await expect(Promise.all([firstRenewal, secondRenewal])).resolves.toEqual([true, true])
  expect(submitted).toEqual([previous.refresh])
  await expect(currentTokens(first, moduleURL)).resolves.toEqual(rotated)
  await expect(currentTokens(second, moduleURL)).resolves.toEqual(rotated)
})

test('adopts a peer rotation without Web Locks after concurrent refresh', async ({ context, baseURL }) => {
  const { first, second, moduleURL } = await openTabs(context, baseURL!, true, false)
  const previous = { access: fixtureToken('user-a', 'family-a', 'access-1'), refresh: fixtureToken('user-a', 'family-a', 'refresh-1') }
  const rotated = { access: fixtureToken('user-a', 'family-a', 'access-2'), refresh: fixtureToken('user-a', 'family-a', 'refresh-2') }
  const started = gate()
  const denied = gate()
  const respond = gate()
  const submitted: string[] = []
  await context.route((url) => /^\/api\/(?:auth\/)?refresh$/.test(url.pathname), async (route) => {
    submitted.push(route.request().postDataJSON().refreshToken)
    if (submitted.length === 1) {
      started.open()
      await respond.promise
      await route.fulfill({ json: { token: rotated.access, refreshToken: rotated.refresh } })
    } else {
      await route.fulfill({ status: 401, json: { error: 'Refresh token rotated' } })
      denied.open()
    }
  })

  await store(first, moduleURL, previous.access, previous.refresh)
  const firstRenewal = renew(first, moduleURL)
  await started.promise
  const secondRenewal = renew(second, moduleURL)
  try {
    await denied.promise
  } finally {
    respond.open()
  }

  await expect(Promise.all([firstRenewal, secondRenewal])).resolves.toEqual([true, true])
  expect(submitted).toEqual([previous.refresh, previous.refresh])
  await expect(currentTokens(first, moduleURL)).resolves.toEqual(rotated)
  await expect(currentTokens(second, moduleURL)).resolves.toEqual(rotated)
})

for (const webLocks of [true, false]) {
  test(`preserves a replacement session when another tab finishes an earlier refresh (Web Locks: ${webLocks})`, async ({ context, baseURL }) => {
    const { first, second, moduleURL } = await openTabs(context, baseURL!, true, webLocks)
    const previous = { access: fixtureToken('user-a', 'family-a', 'access-1'), refresh: fixtureToken('user-a', 'family-a', 'refresh-1') }
    const replacement = { access: fixtureToken('user-b', 'family-b', 'access-1'), refresh: fixtureToken('user-b', 'family-b', 'refresh-1') }
    const started = gate()
    const respond = gate()
    await context.route((url) => /^\/api\/(?:auth\/)?refresh$/.test(url.pathname), async (route) => {
      started.open()
      await respond.promise
      await route.fulfill({
        json: { token: fixtureToken('user-a', 'family-a', 'late-access'), refreshToken: fixtureToken('user-a', 'family-a', 'late-refresh') },
      })
    })

    await store(first, moduleURL, previous.access, previous.refresh)
    const firstRenewal = renew(first, moduleURL)
    await started.promise
    try {
      await store(second, moduleURL, replacement.access, replacement.refresh)
    } finally {
      respond.open()
    }
    await expect(firstRenewal).resolves.toBe(false)
    await expect(currentTokens(first, moduleURL)).resolves.toEqual(replacement)
    await expect(currentTokens(second, moduleURL)).resolves.toEqual(replacement)
  })

  test(`leaves a replacement account intact when an old request receives a 401 (Web Locks: ${webLocks})`, async ({ context, baseURL }) => {
    const { first, second, moduleURL } = await openTabs(context, baseURL!, true, webLocks)
    const previous = { access: fixtureToken('user-a', 'family-a', 'access-1'), refresh: fixtureToken('user-a', 'family-a', 'refresh-1') }
    const replacement = { access: fixtureToken('user-b', 'family-b', 'access-1'), refresh: fixtureToken('user-b', 'family-b', 'refresh-1') }
    const started = gate()
    const respond = gate()
    const requests: string[] = []
    await context.route((url) => url.pathname.startsWith('/api/'), async (route) => {
      requests.push(new URL(route.request().url()).pathname)
      started.open()
      await respond.promise
      await route.fulfill({ status: 401, json: { error: 'Session expired' } })
    })

    await store(first, moduleURL, previous.access, previous.refresh)
    const protectedRequest = first.evaluate(async (url) => {
      const api = await import(url)
      const onExpiry = () => { localStorage.setItem('expired-fixture', 'yes') }
      window.addEventListener('auth:token-expired', onExpiry, { once: true })
      try {
        await api.fetchJsonOrThrow('/api/auth-fixture', undefined, 'fixture request failed')
        return null
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      } finally {
        window.removeEventListener('auth:token-expired', onExpiry)
      }
    }, moduleURL)
    await started.promise
    try {
      await store(second, moduleURL, replacement.access, replacement.refresh)
    } finally {
      respond.open()
    }

    await expect(protectedRequest).resolves.toContain('Your session changed.')
    expect(await first.evaluate(() => localStorage.getItem('expired-fixture'))).toBeNull()
    expect(requests).toEqual(['/api/auth-fixture'])
    await expect(currentTokens(second, moduleURL)).resolves.toEqual(replacement)
  })
}

test('refreshes the active profile after a remote sign-in and ignores a stale logout', async ({ context, baseURL }) => {
  test.setTimeout(60_000)
  const { first, second, moduleURL } = await openTabs(context, baseURL!, false)
  await context.route('**/api/**', (route) => route.fulfill({ json: {} }))

  const profile = (id: string, fullName: string) => ({
    id, fullName, username: id, email: `${id}@example.test`, role: 'guard', legalConsentAccepted: true,
  })
  const previous = profile('user-a', 'Previous Guard')
  const replacement = profile('user-b', 'Replacement Guard')
  await store(first, moduleURL, fixtureToken(previous.id, 'family-a', 'access'), fixtureToken(previous.id, 'family-a', 'refresh'))
  await first.evaluate((user) => localStorage.setItem('user', JSON.stringify(user)), previous)
  await first.goto('/profile')
  await expect(first.getByPlaceholder('Enter your full name')).toHaveValue(previous.fullName, { timeout: 15_000 })

  const replacementAccess = fixtureToken(replacement.id, 'family-b', 'access')
  const replacementRefresh = fixtureToken(replacement.id, 'family-b', 'refresh')
  await store(second, moduleURL, replacementAccess, replacementRefresh)
  await second.evaluate((user) => {
    localStorage.setItem('user', JSON.stringify(user))
    const channel = new BroadcastChannel('sentinel-auth-sync')
    channel.postMessage({ type: 'logout', eventId: 'late-logout' })
    channel.postMessage({ type: 'login', eventId: 'replacement-login' })
    channel.close()
  }, replacement)

  await expect(first.getByPlaceholder('Enter your full name')).toHaveValue(replacement.fullName, { timeout: 15_000 })
  await expect(currentTokens(first, moduleURL)).resolves.toEqual({ access: replacementAccess, refresh: replacementRefresh })
})
