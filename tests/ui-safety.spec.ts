import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

test.use({ serviceWorkers: 'block' })

test('offline SOS confirms the save and leaves emergency controls reachable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 })
  await page.context().grantPermissions(['geolocation'])
  await page.context().setGeolocation({ latitude: 7.447, longitude: 125.809, accuracy: 10 })
  await openWorkspace(page, 'guard', '/overview', 'dark', async (page) => {
    await page.route('**/api/incidents', (route) => route.request().method() === 'POST'
      ? route.abort('internetdisconnected')
      : route.fulfill({ json: [] }))
  })
  await expect(page.getByRole('region', { name: 'Guard mission workspace' })).toBeVisible()
  await page.context().setOffline(true)
  await expect(page.getByText('No connection', { exact: true })).toBeVisible()
  const sos = page.getByRole('button', { name: /Emergency SOS/i })
  await sos.click({ delay: 1300 })
  const receipt = page.getByRole('status').filter({ hasText: 'SOS waiting to send' })
  await expect(receipt).toBeVisible()
  const contacts = page.getByRole('navigation', { name: 'Emergency contacts' }).getByRole('link')
  await expect(contacts).not.toHaveCount(0)

  for (const control of [sos, ...await contacts.all()]) {
    const target = await control.evaluate((element) => {
      const { left, top, width, height } = element.getBoundingClientRect()
      return {
        height,
        width,
        reachable: element.contains(document.elementFromPoint(left + width / 2, top + height / 2)),
      }
    })
    expect(target.reachable).toBe(true)
    expect(target.width).toBeGreaterThanOrEqual(44)
    expect(target.height).toBeGreaterThanOrEqual(44)
  }

  await expect(receipt).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('sos-saved-offline.png') })
})

test('mobile sign-in distinguishes password recovery steps and returns keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/forgot-password') return route.fulfill({ json: {} })
    if (path === '/api/verify-reset-code') return route.fulfill({ json: {} })
    if (path === '/api/reset-password') return route.fulfill({ json: {} })
    return route.fulfill({ json: [] })
  })
  await page.goto('/login')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused()
  const password = page.getByLabel('Password', { exact: true })
  await expect(password).toHaveAttribute('autocomplete', 'current-password')
  const showPassword = page.getByRole('button', { name: 'Show password' })
  await showPassword.click()
  await expect(password).toHaveAttribute('type', 'text')
  await expect(page.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true')
  await page.screenshot({ path: test.info().outputPath('login-320.png') })

  await page.getByRole('button', { name: 'Forgot your password?' }).click()
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeFocused()
  await page.getByLabel('Email Address').fill('guard@example.test')
  await page.getByRole('button', { name: 'Send Reset Code' }).click()
  await expect(page.getByRole('heading', { name: 'Verify your reset code' })).toBeFocused()
  const code = page.getByRole('textbox', { name: 'Reset Code', exact: true })
  await expect(code).toHaveAttribute('inputmode', 'numeric')
  await code.fill('12345678')
  await page.getByRole('button', { name: 'Verify Code' }).click()
  await expect(page.getByRole('heading', { name: 'Set a new password' })).toBeFocused()
  await page.getByLabel('New Password', { exact: true }).fill('ResetFixture42!')
  await page.getByLabel('Confirm Password', { exact: true }).fill('ResetFixture42!')
  await page.getByRole('button', { name: 'Reset Password', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to SENTINEL' })).toBeFocused()
  await expect(page.getByRole('status')).toHaveText('Password updated. Log in with your new password.')
  await expect(password).toHaveAttribute('type', 'password')
})

async function openWorkspace(
  page: Page, role: 'superadmin' | 'admin' | 'supervisor' | 'guard', path: string, theme = 'light',
  registerMocks?: (page: Page) => Promise<void>,
) {
  await page.route('**/api/**', (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/api/audit/logs') {
      const items = ['01:00', '01:30', '02:00'].map((time, index) => ({
        id: `audit-fixture-${index}`,
        actor_name: 'QA Operator',
        action_key: 'login',
        entity_type: 'user',
        result: 'success',
        source: 'live',
        actor_attribution_mode: 'direct',
        created_at: `2026-11-29T${time}:00Z`,
      }))
      return route.fulfill({ json: { items, meta: { total: items.length, page: 1, page_size: 20, has_more: false } } })
    }
    if (pathname === '/api/audit/anomalies') return route.fulfill({ json: { anomalies: [], total: 0, windowHours: 24 } })
    return route.fulfill({ json: [] })
  })
  await page.addInitScript(({ role, theme }) => {
    localStorage.setItem('token', 'eyJhbGciOiJub25lIn0.eyJleHAiOjQxMDI0NDQ4MDB9.signature')
    localStorage.setItem('user', JSON.stringify({
      id: 'ui-safety-fixture',
      role,
      username: 'ui-safety-fixture',
      email: 'ui-safety@example.test',
      legalConsentAccepted: true,
    }))
    localStorage.setItem('sentinel-theme', theme)
  }, { role, theme })
  await registerMocks?.(page)
  await page.goto(path)
}

