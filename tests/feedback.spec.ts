import { expect, test } from '@playwright/test'

const testUser = {
  id: 'superadmin-feedback-test',
  email: 'superadmin@example.test',
  username: 'superadmin',
  role: 'superadmin',
  fullName: 'Superadmin Feedback',
  legalConsentAccepted: true,
  mustChangePassword: false,
}

async function openAuthenticatedRoute(page: import('@playwright/test').Page, path: string) {
  await page.goto('/login')
  await page.evaluate((user) => {
    window.localStorage.setItem('token', 'eyJhbGciOiJub25lIn0.eyJleHAiOjQxMDI0NDQ4MDB9.signature')
    window.localStorage.setItem('user', JSON.stringify(user))
  }, testUser)
  await page.goto(path)
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await page.route('**/api/feedback/status', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ has_submitted: false }) }))
  await page.route('**/api/feedback', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify([{
      id: 'feedback-1',
      user_id: 'admin-1',
      user_name: 'Administrator',
      user_role: 'admin',
      rating: 5,
      comments: 'Clear workflow.',
      created_at: '2026-09-21T08:00:00Z',
    }]),
  }))
})

test('feedback stars are visibly filled after rating and for saved feedback', async ({ page }) => {
  await openAuthenticatedRoute(page, '/feedback')
  await page.getByRole('radio', { name: 'Rate 4 out of 5' }).check({ force: true })

  const selectedStar = page.getByRole('radio', { name: 'Rate 4 out of 5' }).locator('xpath=following-sibling::span/*[name()="svg"]')
  await expect(selectedStar).toHaveClass(/fill-current/)
  await expect(selectedStar).not.toHaveCSS('fill', 'none')

  await page.goto('/feedback-dashboard')
  const savedStars = page.getByLabel('5 out of 5 stars').locator('svg')
  await expect(savedStars).toHaveCount(5)
  await expect(savedStars.first()).toHaveClass(/fill-/)
  await expect(savedStars.first()).not.toHaveCSS('fill', 'none')
})

test('feedback keeps the draft when a successful HTTP response lacks a save confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 880 })
  await page.emulateMedia({ colorScheme: 'dark' })
  let submissions = 0
  await page.route('**/api/feedback', async route => {
    expect(route.request().method()).toBe('POST')
    expect(route.request().postDataJSON()).toEqual({ rating: 4, comments: 'A feedback draft.' })
    submissions += 1
    if (submissions === 1) return route.fulfill({ json: {} })
    return route.fulfill({ json: { id: 'saved-feedback' } })
  })

  await openAuthenticatedRoute(page, '/feedback')
  const rating = page.getByRole('radio', { name: 'Rate 4 out of 5' })
  await page.locator('label').filter({ has: rating }).click()
  const comments = page.getByRole('textbox', { name: 'Comments (optional)' })
  await comments.fill('A feedback draft.')
  const submit = page.getByRole('button', { name: 'Submit Feedback' })
  await submit.click()

  await expect(page.getByRole('alert')).toContainText('Could not confirm that feedback was saved.')
  await expect(page.getByRole('heading', { name: 'Feedback Received' })).toHaveCount(0)
  await expect(comments).toHaveValue('A feedback draft.')
  await expect(rating).toBeChecked()
  expect(submissions).toBe(1)
  await submit.click()
  await expect(page.getByRole('heading', { name: 'Feedback Received' })).toBeVisible()
  expect(submissions).toBe(2)
})

for (const width of [1440, 768]) {
  test(`feedback reports keep partial records readable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: width === 1440 ? 'dark' : 'light' })
    await page.route('**/api/feedback', route => route.fulfill({ json: [{
      id: 'partial-feedback',
      user_role: null,
      rating: null,
      comments: null,
      created_at: null,
    }] }))

    await openAuthenticatedRoute(page, '/feedback-dashboard')
    const records = width === 1440 ? page.getByRole('table') : page.getByRole('list', { name: 'Feedback submissions' })
    await expect(records.getByText('Unknown user')).toBeVisible()
    await expect(records.getByText('Unknown', { exact: true })).toBeVisible()
    await expect(records.getByText('Not recorded')).toBeVisible()
    await expect(records.getByText('No comment provided.')).toBeVisible()
    await expect(records.getByText('Unknown date')).toBeVisible()
    await expect(page.getByText('No ratings yet')).toBeVisible()
  })
}

for (const width of [1440, 320]) {
  test(`feedback submissions show at most 20 per page at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const records = Array.from({ length: 24 }, (_, index) => ({
      id: `feedback-${index}`,
      user_id: `user-${index}`,
      user_name: `Fixture user ${index + 1}`,
      user_role: 'guard',
      rating: index < 20 ? 5 : 1,
      comments: 'Fixture feedback',
      created_at: '2026-09-21T08:00:00Z',
    }))
    let available = records
    await page.route('**/api/feedback', route => route.fulfill({ json: available }))
    await openAuthenticatedRoute(page, '/feedback-dashboard')

    const summary = page.getByText('24 submissions · 4.3 / 5 average', { exact: true })
    const submissions = width === 1440 ? page.getByRole('table') : page.getByRole('list', { name: 'Feedback submissions' })
    const entries = submissions.getByText(/^Fixture user \d+$/)
    const pager = page.getByRole('navigation', { name: 'Feedback submission pages' })
    await expect(entries).toHaveCount(20)
    await expect(pager.getByRole('button', { name: 'Previous', exact: true })).toBeDisabled()
    await expect(summary).toBeVisible()

    await pager.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(entries).toHaveCount(4)
    await expect(entries.first()).toHaveText('Fixture user 21')
    await expect(pager.getByRole('button', { name: 'Next', exact: true })).toBeDisabled()
    await expect(summary).toBeVisible()

    available = records.slice(0, 20)
    await page.getByRole('button', { name: 'Check for new feedback' }).click()
    await expect(entries).toHaveCount(20)
    await expect(entries.first()).toHaveText('Fixture user 1')
    await expect(pager).toHaveCount(0)
  })
}
