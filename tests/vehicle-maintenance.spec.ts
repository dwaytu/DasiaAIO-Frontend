import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block', timezoneId: 'Asia/Manila' })

for (const width of [1440, 320]) {
  test(`Armored Cars trip history shows up to 20 trips per page at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript(() => {
      localStorage.setItem('token', 'trip-history-fixture')
      localStorage.setItem('user', JSON.stringify({
        id: 'supervisor-1', username: 'Reviewer', role: 'supervisor', legalConsentAccepted: true,
      }))
    })
    const statuses = ['in_progress', 'in_transit', 'active', 'scheduled']
    const trips = Array.from({ length: 24 }, (_, index) => ({
      id: `trip-${index + 1}`,
      vehicle_number: `Fixture vehicle ${index + 1}`,
      start_time: '2026-11-25T11:55:00Z',
      status: statuses[index] ?? 'completed',
    }))
    await page.route('**/api/**', route => route.fulfill({
      json: new URL(route.request().url()).pathname === '/api/trips' ? trips : [],
    }))

    await page.goto('/armored-cars')
    await expect(page.getByText('Active trips', { exact: true }).locator('..')).toContainText(/Active trips\s*3/)
    await page.getByRole('main').getByRole('button', { name: 'Trips', exact: true }).click()
    const history = page.getByRole(width === 1440 ? 'table' : 'list', { name: 'Trip history', exact: true })
    const entries = history.getByText(/^Fixture vehicle \d+$/)
    const pager = page.getByRole('navigation', { name: 'Trip history pages' })
    const previous = pager.getByRole('button', { name: 'Previous', exact: true })
    const next = pager.getByRole('button', { name: 'Next', exact: true })
    await expect(entries).toHaveCount(20)
    await expect(entries.first()).toHaveText('Fixture vehicle 1')
    await expect(previous).toBeDisabled()

    await next.click()
    await expect(entries).toHaveCount(4)
    await expect(entries.first()).toHaveText('Fixture vehicle 21')
    await expect(next).toBeDisabled()

    await previous.click()
    await expect(entries).toHaveCount(20)
    await expect(entries.first()).toHaveText('Fixture vehicle 1')
  })
}

test('vehicle maintenance uses the shared page and the existing vehicle endpoints', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    localStorage.setItem('token', 'vehicle-maintenance-fixture')
    localStorage.setItem('user', JSON.stringify({
      id: 'supervisor-1', username: 'Reviewer', role: 'supervisor', legalConsentAccepted: true,
    }))
  })

  const vehicles = [
    { id: 'vehicle-1', license_plate: '3003', plate_number: 'QA-123', status: 'available' },
    { id: 'vehicle-2', license_plate: '6817', plate_number: null, status: 'available' },
    { id: 'vehicle-3', license_plate: '6355', plate_number: 'Not provided', status: 'available' },
    { id: 'vehicle-4', license_plate: '6473', plate_number: 'QA-456', status: 'allocated' },
  ]
  const scheduleRequests: unknown[] = []
  const unexpectedAllocationRequests: string[] = []
  let completionRequests = 0
  let saved = false
  let completed = false

  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/car-allocation')) unexpectedAllocationRequests.push(path)
    switch (path) {
      case '/api/armored-cars':
        return route.fulfill({ json: vehicles })
      case '/api/car-maintenance/schedule':
        expect(request.method()).toBe('POST')
        scheduleRequests.push(request.postDataJSON())
        saved = true
        return route.fulfill({ status: 201, json: { maintenanceId: 'service-1' } })
      case '/api/car-maintenance/service-1/complete':
        expect(request.method()).toBe('POST')
        completionRequests += 1
        completed = true
        return route.fulfill({ json: { message: 'Completed' } })
      case '/api/car-maintenance/vehicle-1':
        return route.fulfill({ json: saved ? [{
          id: 'service-1', car_id: 'vehicle-1', maintenance_type: 'routine_service',
          description: 'Routine fleet service', scheduled_date: null,
          status: completed ? 'completed' : 'scheduled',
        }] : [] })
      case '/api/firearm-maintenance':
        return route.fulfill({ json: { total: 0, maintenances: [] } })
      default:
        return route.fulfill({ json: [] })
    }
  })

  await page.goto('/armored-cars')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: 'Vehicle Inventory' })).toBeVisible()
  await expect(main.getByRole('button', { name: 'Allocations', exact: true })).toHaveCount(0)
  await expect(main.getByRole('button', { name: 'Maintenance', exact: true })).toHaveCount(0)
  await expect(main.getByRole('button', { name: 'Trips', exact: true })).toBeVisible()
  await main.getByRole('link', { name: 'Vehicle maintenance' }).click()
  await expect(page).toHaveURL(/\/maintenance\?asset=armored-cars$/)
  const tabs = main.getByRole('navigation', { name: 'Maintenance assets' })
  await expect(tabs.getByRole('link', { name: 'Armored Cars' })).toHaveAttribute('aria-current', 'page')
  await expect(main.getByRole('heading', { name: 'Maintenance controls' })).toBeVisible()

  await main.getByRole('button', { name: 'Schedule maintenance', exact: true }).click()
  const vehiclesSelect = main.getByRole('combobox', { name: 'Armored car', exact: true })
  await expect(vehiclesSelect.getByRole('option')).toHaveText([
    'Select an armored car', '3003 - QA-123', '6817', '6355', '6473 - QA-456',
  ])
  await vehiclesSelect.selectOption('vehicle-1')
  await main.getByRole('combobox', { name: 'Maintenance type' }).selectOption('routine_service')
  await main.getByRole('textbox', { name: 'Description' }).fill('Routine fleet service')
  await main.getByRole('button', { name: 'Schedule maintenance', exact: true }).click()
  const record = main.getByRole('list', { name: 'Maintenance records' }).getByRole('listitem').filter({ hasText: 'Routine fleet service' })
  await expect(record).toContainText('scheduled')
  expect(scheduleRequests).toEqual([{
    carId: 'vehicle-1', maintenanceType: 'routine_service',
    description: 'Routine fleet service', scheduledDate: null,
  }])

  const complete = record.getByRole('button', { name: 'Complete', exact: true })
  await complete.click({ trial: true })
  await page.screenshot({ path: test.info().outputPath('vehicle-maintenance-mobile.png') })
  await complete.click()
  await expect(main.getByRole('heading', { name: 'Complete maintenance for 3003 - QA-123' })).toBeVisible()
  await main.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(complete).toBeFocused()
  await complete.click()
  await main.getByRole('button', { name: 'Complete maintenance', exact: true }).click()
  await expect(record.getByText('completed', { exact: true })).toBeVisible()
  expect(completionRequests).toBe(1)
  expect(unexpectedAllocationRequests).toEqual([])

  await tabs.getByRole('link', { name: 'Firearms' }).click()
  await expect(main.getByText('Available firearms', { exact: true })).toBeVisible()
  await expect(main.getByText('No firearm maintenance records found.')).toBeVisible()
})

test('maintenance conflicts refresh the records and preserve the operator’s draft', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await page.addInitScript(() => {
    localStorage.setItem('token', 'maintenance-conflict-fixture')
    localStorage.setItem('user', JSON.stringify({
      id: 'supervisor-1', username: 'Reviewer', role: 'supervisor', legalConsentAccepted: true,
    }))
  })
  let recordStatus: 'pending' | 'completed' | null = null
  let scheduleRequests = 0
  let completionRequests = 0
  await page.route('**/api/**', async (route) => {
    switch (new URL(route.request().url()).pathname) {
      case '/api/firearms':
        return route.fulfill({ json: [
          { id: 'asset-1', serialNumber: 'QA-1', model: 'Fixture', status: recordStatus === 'pending' ? 'maintenance' : 'available' },
          { id: 'asset-2', serialNumber: 'QA-2', model: 'Fixture', status: 'available' },
        ] })
      case '/api/firearm-maintenance':
        return route.fulfill({ json: { maintenances: recordStatus ? [{
          id: 'service-1', firearmId: 'asset-1', maintenanceType: 'Inspection',
          description: 'Service from another session', scheduledDate: '2027-01-10T04:00:00Z',
          status: recordStatus,
        }] : [] } })
      case '/api/firearm-maintenance/schedule':
        scheduleRequests += 1
        recordStatus = 'pending'
        return route.fulfill({ status: 409, json: { message: 'This firearm is no longer available for scheduling.' } })
      case '/api/firearm-maintenance/service-1/complete':
        completionRequests += 1
        recordStatus = 'completed'
        return route.fulfill({ status: 409, json: { message: 'This maintenance record is already closed.' } })
      default:
        return route.fulfill({ json: [] })
    }
  })

  await page.goto('/maintenance')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Schedule maintenance', exact: true }).click()
  const asset = main.getByRole('combobox', { name: 'Firearm', exact: true })
  await asset.selectOption('asset-1')
  await main.getByRole('textbox', { name: 'Maintenance type' }).fill('Inspection')
  await main.getByLabel('Scheduled date and time').fill('2027-01-10T12:00')
  const description = main.getByRole('textbox', { name: 'Description' })
  await description.fill('Preserve this schedule draft')
  await main.getByRole('button', { name: 'Schedule maintenance', exact: true }).click()
  await expect(main.getByRole('alert')).toContainText('no longer available')
  await expect(asset.getByRole('option')).toHaveText(['Select an available firearm', 'QA-2 - Fixture'])
  await expect(asset).toBeFocused()
  await expect(description).toHaveValue('Preserve this schedule draft')
  await asset.selectOption('asset-2')
  await main.getByRole('button', { name: 'Close form', exact: true }).click()

  const record = main.getByRole('list', { name: 'Maintenance records' }).getByRole('listitem').filter({ hasText: 'Service from another session' })
  await record.getByRole('button', { name: 'Complete', exact: true }).click()
  const notes = main.getByRole('textbox', { name: 'Completion notes' })
  await notes.fill('Preserve these completion notes')
  const complete = main.getByRole('button', { name: 'Complete maintenance', exact: true })
  await complete.click()
  await expect(main.getByRole('alert')).toContainText('already closed')
  await expect(complete).toBeDisabled()
  await expect(notes).toHaveValue('Preserve these completion notes')
  await main.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(record.getByText('completed', { exact: true })).toBeVisible()
  expect(scheduleRequests).toBe(1)
  expect(completionRequests).toBe(1)
})