for (const role of ['superadmin', 'admin', 'supervisor'] as const) {
  test(`header controls have separate hit targets at narrow widths for ${role}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 600 })
    await openWorkspace(page, role, '/missions')
    const menu = page.getByRole('button', { name: 'Toggle navigation menu' })
    for (const width of [320, 340, 359, 360]) {
      await page.setViewportSize({ width, height: 600 })
      const defects = await menu.evaluate((trigger) => {
        const controls = Array.from(trigger.closest('header')!.querySelectorAll('button'))
          .map((button) => ({ button, rect: button.getBoundingClientRect() }))
          .filter(({ rect }) => rect.width > 0 && rect.height > 0)
        return controls.flatMap(({ button, rect }, index) => {
          const label = button.getAttribute('aria-label') || button.textContent?.trim()
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          const overlaps = controls.slice(index + 1).some(({ rect: other }) =>
            rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top,
          )
          return button.contains(hit) && !overlaps ? [] : [label]
        })
      })
      expect(defects, `header hit targets at ${width}px`).toEqual([])
    }
    await page.setViewportSize({ width: 320, height: 600 })
    await menu.click()
    await expect(page.getByRole('dialog', { name: 'Workspace navigation' })).toBeVisible()
  })
}

test('page titles identify the workspace and the skip link moves focus to main', async ({ page }) => {
  await openWorkspace(page, 'superadmin', '/dashboard', 'light', async (fixturePage) => {
    await fixturePage.addInitScript(() => localStorage.setItem('dasi.locationConsent.v1', 'declined'))
  })
  await expect(page).toHaveTitle('Command Center — SENTINEL')
  await expect(page.getByRole('main')).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()

  await page.getByRole('button', { name: 'Open command palette' }).click()
  await page.getByRole('dialog', { name: 'Command palette' }).getByRole('button', { name: 'Schedule', exact: true }).click()
  await expect(page).toHaveTitle('Schedule — SENTINEL')
  await expect(page.getByRole('main')).toBeFocused()
  await page.goBack()
  await expect(page).toHaveTitle('Command Center — SENTINEL')
})

test('character shortcuts are opt-in and can be turned off after reload', async ({ page }) => {
  await openWorkspace(page, 'superadmin', '/dashboard', 'dark', async (fixturePage) => {
    await fixturePage.addInitScript(() => localStorage.setItem('dasi.locationConsent.v1', 'declined'))
  })

  const help = page.getByRole('button', { name: 'Keyboard shortcuts', exact: true })
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  const helpDialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  const setting = helpDialog.getByRole('checkbox', { name: /enable shortcuts/i })
  await help.focus()
  await page.keyboard.press('/')
  await expect(palette).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(setting).not.toBeChecked()
  await expect(page.locator('[inert] #maincontent')).toHaveCount(1)
  await setting.press('Space')
  await page.keyboard.press('Escape')
  await expect(help).toBeFocused()
  await page.keyboard.press('/')
  await expect(palette).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(palette.getByRole('button', { name: 'Dashboard', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')

  await page.reload()
  await help.click()
  await expect(setting).toBeChecked()
  await setting.press('Space')
  await page.keyboard.press('Escape')
  await page.keyboard.press('/')
  await expect(palette).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await expect(palette).toBeVisible()
})

test('MDR workbook picker has a visible keyboard focus indicator and names its error', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await openWorkspace(page, 'admin', '/mdr-import', 'light', async (fixturePage) => {
    await fixturePage.addInitScript(() => localStorage.setItem('dasi.locationConsent.v1', 'declined'))
  })
  const chooser = page.getByLabel('Choose a workbook', { exact: true })
  await chooser.focus()
  await expect(chooser.locator('..')).toHaveCSS('outline-style', 'solid')
  await expect(chooser.locator('..')).toHaveCSS('outline-width', '2px')
  await expect.poll(() => chooser.locator('..').evaluate((label) => {
    const box = label.getBoundingClientRect()
    return label.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 5))
  })).toBe(true)
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Space')])
  await dialog.setFiles({ name: 'invalid.txt', mimeType: 'text/plain', buffer: Buffer.from('not a workbook') })
  await expect(page.getByRole('alert').filter({ hasText: 'Only .xlsx and .xls files' })).toBeVisible()
  await expect(chooser).toHaveAttribute('aria-invalid', 'true')
  await expect(chooser).toHaveAccessibleDescription(/Only \.xlsx and \.xls files/)
})

test('the guard workspace reflows at 320 CSS pixels with WCAG text spacing enabled', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await openWorkspace(page, 'guard', '/overview', 'dark', async (fixturePage) => {
    await fixturePage.addInitScript(() => localStorage.setItem('dasi.locationConsent.v1', 'declined'))
  })
  await page.getByRole('main').waitFor()
  const guardNav = page.getByRole('navigation', { name: 'Guard primary navigation' })
  await expect(guardNav).toHaveCount(1)
  const resourceLabel = guardNav.getByText('Resources', { exact: true })
  await expect.poll(() => resourceLabel.evaluate((label) => {
    const range = document.createRange()
    range.selectNodeContents(label)
    return range.getClientRects().length
  })).toBe(1)
  await page.addStyleTag({ content: `
    * { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; }
    p { margin-bottom: 2em !important; }
  ` })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  const sos = page.getByRole('button', { name: /Emergency SOS/i })
  await sos.focus()
  await expect(sos).toBeFocused()
  await expect.poll(() => sos.evaluate((button) => {
    const box = button.getBoundingClientRect()
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    return box.width >= 64 && box.height >= 64 && button.contains(hit)
  })).toBe(true)
})

for (const theme of ['dark', 'light']) {
  test(`guard Requests has its own page heading at 320px in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 600 })
    await openWorkspace(page, 'guard', '/requests', theme, async (fixturePage) => {
      await fixturePage.addInitScript(() => localStorage.setItem('dasi.locationConsent.v1', 'declined'))
    })
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    await expect(page.getByRole('heading', { level: 1, name: 'Operational Requests' })).toBeVisible()
  })
}

