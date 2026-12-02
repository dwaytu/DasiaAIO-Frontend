import { readFile, writeFile } from 'node:fs/promises'

const indexPath = 'app-dist/index.html'
const metaPolicy = /(<meta\s+http-equiv="Content-Security-Policy"\s+content=")([^"]+)("\s*\/?\s*>)/i
const connectPolicy = /(^|;\s*)connect-src\s+([^;]+);/i
const defaultApi = 'https://backend-production-0c47.up.railway.app'
const apiSetting = process.env.VITE_API_BASE_URL?.trim() || defaultApi
if (!URL.canParse(apiSetting)) {
  throw new Error('The production web API setting must be an absolute URL.')
}

const backend = new URL(apiSetting)
const qaOverride = /^(1|true|yes)$/i.test(process.env.VITE_ALLOW_INSECURE_LOCAL_API?.trim() || '')
const qaHost = ['localhost', '127.0.0.1', '0.0.0.0'].includes(backend.hostname)

if (backend.username || backend.password || (qaHost ? !qaOverride : backend.protocol !== 'https:')
  || !['http:', 'https:'].includes(backend.protocol)) {
  throw new Error('The production web API must be an HTTPS origin or an explicitly enabled loopback QA origin.')
}

const index = await readFile(indexPath, 'utf8')
const meta = index.match(metaPolicy)
if (!meta || !connectPolicy.test(meta[2])) {
  throw new Error('The web build is missing its expected CSP meta tag or connect-src policy.')
}

const apiSocket = new URL(backend.origin)
apiSocket.protocol = backend.protocol === 'https:' ? 'wss:' : 'ws:'
const productionPolicy = meta[2].replace(connectPolicy, (_, prefix, sources) => {
  const runtimeSources = sources.split(/\s+/).filter(source =>
    !/^(?:http|ws):\/\/(?:localhost|127\.0\.0\.1):\*$/.test(source)
    && !/^(?:https|wss):\/\/\*\.up\.railway\.app$/.test(source),
  )
  return `${prefix}connect-src ${[...new Set([...runtimeSources, backend.origin, apiSocket.origin])].join(' ')};`
})

const configuration = {
  directoryListing: false,
  headers: [
    {
      source: '**',
      headers: [
        { key: 'Content-Security-Policy', value: `${productionPolicy} frame-ancestors 'none';` },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'geolocation=(self), camera=(), microphone=()' },
        { key: 'Cache-Control', value: 'no-store' },
      ],
    },
    {
      source: 'assets/**',
      headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
    },
  ],
}

await writeFile(indexPath, index.replace(metaPolicy, `$1${productionPolicy}$3`))
await writeFile('serve.json', `${JSON.stringify(configuration, null, 2)}\n`)
