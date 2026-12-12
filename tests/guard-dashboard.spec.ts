import { test, expect, type Page, type Route } from '@playwright/test'

const guardUser = {
  id: 'guard-001',
  email: 'guard@test.com',
  username: 'guard@test.com',
  role: 'guard',
  fullName: 'Guard Test',
  legalConsentAccepted: true,
}

function buildIsoOffset(hoursFromNow: number): string {
  return new Date(Date.now() + hoursFromNow * 60 * 60 * 1000).toISOString()
}

async function mockGuardDashboardApi(route: Route): Promise<void> {
  const url = route.request().url()

  if (url.includes('/api/attendance/')) {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        attendance: [
          {
            id: 'att-1',
            shift_id: 'shift-1',
            check_in_time: buildIsoOffset(-1),
            check_out_time: null,
            status: 'checked_in',
          },
        ],
      }),
    })
    return
  }

  if (url.includes('/api/guard-replacement/guard/') && url.endsWith('/shifts')) {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        shifts: [
          {
            id: 'shift-1',
            client_site: 'Tower One Lobby',
            start_time: buildIsoOffset(-1),
            end_time: buildIsoOffset(7),
            status: 'active',
          },
        ],
      }),
    })
    return
  }

  if (url.includes('/api/guard-allocations/')) {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        allocations: [
          {
            id: 'alloc-1',
            firearmId: 'f1',
            firearmModel: 'Glock 17',
            firearmCaliber: '9mm',
            firearmSerialNumber: 'SN-1001',
            allocationDate: buildIsoOffset(-24),
            status: 'active',
          },
        ],
      }),
    })
    return
  }

  if (url.includes('/api/guard-firearm-permits/')) {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        permits: [
          {
            id: 'permit-1',
            permitType: 'Carry Permit',
            issuedDate: buildIsoOffset(-24 * 30),
            expiryDate: buildIsoOffset(24 * 14),
            status: 'active',
          },
        ],
      }),
    })
    return
  }

  if (url.includes('/api/support-tickets/')) {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        tickets: [
          {
            id: 'ticket-1',
            subject: 'Radio battery issue',
            message: 'Battery drains quickly during shift.',
            status: 'open',
            created_at: buildIsoOffset(-4),
          },
        ],
      }),
    })
    return
  }

  if (url.includes('/api/shifts/swap-requests')) {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ swapRequests: [] }),
    })
    return
  }

  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({}),
  })
}

async function dismissLocationConsentIfPresent(page: Page): Promise<void> {
  const consentDialog = page.getByRole('dialog', { name: 'Location Tracking Consent' })
  if (!(await consentDialog.isVisible().catch(() => false))) return

  const declineButton = consentDialog.getByRole('button', { name: 'Decline' })
  await declineButton.click()
  await expect(consentDialog).not.toBeVisible()
}

async function bootstrapGuard(page: Page, mockApi = mockGuardDashboardApi, theme = 'dark', token = 'test-token'): Promise<void> {
  await page.addInitScript(({ user, theme, token }) => {
    localStorage.setItem('token', token)
    localStorage.setItem('user', JSON.stringify(user))
    localStorage.setItem('sentinel-theme', theme)
  }, { user: guardUser, theme, token })

  await page.route('**/api/**', mockApi)
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await dismissLocationConsentIfPresent(page)
  await expect(page.locator('main, [role="main"]')).toBeVisible()
}

