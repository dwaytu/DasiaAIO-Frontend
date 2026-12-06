import { expect, test, type Page } from '@playwright/test'

const shifts = [
  { id: 'completed-1', site: 'Alpha post', time: '08:00', status: 'completed' },
  { id: 'completed-2', site: 'Bravo post', time: '09:00', status: 'completed' },
  { id: 'completed-3', site: 'Charlie post', time: '10:00', status: 'completed' },
  { id: 'attention', site: 'Needs cover post', time: '17:00', status: 'cancelled' },
].map(({ id, site, time, status }) => ({
  id,
  client_site: site,
  start_time: `2026-11-18T${time}:00+08:00`,
  end_time: '2026-11-18T18:00:00+08:00',
  status,
}))

async function installFixtures(page: Page, theme?: 'dark' | 'light') {
  await page.addInitScript((fixtureTheme) => {
    if (fixtureTheme) localStorage.setItem('sentinel-theme', fixtureTheme)
    localStorage.setItem('token', 'sentinel-browser-fixture')
    localStorage.setItem('user', JSON.stringify({
      id: 'qa-superadmin', username: 'qa', email: 'qa@example.test',
      role: 'superadmin', legalConsentAccepted: true,
    }))
  }, theme)
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/guard-replacement/shifts') {
      await route.fulfill({ json: { total: shifts.length, page: 1, pageSize: 200, shifts } })
    } else if (path === '/api/audit/logs') {
      await route.fulfill({ json: { items: [], meta: { total: 0, page: 1 } } })
    } else if (path === '/api/audit/anomalies') {
      await route.fulfill({ json: { anomalies: [{ type: 'failed_burst', severity: 'high', actorName: 'Fixture actor', failedCount: 12 }] } })
    } else if (path === '/api/firearm-allocations/summary') {
      await route.fulfill({ json: {
        totalFirearms: 3, totalAllocationRecords: 5, activeCustody: 1, returnedAllocations: 2,
        verifiedActiveCustody: null, importedOrUnverifiedAllocations: 4,
        registerBreakdown: [
          { origin: 'application', active: 1, returned: 0, unverified: 0 },
          { origin: 'presentation', active: 0, returned: 1, unverified: 0 },
          { origin: 'imported', active: 0, returned: 1, unverified: 2 },
        ],
        availableFirearms: 1, custodyReviewFirearms: 1, eligibleGuards: 0, activeApprovedGuards: 2,
        guardsWithActivePermit: 1, guardsWithValidFirearmsTraining: 1,
      } })
    } else if (path === '/api/firearm-allocations/eligible-guards') {
      await route.fulfill({ json: { total: 0, guards: [] } })
    } else if (path === '/api/firearm-allocations') {
      const allocations = Array.from({ length: 5 }, (_, index) => ({
        id: `fixture-custody-${index}`, guardId: 'fixture-guard', firearmId: 'fixture-asset',
        guardName: 'Fixture guard', firearmSerialNumber: 'FIXTURE', allocationDate: '2026-11-18T00:00:00Z',
        status: index === 0 ? 'active' : index <= 2 ? 'returned' : 'imported',
      }))
      const status = new URL(route.request().url()).searchParams.get('status')
      const matches = allocations.filter((allocation) => !status || allocation.status === status)
      await route.fulfill({ json: { total: matches.length, allocations: matches } })
    } else {
      await route.fulfill({ json: [] })
    }
  })
}

const calendarLayouts = [1440, 768, 390, 320].flatMap(width =>
  (['dark', 'light'] as const).map(theme => ({ width, theme })),
)

