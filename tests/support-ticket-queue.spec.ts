import { expect, test } from '@playwright/test'

test('the first invalid support submission shows all errors and focuses the first field', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 })
  await page.addInitScript(() => {
    localStorage.setItem('token', 'support-form-fixture')
    localStorage.setItem('user', JSON.stringify({
      id: 'fixture-staff', username: 'staff', role: 'supervisor', legalConsentAccepted: true,
    }))
  })
  let submissions = 0
  await page.route('**/api/**', async (route) => {
    if (!new URL(route.request().url()).pathname.startsWith('/api/support-tickets')) {
      await route.fulfill({ json: [] })
      return
    }
    if (route.request().method() === 'POST') submissions += 1
    await route.fulfill({ json: { items: [], total: 0 } })
  })

  await page.goto('/support')
  await page.getByRole('button', { name: 'New Ticket' }).click()
  const category = page.getByLabel('Category')
  await expect(category).toBeFocused()
  await page.getByRole('button', { name: 'Submit Ticket' }).click()
  await expect(category).toBeFocused()
  await expect(category).toHaveAccessibleDescription('Please select a category.')
  await expect(page.getByLabel('Subject')).toHaveAccessibleDescription('Subject is required.')
  await expect(page.getByLabel('Description')).toHaveAccessibleDescription('Description must be at least 10 characters.')
  expect(submissions).toBe(0)
})

for (const { width, theme } of [{ width: 1440, theme: 'dark' }, { width: 320, theme: 'light' }]) {
  test(`staff can find and act on support tickets at ${width}px in ${theme} mode`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript((theme) => {
      localStorage.setItem('sentinel-theme', theme)
      localStorage.setItem('token', 'support-queue-fixture')
      localStorage.setItem('user', JSON.stringify({
        id: 'fixture-staff', username: 'staff', email: 'staff@example.test',
        role: 'supervisor', legalConsentAccepted: true,
      }))
    }, theme)

    const tickets = Array.from({ length: 11 }, (_, index) => ({
      id: `ticket-${index}`,
      guard_id: index % 2 === 0 ? 'guard-a' : 'guard-b',
      requester_name: index % 2 === 0 ? 'Fixture Guard A' : 'Fixture Guard B',
      subject: index === 0 ? '[Equipment] Radio repair' : `Ticket ${index + 1}`,
      message: 'Details about the support request.',
      status: 'open',
      created_at: '2026-11-18T00:00:00Z',
    }))
    let failResolvedQuery = true

    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/guards') {
        await route.fulfill({ json: [
          { id: 'guard-a', username: 'guard-a', full_name: 'Fixture Guard A' },
          { id: 'guard-b', username: 'guard-b', full_name: 'Fixture Guard B' },
        ] })
      } else if (url.pathname === '/api/support-tickets/ticket-0/status') {
        expect(route.request().method()).toBe('PATCH')
        tickets[0].status = route.request().postDataJSON().status
        await route.fulfill({ json: tickets[0] })
      } else if (url.pathname === '/api/support-tickets') {
        const owner = url.searchParams.get('owner_id')
        const status = url.searchParams.get('status')
        if (status === 'resolved' && failResolvedQuery) {
          await route.fulfill({ status: 500, json: { error: 'Unable to load support tickets' } })
          return
        }
        const matches = tickets.filter(ticket => (!owner || ticket.guard_id === owner) && (!status || ticket.status === status))
        const offset = (Number(url.searchParams.get('page')) - 1) * 10
        await route.fulfill({ json: { total: matches.length, items: matches.slice(offset, offset + 10) } })
      } else {
        await route.fulfill({ json: [] })
      }
    })

    await page.goto('/support')
    const ownerFilter = page.getByRole('combobox', { name: 'View tickets for' })
    await expect(ownerFilter).toHaveValue('All tickets')
    const queue = page.getByRole('list', { name: 'Support tickets' })
    await expect(queue.getByRole('listitem')).toHaveCount(10)
    await expect(queue.getByText('Submitted by Fixture Guard A').first()).toBeVisible()
    await expect(queue.getByText('Submitted by Fixture Guard B').first()).toBeVisible()
    await page.screenshot({ path: info.outputPath(`ticket-queue-${width}.png`) })
    const pager = page.getByRole('navigation', { name: 'Support ticket pages' })
    await pager.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(queue.getByText('Ticket 11', { exact: true })).toBeVisible()
    await pager.getByRole('button', { name: 'Previous', exact: true }).click()

    const ticket = queue.getByRole('listitem').filter({ hasText: 'Radio repair' })
    await ticket.getByRole('button', { name: 'Start progress: Radio repair' }).click()
    await expect(ticket.getByText('In Progress')).toBeVisible()
    await expect(ticket.getByRole('button', { name: 'Start progress: Radio repair' })).toHaveCount(0)
    await ticket.getByRole('button', { name: /Radio repair Equipment/ }).click()
    await page.getByRole('button', { name: 'Resolve: Radio repair' }).click()
    await expect(page.getByText('This ticket has been resolved.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Resolve: Radio repair' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Back to tickets' }).click()
    await page.getByLabel('Status', { exact: true }).selectOption('resolved')
    const retry = page.getByRole('button', { name: 'Retry support tickets' })
    await expect(retry).toBeVisible()
    await expect(queue).toHaveCount(0)
    failResolvedQuery = false
    await retry.click()
    await expect(queue.getByRole('listitem')).toHaveCount(1)
    await expect(queue.getByText('Radio repair')).toBeVisible()
    await expect(page.getByRole('button', { name: 'New Ticket' })).toBeVisible()
    await ownerFilter.press('ArrowDown')
    await page.getByRole('option', { name: 'Fixture Guard B' }).click()
    await expect(queue.getByRole('listitem')).toHaveCount(5)
    await expect(queue.getByText('Submitted by Fixture Guard A')).toHaveCount(0)
    await ownerFilter.press('ArrowDown')
    await page.getByRole('option', { name: 'My tickets' }).click()
    await expect(page.getByRole('heading', { name: 'No support tickets' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'New Ticket' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}
