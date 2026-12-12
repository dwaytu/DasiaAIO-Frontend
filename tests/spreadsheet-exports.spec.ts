import { expect, test, type Page } from '@playwright/test'
import { createRequire } from 'node:module'

const ExcelJS: typeof import('exceljs') = createRequire(import.meta.url)('exceljs')

test.use({ serviceWorkers: 'block' })

test('MDR admins can review a batch with final decisions reserved for superadmins', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.addInitScript(() => {
    localStorage.setItem('token', 'admin-mdr-fixture')
    localStorage.setItem('user', JSON.stringify({
      id: 'admin-1', role: 'admin', username: 'Fixture admin', legalConsentAccepted: true,
    }))
  })
  const path = '/api/mdr/batches/admin-review-fixture'
  await page.route('**/api/**', async (route) => {
    switch (new URL(route.request().url()).pathname) {
      case path:
        return route.fulfill({ json: {
          id: 'admin-review-fixture', filename: 'admin-review.xlsx', report_month: '2026-12', uploaded_by: 'Fixture admin',
          status: 'reviewing', notes: 'resource_workbook', total_rows: 1, matched_rows: 1, created_at: '2026-12-01T00:00:00Z',
        } })
      case `${path}/review`:
        return route.fulfill({ json: { items: [], total: 0 } })
      default:
        return route.fulfill({ json: [] })
    }
  })

  await page.goto('/mdr-import/admin-review-fixture')
  await expect(page.getByText(/Review the proposed changes below/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save approved records' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Reject Batch' })).toHaveCount(0)
})

test('MDR verifies a lost commit receipt without submitting the batch twice', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('token', 'spreadsheet-fixture')
    localStorage.setItem('user', JSON.stringify({
      id: 'superadmin-1', role: 'superadmin', username: 'Reviewer', legalConsentAccepted: true,
    }))
  })
  const path = '/api/mdr/batches/commit-fixture'
  let status = 'reviewing'
  let statusAvailable = true
  let commits = 0
  await page.route('**/api/**', async (route) => {
    switch (new URL(route.request().url()).pathname) {
      case path:
        if (!statusAvailable) return route.fulfill({ status: 503, json: {} })
        return route.fulfill({ json: {
          id: 'commit-fixture', filename: 'fixture.xlsx', report_month: '2026-12', uploaded_by: 'Fixture reviewer',
          status, notes: 'resource_workbook', total_rows: 1, matched_rows: 1, created_at: '2026-12-01T00:00:00Z',
        } })
      case `${path}/review`:
        return route.fulfill({ json: { items: [], total: 0 } })
      case `${path}/commit`:
        commits += 1
        status = 'committed'
        statusAvailable = false
        return route.abort()
      default:
        return route.fulfill({ json: [] })
    }
  })

  await page.goto('/mdr-import/commit-fixture')
  const save = page.getByRole('button', { name: 'Save approved records' })
  await save.click()
  const unknown = page.getByRole('dialog', { name: 'Could not confirm whether the batch was saved' })
  await expect(unknown).toBeVisible()
  await unknown.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(save).toBeDisabled()
  statusAvailable = true
  await page.getByRole('button', { name: 'Check batch status' }).click()
  const success = page.getByRole('dialog', { name: 'Resource updates saved' })
  await expect(success.getByText('1 resource record updated.')).toBeVisible()
  await success.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(save).toBeDisabled()
  expect(commits).toBe(1)
})