for (const { width, theme } of calendarLayouts) {
  test(`selected-date agenda filters and pages at ${width}px in ${theme} mode`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.clock.setFixedTime(new Date('2026-11-18T04:00:00Z'))
    await installFixtures(page, theme)
    await page.goto('/calendar')
    await expect(page.getByRole('region', { name: 'Calendar updates' })).toHaveCount(0)
    const scheduleOptions = page.getByText('Schedule options', { exact: true })
    const refresh = page.getByRole('button', { name: 'Check for schedule updates' })
    await expect(refresh).toBeHidden()
    await scheduleOptions.press('Enter')
    await expect(refresh).toBeVisible()
    await scheduleOptions.press('Enter')
    await expect(refresh).toBeHidden()
    const viewSwitcher = page.getByRole('group', { name: 'Calendar view' })
    const calendarView = viewSwitcher.getByRole('button', { name: 'Calendar', exact: true })
    const listView = viewSwitcher.getByRole('button', { name: 'List', exact: true })
    await expect(calendarView).toHaveAttribute('aria-pressed', 'true')
    await listView.press('Enter')
    await expect(listView).toHaveAttribute('aria-pressed', 'true')
    await calendarView.press('Enter')
    if (width < 768) await page.getByRole('button', { name: 'Filters', exact: true }).click()
    const eventTypes = page.getByRole('group', { name: 'Calendar event filters' })
    const showAll = eventTypes.getByRole('button', { name: 'Show All' })
    await expect(showAll).toHaveAttribute('aria-pressed', 'true')
    const filterButtons = eventTypes.getByRole('button')
    const filterWidths = await filterButtons.evaluateAll(buttons =>
      buttons.map(button => button.getBoundingClientRect().width),
    )
    const selectedBorder = await showAll.evaluate(button => getComputedStyle(button).borderTopColor)
    const selectedBackground = await showAll.evaluate(button => getComputedStyle(button).backgroundColor)
    await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`))
    await expect(eventTypes.getByRole('button', { name: 'Guard Shift' })).not.toHaveCSS('border-top-color', selectedBorder)
    for (const label of ['Guard Shift', 'Armored Car Trip', 'Mission', 'Maintenance']) {
      const eventType = eventTypes.getByRole('button', { name: label, exact: true })
      await eventType.click()
      await expect(eventType).toHaveAttribute('aria-pressed', 'true')
      await expect(showAll).toHaveAttribute('aria-pressed', 'false')
      await expect(eventType).toHaveCSS('border-top-color', selectedBorder)
      await expect(eventType).toHaveCSS('background-color', selectedBackground)
      await expect(eventType.locator('svg.lucide-check')).toBeVisible()
      if (label === 'Mission' && (width === 1440 || width === 320)) {
        await eventTypes.screenshot({ path: info.outputPath(`event-filters-${width}-${theme}.png`) })
      }
      expect(await filterButtons.evaluateAll(buttons =>
        buttons.map(button => button.getBoundingClientRect().width),
      )).toEqual(filterWidths)
      if (width < 768) {
        const filterToggle = page.getByRole('button', { name: `Filters: ${label}`, exact: true })
        await filterToggle.press('Enter')
        await expect(filterToggle).toHaveAttribute('aria-expanded', 'false')
        await expect(eventTypes).toBeHidden()
        await filterToggle.press('Enter')
        await expect(eventType).toHaveAttribute('aria-pressed', 'true')
      }
    }
    await eventTypes.getByRole('button', { name: 'Maintenance' }).press('Space')
    await expect(showAll).toHaveAttribute('aria-pressed', 'true')
    await eventTypes.getByRole('button', { name: 'Guard Shift' }).click()
    await showAll.click()
    await expect(showAll).toHaveAttribute('aria-pressed', 'true')
    if (width < 768) await page.getByRole('button', { name: 'Filters', exact: true }).click()
    for (const label of ['Previous month', 'Next month']) {
      const target = await page.getByRole('button', { name: label }).boundingBox()
      expect(target?.width).toBeGreaterThanOrEqual(44)
      expect(target?.height).toBeGreaterThanOrEqual(44)
    }
    const heading = page.getByRole('heading', { level: 1, name: 'Calendar', exact: true })
    const titleText = await heading.evaluate((element) => {
      const text = document.createRange()
      text.selectNodeContents(element)
      const { left, right, top, bottom } = text.getBoundingClientRect()
      return { left, right, top, bottom }
    })
    const themeButton = await page.getByRole('button', { name: /Switch to (dark|light) mode/ }).boundingBox()
    expect(themeButton).not.toBeNull()
    const overlapsThemeButton = themeButton && titleText.right > themeButton.x && titleText.left < themeButton.x + themeButton.width
      && titleText.bottom > themeButton.y && titleText.top < themeButton.y + themeButton.height
    expect(overlapsThemeButton).toBe(false)
    const pager = page.getByRole('navigation', { name: 'Selected date agenda pages' })
    const agenda = page.getByRole('region', { name: /November 18/ })
    const entries = agenda.getByRole('button').filter({ hasText: 'post' })
    await expect(entries).toHaveCount(3)
    await expect(entries.first()).toContainText('Needs cover post')
    await expect(pager.getByRole('button', { name: 'Previous' })).toBeDisabled()
    if (width < 768) await expect(page.getByLabel('Agenda date')).toBeVisible()
    await agenda.getByLabel('Event status').scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`agenda-${width}.png`) })
    const next = pager.getByRole('button', { name: 'Next' })
    await next.scrollIntoViewIfNeeded()
    await expect(pager).toBeInViewport()
    await page.screenshot({ path: info.outputPath(`pagination-${width}.png`) })
    await next.focus()
    await page.keyboard.press('Enter')
    await expect(entries).toHaveCount(1)
    await expect(entries.first()).toContainText('Charlie post')
    await agenda.getByLabel('Event status').selectOption('attention')
    await expect(pager).toContainText('Page 1 of 1')
    await expect(entries.first()).toContainText('Needs cover post')
    await agenda.getByLabel('Event status').selectOption('scheduled')
    await expect(agenda.getByText('No matching events')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}

test('audit keeps the activity view while hiding anomaly signal details', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installFixtures(page)
  const anomalies = page.waitForResponse((response) => response.url().includes('/api/audit/anomalies'))
  await page.goto('/audit')
  await anomalies
  await expect(page.getByRole('heading', { name: 'Activity Heatmap (Hour of Day)' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Anomaly Signals' })).toHaveCount(0)
  await expect(page.getByText('Fixture actor')).toHaveCount(0)
  await page.getByRole('button', { name: /^Filters/ }).click()
  await expect(page.getByRole('option', { name: 'Scenario activity' })).toHaveAttribute('value', 'capstone_seed')
})

test('the allocation register explains why historical records do not imply new issuance eligibility', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installFixtures(page)
  await page.goto('/allocation')
  await expect(page.getByText('Eligible for new issuance', { exact: true })).toBeVisible()
  await expect(page.getByText('Imported or unverified records', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Verified active custody', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('table', { name: 'Register by origin and status' })).toHaveCount(0)
  await expect(page.getByText('No guards currently meet the issuance requirements.', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Allocate firearm' })).toBeDisabled()
  await page.getByLabel('Filter allocations by status').selectOption('imported')
  await expect(page.getByRole('list', { name: 'Allocation register' }).getByText('Import record', { exact: true })).toHaveCount(2)
})

test('a qualified fixture guard can select an inert training asset and confirm in isolation', async ({ page }) => {
  await installFixtures(page)
  const summary = {
    totalFirearms: 1, totalAllocationRecords: 0, activeCustody: 0, returnedAllocations: 0,
    availableFirearms: 1, custodyReviewFirearms: 0, importedAllocations: 0, eligibleGuards: 1,
    activeApprovedGuards: 1, guardsWithActivePermit: 1, guardsWithValidFirearmsTraining: 1,
  }
  await page.route('**/api/firearm-allocations/summary', (route) => route.fulfill({ json: summary }))
  await page.route('**/api/firearm-allocations/eligible-guards?*', (route) => route.fulfill({ json: {
    total: 1, guards: [{ id: 'fixture-qualified', fullName: 'Fixture qualified guard' }],
  } }))
  await page.route('**/api/firearms?*', (route) => route.fulfill({ json: {
    firearms: [{ id: 'fixture-inert', model: 'Inert training asset', serialNumber: 'FIXTURE-ONLY', status: 'available' }],
  } }))
  await page.route('**/api/firearm-allocation/issue', (route) => {
    expect(route.request().postDataJSON()).toEqual({ guardId: 'fixture-qualified', firearmId: 'fixture-inert' })
    return route.fulfill({ status: 201, json: { id: 'fixture-allocation' } })
  })

  await page.goto('/allocation')
  await page.getByRole('button', { name: 'Allocate firearm' }).click()
  const form = page.getByRole('dialog', { name: 'Allocate firearm' })
  await form.getByRole('combobox', { name: 'Eligible guard' }).fill('Fixture qualified')
  await form.getByRole('option', { name: /Fixture qualified guard/ }).click()
  await form.getByLabel('Available firearm').selectOption('fixture-inert')
  await form.getByRole('button', { name: 'Allocate firearm' }).click()
  await expect(page.getByText('Firearm allocated successfully.')).toBeVisible()
})
