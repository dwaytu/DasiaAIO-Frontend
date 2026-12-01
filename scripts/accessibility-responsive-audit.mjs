import { chromium } from 'playwright'

const baseUrl = process.env.AUDIT_BASE_URL ?? 'http://localhost:5173'
const authenticated = process.env.AUDIT_A11Y_MODE === 'authenticated'
const waitMs = Number(process.env.AUDIT_A11Y_WAIT_MS ?? (authenticated ? 1200 : 150))
const themes = (process.env.AUDIT_A11Y_THEMES ?? 'light,dark').split(',').filter((theme) => theme === 'light' || theme === 'dark')
const viewports = (process.env.AUDIT_A11Y_VIEWPORTS ?? '320x844,375x844,768x1024,1280x900')
  .split(',')
  .map((value) => value.trim().match(/^(\d+)x(\d+)$/))
  .filter(Boolean)
  .map(([, width, height]) => ({ width: Number(width), height: Number(height), name: `${width}x${height}` }))

const roles = [
  {
    name: 'superadmin',
    identifier: process.env.AUDIT_SUPERADMIN_IDENTIFIER,
    password: process.env.AUDIT_SUPERADMIN_PASSWORD,
    routes: ['/dashboard', '/approvals', '/analytics', '/audit', '/manage', '/operations-map', '/firearms/compliance', '/guards/compliance', '/mdr-import', '/dtr', '/performance', '/merit', '/firearms', '/maintenance', '/feedback-dashboard', '/support', '/settings', '/inbox'],
  },
  {
    name: 'admin',
    identifier: process.env.AUDIT_ADMIN_IDENTIFIER,
    password: process.env.AUDIT_ADMIN_PASSWORD,
    routes: ['/dashboard', '/approvals', '/schedule', '/calendar', '/allocation', '/firearms/compliance', '/manage', '/requests', '/mdr-import', '/settings', '/inbox'],
  },
  {
    name: 'supervisor',
    identifier: process.env.AUDIT_SUPERVISOR_IDENTIFIER,
    password: process.env.AUDIT_SUPERVISOR_PASSWORD,
    routes: ['/dashboard', '/schedule', '/missions', '/trips', '/armored-cars', '/allocation', '/firearms/compliance', '/operations-map', '/settings', '/inbox'],
  },
  {
    name: 'guard',
    identifier: process.env.AUDIT_GUARD_IDENTIFIER,
    password: process.env.AUDIT_GUARD_PASSWORD,
    routes: ['/overview', '/calendar', '/feedback', '/permits', '/inbox', '/requests', '/profile', '/settings', '/support'],
  },
]

if (!themes.length || !viewports.length) throw new Error('Select at least one supported theme and viewport.')
if (authenticated && roles.some(({ identifier, password }) => !identifier || !password)) {
  throw new Error('Provide the four AUDIT role identifiers and passwords for authenticated mode.')
}
if (!authenticated && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseUrl).hostname)) {
  throw new Error('Run fixture mode against a local SENTINEL preview.')
}

const browser = await chromium.launch({ headless: true })
const failures = []
let routeChecks = 0
let rateLimitWarnings = 0

function addFailure(role, viewport, route, message) {
  failures.push(`${role} ${viewport} ${route}: ${message}`)
}

async function installFixtures(page, role, theme) {
  await page.routeWebSocket('**/api/tracking/ws', () => {})
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/analytics') {
      await route.fulfill({ contentType: 'application/json', body: 'null' })
      return
    }
    const fixtures = {
      '/api/analytics/guard-performance-report': {
        period: {},
        summary: {
          totalGuards: 0,
          averageAttendanceRate: 0,
          totalLateCheckIns: 0,
          totalCompletedShifts: 0,
          totalNoShows: 0,
          totalIncidentReports: 0,
          averageClientRating: 0,
          averageMeritScore: 0,
          totalReplacementFrequency: 0,
        },
        guards: [],
      },
      '/api/guard-replacement/shifts': { shifts: [] },
      '/api/tracking/client-sites': { sites: [] },
      '/api/tracking/map-data': { trackingPoints: [] },
      '/api/users': { users: [] },
      '/api/audit/logs': { items: [], meta: { total: 0, page: 1, page_size: 20, has_more: false } },
      '/api/audit/anomalies': { anomalies: [], total: 0, windowHours: 24 },
    }
    await route.fulfill({ json: fixtures[path] ?? [] })
  })
  await page.addInitScript(({ fixtureRole, fixtureTheme }) => {
    localStorage.setItem('token', 'eyJhbGciOiJub25lIn0.eyJleHAiOjQxMDI0NDQ4MDB9.signature')
    localStorage.setItem('user', JSON.stringify({ id: 'accessibility-fixture', username: 'fixture', role: fixtureRole, legalConsentAccepted: true }))
    localStorage.setItem('dasi.locationConsent.v1', 'declined')
    localStorage.setItem('sentinel-theme', fixtureTheme)
  }, { fixtureRole: role, fixtureTheme: theme })
}

async function login(page, account) {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 20_000 })
  await page.locator('#identifier').fill(account.identifier)
  await page.locator('#password').fill(account.password)
  await page.getByRole('button', { name: 'Login', exact: true }).click()
  await page.waitForTimeout(600)
  if (page.url().includes('/login')) throw new Error('login did not complete')
}