test('MDR validates a row decision and keeps rejected batches read-only', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('token', 'mdr-row-fixture')
    localStorage.setItem('user', JSON.stringify({
      id: 'admin-1', role: 'admin', username: 'Fixture reviewer', legalConsentAccepted: true,
    }))
  })
  const path = '/api/mdr/batches/row-fixture'
  let status = 'reviewing'
  let writes = 0
  await page.route('**/api/**', async (route) => {
    switch (new URL(route.request().url()).pathname) {
      case path:
        return route.fulfill({ json: {
          id: 'row-fixture', filename: 'row-fixture.xlsx', report_month: '2026-12', uploaded_by: 'Reviewer',
          status, total_rows: 1, error_rows: 1, created_at: '2026-12-01T00:00:00Z',
        } })
      case `${path}/review`:
        return route.fulfill({ json: { items: [{
          id: 'row-4', sheet_name: 'ROSTER', row_number: 4, match_status: 'error',
        }], total: 1 } })
      case '/api/mdr/staging/row-4/resolve':
        writes += 1
        return route.fulfill({ json: { status: 'resolved' } })
      default:
        return route.fulfill({ json: [] })
    }
  })
  await page.goto('/mdr-import/row-fixture')
  const row = page.getByRole('row').filter({ hasText: 'ROSTER #4' })
  await row.getByLabel('Resolution for ROSTER row 4').selectOption('ignored')
  await row.getByRole('button', { name: 'Apply Decision' }).click()
  await expect(row.getByLabel('Resolution note for ROSTER row 4')).toBeFocused()
  await expect(page.getByText('Enter a resolution note for ROSTER row 4.')).toBeVisible()
  expect(writes).toBe(0)

  status = 'rejected'
  await page.reload()
  await expect(row.getByText('Batch closed for changes')).toBeVisible()
  await expect(row.getByRole('combobox')).toHaveCount(0)
  await expect(row.getByRole('button', { name: 'Apply Decision' })).toHaveCount(0)
})

const mdrCsv = [
  'SENTINEL MDR RESOURCE EXPORT',
  '',
  'GUARDS',
  '"ID","Full Name","Username","Email","Phone","Guard Number","License Number","License Expiry","Status"',
  '"guard-1","Sample Guard, Jr.","sample","sample@example.test","09170000000","0017","=1+1","2027-02-03","active"',
  '',
  'FIREARMS',
  '"ID","Name","Serial Number","Model","Caliber","Status","License Validity","License Registration Name","Vault Status"',
  '"firearm-1","Record","000001","Model","Test","available","2027-03-04","Agency","stored"',
  '',
  'VEHICLES',
  '"ID","A/C Number","Plate Number","VIN","Model","Manufacturer","Capacity (kg)","Passenger Capacity","Status","Registration Expiry","Insurance Expiry"',
  '"vehicle-1","0069","QA-123","00123456","Model","Manufacturer","1750.5","4","active","2027-04-05",""',
].join('\n')

async function openReport(page: Page, path: string, endpoint: string, response: unknown) {
  await page.addInitScript(() => {
    localStorage.setItem('token', 'spreadsheet-fixture')
    localStorage.setItem('user', JSON.stringify({
      id: 'superadmin-1', username: 'Reviewer', role: 'superadmin', legalConsentAccepted: true,
    }))
  })
  await page.route('**/api/**', (route) => {
    if (new URL(route.request().url()).pathname !== endpoint) return route.fulfill({ json: [] })
    return typeof response === 'string'
      ? route.fulfill({ contentType: 'text/csv', body: response })
      : route.fulfill({ json: response })
  })
  await page.goto(path)
}

async function getWorkbook(page: Page, label = 'Export Excel') {
  const button = page.getByRole('button', { name: label, exact: true })
  await expect(button).toBeEnabled()
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile((await download.path())!)
  return workbook
}

test('DTR exports Manila timestamps, numeric hours, and the current page', async ({ page }) => {
  await openReport(page, '/dtr', '/api/attendance/dtr', {
    page: 1, pageSize: 50, total: 51,
    items: [{
      shiftId: 'shift-1', guardName: 'Sample Guard with a long surname', guardId: '000001',
      clientSite: 'Main Branch', scheduledStart: '2026-11-28T20:30:00Z', scheduledEnd: '2026-11-29T04:30:00Z',
      totalHours: 0.06, lateMinutes: 2, status: 'completed',
    }],
  })

  const workbook = await getWorkbook(page)
  const sheet = workbook.getWorksheet('Attendance records')!
  expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 3, xSplit: 2 })
  expect(sheet.autoFilter).toBe('A3:M4')
  expect(sheet.getColumn(1).width).toBeGreaterThan(28)
  expect(sheet.getCell('A3').font.bold).toBe(true)
  expect(sheet.getCell('A4').fill).toMatchObject({ fgColor: { argb: 'FFF0F6FA' } })
  expect(sheet.getCell('D4').value).toEqual(new Date('2026-11-29T04:30:00Z'))
  expect(sheet.getCell('D4').numFmt).toBe('dd mmm yyyy hh:mm')
  expect(sheet.getCell('F4').value).toBeNull()
  expect(sheet.getCell('K4').value).toBe(0.06)
  expect(sheet.getCell('M4').value).toBe('000001')
  expect(sheet.getCell('A2').value).toContain('Page 1 of 2 | 51 matching records')
})

