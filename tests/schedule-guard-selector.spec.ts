import { expect, test, type Page, type Route } from '@playwright/test'

function installSession(page: Page) {
  return page.addInitScript(() => {
    localStorage.setItem('token', 'schedule-browser-token')
    localStorage.setItem('user', JSON.stringify({
      id: 'superadmin-1',
      email: 'superadmin@example.com',
      username: 'superadmin',
      fullName: 'Test Superadmin',
      role: 'superadmin',
      legalConsentAccepted: true,
    }))
    localStorage.setItem('dasi.toa.accepted.v1', 'accepted')
    localStorage.setItem('dasi.locationConsent.v1', 'accepted')
  })
}

async function fulfillJson(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
}

test('scheduler searches guards and client sites while preserving the schedule payload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 })
  let schedulePayload: Record<string, unknown> | null = null
  await installSession(page)

  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname

    if (path === '/api/guards') {
      await fulfillJson(route, [{
        id: 'guard-uuid-47',
        full_name: 'CABANAG, REYSAN',
        username: 'reysan.cabanag',
        guard_code: 'G-0047',
        role: 'guard',
      }])
      return
    }
    if (path === '/api/guard-replacement/shifts' && request.method() === 'GET') {
      await fulfillJson(route, { shifts: [] })
      return
    }
    if (path === '/api/guard-replacement/shifts' && request.method() === 'POST') {
      schedulePayload = request.postDataJSON()
      await fulfillJson(route, { shiftId: 'shift-1' }, 201)
      return
    }
    if (path === '/api/tracking/client-sites') {
      await fulfillJson(route, { sites: [
        { id: 'site-1', name: 'Main Branch', address: 'Tagum City, Davao del Norte', isActive: true },
        { id: 'site-2', name: 'Davao Field Office', address: 'Bajada, Davao City', isActive: true },
      ] })
      return
    }
    if (path === '/api/users') {
      await fulfillJson(route, { users: [] })
      return
    }
    await fulfillJson(route, [])
  })

  await page.goto('/schedule')
  await expect(page.getByRole('heading', { name: 'Guard assignments', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Add Schedule' }).click()

  const dialog = page.getByRole('dialog', { name: 'Add New Schedule' })
  await expect(dialog.locator('..')).toHaveCSS('backdrop-filter', 'blur(7px)')
  const guardSearch = dialog.getByRole('combobox', { name: 'Select Guard' })
  await dialog.getByRole('button', { name: 'Create Schedule' }).click()
  await expect(guardSearch).toBeFocused()
  await expect(guardSearch).toHaveAccessibleDescription(/Select a guard from the results/)
  await expect(dialog.getByLabel('Date')).toHaveAccessibleDescription('Enter a shift date.')
  await guardSearch.click()
  const guardResults = dialog.getByRole('listbox', { name: 'Select Guard results' })
  await expect(guardResults.getByRole('option', { name: 'G-0047 - CABANAG, REYSAN' })).toBeVisible()
  await expect(guardResults).toHaveCSS('overflow-y', 'auto')
  const panel = (await dialog.boundingBox())!
  expect(panel.y).toBeGreaterThanOrEqual(0)
  expect(panel.y + panel.height).toBeLessThanOrEqual(600)

  const siteSearch = dialog.getByRole('combobox', { name: 'Select Client Site' })
  await siteSearch.click()
  await expect(dialog.getByRole('listbox', { name: 'Select Guard results' })).toHaveCount(0)

  const siteResults = dialog.getByRole('listbox', { name: 'Select Client Site results' })
  await expect(siteResults.getByRole('option', { name: /Main Branch.*Tagum City/i })).toBeVisible()
  await expect(siteResults.getByRole('option', { name: /Davao Field Office.*Bajada/i })).toBeVisible()
  await siteSearch.fill('tagum')
  await expect(siteResults.getByRole('option', { name: /Main Branch.*Tagum City/i })).toBeVisible()
  await expect(siteResults.getByRole('option', { name: /Davao Field Office/i })).toHaveCount(0)

  const siteResultsBox = await siteResults.boundingBox()
  const dateBox = await dialog.locator('input[type="date"]').boundingBox()
  expect(siteResultsBox).not.toBeNull()
  expect(dateBox).not.toBeNull()
  expect(dateBox!.y).toBeGreaterThanOrEqual(siteResultsBox!.y + siteResultsBox!.height)

  await siteSearch.press('ArrowDown')
  await siteSearch.press('Enter')
  await expect(siteSearch).toHaveValue('Main Branch')

  await guardSearch.click()
  await guardSearch.fill('g-0047')
  await dialog.getByRole('option', { name: 'G-0047 - CABANAG, REYSAN' }).click()

  await dialog.locator('input[type="date"]').fill('2026-10-05')
  await dialog.locator('input[type="time"]').nth(0).fill('08:00')
  await dialog.locator('input[type="time"]').nth(1).fill('17:00')
  await dialog.getByRole('button', { name: 'Create Schedule' }).click()

  await expect.poll(() => schedulePayload).not.toBeNull()
  expect(schedulePayload).toMatchObject({ guardId: 'guard-uuid-47', clientSite: 'Main Branch' })
})

test('editing a schedule can select approved guards outside the first users page', async ({ page }) => {
  await installSession(page)
  await page.setViewportSize({ width: 390, height: 640 })
  const currentGuard = { id: 'current-guard', full_name: 'Current Guard', username: 'current', role: 'guard' }
  const replacement = { id: 'replacement-guard', full_name: 'Replacement Guard', username: 'replacement', role: 'guard' }
  let assignedGuard = currentGuard
  let approvedRosterAvailable = false
  let clientSitesAvailable = false
  let assignedSite = 'Main Branch'
  const writes: Record<string, unknown>[] = []
  await page.route('**/api/**', async route => {
    const request = route.request()
    switch (new URL(request.url()).pathname) {
      case '/api/users':
        return fulfillJson(route, { total: 51, users: [currentGuard, { ...replacement, id: 'pending-guard', full_name: 'Pending Guard' }] })
      case '/api/guards':
        return approvedRosterAvailable
          ? fulfillJson(route, [replacement])
          : fulfillJson(route, { error: 'Temporary roster error' }, 503)
      case '/api/guard-replacement/shifts':
        return fulfillJson(route, { shifts: [{
          id: 'editable-shift', guard_id: assignedGuard.id, guard_name: assignedGuard.full_name, guard_username: assignedGuard.username,
          client_site: assignedSite, start_time: '2026-10-04T23:00:00Z', end_time: '2026-10-05T08:00:00Z', status: 'scheduled',
        }] })
      case '/api/tracking/client-sites':
        return clientSitesAvailable
          ? fulfillJson(route, { sites: [{ id: 'site-2', name: 'East Branch', isActive: true }] })
          : fulfillJson(route, { error: 'Temporary client-site error' }, 503)
      case '/api/guard-replacement/shifts/editable-shift':
        expect(request.method()).toBe('PUT')
        writes.push(request.postDataJSON())
        assignedGuard = replacement
        assignedSite = 'East Branch'
        return fulfillJson(route, { shiftId: 'editable-shift' })
      default:
        return fulfillJson(route, [])
    }
  })
  await page.goto('/schedule')
  await page.getByRole('button', { name: 'Edit schedule for Current Guard' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit Schedule' })
  const guard = dialog.getByRole('combobox', { name: 'Guard', exact: true })
  const save = dialog.getByRole('button', { name: 'Save Changes' })
  await expect(dialog.getByText('Could not load approved guards.')).toBeVisible()
  await expect(guard).toHaveValue(currentGuard.id)
  await expect(save).toBeDisabled()
  approvedRosterAvailable = true
  await dialog.getByRole('button', { name: 'Retry approved guards' }).click()
  await expect(guard.getByRole('option', { name: /Replacement Guard/ })).toHaveCount(1)
  await expect(guard.getByRole('option', { name: /Pending Guard/ })).toHaveCount(0)
  await expect(dialog.getByText('The current guard is unavailable for scheduling.')).toBeVisible()
  await expect(save).toBeDisabled()
  await guard.selectOption(replacement.id)
  const site = dialog.getByRole('combobox', { name: 'Client Site' })
  await expect(site).toHaveValue('Main Branch')
  await expect(dialog.getByText('Could not load client sites.')).toBeVisible()
  clientSitesAvailable = true
  await dialog.getByRole('button', { name: 'Retry client sites' }).click()
  await site.selectOption('East Branch')
  await save.click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('button', { name: 'Edit schedule for Replacement Guard' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit schedule for Current Guard' })).toHaveCount(0)
  expect(writes).toEqual([{
    guardId: replacement.id, clientSite: 'East Branch',
    startTime: '2026-10-04T23:00:00.000Z', endTime: '2026-10-05T08:00:00.000Z',
  }])
})

test('attendance review preserves the draft through a stale decision and failed evidence reload', async ({ page }) => {
  await installSession(page)
  await page.setViewportSize({ width: 320, height: 640 })
  const evidence = {
    guardName: 'Current Guard', site: 'Main Branch', status: 'attendance_unverified',
    scheduledStart: '2026-10-04T23:00:00Z', scheduledEnd: '2026-10-05T08:00:00Z',
    recordedCheckIn: null, recordedCheckOut: null, checkInSource: null,
    review: null, handoff: null, allowedOutcomes: ['completed'],
  }
  let evidenceVersion = 'version-1'
  let failEvidenceLoad = false
  let decisionRecorded = false
  const reviewAttempts: Record<string, unknown>[] = []
  await page.route('**/api/**', async route => {
    const request = route.request()
    switch (new URL(request.url()).pathname) {
      case '/api/guard-replacement/shifts':
        return fulfillJson(route, { shifts: [{
          id: 'review-shift', guard_id: 'guard-1', guard_name: evidence.guardName, guard_username: 'current',
          client_site: evidence.site, start_time: evidence.scheduledStart, end_time: evidence.scheduledEnd,
          status: decisionRecorded ? 'completed' : evidence.status, reviewable: !decisionRecorded,
        }] })
      case '/api/attendance/reviews/review-shift': {
        if (request.method() === 'POST') {
          const input = request.postDataJSON()
          reviewAttempts.push(input)
          if (input.expectedVersion !== evidenceVersion) {
            return fulfillJson(route, { error: 'Attendance evidence changed. Reopen the review before saving.' }, 409)
          }
          decisionRecorded = true
        }
        return failEvidenceLoad
          ? fulfillJson(route, { error: 'Could not load attendance evidence.' }, 503)
          : fulfillJson(route, { ...evidence, version: evidenceVersion })
      }
      default:
        return fulfillJson(route, [])
    }
  })
  await page.goto('/schedule')
  await page.getByRole('button', { name: 'Review attendance for Current Guard' }).click()
  const dialog = page.getByRole('dialog', { name: 'Review attendance' })
  const reason = dialog.getByLabel('Review reason')
  const save = dialog.getByRole('button', { name: 'Save decision' })
  await dialog.getByLabel('Outcome').selectOption('completed')
  await reason.fill('Checked the duty log with the supervisor.')

  evidenceVersion = 'version-2'
  failEvidenceLoad = true
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('Attendance evidence changed')
  await expect(save).toBeDisabled()
  await dialog.getByRole('button', { name: 'Reload evidence' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Could not load attendance evidence')
  await expect(reason).toHaveValue('Checked the duty log with the supervisor.')
  await expect(save).toBeDisabled()

  failEvidenceLoad = false
  await dialog.getByRole('button', { name: 'Reload evidence' }).click()
  await expect(save).toBeEnabled()
  await save.click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Completed', { exact: true }).filter({ visible: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Review attendance for Current Guard' })).toHaveCount(0)
  expect(reviewAttempts).toEqual([
    { outcome: 'completed', reason: 'Checked the duty log with the supervisor.', expectedVersion: 'version-1', requestId: expect.any(String) },
    { outcome: 'completed', reason: 'Checked the duty log with the supervisor.', expectedVersion: 'version-2', requestId: expect.any(String) },
  ])
})
