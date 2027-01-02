import { resolve } from 'node:path'

export const SERVER_HOST = 'play.universalgaming.us'
export const SERVER_PORT = 25565
export interface GatewayConfig {
  port: number; bind: string; publicUrl: string; allowedOrigins: Set<string>; returnUrls: Set<string>
  clientId: string; clientSecret: string; redirectUri: string; authenticationConfigured: boolean
  insecureLocalCookie: boolean; rememberDays: number; storePath?: string
  maxConnections: number; maxConnectionsPerProfile: number
  resourcePackHosts: readonly string[]; resourcePackMaxBytes: number; resourcePackTimeoutMs: number
}
const loopback = (host: string) => ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host)
export function validateResourcePackHosts(value: string | undefined): readonly string[] {
  if (!value?.trim()) return Object.freeze([])
  const hosts = value.split(',').map(host => host.trim().toLowerCase())
  if (hosts.length > 16 || hosts.some(host => host.length > 253 || !host.includes('.') || host.endsWith('.') || /^[\d.]+$/.test(host)
    || /(?:^|\.)(?:localhost|local|internal|home|test|invalid)$/.test(host)
    || host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))) throw new Error('Resource pack hosts must be exact approved public HTTPS FQDNs')
  return Object.freeze([...new Set(hosts)])
}
function integer(value: string | undefined, fallback: number, min: number, max: number): number {
  const number = value === undefined || value === '' ? fallback : Number(value)
  if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error('Invalid gateway numeric configuration')
  return number
}
function cleanUrl(value: string): URL {
  const url = new URL(value)
  if (url.username || url.password || url.hash || !['https:', 'http:'].includes(url.protocol)) throw new Error('Invalid gateway URL configuration')
  return url
}
export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  if (env.UGN_SERVER_HOST && env.UGN_SERVER_HOST !== SERVER_HOST) throw new Error('UGN destination cannot be overridden')
  if (env.UGN_SERVER_PORT && env.UGN_SERVER_PORT !== String(SERVER_PORT)) throw new Error('UGN destination port requires verified source change')
  const insecureLocalCookie = env.UGN_DEV_INSECURE_COOKIE === 'true'
  if (insecureLocalCookie && env.NODE_ENV === 'production') throw new Error('Insecure development cookies are forbidden in production')
  const port = integer(env.UGN_GATEWAY_PORT, 8080, 1, 65535)
  const bind = env.UGN_GATEWAY_BIND || '127.0.0.1'
  const publicUrl = cleanUrl(env.UGN_GATEWAY_PUBLIC_URL || `http://127.0.0.1:${port}`)
  if (publicUrl.pathname !== '/' || publicUrl.search) throw new Error('Gateway public URL must be an origin')
  if (publicUrl.protocol !== 'https:' && !(insecureLocalCookie && loopback(publicUrl.hostname) && loopback(bind))) throw new Error('HTTPS is required; loopback development needs UGN_DEV_INSECURE_COOKIE=true')
  if (insecureLocalCookie && (!loopback(publicUrl.hostname) || !loopback(bind))) throw new Error('Development cookie exception must bind only to loopback')
  const frontend = cleanUrl(env.UGN_FRONTEND_ORIGIN || 'http://localhost:5173')
  if (frontend.pathname !== '/' || frontend.search) throw new Error('Frontend origin must not contain a path')
  const allowedOrigins = new Set([publicUrl.origin, frontend.origin])
  if (frontend.protocol !== 'https:' && !(insecureLocalCookie && loopback(frontend.hostname))) throw new Error('Frontend must use HTTPS outside explicit loopback development')
  const returnUrls = new Set((env.UGN_AUTH_RETURN_URLS || `${frontend.origin}/`).split(',').map(value => {
    const url = cleanUrl(value.trim())
    if (url.search || !allowedOrigins.has(url.origin)) throw new Error('Authentication return URL must use an exact allowed frontend URL without queries')
    return url.href
  }))
  const redirect = cleanUrl(env.UGN_OAUTH_REDIRECT_URI || `${publicUrl.origin}/auth/callback`)
  if (redirect.origin !== publicUrl.origin || redirect.pathname !== '/auth/callback' || redirect.search) throw new Error('OAuth callback must be the exact gateway /auth/callback URL')
  const clientId = env.UGN_MICROSOFT_CLIENT_ID || ''
  if (clientId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientId)) throw new Error('Microsoft client ID must be an app registration UUID')
  const storePath = env.UGN_SESSION_STORE_PATH ? resolve(env.UGN_SESSION_STORE_PATH) : undefined
  return {port, bind, publicUrl: publicUrl.origin, allowedOrigins, returnUrls, clientId,
    clientSecret: env.UGN_MICROSOFT_CLIENT_SECRET || '', redirectUri: redirect.href,
    authenticationConfigured: Boolean(clientId && env.UGN_MICROSOFT_SERVICES_APPROVED === 'true'),
    insecureLocalCookie, rememberDays: integer(env.UGN_REMEMBER_DAYS, 30, 1, 30), ...(storePath ? {storePath} : {}),
    maxConnections: integer(env.UGN_MAX_CONNECTIONS, 100, 1, 1000), maxConnectionsPerProfile: integer(env.UGN_MAX_CONNECTIONS_PER_PROFILE, 1, 1, 2),
    resourcePackHosts: validateResourcePackHosts(env.UGN_RESOURCE_PACK_HOSTS),
    resourcePackMaxBytes: integer(env.UGN_RESOURCE_PACK_MAX_BYTES, 268435456, 1, 268435456),
    resourcePackTimeoutMs: integer(env.UGN_RESOURCE_PACK_TIMEOUT_MS, 120000, 1, 300000)}
}
