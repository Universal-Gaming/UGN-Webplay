import type { GatewayConfig } from './config.js'
import type { AuthTransaction, Credential, Profile } from './sessions.js'
import { validProfile } from './sessions.js'

export const AUTHORIZATION_ENDPOINT = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize'
export const TOKEN_ENDPOINT = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token'
export const XBOX_ENDPOINT = 'https://user.auth.xboxlive.com/user/authenticate'
export const XSTS_ENDPOINT = 'https://xsts.auth.xboxlive.com/xsts/authorize'
export const MINECRAFT_ENDPOINT = 'https://api.minecraftservices.com/authentication/login_with_xbox'
export const ENTITLEMENTS_ENDPOINT = 'https://api.minecraftservices.com/entitlements/mcstore'
export const PROFILE_ENDPOINT = 'https://api.minecraftservices.com/minecraft/profile'
export const SCOPE = 'XboxLive.signin'
export class AuthenticationError extends Error {
  constructor(readonly stage: 'microsoft' | 'xbox' | 'xsts' | 'minecraft' | 'entitlement' | 'profile') { super(`Authentication could not complete at the ${stage} verification stage`) }
}
type Json = Record<string, unknown>
function object(value: unknown): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid service response')
  return value as Json
}
function token(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 32_768) throw new Error('Invalid service token')
  return value
}
async function jsonRequest(fetcher: typeof fetch, endpoint: string, init: RequestInit, cancellation?: AbortSignal): Promise<Json> {
  cancellation?.throwIfAborted()
  const signal = AbortSignal.any([AbortSignal.timeout(12_000), ...(cancellation ? [cancellation] : [])])
  const response = await fetcher(endpoint, {...init, redirect: 'error', signal})
  if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error('Authentication service rejected request') }
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let length = 0
  try {
    for (;;) {
      signal.throwIfAborted()
      const {done, value} = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 1_048_576) { await reader.cancel(); throw new Error('Authentication response exceeds its limit') }
      chunks.push(value)
    }
  } finally { try { await reader.cancel() } catch { /* A cancelled upstream body may already be closed. */ } reader.releaseLock() }
  return object(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}
const jsonPost = (body: unknown): RequestInit => ({method: 'POST', headers: {'Content-Type': 'application/json', Accept: 'application/json', 'x-xbl-contract-version': '1'}, body: JSON.stringify(body)})
function userHash(response: Json): string {
  const claims = object(response.DisplayClaims)
  const users = claims.xui
  if (!Array.isArray(users) || users.length !== 1) throw new Error('Invalid Xbox identity')
  const hash = object(users[0]).uhs
  if (typeof hash !== 'string' || !/^[0-9]{1,32}$/.test(hash)) throw new Error('Invalid Xbox identity')
  return hash
}
export function authorizationUrl(config: GatewayConfig, transaction: {state: string; challenge: string}, switchAccount = false): string {
  const url = new URL(AUTHORIZATION_ENDPOINT)
  url.search = new URLSearchParams({client_id: config.clientId, redirect_uri: config.redirectUri,
    response_type: 'code', response_mode: 'query', scope: SCOPE, state: transaction.state,
    code_challenge: transaction.challenge, code_challenge_method: 'S256', ...(switchAccount ? {prompt: 'select_account'} : {})}).toString()
  return url.href
}
/** Credentials never leave this server-side exchange or the in-memory session store. */
export async function exchangeAuthorizationCode(config: GatewayConfig, transaction: AuthTransaction, code: string, fetcher: typeof fetch = fetch, now: () => number = Date.now): Promise<{profile: Profile; credential: Credential}> {
  if (!code || code.length > 16_384) throw new AuthenticationError('microsoft')
  let stage: AuthenticationError['stage'] = 'microsoft'
  try {
    const form = new URLSearchParams({client_id: config.clientId, redirect_uri: config.redirectUri, scope: SCOPE,
      code, code_verifier: transaction.verifier, grant_type: 'authorization_code', ...(config.clientSecret ? {client_secret: config.clientSecret} : {})})
    const microsoft = await jsonRequest(fetcher, TOKEN_ENDPOINT, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json'}, body: form.toString()}, transaction.signal)
    const microsoftToken = token(microsoft.access_token)
    stage = 'xbox'
    const xbox = await jsonRequest(fetcher, XBOX_ENDPOINT, jsonPost({Properties: {AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${microsoftToken}`}, RelyingParty: 'http://auth.xboxlive.com', TokenType: 'JWT'}), transaction.signal)
    const xboxToken = token(xbox.Token); const xboxHash = userHash(xbox)
    stage = 'xsts'
    const xsts = await jsonRequest(fetcher, XSTS_ENDPOINT, jsonPost({Properties: {SandboxId: 'RETAIL', UserTokens: [xboxToken]}, RelyingParty: 'rp://api.minecraftservices.com/', TokenType: 'JWT'}), transaction.signal)
    const xstsToken = token(xsts.Token); const xstsHash = userHash(xsts)
    if (xboxHash !== xstsHash) throw new Error('Xbox identity changed during authentication')
    stage = 'minecraft'
    const minecraft = await jsonRequest(fetcher, MINECRAFT_ENDPOINT, jsonPost({identityToken: `XBL3.0 x=${xstsHash};${xstsToken}`}), transaction.signal)
    const accessToken = token(minecraft.access_token)
    const expires = minecraft.expires_in
    if (typeof expires !== 'number' || !Number.isSafeInteger(expires) || expires < 60 || expires > 86400) throw new Error('Invalid Minecraft credential lifetime')
    const expiresAt = now() + (expires - 30) * 1000
    const request: RequestInit = {headers: {Authorization: `Bearer ${accessToken}`, Accept: 'application/json'}}
    stage = 'entitlement'
    const entitlements = await jsonRequest(fetcher, ENTITLEMENTS_ENDPOINT, request, transaction.signal)
    if (!Array.isArray(entitlements.items) || !entitlements.items.some(item => {
      const name = object(item).name
      return name === 'game_minecraft' || name === 'product_minecraft'
    })) throw new Error('Minecraft Java ownership is required')
    stage = 'profile'
    const profileResponse = await jsonRequest(fetcher, PROFILE_ENDPOINT, request, transaction.signal)
    const profile = {id: typeof profileResponse.id === 'string' ? profileResponse.id.toLowerCase() : '', name: profileResponse.name}
    if (!validProfile(profile)) throw new Error('Minecraft Java profile is invalid')
    return {profile, credential: {accessToken, expiresAt}}
  } catch { throw new AuthenticationError(stage) }
}
