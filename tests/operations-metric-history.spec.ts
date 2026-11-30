import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block', hasTouch: true })

test('vehicle maintenance explains priorities and opens the real maintenance workflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    localStorage.setItem('token', 'fixture-token')
    localStorage.setItem('user', JSON.stringify({
      id: 'viewer', role: 'supervisor', username: 'Fixture Supervisor', legalConsentAccepted: true,
    }))
  })
  let available = false
  const predictions = [
    { vehicleId: 'vehicle-1', licensePlate: '6473', riskScore: 0.8, riskLevel: 'HIGH', daysSinceService: 165, mileageSinceService: 7900,
      maintenanceHistoryCount: 2, recommendedAction: 'Schedule immediate vehicle inspection and maintenance within 24 hours.' },
    { vehicleId: 'vehicle-2', licensePlate: '6355', riskScore: 0.5, riskLevel: 'MEDIUM', daysSinceService: 90, mileageSinceService: 5000,
      maintenanceHistoryCount: 1, recommendedAction: 'Schedule preventive maintenance within 14 days and monitor daily mileage.' },
    { vehicleId: 'vehicle-3', licensePlate: '3003', riskScore: 0.203, riskLevel: 'LOW', daysSinceService: 73, mileageSinceService: 0,
      maintenanceHistoryCount: 0, recommendedAction: 'Continue routine monitoring and keep next scheduled maintenance date.' },
  ]
  await page.route('**/api/**', (route) => {
    if (new URL(route.request().url()).pathname !== '/api/analytics/vehicle-maintenance-risk') return route.fulfill({ json: [] })
    return available ? route.fulfill({ json: predictions }) : route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } })
  })

  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Expand Asset Monitoring' }).click()
  const panel = page.getByRole('region', { name: 'Vehicle maintenance priorities' })
  await expect(panel.getByRole('alert')).toHaveText('Vehicle maintenance priorities are unavailable.')
  available = true
  await panel.getByRole('button', { name: 'Retry priorities' }).click()
  const urgent = panel.getByRole('listitem').filter({ hasText: 'Vehicle 6473' })
  await expect(urgent).toContainText('Inspection needed')
  await expect(urgent).toContainText('within 24 hours')
  await expect(panel.getByRole('listitem').filter({ hasText: 'Vehicle 6355' })).toContainText('Plan service')
  const routine = panel.getByRole('listitem').filter({ hasText: 'Vehicle 3003' })
  await expect(routine).toContainText('Routine service')
  await expect(routine).toContainText('73 days')
  await expect(routine).toContainText('None recorded')
  await expect(panel.getByText(/confidence|0\.203/i)).toHaveCount(0)
  await panel.locator('summary').click()
  await expect(panel.getByText(/Time and mileage carry equal weight/)).toBeVisible()
  await panel.getByRole('link', { name: 'Open vehicle maintenance' }).click()
  await expect(page).toHaveURL(/\/maintenance\?asset=armored-cars$/)
})