test('guard incident report confirms submission after closing the dialog', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  let submissions = 0
  await bootstrapGuard(page, async route => {
    if (new URL(route.request().url()).pathname === '/api/incidents' && route.request().method() === 'POST') {
      submissions += 1
      await route.fulfill({ status: 201, json: { incidentId: 'fixture-incident' } })
      return
    }
    await mockGuardDashboardApi(route)
  })

  const report = page.getByRole('button', { name: 'Report Incident' })
  await report.click()
  const dialog = page.getByRole('dialog', { name: 'Report Incident' })
  await dialog.getByLabel('What happened?').fill('Fixture report from the assigned post.')
  await dialog.getByRole('button', { name: 'Submit Report' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Incident report submitted.', { exact: true })).toBeVisible()
  await expect(report).toBeFocused()
  expect(submissions).toBe(1)
})

test('guard incident dialog keeps keyboard focus on the report and restores it on Escape', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await bootstrapGuard(page)

  const trigger = page.getByRole('button', { name: 'Report Incident' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Report Incident' })
  const description = dialog.getByLabel('What happened?')
  const cancel = dialog.getByRole('button', { name: 'Cancel' })
  await expect(description).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(description).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  await expect(page.getByRole('button', { name: /Emergency SOS/i })).toBeInViewport()
})

test('guard resends only their own failed offline actions using the current session', async ({ browser }) => {
  // Inspect re-queued entries before the production worker can consume them.
  const page = await browser.newPage({ serviceWorkers: 'block' })
  try {
    const makeToken = (sub: string, exp: number) => `fixture.${Buffer.from(JSON.stringify({ sub, exp })).toString('base64url')}.fixture`
    const now = Math.floor(Date.now() / 1000)
    const active = makeToken(guardUser.id, now + 3600)
    const expired = makeToken(guardUser.id, now - 3600)
    const other = makeToken('other-guard', now - 3600)
    await page.route('https://fonts.googleapis.com/**', route => route.abort())
    await bootstrapGuard(page, mockGuardDashboardApi, 'light', active)

    await page.evaluate(async (owners) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('sentinel-offline', 1)
        request.onupgradeneeded = () => request.result.createObjectStore('action-queue', { keyPath: 'id', autoIncrement: true })
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('action-queue', 'readwrite')
          const store = tx.objectStore('action-queue')
          for (const token of owners) {
            store.add({
              url: '/api/incidents',
              method: 'POST',
              headers: { Authorization: `Bearer ${token}` },
              attempts: 5,
              maxAttempts: 5,
              lastError: 'HTTP 401',
            })
          }
          tx.oncomplete = () => { db.close(); resolve() }
          tx.onerror = () => { db.close(); reject(tx.error) }
        }
      })
    }, [expired, other])

    await expect(page.getByText('1 saved action could not send.')).toBeVisible({ timeout: 8000 })
    await page.getByRole('button', { name: 'Resend failed actions' }).click()
    await expect(page.getByText('Resending 1 saved action.')).toBeVisible()

    const queued = await page.evaluate(() => new Promise<{ attempts: number; headers: Record<string, string> }[]>((resolve, reject) => {
      const request = indexedDB.open('sentinel-offline', 1)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const records = db.transaction('action-queue').objectStore('action-queue').getAll()
        records.onsuccess = () => { db.close(); resolve(records.result) }
        records.onerror = () => { db.close(); reject(records.error) }
      }
    }))
    expect(queued.map(({ attempts, headers }) => ({ attempts, bearer: headers.Authorization }))).toEqual([
      { attempts: 0, bearer: `Bearer ${active}` },
      { attempts: 5, bearer: `Bearer ${other}` },
    ])
  } finally {
    await page.close()
  }
})