for (const [account, theme] of roles.flatMap((role) => themes.map((theme) => [role, theme]))) {
  const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce' })
  if (authenticated) {
    await page.addInitScript((value) => localStorage.setItem('sentinel-theme', value), theme)
    await login(page, account)
  } else {
    await installFixtures(page, account.name, theme)
  }
  const auditRole = `${account.name}/${theme}`

  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    for (const route of account.routes) {
      routeChecks += 1
      const pageErrors = []
      const consoleErrors = []
      const onPageError = (error) => pageErrors.push(error.message)
      const onConsole = (message) => {
        if (message.type() !== 'error') return
        if (/\b429\b/.test(message.text())) {
          rateLimitWarnings += 1
          return
        }
        consoleErrors.push(message.text())
      }
      page.on('pageerror', onPageError)
      page.on('console', onConsole)

      try {
        await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded', timeout: 20_000 })
        await page.getByRole('main').first().waitFor({ timeout: 5000 })
        await page.waitForTimeout(waitMs)

        const report = await page.evaluate(() => {
          const visible = (element) => {
            const style = window.getComputedStyle(element)
            const rect = element.getBoundingClientRect()
            return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
          }

          const unnamed = [...document.querySelectorAll('button, a, input, select, textarea')]
            .filter(visible)
            .filter((element) => {
              if (element.matches('input[type="hidden"]')) return false
              const name = element.getAttribute('aria-label') || element.getAttribute('aria-labelledby') || element.getAttribute('title') || element.textContent || ''
              if (name.trim()) return false
              if (element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) {
                if (element.id && document.querySelector(`label[for="${CSS.escape(element.id)}"]`)) return false
                if (element.closest('label')) return false
              }
              return true
            })
            .map((element) => `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}`)

          const unlabeledFields = [...document.querySelectorAll('input, select, textarea')]
            .filter(visible)
            .filter((element) => !element.matches('input[type="hidden"]'))
            .filter((element) => {
              if (element.getAttribute('aria-label') || element.getAttribute('aria-labelledby')) return false
              if (element.id && document.querySelector(`label[for="${CSS.escape(element.id)}"]`)) return false
              return !element.closest('label')
            })
            .map((element) => `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}`)

          const dialogsWithTransparentSurface = [...document.querySelectorAll('[role="dialog"]')]
            .filter(visible)
            .filter((dialog) => {
              const background = window.getComputedStyle(dialog).backgroundColor
              return background === 'transparent' || background.endsWith(', 0)')
            })
            .map((dialog) => dialog.getAttribute('aria-label') || dialog.getAttribute('aria-labelledby') || 'dialog')

          const guardSticky = document.querySelector('.guard-sticky-region')
          const main = document.querySelector('main')
          const stickyBottom = guardSticky ? guardSticky.getBoundingClientRect().top : 0
          const mainBottomPadding = main ? Number.parseFloat(window.getComputedStyle(main).paddingBottom) || 0 : 0
          const visibleMainCount = [...document.querySelectorAll('main')].filter(visible).length
          const visibleNavigationLabels = [...document.querySelectorAll('nav')]
            .filter(visible)
            .map((nav) => nav.getAttribute('aria-label') || nav.getAttribute('aria-labelledby') || '')
            .filter(Boolean)
          const duplicateNavigationLabels = [...new Set(visibleNavigationLabels)]
            .filter((label) => visibleNavigationLabels.filter((candidate) => candidate === label).length > 1)
          const skipLink = document.querySelector('a.skip-link[href^="#"]')
          const skipLinkTarget = skipLink?.getAttribute('href')?.slice(1)
          const hasWorkingSkipLink = Boolean(skipLinkTarget && document.getElementById(skipLinkTarget))

          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            unnamed,
            unlabeledFields,
            dialogsWithTransparentSurface,
            stickyBottom,
            mainBottom: main?.getBoundingClientRect().bottom ?? 0,
            mainBottomPadding,
            visibleMainCount,
            duplicateNavigationLabels,
            hasWorkingSkipLink,
          }
        })

        if (report.scrollWidth > report.innerWidth + 1) addFailure(auditRole, viewport.name, route, `horizontal overflow ${report.scrollWidth}px > ${report.innerWidth}px`)
        if (report.unnamed.length) addFailure(auditRole, viewport.name, route, `unnamed controls: ${report.unnamed.join(', ')}`)
        if (report.unlabeledFields.length) addFailure(auditRole, viewport.name, route, `unlabeled fields: ${report.unlabeledFields.join(', ')}`)
        if (report.dialogsWithTransparentSurface.length) addFailure(auditRole, viewport.name, route, `transparent dialogs: ${report.dialogsWithTransparentSurface.join(', ')}`)
        if (report.visibleMainCount !== 1) addFailure(auditRole, viewport.name, route, `expected one visible main landmark, found ${report.visibleMainCount}`)
        if (report.duplicateNavigationLabels.length) addFailure(auditRole, viewport.name, route, `duplicate navigation landmarks: ${report.duplicateNavigationLabels.join(', ')}`)
        if (!report.hasWorkingSkipLink) addFailure(auditRole, viewport.name, route, 'missing or broken skip-to-content link')
        if (report.stickyBottom > 0 && report.mainBottom > report.stickyBottom + report.mainBottomPadding + 1) {
          addFailure(auditRole, viewport.name, route, 'guard controls overlap the end of the main section')
        }
        if (pageErrors.length) addFailure(auditRole, viewport.name, route, `page errors: ${pageErrors.join(' | ')}`)
        if (consoleErrors.length) addFailure(auditRole, viewport.name, route, `console errors: ${consoleErrors.join(' | ')}`)
      } catch (error) {
        addFailure(auditRole, viewport.name, route, error instanceof Error ? error.message : String(error))
      } finally {
        page.removeListener('pageerror', onPageError)
        page.removeListener('console', onConsole)
      }
    }
  }

  await page.close()
}

await browser.close()
console.log(JSON.stringify({ mode: authenticated ? 'authenticated' : 'fixtures', routeChecks, rateLimitWarnings, failures }, null, 2))
if (failures.length) process.exitCode = 1
