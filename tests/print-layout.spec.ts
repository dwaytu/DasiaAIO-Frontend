import { expect, test, type Page, type Route } from '@playwright/test'
import { createRequire } from 'node:module'

const ExcelJS: typeof import('exceljs') = createRequire(import.meta.url)('exceljs')

const testUser = {
  id: 'admin-1',
  email: 'admin@example.com',
  username: 'admin',
  fullName: 'Test Administrator',
  role: 'admin',
  legalConsentAccepted: true,
}

const analyticsResponse = {
  overview: {
    total_guards: 2,
    active_guards: 1,
    total_missions: 2,
    completed_missions: 1,
    active_missions: 1,
    total_firearms: 2,
    allocated_firearms: 1,
    total_vehicles: 2,
    deployed_vehicles: 1,
  },
  performance_metrics: {
    mission_completion_rate: 50,
    average_mission_duration: 2,
    guard_attendance_rate: 25,
    firearm_availability_rate: 50,
    vehicle_utilization_rate: 50,
  },
  resource_utilization: {
    firearms_in_use: 1,
    firearms_available: 1,
    firearms_unavailable: 1,
    vehicles_deployed: 1,
    vehicles_available: 1,
    vehicles_unavailable: 1,
    guards_on_duty: 1,
    guards_available: 1,
    guards_unavailable: 0,
  },
  mission_stats: {
    total_missions_this_month: 2,
    completed_missions_this_month: 1,
    pending_missions: 1,
    average_guards_per_mission: 1,
    average_duration_hours: 2,
  },
  attendance_analytics: {
    period_days: 30,
    total_scheduled_shifts: 6,
    attended_shifts: 1,
    completed_shifts: 1,
    partial_shifts: 0,
    authorized_early_releases: 0,
    unresolved_shifts: 1,
    on_time_check_ins: 1,
    late_check_ins: 0,
    no_shows: 3,
    attendance_rate: 25,
  },
  attendance_trend: [{
    date: '2026-09-17',
    scheduled_shifts: 2,
    attended_shifts: 1,
    late_check_ins: 0,
    no_shows: 1,
  }, {
    date: '2026-09-18',
    scheduled_shifts: 1,
    attended_shifts: 0,
    late_check_ins: 0,
    no_shows: 0,
  }, {
    date: '2026-09-21',
    scheduled_shifts: 2,
    attended_shifts: 0,
    late_check_ins: 0,
    no_shows: 2,
  }, {
    date: '2026-09-23',
    scheduled_shifts: 1,
    attended_shifts: 0,
    late_check_ins: 0,
    no_shows: 0,
    unresolved_shifts: 1,
  }],
  evaluation_analytics: {
    period_days: 30,
    total_evaluations: 1,
    guards_evaluated: 1,
    average_rating: 4,
    low_rating_count: 0,
    rating_distribution: [1, 2, 3, 4, 5].map((rating) => ({ rating, count: rating === 4 ? 1 : 0 })),
  },
  evaluation_trend: [{ date: '2026-09-17', average_rating: 4, evaluation_count: 1 }],
}

function installSession(page: Page) {
  return page.addInitScript((user) => {
    localStorage.setItem('token', 'print-layout-test-token')
    localStorage.setItem('user', JSON.stringify(user))
    localStorage.setItem('dasi.toa.accepted.v1', 'accepted')
    localStorage.setItem('dasi.locationConsent.v1', 'accepted')
  }, testUser)
}

async function fulfillJson(route: Route, body: unknown) {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
}

test('analytics keeps printing disabled when a matching report is incomplete and can retry', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await installSession(page)
  let isIncomplete = true
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname !== '/api/analytics') return fulfillJson(route, [])
    const period = Object.fromEntries(url.searchParams)
    return fulfillJson(route, isIncomplete ? { overview: analyticsResponse.overview, period } : { ...analyticsResponse, period })
  })

  await page.goto('/analytics')
  await expect(page.getByText('Failed to load analytics data')).toBeVisible()
  const exportExcel = page.getByRole('button', { name: 'Export Excel' })
  await expect(exportExcel).toBeDisabled()
  const print = page.getByRole('button', { name: 'Print analytics report' })
  await expect(print).toBeDisabled()
  isIncomplete = false
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Operational snapshot' })).toBeVisible()
  await expect(print).toBeEnabled()
  await expect(exportExcel).toBeEnabled()
})