for (const theme of ['light', 'dark']) {
  test.describe(`320px guard workflow in ${theme}`, () => {
    test('keeps an earlier open shift available for checkout and hides check-in on closed records', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 600 })
      const now = new Date(2026, 10, 20, 11)
      await page.clock.setFixedTime(now)
      const previousShift = {
        id: 'previous-shift',
        client_site: 'Previous post',
        start_time: new Date(2026, 10, 19, 16).toISOString(),
        end_time: new Date(2026, 10, 19, 23).toISOString(),
        status: 'scheduled',
      }
      const todayShift = {
        id: 'today-shift',
        client_site: 'Current post',
        start_time: new Date(2026, 10, 20, 8).toISOString(),
        end_time: new Date(2026, 10, 20, 14).toISOString(),
        status: 'scheduled',
      }
      let previousCheckedOut = false
      await bootstrapGuard(page, async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/guard-replacement/attendance/check-out-intent') {
          expect(route.request().postDataJSON()).toEqual({ attendanceId: 'previous-attendance' })
          await route.fulfill({ json: { checkoutIntent: 'checkout-fixture-intent' } })
        } else if (path === '/api/guard-replacement/attendance/check-out') {
          expect(route.request().postDataJSON()).toEqual({ attendanceId: 'previous-attendance', checkoutIntent: 'checkout-fixture-intent' })
          previousCheckedOut = true
          await route.fulfill({ json: { message: 'Check-out recorded successfully' } })
        } else if (path === '/api/attendance/guard-001') {
          await route.fulfill({ json: { attendance: [
            {
              id: 'today-attendance',
              shift_id: todayShift.id,
              check_in_time: todayShift.start_time,
              check_out_time: now.toISOString(),
              status: 'checked_out',
            },
            {
              id: 'previous-attendance',
              shift_id: previousShift.id,
              check_in_time: previousShift.start_time,
              check_out_time: previousCheckedOut ? now.toISOString() : null,
              status: previousCheckedOut ? 'checked_out' : 'checked_in',
            },
          ] } })
        } else if (path === '/api/guard-replacement/guard/guard-001/shifts') {
          await route.fulfill({ json: { shifts: [todayShift, previousShift] } })
        } else {
          await mockGuardDashboardApi(route)
        }
      }, theme)

      await expect(page.getByRole('region', { name: 'Current duty status' })).toContainText('Previous post')
      await page.getByRole('button', { name: /Check Out.*End Shift/i }).click()
      await expect(page.getByText('Checked out successfully.')).toBeVisible()
      await expect(page.getByRole('region', { name: 'Current duty status' })).toContainText('Completed', { ignoreCase: true })
      await expect(page.getByRole('button', { name: /Check In.*Start Shift/i })).toHaveCount(0)
    })

    test('uses the server attendance record after check-in', async ({ page, context }) => {
      await page.setViewportSize({ width: 320, height: 600 })
      await context.grantPermissions(['geolocation'])
      await context.setGeolocation({ latitude: 7.45, longitude: 125.81, accuracy: 15 })
      const now = new Date('2026-11-20T03:00:00Z')
      const start = new Date('2026-11-20T02:00:00Z').toISOString()
      const end = new Date('2026-11-20T10:00:00Z').toISOString()
      await page.clock.setFixedTime(now)
      await page.addInitScript(() => {
        navigator.geolocation.getCurrentPosition = (success) => success({
          timestamp: Date.now(),
          coords: {
            latitude: 7.45, longitude: 125.81, accuracy: 15,
            altitude: null, altitudeAccuracy: null, heading: null, speed: null,
          },
        } as GeolocationPosition)
      })
      let checkedIn = false
      await bootstrapGuard(page, async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/tracking/consent') {
          await route.fulfill({ json: { legalConsentAccepted: true, locationTrackingConsent: true } })
        } else if (path === '/api/tracking/heartbeat') {
          await route.fulfill({ json: { accepted: true, approximate: false } })
        } else if (path === '/api/guard-replacement/attendance/check-in') {
          expect(route.request().postDataJSON()).toEqual({ guardId: guardUser.id, shiftId: 'shift-1' })
          checkedIn = true
          await route.fulfill({ status: 201, json: { message: 'Check-in recorded successfully', attendanceId: 'att-1' } })
        } else if (path === '/api/attendance/guard-001') {
          await route.fulfill({ json: { attendance: checkedIn ? [{
            id: 'att-1', shift_id: 'shift-1', check_in_time: now.toISOString(), check_out_time: null, status: 'checked_in',
          }] : [] } })
        } else if (path === '/api/guard-replacement/guard/guard-001/shifts') {
          await route.fulfill({ json: { shifts: [{
            id: 'shift-1', client_site: 'Tower One Lobby', start_time: start, end_time: end, status: 'scheduled',
          }] } })
        } else {
          await mockGuardDashboardApi(route)
        }
      }, theme)

      await page.getByRole('button', { name: /Check In.*Start Shift/i }).click()
      await expect(page.getByText('Check-in recorded successfully')).toBeVisible()
      await expect(page.getByRole('region', { name: 'Current duty status' })).toContainText('On post', { ignoreCase: true })
      await expect(page.getByRole('region', { name: 'Current duty status' }).getByRole('button', { name: 'Request reliever' })).toBeVisible()
    })

    test('keeps the current post and pending post check actionable together on a short phone', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 320, height: 600 })
      const check = {
        id: 'post-check-fixture',
        guardId: guardUser.id,
        shiftId: 'shift-1',
        siteName: 'Tower One Lobby',
        sentAt: buildIsoOffset(-0.05),
        dueAt: buildIsoOffset(0.2),
        respondedAt: null,
      }
      await bootstrapGuard(page, async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/post-checks/mine') return route.fulfill({ json: { checks: [check] } })
        return mockGuardDashboardApi(route)
      }, theme)

      const duty = page.getByRole('region', { name: 'Current duty status' })
      const reply = page.getByRole('button', { name: 'Respond to post check' })
      const sos = page.getByRole('button', { name: /Emergency SOS/i })
      await expect(duty.getByText(check.siteName, { exact: true }).first()).toBeInViewport()
      await reply.click({ trial: true })
      await sos.click({ trial: true })
      await page.screenshot({ path: testInfo.outputPath('guard-post-check-short.png') })

      await page.setViewportSize({ width: 640, height: 320 })
      await expect(duty.getByText(check.siteName, { exact: true }).first()).toBeInViewport({ ratio: 1 })
      await sos.click({ trial: true })
      const contacts = page.getByRole('navigation', { name: 'Emergency contacts' }).getByRole('link')
      for (const contact of await contacts.all()) {
        const bounds = await contact.boundingBox()
        expect(bounds?.width).toBeGreaterThanOrEqual(44)
        expect(bounds?.height).toBeGreaterThanOrEqual(44)
        await contact.click({ trial: true })
      }
      await page.screenshot({ path: testInfo.outputPath('guard-post-check-landscape.png') })
    })
  })
}

