import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block', timezoneId: 'Asia/Manila' })

test('shows source timestamps in chronological order in both feeds', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-19T20:00:00+08:00'))
  await page.addInitScript(() => {
    localStorage.setItem('token', 'fixture-token')
    localStorage.setItem('user', JSON.stringify({
      id: 'viewer', role: 'supervisor', username: 'Fixture Supervisor', legalConsentAccepted: true,
    }))
  })

  const shift = {
    id: 'shift', guard_id: 'guard', guard_name: 'Fixture Guard', client_site: 'Fixture Post',
    start_time: '2026-11-19T11:55:00Z', end_time: '2026-11-19T15:00:00Z', status: 'scheduled',
  }
  const incident = {
    id: 'incident', title: 'Fixture incident', location: 'Fixture Post', status: 'open',
    priority: 'critical', created_at: '2026-11-18T17:24:31Z',
  }
  const earlierIncident = {
    ...incident, id: 'earlier-incident', title: 'Earlier operations report', priority: 'low',
    created_at: '2026-10-02T16:28:00Z',
  }

  await page.route('**/api/**', async (route) => {
    switch (new URL(route.request().url()).pathname) {
      case '/api/guard-replacement/shifts':
        return route.fulfill({ json: [shift, { ...shift, id: 'absence', status: 'absent' }] })
      case '/api/incidents/active':
        return route.fulfill({ json: [incident, earlierIncident] })
      case '/api/alerts/operational-risk':
        return route.fulfill({ json: [{
          id: 'fixture-risk', category: 'Scheduling', severity: 'warning',
          message: 'Coverage needs review.', detectedAt: '2026-11-19T11:55:00Z',
        }] })
      case '/api/firearms':
        return route.fulfill({ json: [{ id: 'inventory-fixture', serial_number: 'QA-123', status: 'issued' }] })
      default:
        return route.fulfill({ json: [] })
    }
  })

  await page.goto('/dashboard')
  const operations = page.getByRole('region', { name: 'Live operations feed' })
  await page.getByRole('button', { name: 'Expand Detailed Monitoring' }).click()
  const monitoring = page.getByRole('region', { name: 'Detailed Monitoring' })
  const alerts = monitoring.getByRole('region', { name: 'Incident alert feed' })
  const severity = monitoring.getByRole('region', { name: 'Incident severity monitoring' })
  const risks = monitoring.getByRole('region', { name: 'Operational risk alerts' })
  const scheduled = operations.getByRole('article').filter({ hasText: 'Fixture Guard scheduled' })
  const issuedEquipment = operations.getByRole('article').filter({ hasText: 'Firearm QA-123 is currently issued' })
  const alert = alerts.getByRole('article').filter({ has: page.getByRole('button', { name: 'Fixture incident', exact: true }) })
  const absence = alerts.getByRole('article').filter({ hasText: 'Guards absent today' })

  await expect(scheduled.locator('time')).toHaveText('Nov 19, 07:55 PM')
  await expect(alert.locator('time')).toHaveText('Reported Nov 19, 01:24:31 AM')
  await expect(alert.locator('time')).toHaveAttribute('datetime', '2026-11-18T17:24:31.000Z')
  await expect(issuedEquipment).toBeVisible()
  await expect(issuedEquipment.locator('time')).toHaveCount(0)
  await expect(absence).toBeVisible()
  await expect(absence.locator('time')).toHaveCount(0)
  await expect(operations.locator('time')).toHaveText(['Oct 3, 12:28 AM', 'Nov 19, 01:24 AM', 'Nov 19, 07:55 PM'])
  await expect(alerts.locator('time')).toHaveText(['Reported Oct 3, 12:28:00 AM', 'Reported Nov 19, 01:24:31 AM'])
  await expect(operations.locator('article').last()).toContainText('Firearm QA-123 is currently issued')
  await expect(alerts.locator('[aria-pressed]').last()).toContainText('Guards absent today')
  await expect(risks.getByText('Coverage needs review.')).toBeVisible()
  await expect(risks.getByText('Warning', { exact: true })).toBeVisible()
  await expect(risks.getByText(/^Next step:/)).toBeVisible()
  await expect(severity.getByText(/^Updated /)).toHaveCount(0)
  await expect(risks.getByText(/^Updated /)).toHaveCount(0)

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    const headingStyle = await alerts.getByRole('heading', { level: 3 }).evaluate(element => {
      const { fontFamily, fontSize, fontWeight } = getComputedStyle(element)
      return { fontFamily, fontSize, fontWeight }
    })
    for (const panel of [operations, severity, risks]) {
      const heading = panel.getByRole('heading', { level: 3 })
      await expect(heading).toHaveCSS('font-family', headingStyle.fontFamily)
      await expect(heading).toHaveCSS('font-size', headingStyle.fontSize)
      await expect(heading).toHaveCSS('font-weight', headingStyle.fontWeight)
    }
    await expect(alert.getByText('Escalate', { exact: true })).toHaveCount(0)
    await expect(alert.getByRole('button', { name: 'Resolve Fixture incident' })).toBeVisible()
    for (const card of [scheduled, alert]) {
      await expect(card.locator('time')).toBeVisible()
      expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    }
  }

  const acknowledge = operations.getByRole('button', { name: /^Acknowledge Fixture incident reported/ })
  await expect(acknowledge).toBeVisible()
  const update = page.waitForRequest((request) => request.url().endsWith('/api/incidents/incident/status') && request.method() === 'PATCH', { timeout: 5000 })
  await acknowledge.press('Enter')
  expect((await update).postDataJSON()).toEqual({ status: 'investigating' })
})