test('analytics keeps the displayed reporting period tied to loaded data', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 })
  await installSession(page)
  let failShortReport = true
  const selectedPeriod = { from: '2026-09-17', to: '2026-09-23' }
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname !== '/api/analytics') return fulfillJson(route, [])
    const period = Object.fromEntries(url.searchParams)
    if (period.from === selectedPeriod.from && period.to === selectedPeriod.to && failShortReport) {
      return route.fulfill({ status: 503, json: { error: 'Fixture report unavailable' } })
    }
    return fulfillJson(route, { ...analyticsResponse, period })
  })

  await page.goto('/analytics')
  const print = page.getByRole('button', { name: 'Print analytics report' })
  const exportExcel = page.getByRole('button', { name: 'Export Excel' })
  await expect(print).toBeEnabled()
  await expect(exportExcel).toBeEnabled()
  await page.getByLabel('From', { exact: true }).fill(selectedPeriod.to)
  await page.getByLabel('To', { exact: true }).fill(selectedPeriod.from)
  await page.getByRole('button', { name: 'Apply dates' }).click()
  await expect(page.getByRole('alert')).toHaveText('From must be on or before To.')
  await page.getByLabel('From', { exact: true }).fill(selectedPeriod.from)
  await page.getByLabel('To', { exact: true }).fill(selectedPeriod.to)
  await page.getByRole('button', { name: 'Apply dates' }).click()
  await expect(print).toBeDisabled()
  await expect(exportExcel).toBeDisabled()
  await expect(page.getByText(/Showing the report for/)).toBeVisible()
  failShortReport = false
  await page.getByRole('button', { name: 'Retry now' }).click()
  await expect(print).toBeEnabled()
  const [download] = await Promise.all([page.waitForEvent('download'), exportExcel.click()])
  expect(download.suggestedFilename()).toMatch(/^sentinel-analytics-2026-09-17-to-2026-09-23-\d{4}-\d{2}-\d{2}\.xlsx$/)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile((await download.path())!)
  expect(workbook.worksheets.map(({ name }) => name)).toEqual(['Summary', 'Daily attendance', 'Daily evaluations'])
  expect(workbook.getWorksheet('Summary')?.getCell('A2').value).toContain('Sep 17, 2026 – Sep 23, 2026 (PHT)')
  const attendance = workbook.getWorksheet('Daily attendance')!
  expect(attendance.getCell('A4').value).toEqual(new Date('2026-09-17'))
  expect(attendance.getCell('F4').value).toBe(0.5)
  expect(attendance.getCell('F4').numFmt).toBe('0.0%')
  expect(attendance.getCell('F5').value).toBeNull()
  expect(workbook.getWorksheet('Daily evaluations')?.getCell('B4').value).toBe(4)
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.analytics-print-heading')).toContainText('Sep 17, 2026 – Sep 23, 2026')
  await expect(page.locator('.analytics-print-heading')).toContainText('PHT')
})

test('analytics print view keeps report content compact and readable', async ({ page }) => {
  await installSession(page)
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/analytics') {
      await fulfillJson(route, { ...analyticsResponse, period: Object.fromEntries(url.searchParams) })
      return
    }

    await fulfillJson(route, [])
  })

  await page.goto('/analytics')
  await expect(page.getByRole('heading', { name: 'Operational snapshot' })).toBeVisible()
  const trend = page.getByRole('img', { name: /Guard Attendance Trend.*2 recorded dates, unassessed dates shaded/ })
  await expect(trend.locator('circle')).toHaveCount(2)
  await expect(trend.locator('line[stroke-dasharray]')).toHaveCount(1)
  await expect(trend.locator('rect')).toHaveCount(2)
  const outcomes = page.getByText('Awaiting review', { exact: true }).filter({ visible: true })
  const breakdown = page.getByRole('heading', { name: 'Guard Attendance Breakdown' }).locator('xpath=ancestor::section[1]')
  const viewData = breakdown.locator('summary')
  await expect(outcomes).toHaveCount(0)
  await viewData.click()
  await expect(outcomes).toHaveCount(1)
  await viewData.click()
  await expect(outcomes).toHaveCount(0)

  await page.emulateMedia({ media: 'print' })

  await expect(page.locator('.analytics-print-heading')).toBeVisible()
  await expect(page.locator('.analytics-screen-hero')).toBeHidden()
  await expect(page.getByText('SENTINEL Operational Analytics')).toHaveCSS('color', 'rgb(0, 0, 0)')
  await expect(page.getByLabel('Operational summary').first()).toHaveCSS('display', 'grid')
  await expect(page.locator('.analytics-report-grid').first()).toHaveCSS('grid-template-columns', /^\S+ \S+$/)
  await expect(page.getByLabel('Operational summary').first().locator('svg').first()).toBeHidden()
  await expect(outcomes).toHaveCount(1)
})

test('DTR print view identifies the report and excludes internal guard UUIDs', async ({ page }) => {
  await installSession(page)
  await page.route('**/api/**', async (route) => {
    if (new URL(route.request().url()).pathname === '/api/attendance/dtr') {
      await fulfillJson(route, {
        total: 1,
        page: 1,
        pageSize: 50,
        items: [{
          shiftId: 'shift-1',
          guardId: '9d8b8278-c60e-64322-a275-cc3af019e4bb',
          guardName: 'Guard One',
          clientSite: 'DSIA - Tagum',
          scheduledStart: '2026-09-17T02:45:00.000Z',
          scheduledEnd: '2026-09-17T10:45:00.000Z',
          actualCheckIn: null,
          actualCheckOut: null,
          lateMinutes: 0,
          totalHours: null,
          status: 'scheduled',
        }],
      })
      return
    }

    await fulfillJson(route, [])
  })

  await page.goto('/dtr')
  await expect(page.getByRole('table')).toBeVisible()
  await expect(page.getByRole('table').getByText('Guard One', { exact: true })).toBeVisible()
  await expect(page.getByRole('table').getByText('9d8b8278-c60e-64322-a275-cc3af019e4bb')).toBeHidden()
  const columnsFit = await page.locator('.dtr-print-table-wrap').evaluate((element) => element.scrollWidth <= element.clientWidth + 1)
  expect(columnsFit).toBe(true)

  await page.emulateMedia({ media: 'print' })

  await expect(page.locator('.dtr-print-heading')).toBeVisible()
  await expect(page.getByText('Daily Time Record').last()).toBeVisible()
  await expect(page.locator('.dtr-print-guard-id')).toBeHidden()
  await expect(page.getByRole('table')).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Status' })).toBeVisible()
})