for (const theme of ['light', 'dark']) {
  test(`representative workspaces pass automated accessibility checks in ${theme}`, async ({ browser, baseURL }) => {
    for (const [role, path, label] of [
      ['guard', '/overview', 'Guard Mission'],
      ['supervisor', '/schedule', 'Schedule'],
      ['admin', '/mdr-import', 'Import Agency Records'],
      ['superadmin', '/audit', 'Activity History'],
    ] as const) {
      const context = await browser.newContext({
        baseURL,
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
        viewport: { width: role === 'guard' || role === 'admin' ? 390 : 1280, height: 800 },
      })
      try {
        const page = await context.newPage()
        await openWorkspace(page, role, path, theme, async (fixturePage) => {
          await fixturePage.addInitScript(() => localStorage.setItem('dasi.locationConsent.v1', 'declined'))
        })
        await expect(page).toHaveTitle(`${label} — SENTINEL`)
        await expect(page.getByRole('main')).toBeVisible()
        const scan = async (state: string) => {
          const result = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
            .analyze()
          const findings = result.violations.map(({ id, nodes }) => ({
            rule: id,
            nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
          }))
          expect.soft(findings, `${role} ${path} ${theme} ${state}`).toEqual([])
        }
        await scan('workspace')
        if (role === 'superadmin') {
          await page.getByRole('button', { name: 'Keyboard shortcuts', exact: true }).click()
          await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
          await scan('dialog open')
        }
      } finally {
        await context.close()
      }
    }
  })
}

