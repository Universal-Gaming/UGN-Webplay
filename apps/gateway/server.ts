import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { GatewayConfig } from './config.js'
import { authorizationUrl, exchangeAuthorizationCode, type AuthenticationError } from './oauth.js'
import { SessionStore, TransactionStore, hashSecret, safeEqual } from './sessions.js'
import { getServerStatus } from './status.js'
import { AdmissionError, createGameplayAuthority, type GameplayAuthority } from './gameplay-authority.js'
import { randomBytes } from 'node:crypto'
import type { Duplex } from 'node:stream'
import type { RuntimeReadiness } from './runtime-readiness.js'
import { ResourcePackError, ResourcePackService } from './resource-pack-service.js'

export const GAMEPLAY_BLOCK_REASON = 'A verified native Java 26.2 game client is not installed on this gateway. Browser gameplay is unavailable.'
const AUTH_FORM_TARGETS = "'self' https://login.microsoftonline.com https://login.live.com"
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character]!))
function cookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = Object.create(null) as Record<string, string>
  for (const part of (header || '').split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    const name = part.slice(0, index).trim(); const value = part.slice(index + 1).trim()
    // Duplicate security cookies are ambiguous and must never authenticate.
    if (Object.hasOwn(result, name)) result[name] = ''; else result[name] = value
  }
  return result
}
function html(title: string, content: string, script?: {nonce: string; source: string}): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · UGN WebPlay</title><style>color-scheme:dark;*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#080c20;color:#f5f7ff;font:17px/1.65 system-ui,sans-serif}main{width:min(100%,680px);padding:clamp(24px,6vw,56px);border:1px solid #354468;border-radius:20px;background:#10172f}small{color:#a8b6d7}h1{font-size:clamp(28px,6vw,42px);line-height:1.15}a{color:#72ddff}a.button,button{display:inline-block;padding:13px 20px;background:#00d4ff;color:#080c20;border:0;border-radius:8px;font:700 16px system-ui;text-decoration:none;cursor:pointer}a:focus-visible,button:focus-visible,input:focus-visible{outline:3px solid #b89cff;outline-offset:5px}form{margin-top:24px}label{display:block;margin:12px 0}.muted{color:#a8b6d7}.notice{border-left:3px solid #8b5cf6;padding-left:18px}</style><main><small>UNIVERSAL GAMING NETWORK / SECURE LAUNCH</small><h1>${escapeHtml(title)}</h1>${content}<p class="muted">UGN never asks for your Microsoft password. Microsoft sign-in occurs on Microsoft's website. UGN WebPlay is independent of Mojang and Microsoft.</p></main>${script ? `<script nonce="${script.nonce}">${script.source}</script>` : ''}</html>`
}
async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw new AdmissionError('UNAUTHORIZED', 'JSON authorization request is required')
  const chunks: Buffer[] = []; let size = 0
  for await (const chunk of request) { size += Buffer.byteLength(chunk); if (size > 4096) throw new AdmissionError('UNAUTHORIZED', 'Authorization request exceeds its limit'); chunks.push(Buffer.from(chunk)) }
  let value: unknown
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new AdmissionError('UNAUTHORIZED', 'Authorization request is invalid') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AdmissionError('UNAUTHORIZED', 'Authorization request is invalid')
  return value as Record<string, unknown>
}
async function readForm(request: IncomingMessage): Promise<URLSearchParams> {
  if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return new URLSearchParams()
  let bytes = 0; const chunks: Buffer[] = []
  for await (const chunk of request) { bytes += Buffer.byteLength(chunk); if (bytes > 4096) throw new Error('Body limit'); chunks.push(Buffer.from(chunk)) }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
}
export interface GatewayOptions {
  sessions?: SessionStore; transactions?: TransactionStore; fetcher?: typeof fetch
  serverStatus?: typeof getServerStatus; now?: () => number
  authority?: GameplayAuthority
  runtime?: RuntimeReadiness
  resourcePacks?: ResourcePackService
  transportFactory?: (authority: GameplayAuthority, resourcePacks: ResourcePackService) => {handleUpgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => void | Promise<void>; close: () => void | Promise<void>}
}
export function createGateway(config: GatewayConfig, options: GatewayOptions = {}) {
  const now = options.now || Date.now
  const sessions = options.sessions || new SessionStore(config.storePath, now)
  const transactions = options.transactions || new TransactionStore(now)
  const authority = options.authority || createGameplayAuthority(sessions, config, options.fetcher, now)
  const resourcePacks = options.resourcePacks || new ResourcePackService(authority, config)
  const transport = options.transportFactory?.(authority, resourcePacks)
  const gameplayReady = Boolean(transport && options.runtime?.ready && config.authenticationConfigured)
  const gameplayReason = !config.authenticationConfigured ? 'An approved Microsoft application must be configured before joining.' : options.runtime?.reason || GAMEPLAY_BLOCK_REASON
  const limits = new Map<string, {started: number; count: number}>()
  const sessionName = config.insecureLocalCookie ? 'ugn_dev_session' : '__Host-ugn_session'
  const transactionName = config.insecureLocalCookie ? 'ugn_dev_oauth' : '__Host-ugn_oauth'
  function cookie(name: string, value: string, maxAge?: number) {
    return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax${config.insecureLocalCookie ? '' : '; Secure'}${maxAge === undefined ? '' : `; Max-Age=${maxAge}`}`
  }
  function rateLimit(request: IncomingMessage, route: string): boolean {
    const key = `${request.socket.remoteAddress || 'unknown'}:${route}`
    let limit = limits.get(key)
    if (!limit || now() - limit.started >= 60_000) {
      if (!limit && limits.size >= 10_000) return true
      limit = {started: now(), count: 0}; limits.set(key, limit)
    }
    limit.count++
    return limit.count > (route === 'auth' ? 12 : 120)
  }
  function headers(response: ServerResponse): void {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('X-Frame-Options', 'DENY')
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    response.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; form-action ${AUTH_FORM_TARGETS}; base-uri 'none'; frame-ancestors 'none'`)
    if (!config.insecureLocalCookie) response.setHeader('Strict-Transport-Security', 'max-age=31536000')
  }
  function send(response: ServerResponse, status: number, data: unknown): void {
    response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'}); response.end(JSON.stringify(data))
  }
  function page(response: ServerResponse, status: number, title: string, content: string, script?: {nonce: string; source: string}): void {
    // Native same-origin POST forms need a verifiable Origin; cross-origin referrers stay suppressed.
    response.setHeader('Referrer-Policy', 'same-origin')
    if (script) response.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${script.nonce}'; connect-src 'self'; form-action ${AUTH_FORM_TARGETS}; base-uri 'none'; frame-ancestors 'none'`)
    response.writeHead(status, {'Content-Type': 'text/html; charset=utf-8'}); response.end(html(title, content, script))
  }
  function returnUrl(url: URL): string | undefined {
    const value = url.searchParams.get('returnTo') || [...config.returnUrls][0]
    return value && config.returnUrls.has(value) ? value : undefined
  }
  function startAuth(response: ServerResponse, rawSession: string | undefined, binding: string | undefined, returnTo: string, remember: boolean, popup: boolean, intent: 'play' | 'signin', switchAccount = false): void {
    transactions.cancelBinding(binding); transactions.cancelSession(rawSession)
    const transaction = transactions.create({remember, returnTo, intent, switchAccount, popup,
      ...(sessions.get(rawSession) && rawSession ? {ownerSessionHash: hashSecret(rawSession)} : {})})
    response.setHeader('Set-Cookie', cookie(transactionName, transaction.binding, 600))
    response.writeHead(303, {Location: authorizationUrl(config, transaction, switchAccount)}); response.end()
  }
  function brokerScript(rawSession: string, returnTo: string, switching = false, remember = true): {nonce: string; source: string} {
    const target = JSON.stringify(new URL(returnTo).origin).replace(/</g, '\\u003c')
    const csrf = JSON.stringify(sessions.csrf(rawSession))
    return {nonce: randomBytes(18).toString('base64url'), source: `(() => {
      const target = ${target}, csrf = ${csrf}, switching = ${JSON.stringify(switching)}, remember = ${JSON.stringify(remember)}, returnTo = ${JSON.stringify(returnTo).replace(/</g, '\\u003c')}; let busy = false;
      const status = document.getElementById('broker-status');
      const opener = window.opener;
      if (!opener) { status.textContent = 'Your browser separated this sign-in window. Return to WebPlay and open secure launch again.'; return; }
      window.addEventListener('message', async event => {
        if (event.source !== opener || event.origin !== target || event.data?.type !== 'ugn:broker-request' || busy || !/^[A-Za-z0-9_-]{43}$/.test(event.data?.nonce || '')) return;
        busy = true;
        try {
          if (switching) {
            const form = document.createElement('form'); form.method = 'POST'; form.action = '/auth/switch';
            for (const [name, value] of Object.entries({csrf,returnTo,popup:'1',remember:remember?'1':'0'})) { const input = document.createElement('input'); input.type = 'hidden'; input.name = name; input.value = value; form.append(input); }
            document.body.append(form); form.submit(); return;
          }
          const response = await fetch('/api/handoff', {method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json','X-UGN-CSRF':csrf},body:JSON.stringify({origin:target,nonce:event.data.nonce})});
          if (!response.ok) throw new Error('handoff');
          const result = await response.json();
          opener.postMessage({type:'ugn:session-handoff',handoff:result.handoff,nonce:event.data.nonce}, target);
          status.textContent = 'Your verified profile has been securely returned to WebPlay. You can close this sign-in window.';
        } catch { status.textContent = 'The browser session could not be returned. Reopen secure launch from WebPlay and try again.'; busy = false; }
      });
      opener.postMessage({type:'ugn:broker-ready'}, target);
    })();`}
  }
  function launchPage(response: ServerResponse, rawSession: string | undefined, returnTo: string, popup = false): void {
    const session = sessions.get(rawSession)
    const back = `<a class="button" href="${escapeHtml(returnTo)}">Return to WebPlay</a>`
    if (!session || !rawSession) {
      if (!config.authenticationConfigured) { page(response, 503, 'Sign-in is not configured', `<p>The owner must configure an approved Microsoft application before accounts can sign in.</p><p class="notice">${escapeHtml(gameplayReason)}</p>${back}`); return }
      page(response, 200, 'Your next adventure', `<p>Sign in through Microsoft to verify your Minecraft Java Edition profile.</p><form action="/auth/start" method="get"><input type="hidden" name="returnTo" value="${escapeHtml(returnTo)}"><input type="hidden" name="intent" value="play"><label><input type="checkbox" name="remember" value="1" checked> Remember this browser for up to ${config.rememberDays} days</label><p class="muted">Uncheck this on a shared or public computer. Microsoft credentials are never saved to disk.</p><button type="submit">Sign in with Microsoft</button></form><p class="notice">${escapeHtml(gameplayReason)}</p>${back}`)
      return
    }
    const fresh = sessions.hasCredential(rawSession)
    const reauthenticate = !fresh && config.authenticationConfigured ? `<p><a class="button" href="/auth/start?remember=${session.remembered ? '1' : '0'}&amp;returnTo=${encodeURIComponent(returnTo)}&amp;intent=play${popup ? '&amp;popup=1' : ''}">Refresh Microsoft sign-in</a></p>` : ''
    page(response, 200, `Welcome back, ${session.profile.name}`, `<p>Your verified Minecraft profile is ${escapeHtml(session.profile.name)}.</p><p>${fresh ? 'Your current Minecraft authentication is valid.' : 'This browser is remembered. Fresh Microsoft authentication is required before future online-mode gameplay.'}</p>${reauthenticate}${popup && fresh ? '<p id="broker-status" role="status">Returning your verified session to WebPlay…</p>' : ''}<p class="notice">${escapeHtml(gameplayReason)}</p>${back}<form action="/auth/logout" method="post"><input type="hidden" name="csrf" value="${sessions.csrf(rawSession)}"><button type="submit">Sign out of WebPlay</button></form><form action="/auth/switch" method="post"><input type="hidden" name="csrf" value="${sessions.csrf(rawSession)}"><input type="hidden" name="returnTo" value="${escapeHtml(returnTo)}">${popup ? '<input type="hidden" name="popup" value="1">' : ''}<label><input type="checkbox" name="remember" value="1" checked> Remember this browser after switching accounts</label><button type="submit">Switch Microsoft account</button></form>`, popup && fresh ? brokerScript(rawSession, returnTo) : undefined)
  }
  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    headers(response)
    if (request.headers.host !== new URL(config.publicUrl).host) { send(response, 400, {error: 'Invalid gateway host'}); return }
    const origin = request.headers.origin
    if (origin && !config.allowedOrigins.has(origin)) { send(response, 403, {error: 'Frontend origin is not allowed'}); return }
    if (origin) { response.setHeader('Access-Control-Allow-Origin', origin); response.setHeader('Access-Control-Allow-Credentials', 'true'); response.setHeader('Vary', 'Origin') }
    if ((request.url?.length || 0) > 8192) { send(response, 414, {error: 'Request URL exceeds its limit'}); return }
    let url: URL
    try { url = new URL(request.url || '/', config.publicUrl) } catch { send(response, 400, {error: 'Invalid request target'}); return }
    if (url.origin !== config.publicUrl) { send(response, 400, {error: 'Invalid request target'}); return }
    if (request.method === 'OPTIONS') {
      if (!origin || request.headers['access-control-request-method'] && !['GET', 'POST'].includes(request.headers['access-control-request-method'])) { send(response, 403, {error: 'Unsupported preflight'}); return }
      response.writeHead(204, {'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type, X-UGN-CSRF, Authorization', 'Access-Control-Max-Age': '600'}); response.end(); return
    }
    const authRoute = url.pathname.startsWith('/auth/')
    if (rateLimit(request, authRoute ? 'auth' : 'api')) { response.setHeader('Retry-After', '60'); send(response, 429, {error: 'Please wait before trying again'}); return }
    const parsedCookies = cookies(request.headers.cookie)
    const rawSession = parsedCookies[sessionName]
    const apiOrigin = origin || (request.headers['sec-fetch-site'] === 'same-origin' && request.headers['sec-fetch-mode'] === 'cors' ? config.publicUrl : '')
    const authorization = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1]
    if (request.headers.authorization && !authorization) throw new AdmissionError('UNAUTHORIZED', 'Browser authorization is invalid')
    if (request.method === 'GET' && url.pathname === '/healthz') { send(response, 200, {ok: true}); return }
    if (request.method === 'GET' && url.pathname === '/readyz') { send(response, gameplayReady ? 200 : 503, {ready: gameplayReady, authenticationConfigured: config.authenticationConfigured, gameplayReady, productionAccepted: false, reasons: gameplayReady ? [] : [gameplayReason]}); return }
    if (request.method === 'GET' && url.pathname === '/api/status') {
      const server = await (options.serverStatus || getServerStatus)()
      send(response, 200, {gateway: 'online', authenticationConfigured: config.authenticationConfigured, gameplay: {ready: gameplayReady, reason: gameplayReason, version: '26.2', protocol: 776, productionAccepted: false}, resourcePacks: {approvedHosts: [...resourcePacks.allowedHosts], maxBytes: config.resourcePackMaxBytes}, server}); return
    }
    if (request.method === 'GET' && url.pathname === '/api/session') {
      if (authorization) {
        const verified = authority.browserSession(authorization, apiOrigin)
        send(response, 200, {authenticated: true, remembered: verified.remembered, profile: verified.profile, minecraftAuthenticationValid: true, gameplayAuthorized: gameplayReady}); return
      }
      const session = sessions.get(rawSession)
      send(response, 200, session && rawSession ? {authenticated: true, remembered: session.remembered, profile: session.profile, minecraftAuthenticationValid: sessions.hasCredential(rawSession), gameplayAuthorized: gameplayReady && sessions.hasCredential(rawSession), csrfToken: sessions.csrf(rawSession)} : {authenticated: false, remembered: false, gameplayAuthorized: false}); return
    }
    if (request.method === 'POST' && url.pathname === '/api/handoff') {
      if (origin !== config.publicUrl || !rawSession || !sessions.get(rawSession) || typeof request.headers['x-ugn-csrf'] !== 'string' || !safeEqual(request.headers['x-ugn-csrf'], sessions.csrf(rawSession))) throw new AdmissionError('UNAUTHORIZED', 'First-party session handoff could not be verified')
      const body = await readJson(request)
      if (typeof body.origin !== 'string' || typeof body.nonce !== 'string') throw new AdmissionError('UNAUTHORIZED', 'Session handoff request is invalid')
      send(response, 200, authority.createHandoff(rawSession, body.origin, body.nonce)); return
    }
    if (request.method === 'POST' && url.pathname === '/api/handoff/redeem') {
      const body = await readJson(request)
      if (typeof body.handoff !== 'string' || typeof body.nonce !== 'string') throw new AdmissionError('UNAUTHORIZED', 'Session handoff request is invalid')
      const grant = authority.redeemHandoff(body.handoff, origin || '', body.nonce)
      send(response, 200, {...grant, expiresInMs: Math.max(0, grant.expiresAt - now())}); return
    }
    if (request.method === 'POST' && url.pathname === '/api/connection-ticket') {
      if (authorization) { const ticket = authority.issueTicket(authorization, origin || ''); send(response, 200, {...ticket, expiresInMs: Math.max(0, ticket.expiresAt - now())}); return }
      const csrf = request.headers['x-ugn-csrf']
      if (!rawSession || !sessions.get(rawSession) || typeof csrf !== 'string' || !safeEqual(csrf, sessions.csrf(rawSession))) throw new AdmissionError('UNAUTHORIZED', 'Connection authorization could not be verified')
      const ticket = authority.issueCookieTicket(rawSession, origin || '')
      send(response, 200, {...ticket, expiresInMs: Math.max(0, ticket.expiresAt - now())}); return
    }
    const resourceMatch = url.pathname.match(/^\/api\/resource-packs\/([A-Za-z0-9_-]{43})\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i)
    if (request.method === 'GET' && resourceMatch) {
      if (url.search || url.hash || !apiOrigin) throw new AdmissionError('UNAUTHORIZED', 'Resource pack request could not be verified')
      const leaseId = resourceMatch[1]!, id = resourceMatch[2]!
      let lease
      if (authorization) lease = authority.authorizeLease(leaseId, authorization, apiOrigin)
      else {
        const csrf = request.headers['x-ugn-csrf']
        if (!rawSession || typeof csrf !== 'string' || !safeEqual(csrf, sessions.csrf(rawSession))) throw new AdmissionError('UNAUTHORIZED', 'Resource pack request could not be verified')
        lease = authority.authorizeCookieLease(leaseId, rawSession, apiOrigin)
      }
      const controller = new AbortController()
      const cancel = () => { if (!response.writableFinished) controller.abort() }
      response.once('close', cancel); request.once('aborted', cancel)
      try {
        const result = await resourcePacks.download(lease, id, controller.signal)
        const aborted = () => response.destroy()
        const release = () => { result.signal.removeEventListener('abort', aborted); result.release(); response.removeListener('close', cancel); request.removeListener('aborted', cancel) }
        result.signal.addEventListener('abort', aborted, {once: true})
        response.once('close', release); response.once('finish', release)
        if (response.destroyed || result.signal.aborted) { release(); return }
        response.setTimeout(30_000, () => response.destroy())
        response.writeHead(200, {'Content-Type': 'application/zip', 'Content-Length': result.bytes.length, 'Content-Disposition': `attachment; filename="${id.toLowerCase()}.zip"`, 'X-UGN-Pack-SHA1': result.sha1, 'Access-Control-Expose-Headers': 'Content-Length, X-UGN-Pack-SHA1'})
        response.end(result.bytes)
      } catch (error) { response.removeListener('close', cancel); request.removeListener('aborted', cancel); throw error }
      return
    }
    if (request.method === 'GET' && (url.pathname === '/launch' || url.pathname === '/')) {
      const returnTo = returnUrl(url)
      if (!returnTo) { send(response, 400, {error: 'Return destination is not allowed'}); return }
      const popup = url.searchParams.get('popup') === '1'
      const switching = url.searchParams.get('switch') === '1'
      if (popup && switching && !config.authenticationConfigured) { page(response, 503, 'Account switching is not configured', `<p>An approved Microsoft application is required to switch accounts.</p><a class="button" href="${escapeHtml(returnTo)}">Return to WebPlay</a>`); return }
      if (popup && switching && rawSession && sessions.get(rawSession)) {
        page(response, 200, 'Switch Microsoft account', '<p id="broker-status" role="status">Preparing your verified account switch…</p>', brokerScript(rawSession, returnTo, true, url.searchParams.get('remember') !== '0')); return
      }
      if (popup && config.authenticationConfigured && (switching || !sessions.hasCredential(rawSession))) { startAuth(response, rawSession, parsedCookies[transactionName], returnTo, url.searchParams.get('remember') !== '0', true, 'play', switching); return }
      launchPage(response, rawSession, returnTo, popup); return
    }
    if (request.method === 'GET' && url.pathname === '/auth/start') {
      const returnTo = returnUrl(url)
      if (!returnTo) { send(response, 400, {error: 'Return destination is not allowed'}); return }
      if (!config.authenticationConfigured) { launchPage(response, undefined, returnTo); return }
      // GET form omits an unchecked checkbox. Direct frontend callers specify remember=1 explicitly.
      startAuth(response, rawSession, parsedCookies[transactionName], returnTo, url.searchParams.get('remember') === '1', url.searchParams.get('popup') === '1', url.searchParams.get('intent') === 'play' ? 'play' : 'signin'); return
    }
    if (request.method === 'GET' && url.pathname === '/auth/callback') {
      response.setHeader('Set-Cookie', cookie(transactionName, '', 0))
      const transaction = transactions.consume(url.searchParams.get('state') || '', parsedCookies[transactionName] || '')
      if (!transaction) { page(response, 400, 'Sign-in could not be verified', '<p>This sign-in request expired, was already used, or belongs to another browser. Return to WebPlay and start again.</p>'); return }
      if (url.searchParams.has('error')) { transactions.complete(transaction); page(response, 400, 'Sign-in was not completed', `<p>Microsoft did not authorize this sign-in. No new WebPlay session was created.</p><a class="button" href="${escapeHtml(transaction.returnTo)}">Return to WebPlay</a>`); return }
      let nextSession: string | undefined
      const requireActive = (): void => { if (!transactions.isActive(transaction)) throw new Error('Authentication transaction was cancelled') }
      try {
        const verified = await exchangeAuthorizationCode(config, transaction, url.searchParams.get('code') || '', options.fetcher)
        requireActive()
        nextSession = await sessions.create(verified.profile, verified.credential, transaction.remember, config.rememberDays)
        requireActive()
        transactions.cancelSession(rawSession, transaction)
        await sessions.revoke(rawSession)
        requireActive()
        response.setHeader('Set-Cookie', [cookie(transactionName, '', 0), cookie(sessionName, nextSession, transaction.remember ? config.rememberDays * 86400 : undefined)])
        // Immediately strip the OAuth code/state from the address bar before showing any links.
        response.writeHead(303, {Location: `/launch?returnTo=${encodeURIComponent(transaction.returnTo)}${transaction.popup ? '&popup=1' : ''}`}); response.end()
      } catch (error) {
        // A sign-out may race with either provider requests or asynchronous metadata persistence.
        // Never issue the new cookie, and remove any credential/session already created by this callback.
        if (nextSession) await sessions.revoke(nextSession)
        if (!transactions.isActive(transaction)) {
          page(response, 409, 'Sign-in was cancelled', `<p>This sign-in was cancelled, expired, or superseded. No new WebPlay session was retained.</p><a class="button" href="${escapeHtml(transaction.returnTo)}">Return to WebPlay</a>`)
          return
        }
        const stage = (error as AuthenticationError).stage
        const message = stage === 'entitlement' ? 'Minecraft Java Edition ownership could not be verified for this account.' : stage === 'profile' ? 'A valid Minecraft Java Edition profile could not be verified.' : 'The Microsoft, Xbox or Minecraft authentication service did not complete verification. Check the approved app configuration or try again.'
        page(response, 401, 'Sign-in could not complete', `<p>${message}</p><a class="button" href="${escapeHtml(transaction.returnTo)}">Return to WebPlay</a>`)
      } finally { transactions.complete(transaction) }
      return
    }
    if (request.method === 'POST' && ['/auth/logout', '/auth/switch'].includes(url.pathname)) {
      if (authorization && url.pathname === '/auth/logout') {
        const verified = authority.browserSession(authorization, origin || '')
        transactions.cancelSessionHash(verified.hash)
        await sessions.revokeByHash(verified.hash)
        response.setHeader('Set-Cookie', [cookie(sessionName, '', 0), cookie(transactionName, '', 0)])
        send(response, 200, {authenticated: false, remembered: false, gameplayAuthorized: false}); return
      }
      const form = await readForm(request)
      const csrf = request.headers['x-ugn-csrf'] || form.get('csrf') || ''
      // A callback may already be rotating the old session. Its verified initiating
      // session plus CSRF still permits cancellation until the callback commits.
      if (!origin || (!sessions.get(rawSession) && !transactions.hasSession(rawSession)) || !rawSession || typeof csrf !== 'string' || !safeEqual(csrf, sessions.csrf(rawSession))) { send(response, 403, {error: 'Sign-out request could not be verified'}); return }
      transactions.cancelBinding(parsedCookies[transactionName])
      transactions.cancelSession(rawSession)
      await sessions.revoke(rawSession)
      response.setHeader('Set-Cookie', [cookie(sessionName, '', 0), cookie(transactionName, '', 0)])
      if (url.pathname === '/auth/switch') {
        const returnTo = form.get('returnTo') || [...config.returnUrls][0]
        if (!returnTo || !config.returnUrls.has(returnTo) || !config.authenticationConfigured) { send(response, 400, {error: 'Account switching is not configured for this destination'}); return }
        const transaction = transactions.create({remember: form.get('remember') === '1', returnTo, intent: 'signin', switchAccount: true, popup: form.get('popup') === '1'})
        response.setHeader('Set-Cookie', [cookie(sessionName, '', 0), cookie(transactionName, transaction.binding, 600)])
        response.writeHead(303, {Location: authorizationUrl(config, transaction, true)}); response.end(); return
      }
      if (request.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) { page(response, 200, 'You are signed out', `<p>Your WebPlay session and temporary Minecraft credentials have been removed. Microsoft's own login cookies are managed separately by Microsoft.</p><a class="button" href="${escapeHtml([...config.returnUrls][0] || config.publicUrl)}">Return to WebPlay</a>`); return }
      send(response, 200, {authenticated: false, remembered: false, gameplayAuthorized: false}); return
    }
    if (url.pathname === '/connect' || request.headers.upgrade) { send(response, 503, {error: GAMEPLAY_BLOCK_REASON}); return }
    send(response, 404, {error: 'Endpoint not found'})
  }
  const server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      if (!response.headersSent) send(response, error instanceof AdmissionError ? error.code === 'CAPACITY' ? 429 : error.code === 'ORIGIN' ? 403 : 401 : error instanceof ResourcePackError ? error.code === 'CAPACITY' ? 429 : error.code === 'UNREGISTERED' ? 404 : error.code === 'HOST_POLICY' ? 403 : error.code === 'TIMEOUT' ? 504 : error.code === 'CANCELLED' ? 409 : 502 : 500, {error: error instanceof AdmissionError || error instanceof ResourcePackError ? error.message : 'The gateway could not complete this request'})
      else response.destroy()
    })
  })
  server.on('upgrade', (request, socket, head) => {
    if (!transport) { socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return }
    let target: URL
    try { target = new URL(request.url || '/', config.publicUrl) } catch { socket.destroy(); return }
    if (request.headers.host !== new URL(config.publicUrl).host || !request.headers.origin || !config.allowedOrigins.has(request.headers.origin) || target.origin !== config.publicUrl || target.pathname !== '/connect' || target.search || target.hash) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return
    }
    try { void Promise.resolve(transport.handleUpgrade(request, socket, head)).catch(() => socket.destroy()) } catch { socket.destroy() }
  })
  server.headersTimeout = 10_000; server.requestTimeout = 20_000; server.keepAliveTimeout = 5000; server.maxHeadersCount = 32
  const cleanup = setInterval(() => {
    sessions.prune()
    for (const [key, limit] of limits) if (now() - limit.started > 60_000) limits.delete(key)
  }, 60_000)
  cleanup.unref()
  server.once('close', () => { clearInterval(cleanup); resourcePacks.close(); authority.dispose(); sessions.clearCredentials(); void Promise.resolve(transport?.close()).catch(() => {}) })
  return {server, sessions, transactions, authority, transport, resourcePacks}
}
