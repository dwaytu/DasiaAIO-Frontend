import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block' })

test('Mission History pages ten records at a time on desktop and mobile', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('token', 'mission-history-fixture')
    localStorage.setItem('user', JSON.stringify({
      id: 'superadmin-1', username: 'Reviewer', role: 'superadmin', legalConsentAccepted: true,
    }))
  })
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path !== '/api/missions') return route.fulfill({ json: [] })
    return route.fulfill({ json: { missions: Array.from({ length: 23 }, (_, index) => ({
      id: `mission-${index + 1}`, driver_name: `Driver ${index + 1}`, status: 'completed',
    })) } })
  })

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/missions')
    const history = page.getByRole('region', { name: 'Mission History' })
    const records = width === 1440 ? history.locator('tbody').getByRole('row') : history.getByRole('listitem')
    const pages = history.getByRole('navigation', { name: 'Mission history pages' })
    const previous = pages.getByRole('button', { name: 'Previous' })
    const next = pages.getByRole('button', { name: 'Next' })

    await expect(records).toHaveCount(10)
    await expect(records.first().getByText(/^(?:Driver: )?Driver 1$/)).toBeVisible()
    await expect(previous).toBeDisabled()
    await next.click()
    await expect(records).toHaveCount(10)
    await expect(records.first().getByText(/^(?:Driver: )?Driver 11$/)).toBeVisible()
    await next.click()
    await expect(records).toHaveCount(3)
    await expect(records.last().getByText(/^(?:Driver: )?Driver 23$/)).toBeVisible()
    await expect(pages.getByRole('status')).toHaveText(/Showing 21.23 of 23 missions/)
    await expect(next).toBeDisabled()
    await previous.click()
    await expect(records.first().getByText(/^(?:Driver: )?Driver 11$/)).toBeVisible()
  }
})

test('Missions identifies vehicles by fleet and plate numbers', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('token', 'mission-vehicle-fixture')
    localStorage.setItem('user', JSON.stringify({
      id: 'superadmin-1', username: 'Reviewer', role: 'superadmin', legalConsentAccepted: true,
    }))
  })
  await page.route('**/api/**', async (route) => {
    switch (new URL(route.request().url()).pathname) {
      case '/api/users':
        return route.fulfill({ json: { users: [], total: 0 } })
      case '/api/armored-cars':
        return route.fulfill({ json: [
          { id: 'vehicle-1', license_plate: '3003', plate_number: 'QA-123', model: 'Not provided', status: 'available' },
          { id: 'vehicle-2', license_plate: '6817', plate_number: null, model: 'Not provided', status: 'available' },
        ] })
      case '/api/driver-assignments':
        return route.fulfill({ json: [
          { car_id: 'vehicle-1', guard_id: 'guard-1', guard_name: 'Driver One', status: 'active' },
          { car_id: 'vehicle-2', guard_id: 'guard-2', guard_name: 'Driver Two', status: 'active' },
        ] })
      case '/api/missions':
        return route.fulfill({ json: { missions: [
          { id: 'mission-1', vehicle_fleet_number: '3003', vehicle_plate_number: 'QA-123', vehicle_model: 'Not provided', status: 'completed' },
          { id: 'mission-2', vehicle_fleet_number: '6817', vehicle_plate_number: null, vehicle_model: 'Not provided', status: 'completed' },
        ] } })
      default:
        return route.fulfill({ json: [] })
    }
  })
  await page.goto('/missions')
  await page.getByRole('button', { name: 'New mission' }).click()
  const picker = page.getByRole('combobox', { name: 'Select Vehicle' })
  await expect(picker.getByRole('option')).toHaveText(['-- Select a vehicle --', '3003 - QA-123 · Driver: Driver One', '6817 · Driver: Driver Two'])
  const history = page.locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Mission History', exact: true }) })
    .getByRole('table')
  await expect(history.getByRole('cell', { name: '3003 - QA-123', exact: true })).toBeVisible()
  await expect(history.getByRole('cell', { name: '6817', exact: true })).toBeVisible()
  await expect(history.getByText('Not provided')).toHaveCount(0)
})