test('MDR deletion requires the exact confirmation and allows cancellation and retry', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openWorkspace(page, 'admin', '/mdr-import')
  let requests = 0
  await page.route('**/api/mdr/resources', (route) => {
    expect(route.request().method()).toBe('DELETE')
    requests += 1
    return requests === 1
      ? route.fulfill({ status: 503, json: { error: 'Fixture unavailable' } })
      : route.fulfill({ json: { status: 'ok', deleted: { guards: 0, firearms: 0, vehicles: 0 } } })
  })

  await page.getByText('Danger zone', { exact: true }).click()
  const opener = page.getByRole('button', { name: 'Delete imported resource records' })
  await opener.click()
  const dialog = page.getByRole('dialog')
  const phrase = dialog.getByRole('textbox')
  const cancel = dialog.getByRole('button', { name: 'Cancel' })
  const remove = dialog.getByRole('button', { name: 'Delete All' })
  await expect(cancel).toBeEnabled()
  await page.screenshot({ path: test.info().outputPath('mdr-blank-confirmation.png') })
  for (const value of ['', 'DELETE MDR', 'DELETE MDR RESOURCE', 'DELETE MDR RESOURCES ']) {
    await phrase.fill(value)
    await expect(remove).toBeDisabled()
  }
  expect(requests).toBe(0)
  await cancel.click()
  await expect(opener).toBeFocused()

  await opener.click()
  await phrase.fill('DELETE MDR RESOURCES')
  await remove.click()
  await expect.poll(() => requests).toBe(1)
  await expect(dialog).toBeVisible()
  await expect(phrase).toHaveValue('DELETE MDR RESOURCES')
  await expect(remove).toBeEnabled()
  await remove.click()
  await expect(dialog).toHaveCount(0)
  expect(requests).toBe(2)
})

async function contrastOf(locator: ReturnType<Page['locator']>) {
  return locator.evaluateAll((elements) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d')!
    const pixel = () => Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
    const luminance = (rgb: number[]) => rgb
      .map((value) => value / 255)
      .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
      .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
    const paint = (color: string) => {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
    }

    return elements.map((element) => {
      const layers = [getComputedStyle(element).backgroundColor]
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        layers.unshift(getComputedStyle(parent).backgroundColor)
      }
      paint('white')
      layers.forEach(paint)
      const background = luminance(pixel())
      paint(getComputedStyle(element).color)
      const foreground = luminance(pixel())
      return (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05)
    })
  })
}