test('guard performance uses a numeric percentage and blank unrated averages', async ({ page }) => {
  await openReport(page, '/performance', '/api/analytics/guard-performance-report', {
    period: { from: '2026-11-01', to: '2026-11-30' },
    summary: {
      totalGuards: 1, averageAttendanceRate: 80, totalLateCheckIns: 0, totalCompletedShifts: 4,
      totalNoShows: 1, totalIncidentReports: 0, averageClientRating: 0, averageMeritScore: 87, totalReplacementFrequency: 0,
    },
    guards: [{
      guardId: 'guard-1', guardName: 'Sample Guard', totalShifts: 5, attendedShifts: 4, completedShifts: 4,
      attendanceRate: 80, lateCheckIns: 0, noShows: 1, incidentReportsSubmitted: 0, averageClientRating: 0,
      evaluationCount: 0, meritScore: 87, replacementFrequency: 0, shiftsReplaced: 0,
    }],
  })
  const sheet = (await getWorkbook(page)).getWorksheet('Guard performance')!
  expect(sheet.getCell('B4').value).toBe(0.8)
  expect(sheet.getCell('B4').numFmt).toBe('0.0%')
  expect(sheet.getCell('I4').value).toBeNull()
  expect(sheet.getCell('K4').value).toBe(87)
})

test('guard license compliance exports date cells and license identifiers', async ({ page }) => {
  await openReport(page, '/guards/compliance', '/api/guards/compliance-report', {
    total: 1, page: 1, pageSize: 50, summary: { totalGuards: 1, compliant: 1, expired: 0, expiringSoon: 0, noLicense: 0 },
    items: [{ guardId: 'guard-1', guardName: 'Sample Guard', licenseNumber: '00042',
      licenseIssuedDate: '2026-02-03', licenseExpiryDate: '2027-02-03', licenseDaysRemaining: 10, complianceStatus: 'compliant' }],
  })
  const sheet = (await getWorkbook(page)).getWorksheet('Guard license compliance')!
  expect(sheet.getCell('C4').value).toBe('00042')
  expect(sheet.getCell('E4').value).toEqual(new Date('2027-02-03'))
  expect(sheet.getCell('F4').value).toBe(10)
})

test('firearm compliance keeps serial numbers as text and permit dates sortable', async ({ page }) => {
  await openReport(page, '/firearms/compliance', '/api/firearms/compliance-report', {
    total: 1, page: 1, pageSize: 50, summary: { totalFirearms: 1 },
    items: [{ firearmId: 'firearm-1', serialNumber: '0000012345', model: 'Sample', caliber: '.38',
      firearmStatus: 'available', permitStatus: 'valid', permitExpiryDate: '2027-03-04', complianceStatus: 'compliant' }],
  })
  const sheet = (await getWorkbook(page)).getWorksheet('Firearm compliance')!
  expect(sheet.getCell('A4').value).toBe('0000012345')
  expect(sheet.getCell('G4').value).toEqual(new Date('2027-03-04'))
})

test('MDR separates resources into three sheets and preserves text identifiers', async ({ page }) => {
  await openReport(page, '/mdr-import', '/api/mdr/export', mdrCsv)
  const workbook = await getWorkbook(page, 'Export current records')
  expect(workbook.worksheets.map(({ name }) => name)).toEqual(['Guards', 'Firearms', 'Vehicles'])
  const guards = workbook.getWorksheet('Guards')!
  expect(guards.getCell('B4').value).toBe('Sample Guard, Jr.')
  expect(guards.getCell('E4').value).toBe('09170000000')
  expect(guards.getCell('F4').value).toBe('0017')
  expect(guards.getCell('G4').value).toBe('=1+1')
  expect(guards.getCell('H4').value).toEqual(new Date('2027-02-03'))
  expect(workbook.getWorksheet('Firearms')?.getCell('C4').value).toBe('000001')
  expect(workbook.getWorksheet('Vehicles')?.getCell('G4').value).toBe(1750.5)
})