test('plots only observed checks and reveals the selected reading', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.clock.install({ time: new Date('2026-11-19T12:00:00Z') })
  await page.clock.pauseAt(new Date('2026-11-19T12:00:01Z'))
  await page.addInitScript(() => {
    localStorage.setItem('token', 'fixture-token')
    localStorage.setItem('user', JSON.stringify({
      id: 'viewer', role: 'supervisor', username: 'Fixture Supervisor', legalConsentAccepted: true,
    }))
  })

  let nextReading = false
  await page.route('**/api/**', async (route) => {
    switch (new URL(route.request().url()).pathname) {
      case '/api/health/system':
        return route.fulfill({ json: { services: { database: 'up', api: 'up', websocket: { status: nextReading ? 'down' : 'up' } } } })
      case '/api/firearm-allocations/overdue':
        return route.fulfill({ json: nextReading ? [{ id: 'overdue-fixture' }] : [] })
      case '/api/incidents/active':
        return route.fulfill({ json: { total: nextReading ? 1 : 52, incidents: [] } })
      default:
        return route.fulfill({ json: [] })
    }
  })

  await page.goto('/dashboard')
  const sidebarBrand = page.getByRole('button', { name: 'Go to dashboard' })
  const beam = sidebarBrand.locator('.sentinel-beam-sweep')
  await expect(beam).toBeVisible()
  await expect(beam).toHaveCSS('animation-name', 'sentinel-beam-rotate, sentinel-beam-opacity')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(beam).toHaveCSS('animation-name', 'none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(sidebarBrand).toHaveAccessibleDescription('System operational')
  await expect(sidebarBrand.locator('.status-light-success')).toBeVisible()
  await page.getByText('Source status and readings', { exact: true }).click()
  const system = page.getByRole('button', { name: 'System readings' })
  const threat = page.getByRole('button', { name: 'Threat readings' })
  const incidents = page.getByRole('button', { name: 'Incidents readings' })
  const tooltip = page.getByRole('tooltip')
  const readingFor = (trigger: typeof system) => trigger.locator('..').getByRole('tooltip')

  for (const [trigger, label] of [[system, '3 / 3 services online'], [threat, '0 active alerts'], [incidents, '52 active incidents']] as const) {
    await trigger.hover()
    await expect(readingFor(trigger)).toContainText(label)
    await expect(trigger.locator('polyline')).toHaveCount(0)
  }
  const firstCheck = await readingFor(incidents).locator('time').getAttribute('datetime')

  nextReading = true
  await page.clock.fastForward(16_000)
  await expect(sidebarBrand).toHaveAccessibleDescription('System degraded')
  await expect(sidebarBrand.locator('.status-light-warning')).toBeVisible()
  for (const trigger of [system, threat, incidents]) {
    await expect(trigger.locator('polyline')).toHaveCount(1)
  }

  await system.locator('svg').hover({ position: { x: 90, y: 10 } })
  await expect(readingFor(system)).toContainText('2 / 3 services online')
  await system.locator('svg').hover({ position: { x: 4, y: 10 } })
  await expect(readingFor(system)).toContainText('3 / 3 services online')
  await readingFor(system).hover()
  await expect(readingFor(system)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tooltip).toHaveCount(0)

  await system.focus()
  await page.keyboard.press('Tab')
  await expect(threat).toBeFocused()
  await expect(readingFor(threat)).toContainText('1 active alert')
  await threat.press('ArrowLeft')
  await expect(readingFor(threat)).toContainText('0 active alerts')
  await threat.press('Escape')
  await expect(tooltip).toHaveCount(0)

  await incidents.locator('svg').hover({ position: { x: 4, y: 10 } })
  await expect(readingFor(incidents).locator('time')).toHaveAttribute('datetime', firstCheck!)
  await expect(readingFor(incidents)).toContainText('52 active incidents')
  await page.screenshot({ path: testInfo.outputPath('desktop.png') })

  await page.setViewportSize({ width: 390, height: 844 })
  await incidents.tap()
  await expect(readingFor(incidents)).toContainText('1 active incident')
  await expect(readingFor(incidents)).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath('mobile.png') })
})

test('command triage distinguishes urgent incidents, service health, and missing data', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    localStorage.setItem('token', 'fixture-token')
    localStorage.setItem('user', JSON.stringify({
      id: 'viewer', role: 'supervisor', username: 'Fixture Supervisor', legalConsentAccepted: true,
    }))
  })
  let incidentStatus = 'open'
  let unavailable = false
  await page.route('**/api/**', (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/api/health/system') {
      return route.fulfill({ json: { services: { database: 'up', api: 'up', websocket: { status: 'up' } } } })
    }
    if (pathname === '/api/incidents/active') {
      if (unavailable) return route.fulfill({ status: 503, json: { error: 'Incident feed unavailable' } })
      return route.fulfill({ json: { total: 1, incidents: [{
        id: 'fixture-incident', title: 'Fixture urgent incident', description: 'Audit fixture', location: 'Fixture post',
        reported_by: 'fixture-guard', status: incidentStatus, priority: 'critical', created_at: new Date().toISOString(),
      }] } })
    }
    if (pathname === '/api/incidents/fixture-incident/status') {
      expect(route.request().method()).toBe('PATCH')
      incidentStatus = route.request().postDataJSON().status
      return route.fulfill({ json: {} })
    }
    return route.fulfill({ json: [] })
  })
  await page.goto('/dashboard')
  const urgent = page.getByRole('region', { name: 'Command action queue' })
    .getByRole('region', { name: 'Incident alert feed' })
  const acknowledge = urgent.getByRole('button', { name: 'Acknowledge Fixture urgent incident' })
  const resolve = urgent.getByRole('button', { name: 'Resolve Fixture urgent incident' })
  await expect(acknowledge).toHaveClass(/soc-btn-primary/)
  await expect(resolve).toHaveClass(/soc-btn-secondary/)
  await expect(page.getByText('Threat High', { exact: true })).toBeVisible()
  const health = page.getByRole('status', { name: 'Global system status' })
  await expect(health).toContainText(/Service health:.*operational/i)
  await page.screenshot({ path: testInfo.outputPath('command-triage-mobile.png') })

  await acknowledge.click()
  await expect(acknowledge).toBeDisabled()
  await expect(resolve).toHaveClass(/soc-btn-primary/)
  unavailable = true
  await page.reload()
  await expect(health).toContainText(/Incidents\s*Unavailable/i)
  await expect(page.getByText('Threat Unavailable', { exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('command-unavailable-mobile.png') })
})
