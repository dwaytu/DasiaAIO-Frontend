import { deepEqual, doesNotMatch, equal, match } from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const generator = fileURLToPath(new URL('./configure-production-web.mjs', import.meta.url))
const nativeIndex = fileURLToPath(new URL('../index.html', import.meta.url))

async function runGenerator(t, apiBaseUrl, allowInsecureLocalApi = 'false') {
  const directory = await mkdtemp(join(tmpdir(), 'sentinel-web-policy-'))
  t.after(() => rm(directory, { force: true, recursive: true }))
  const appDist = join(directory, 'app-dist')
  const indexFile = join(appDist, 'index.html')
  await mkdir(appDist)
  await copyFile(nativeIndex, indexFile)

  return {
    indexFile,
    configFile: join(directory, 'serve.json'),
    result: spawnSync(process.execPath, [generator], {
      cwd: directory,
      encoding: 'utf8',
      env: {
        ...process.env,
        VITE_API_BASE_URL: apiBaseUrl,
        VITE_ALLOW_INSECURE_LOCAL_API: allowInsecureLocalApi,
      },
    }),
  }
}

test('generates the web response policy and keeps the web meta policy compatible', async t => {
  const { indexFile, configFile, result } = await runGenerator(t, 'https://api.example.test/base')
  equal(result.status, 0, result.stderr)
  const index = await readFile(indexFile, 'utf8')
  const configuration = JSON.parse(await readFile(configFile, 'utf8'))
  const defaults = Object.fromEntries(configuration.headers[0].headers.map(({ key, value }) => [key, value]))
  const csp = index.match(/Content-Security-Policy" content="([^"]+)"/)[1]
  equal(defaults['Content-Security-Policy'], `${csp} frame-ancestors 'none';`)
  match(csp, /connect-src[^;]+https:\/\/api\.example\.test wss:\/\/api\.example\.test;/)
  match(csp, /connect-src[^;]+cartocdn\.com/)
  match(csp, /style-src[^;]+fonts\.googleapis\.com/)
  doesNotMatch(csp, /localhost|127\.0\.0\.1|\*\.up\.railway\.app|frame-ancestors/)
  equal(defaults['X-Frame-Options'], 'DENY')
  equal(defaults['X-Content-Type-Options'], 'nosniff')
  equal(defaults['Permissions-Policy'], 'geolocation=(self), camera=(), microphone=()')
  equal(defaults['Cache-Control'], 'no-store')
  equal(configuration.directoryListing, false)
  deepEqual(configuration.headers[1], {
    source: 'assets/**',
    headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
  })
})

test('requires explicit opt-in for the loopback QA origin', async t => {
  const rejected = await runGenerator(t, 'http://127.0.0.1:3001')
  equal(rejected.result.status, 1)
  match(rejected.result.stderr, /explicitly enabled loopback QA origin/)

  const accepted = await runGenerator(t, 'http://127.0.0.1:3001', 'true')
  equal(accepted.result.status, 0, accepted.result.stderr)
  match(await readFile(accepted.indexFile, 'utf8'), /http:\/\/127\.0\.0\.1:3001 ws:\/\/127\.0\.0\.1:3001;/)
})
