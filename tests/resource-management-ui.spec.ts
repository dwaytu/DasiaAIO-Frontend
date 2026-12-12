import { expect, test } from '@playwright/test'
import { createRequire } from 'node:module'

const ExcelJS: typeof import('exceljs') = createRequire(import.meta.url)('exceljs')

test.use({ serviceWorkers: 'block' })

const guardEmail = 'operations.supervisor.with.a.long.identifier.and.domain@example.test'
const firearmSerial = 'LONG-FIREARM-REGISTER-SERIAL-NUMBER-00000000001'
const plate = 'LONG-FLEET-REGISTRATION-NUMBER-00000000001'
const siteName = 'International Operations North Gate and Service Checkpoint'
const exportKinds = ['guards', 'accounts', 'firearms', 'vehicles', 'client_sites']
const tabLabels = ['Guards', 'Accounts', 'Firearms', 'Vehicles', 'Client Sites']

for (const theme of ['dark', 'light']) {
  test(`People & Resources preserves tab, export, and register behavior in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 600 })
    await page.addInitScript((theme) => {
      localStorage.setItem('token', 'resource-ui-fixture')
      localStorage.setItem('user', JSON.stringify({ id: 'admin-1', username: 'Fixture', role: 'admin', legalConsentAccepted: true }))
      localStorage.setItem('dasi.locationConsent.v1', 'declined')
      localStorage.setItem('sentinel-theme', theme)
    }, theme)
    const fixtures: Record<string, unknown> = {
      '/api/users': { users: [{ id: 'guard-1', username: 'fixture-guard', full_name: 'Fixture Guard', email: guardEmail, role: 'guard', guard_code: 'G-LONG-01' }], total: 1 },
      '/api/firearms': { firearms: [{ id: 'firearm-1', serialNumber: firearmSerial, model: 'Fixture Model', caliber: 'Fixture caliber', status: 'available' }], total: 1 },
      '/api/armored-cars': [{ id: 'vehicle-1', license_plate: 'Fleet 1', plate_number: plate, status: 'available' }],
      '/api/tracking/map-data': { clientSites: [{ id: 'site-1', name: siteName, address: 'Fixture Address', latitude: 7.4478, longitude: 125.8078, isActive: true }], trackingPoints: [] },
      '/api/tracking/geofences': { zones: [] },
    }
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path.startsWith('/api/mdr/resource-workbook/')) return route.fulfill({ json: [
        { id: 'fixture-record', revision: 'fixture-revision', name: 'Fixture name', detail: 'Fixture detail', reference: 'Fixture reference', context: 'Fixture state', extra: 'Fixture extra' },
      ] })
      return route.fulfill({ json: fixtures[path] ?? [] })
    })
    await page.goto('/manage')
    const tabs = page.getByRole('tablist', { name: 'Resource tabs' })
    const guards = tabs.getByRole('tab', { name: 'Guards' })
    const tab = (name: string) => tabs.getByRole('tab', { name, exact: true })
    const panel = (name: string) => page.getByRole('tabpanel', { name, exact: true })
    await expect(guards).toHaveAttribute('aria-selected', 'true')
    await guards.focus()
    await guards.press('End')
    await expect(tab('Client Sites')).toBeFocused()
    await expect(guards).toHaveAttribute('aria-selected', 'true')
    await tab('Client Sites').press('ArrowRight')
    await expect(guards).toBeFocused()
    await guards.press('ArrowLeft')
    await expect(tab('Client Sites')).toBeFocused()
    await tab('Client Sites').press('Space')
    await expect(panel('Client Sites')).toBeVisible()
    await expect(tabs.locator('[tabindex="0"]')).toHaveCount(1)

    for (const [index, name] of tabLabels.entries()) {
      await tab(name).click()
      await expect(panel(name)).toHaveAttribute('id', (await tab(name).getAttribute('aria-controls'))!)
      const request = page.waitForRequest((entry) => new URL(entry.url()).pathname === `/api/mdr/resource-workbook/${exportKinds[index]}`)
      const download = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Export Excel' }).click()
      expect((await request).method()).toBe('GET')
      const exported = await download
      expect(exported.suggestedFilename()).toMatch(new RegExp(`^sentinel-mdr-${exportKinds[index].replace(/_/g, '-')}-[0-9]{4}-[0-9]{2}-[0-9]{2}\\.xlsx$`))
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.readFile((await exported.path())!)
      expect(workbook.getWorksheet(name)?.getCell('A4').value).toBe('Fixture reference')
    }

    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 640 : 900 })
      for (const [name, identifier, action] of [
        ['Guards', guardEmail, /View details for Fixture Guard/],
        ['Firearms', firearmSerial, /^Edit$/],
        ['Vehicles', plate, /^Edit$/],
        ['Client Sites', siteName, /^Edit$/],
      ] as const) {
        await tab(name).click()
        const activePanel = panel(name)
        await expect(activePanel.getByText(identifier, { exact: true }).filter({ visible: true })).toBeVisible()
        await expect(activePanel.getByRole('button', { name: action })).toBeVisible()
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      }
    }
  })
}