test.describe('Guard Dashboard UX Regression', () => {
  test.beforeEach(async ({ page }) => {
    await bootstrapGuard(page)
  })

  test('mission-first landing and single sticky bottom region are visible', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 844 })
    const missionWorkspace = page.getByRole('region', { name: 'Guard mission workspace' })
    await expect(page.getByRole('heading', { name: 'Mission' })).toBeVisible()
    await expect(missionWorkspace.getByText(/^on post$/i)).toBeVisible()
    await expect(missionWorkspace.getByText(/tower one lobby/i).first()).toBeVisible()
    await expect(missionWorkspace.getByRole('region', { name: 'Current duty status' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Report Incident/i })).toBeVisible()

    await expect(page.getByRole('heading', { name: 'Mission' })).toBeInViewport()
    const missionAction = missionWorkspace.getByRole('region', { name: 'Current duty status' }).getByRole('button', { name: 'Request reliever' })
    await expect(missionAction).toBeInViewport()
    await expect(missionAction).toHaveCount(1)
    await expect(page.getByRole('button', { name: /Emergency SOS/i })).toBeInViewport()

    await expect(page.getByTestId('guard-sticky-region')).toHaveCount(1)
    await expect(page.getByTestId('guard-sticky-region').getByRole('navigation', { name: 'Guard primary navigation' })).toHaveCount(1)
    await expect(page.getByRole('navigation', { name: 'Guard primary navigation' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Emergency contacts' }).getByRole('link')).toHaveCount(4)
  })

  test('resources section shows summary-first hierarchy', async ({ page }) => {
    await page.getByRole('button', { name: 'Resources' }).click()

    await expect(page.getByRole('heading', { name: 'Resource Snapshot' })).toBeVisible()
    await expect(page.getByText('Allocated Firearms')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Your Resources' })).toBeVisible()
    await expect(page.getByText('Glock 17 (9mm)')).toBeVisible()
    await expect(page.getByText('Carry Permit')).toBeVisible()

    const summaryY = (await page.getByText('Allocated Firearms').first().boundingBox())?.y
    const detailsY = (await page.getByRole('heading', { name: 'Your Resources' }).boundingBox())?.y

    expect(summaryY).toBeDefined()
    expect(detailsY).toBeDefined()
    expect(summaryY!).toBeLessThan(detailsY!)
  })

  test('support section exposes the current support-ticket workflow', async ({ page }) => {
    await page.getByRole('button', { name: 'Support' }).click()

    await expect(page.getByRole('heading', { name: 'Support Tickets', exact: true })).toBeVisible()
    await expect(page.getByText('Radio battery issue')).toBeVisible()
    await expect(page.getByRole('button', { name: 'New Ticket' })).toBeVisible()

    await page.getByRole('button', { name: 'New Ticket' }).click()
    await expect(page.getByRole('heading', { name: 'Create Support Ticket' })).toBeVisible()
    await expect(page.getByLabel('Category')).toBeVisible()
    await expect(page.getByLabel('Subject')).toBeVisible()
    await expect(page.getByLabel('Description')).toBeVisible()
  })

  test('support section exposes a retry when tickets are unavailable', async ({ page }) => {
    await page.route('**/api/support-tickets/**', async (route) => {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Support service unavailable' }),
      })
    })

    await page.getByRole('button', { name: 'Support' }).click()

    await expect(page.getByText(/support service unavailable/i)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
  })

  test('map section keeps tracking status and fallback location visible', async ({ page }) => {
    await page.getByRole('button', { name: 'Map' }).click()

    await expect(page.getByRole('heading', { name: 'Live Map' })).toBeVisible()
    await expect(page.getByText(/tracking blocked \(consent required\)/i)).toBeVisible()
    await expect(page.getByText(/no location heartbeat yet/i).first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'Open Full Map' })).toBeVisible()
  })

  test('profile and settings are reachable from the guard account menu', async ({ page }) => {
    await expect(page.getByRole('button', { name: /switch to light mode/i })).toHaveCount(0)
    await page.getByRole('button', { name: 'Open profile menu' }).click()
    await page.getByRole('button', { name: 'My Profile' }).click()
    const profileDialog = page.getByRole('dialog', { name: /guard profile settings/i })
    await expect(profileDialog).toBeVisible()
    await expect(profileDialog.getByRole('heading', { name: 'Profile', exact: true })).toBeVisible()
    await profileDialog.getByRole('button', { name: /back to mission shell/i }).click()
    await expect(profileDialog).not.toBeVisible()

    await page.getByRole('button', { name: 'Open profile menu' }).click()
    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(page.getByRole('heading', { name: 'Guard Settings' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible()
  })

  test('self-location is visible on map tab from device GPS without heartbeat persistence', async ({ page, context }) => {
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ latitude: 7.45, longitude: 125.81 })
    await page.route('**/api/tracking/consent/grant', route => route.fulfill({
      json: { legalConsentAccepted: true, locationTrackingConsent: true },
    }))
    await page.route('**/api/tracking/consent', route => route.fulfill({
      json: { legalConsentAccepted: true, locationTrackingConsent: true },
    }))
    await page.getByRole('button', { name: 'Enable Consent' }).click()
    await page.getByRole('button', { name: 'Map', exact: true }).click()
    const map = page.getByRole('region', { name: 'Guard map workspace' })
    await expect(map.getByText('7.450000, 125.810000')).toBeVisible({ timeout: 15_000 })
    await expect(map.locator('.leaflet-container')).toBeVisible()
    await expect(map.getByText(/does not indicate your live position/i)).toHaveCount(0)
  })
})