for (const theme of ['light', 'dark']) {
  test(`emergency SOS remains readable and reachable in ${theme} on a short mobile viewport`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 600 })
    await openWorkspace(page, 'guard', '/overview', theme)
    const sos = page.getByRole('button', { name: /emergency sos/i })
    await expect(sos).toBeVisible()
    await expect(sos).toHaveCSS('width', '64px')
    await expect(sos).toHaveCSS('height', '64px')
    await expect.poll(async () => (await contrastOf(sos))[0]).toBeGreaterThanOrEqual(4.5)
    await sos.click({ trial: true })
    await sos.hover()
    await expect.poll(async () => (await contrastOf(sos))[0]).toBeGreaterThanOrEqual(4.5)
    await page.screenshot({ path: test.info().outputPath(`guard-sos-${theme}.png`) })
  })

  test(`Activity History shows readable hourly labels in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openWorkspace(page, 'superadmin', '/audit', theme)
    const heatmap = page.getByRole('region', { name: /activity heatmap/i })
    const labels = heatmap.locator('[title$="events"] > *')
    await expect(labels).toHaveCount(48)
    await expect(heatmap.locator('[title$="2 events"]')).toHaveCount(1)
    expect(Math.min(...await contrastOf(labels))).toBeGreaterThanOrEqual(4.5)
    await heatmap.screenshot({ path: test.info().outputPath(`activity-heatmap-${theme}.png`) })
  })
}

test('Operations Map shows guard positions and supports wheel and button zoom', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openWorkspace(page, 'superadmin', '/operations-map', 'dark', async (fixturePage) => {
    await fixturePage.route('**/api/tracking/map-data', (route) => route.fulfill({ json: {
      trackingPoints: [
        { id: 'guard-reading', entityType: 'guard', entityId: 'guard-1', label: 'Fixture Guard', latitude: 7.44, longitude: 125.80, recordedAt: new Date().toISOString() },
        { id: 'vehicle-reading', entityType: 'vehicle', entityId: 'vehicle-1', userId: 'guard-2', label: 'Fixture Vehicle', latitude: 7.45, longitude: 125.81, recordedAt: new Date().toISOString() },
      ],
    } }))
    await fixturePage.route('**/api/tracking/active-guards?**', (route) => route.fulfill({ json: {
      guards: [{ id: 'driver-reading', guardId: 'guard-2', guardName: 'Assigned Guard', latitude: 7.45, longitude: 125.81, heartbeatStatus: 'active', movementStatus: 'idle', recordedAt: new Date().toISOString() }],
    } }))
    await fixturePage.route('https://*.basemaps.cartocdn.com/**', (route) => route.fulfill({
      contentType: 'image/png',
      body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMB/6XhL2kAAAAASUVORK5CYII=', 'base64'),
    }))
  })

  const panel = page.getByRole('region', { name: 'Operational map', exact: true })
  const map = panel.getByRole('region', { name: 'Live operations map with guard and client site markers' })
  await expect(panel.getByRole('button', { name: /Guards \(2\) layer/ })).toBeVisible()
  await expect(panel.getByText('Fixture Guard', { exact: false })).toHaveCount(1)
  await expect(panel.getByText(/Fixture Vehicle|Vehicles Reporting/)).toHaveCount(0)
  await expect(panel.locator('summary').getByText('Inspect tracked guards')).toBeVisible()
  await expect(panel.getByRole('group', { name: 'Map controls' })).toHaveCount(0)
  await expect(panel.locator('summary').getByText('Site settings', { exact: true })).toBeVisible()

  const mapScale = () => map.locator('.leaflet-proxy').evaluate((element) =>
    Number((element as HTMLElement).style.transform.match(/scale\(([^)]+)\)/)?.[1] ?? 0),
  )
  const mapPane = map.locator('.leaflet-map-pane')
  await expect.poll(mapScale).toBeGreaterThan(0)
  const initialScale = await mapScale()
  await map.hover({ position: { x: 300, y: 110 } })
  await page.mouse.wheel(0, -60)
  await expect.poll(mapScale).toBeGreaterThan(initialScale)
  const zoomedIn = await mapScale()
  await expect(mapPane).not.toHaveClass(/leaflet-zoom-anim/)
  await page.mouse.wheel(0, 60)
  await expect.poll(mapScale).toBeLessThan(zoomedIn)
  const wheelScale = await mapScale()
  await expect(mapPane).not.toHaveClass(/leaflet-zoom-anim/)

  const zoomIn = map.getByRole('button', { name: 'Zoom in' })
  await expect(zoomIn).toHaveCSS('width', '44px')
  expect(await zoomIn.evaluate((button) => getComputedStyle(button).backgroundColor))
    .toBe(await panel.evaluate((element) => {
      const probe = document.createElement('span')
      probe.style.backgroundColor = 'var(--color-surface-elevated)'
      element.appendChild(probe)
      const color = getComputedStyle(probe).backgroundColor
      probe.remove()
      return color
    }))
  await zoomIn.press('Enter')
  await expect.poll(mapScale).toBeGreaterThan(wheelScale)
  const buttonScale = await mapScale()
  await expect(mapPane).not.toHaveClass(/leaflet-zoom-anim/)
  await map.getByRole('button', { name: 'Zoom out' }).click()
  await expect.poll(mapScale).toBeLessThan(buttonScale)
  await expect(mapPane).not.toHaveClass(/leaflet-zoom-anim/)

  const mapControls = map.getByRole('button', { name: 'Map controls' })
  await mapControls.click()
  await expect(mapControls).toHaveAttribute('aria-expanded', 'true')
  const panePosition = await mapPane.evaluate((pane) => (pane as HTMLElement).style.transform)
  await panel.getByRole('button', { name: 'Move map right' }).click()
  await expect.poll(() => mapPane.evaluate((pane) => (pane as HTMLElement).style.transform)).not.toBe(panePosition)

  await panel.getByText('Site settings', { exact: true }).click()
  const chooseLocation = panel.getByRole('button', { name: 'Choose location on map' })
  await chooseLocation.press('Enter')
  await expect(map.locator('.operations-leaflet-map')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(panel.getByText('Location selected', { exact: true })).toBeVisible()
  await expect(chooseLocation).toBeFocused()
})

test('mobile More keeps keyboard focus inside and restores its trigger', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openWorkspace(page, 'supervisor', '/dashboard')
  const more = page.getByRole('button', { name: 'More', exact: true })
  await more.click()
  const close = page.getByRole('button', { name: 'Close navigation' })
  await expect(close).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByRole('dialog', { name: 'Workspace navigation' }).locator(':focus')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('more-contained-focus.png') })
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()

  await more.click()
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.getByRole('dialog', { name: 'Workspace navigation' })).toHaveCount(0)
  expect(await page.evaluate(() => document.activeElement?.getClientRects().length)).toBeGreaterThan(0)
})

test('mobile hamburger and More open the same grouped navigation and restore their triggers', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 })
  await openWorkspace(page, 'admin', '/settings')
  const menu = page.getByRole('button', { name: 'Toggle navigation menu' })
  await expect(page.getByRole('button', { name: 'Go to dashboard' })).toHaveCount(0)
  await menu.focus()
  await page.keyboard.press('Enter')
  const drawer = page.getByRole('dialog', { name: 'Workspace navigation' })
  const close = drawer.getByRole('button', { name: 'Close navigation' })
  await expect(close).toBeFocused()
  const menuDestinations = await drawer.getByRole('button').allTextContents()
  await expect(drawer.getByRole('button', { name: 'Settings', exact: true })).toHaveAttribute('aria-current', 'page')
  await page.keyboard.press('Shift+Tab')
  await expect(drawer.getByRole('button', { name: 'Logout' })).toBeFocused()
  await page.screenshot({ path: test.info().outputPath('sidebar-focus-mobile.png') })
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Go to dashboard' })).toHaveCount(0)
  await expect(menu).toBeFocused()

  const more = page.getByRole('button', { name: 'More', exact: true })
  await more.click()
  expect(await drawer.getByRole('button').allTextContents()).toEqual(menuDestinations)
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
})

test('Command Palette closes from a keyboard-focused result', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openWorkspace(page, 'supervisor', '/dashboard')
  const trigger = page.getByRole('button', { name: 'Open command palette' })
  await trigger.click()
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await expect(palette.getByRole('textbox')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(palette.getByRole('button', { name: 'Dashboard', exact: true })).toBeFocused()
  await page.screenshot({ path: test.info().outputPath('command-palette-result-focus.png') })
  await page.keyboard.press('Escape')
  await expect(palette).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('guard can open the shift-swap alias without gaining access to privileged routes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openWorkspace(page, 'guard', '/shift-swaps')
  await expect(page).toHaveURL(/\/calendar$/)
  await page.goto('/mdr-import')
  await expect(page).toHaveURL(/\/overview$/)
})

for (const { role, paths } of [
  { role: 'supervisor', paths: ['/approvals', '/mdr-import', '/mdr-import/fixture-batch'] },
  { role: 'admin', paths: ['/audit', '/feedback-dashboard'] },
] as const) {
  test(`${role} cannot open routes reserved for higher roles`, async ({ page }) => {
    await openWorkspace(page, role, paths[0])
    const denied = page.getByRole('heading', { name: 'Access Denied' })
    await expect(denied).toBeVisible()

    for (const path of paths.slice(1)) {
      await page.goto(path)
      await expect(denied).toBeVisible()
    }
  })
}

test('approval queue distinguishes failed, empty and actionable mobile records', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  let state: 'failed' | 'empty' | 'populated' = 'failed'
  const applicant = {
    id: 'fixture-registration', full_name: 'Fixture Guard', email: 'guard@example.test',
    username: 'fixture-guard', role: 'guard', approval_status: 'pending', verified: true,
    created_at: '2026-11-29T04:00:00Z',
  }
  await openWorkspace(page, 'admin', '/approvals', 'light', async (page) => {
    await page.route('**/api/users/pending-approvals', (route) => state === 'failed'
      ? route.fulfill({ status: 503, json: { error: 'Fixture approvals unavailable' } })
      : route.fulfill({ json: { users: state === 'empty' ? [] : [applicant] } }))
  })
  const retry = page.getByRole('button', { name: 'Retry approvals' })
  const empty = page.getByRole('heading', { name: 'No pending approvals' })
  await expect(retry).toBeVisible()
  await expect(empty).toHaveCount(0)
  state = 'empty'
  await retry.click()
  await expect(empty).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: test.info().outputPath('approvals-empty-mobile.png') })
  state = 'populated'
  await page.reload()
  const details = page.getByRole('button', { name: 'Details', exact: true })
  await expect(details).toBeInViewport({ ratio: 1 })
  await details.click()
  const detailDialog = page.getByRole('dialog', { name: 'Approval Details' })
  const reject = detailDialog.getByRole('button', { name: 'Reject', exact: true })
  await reject.click()
  const rejectionDialog = page.getByRole('dialog', { name: 'REJECT REQUEST' })
  await expect(rejectionDialog.getByRole('textbox', { name: /Reason for rejection/ })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(reject).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(details).toBeFocused()
})

test('a decision from another reviewer clears stale approval dialogs and reloads the queue', async ({ page }) => {
  const applicant = {
    id: 'fixture-stale-registration', full_name: 'Stale Fixture Guard', email: 'stale@example.test',
    username: 'fixture-stale', role: 'guard', approval_status: 'pending', verified: true,
    created_at: '2026-11-29T04:00:00Z',
  }
  let pending = true
  let decisions = 0
  await openWorkspace(page, 'admin', '/approvals', 'light', async (page) => {
    await page.route('**/api/users/pending-approvals', (route) => route.fulfill({ json: { users: pending ? [applicant] : [] } }))
    await page.route('**/api/users/fixture-stale-registration/approval', async (route) => {
      expect(route.request().method()).toBe('PUT')
      decisions += 1
      pending = false
      await route.fulfill({ status: 404, json: { error: 'Pending guard registration not found' } })
    })
  })

  await page.getByRole('button', { name: 'Details', exact: true }).click()
  const details = page.getByRole('dialog', { name: 'Approval Details' })
  await details.getByRole('button', { name: 'Reject', exact: true }).click()
  const reject = page.getByRole('dialog', { name: 'REJECT REQUEST' })
  await reject.getByRole('textbox', { name: /Reason for rejection/ }).fill('The duty records were checked.')
  await reject.getByRole('button', { name: 'Reject request', exact: true }).click()

  await expect(reject).toBeHidden()
  await expect(details).toBeHidden()
  await expect(page.getByRole('status').filter({ hasText: 'This guard account is no longer pending approval.' }).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No pending approvals' })).toBeVisible()
  expect(decisions).toBe(1)
})

test('trip actions fit the mobile card and details restores focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 })
  const trip = {
    id: 'fixture-trip', status: 'scheduled', destination: 'Fixture depot',
    driver_name: 'Fixture driver', vehicle_model: 'Fixture vehicle', start_time: '2026-11-29T04:00:00Z',
  }
  await openWorkspace(page, 'supervisor', '/trips', 'dark', async (page) => {
    await page.route('**/api/trip-management/active', (route) => route.fulfill({ json: { trips: [trip] } }))
    await page.route('**/api/trip-management/fixture-trip', (route) => route.fulfill({ json: {
      trip, guards: [], firearms: [], guard_count: 0, firearm_count: 0,
    } }))
  })
  const trips = page.getByRole('region', { name: 'Active Trips' })
  await expect(trips.getByRole('button', { name: 'Start', exact: true })).toBeInViewport({ ratio: 1 })
  const details = trips.getByRole('button', { name: 'Details', exact: true })
  await page.screenshot({ path: test.info().outputPath('trips-card-mobile.png') })
  await details.click()
  const dialog = page.getByRole('dialog', { name: 'Trip Details' })
  await expect(dialog.getByText('Fixture driver')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(details).toBeFocused()
})

test('guard calendar details leave SOS reachable and restore focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 })
  await openWorkspace(page, 'guard', '/calendar', 'dark', async (page) => {
    const start = new Date()
    await page.route('**/api/guard-replacement/guard/ui-safety-fixture/shifts?**', (route) => route.fulfill({ json: {
      shifts: [{
        id: 'fixture-calendar-shift', client_site: 'Fixture depot', status: 'scheduled',
        start_time: start.toISOString(), end_time: new Date(start.getTime() + 3600000).toISOString(),
      }],
    } }))
  })
  await page.getByRole('button', { name: 'List', exact: true }).click()
  const trigger = page.getByRole('button', { name: 'View shift' })
  await trigger.click()
  const details = page.getByRole('region', { name: 'Guard Shift details' })
  await expect(details).toBeFocused()
  await page.getByRole('button', { name: /Emergency SOS/i }).click({ trial: true })
  await page.screenshot({ path: test.info().outputPath('guard-calendar-details.png') })
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
})
