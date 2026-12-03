import { configureLaunch, disposeTransport, notify, receiveTicket, receiveResourcePack } from './transport'
import { disposeOfficialAssets, prepareOfficialAssets } from './runtime-assets'

type NativeBot = {
  quit(): void
  once(event: 'spawn' | 'end', listener: () => void): unknown
  _client: { once(event: 'error', listener: () => void): unknown }
}
const runtimeWindow = window as Window & {
  bot?: NativeBot
  customEvents: { on(event: 'mineflayerBotCreated', listener: () => void): unknown }
}

let launched = false
let nonce = ''
const abort = new AbortController()
function status(message: string) { const element = document.getElementById('ugn-status'); if (element) element.textContent = message }

window.addEventListener('message', async event => {
  if (event.source !== parent || event.origin !== location.origin || parent === window) return
  const message = event.data
  if (!message || typeof message !== 'object') return
  if (message.type === 'ugn:client-ticket' || message.type === 'ugn:client-ticket-error') { receiveTicket(event); return }
  if (['ugn:resource-pack-data', 'ugn:resource-pack-error', 'ugn:resource-pack-progress'].includes(message.type)) { receiveResourcePack(event); return }
  if (message.type === 'ugn:disconnect' && launched && message.nonce === nonce) {
    abort.abort(); runtimeWindow.bot?.quit(); disposeTransport(); disposeOfficialAssets(); status('Disconnected from UGN.'); return
  }
  if (message.type !== 'ugn:launch' || launched) return
  if (typeof message.nonce !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(message.nonce)) return
  if (typeof message.profile?.id !== 'string' || !/^(?:[a-fA-F0-9]{32}|[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12})$/.test(message.profile.id)) return
  if (typeof message.profile?.name !== 'string' || !/^[A-Za-z0-9_]{1,16}$/.test(message.profile.name)) return
  let url: URL
  try { url = new URL(message.gatewayUrl) } catch { return }
  const localGateway = ['localhost', '127.0.0.1'].includes(location.hostname) && ['localhost', '127.0.0.1'].includes(url.hostname)
  if (!['wss:', ...(localGateway ? ['ws:'] : [])].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/connect' || !/^[a-zA-Z0-9.-]+$/.test(url.hostname)) return
  const hosts: unknown = message.resourcePackHosts ?? []
  if (!Array.isArray(hosts) || hosts.length > 64 || hosts.some(host => typeof host !== 'string' || host.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(host))) return
  launched = true; nonce = message.nonce
  // The initial document permits WSS so one portable build can use the owner's
  // configured gateway. Once the trusted parent supplies it, intersect that
  // policy with this exact origin before any assets or runtime code are loaded.
  const connectionPolicy = document.createElement('meta')
  connectionPolicy.httpEquiv = 'Content-Security-Policy'
  connectionPolicy.content = `connect-src 'self' blob: https://piston-data.mojang.com https://textures.minecraft.net ${url.origin}`
  document.head.append(connectionPolicy)
  configureLaunch({ nonce, gatewayUrl: url.href, profile: { id: message.profile.id, name: message.profile.name }, resourcePackHosts: hosts })
  try {
    status('Downloading official Minecraft 26.2 resources…')
    await prepareOfficialAssets((downloaded, total) => notify({ type: 'ugn:client-state', state: 'assets', downloaded, total }), abort.signal)
    abort.signal.throwIfAborted()
    status('Preparing native Minecraft 26.2…')
    notify({ type: 'ugn:client-state', state: 'preparing' })
    const runtime = await import('../src/index')
    const { miscUiState } = await import('../src/globalState')
    while (!miscUiState.fsReady || !miscUiState.appConfig) {
      abort.signal.throwIfAborted(); await new Promise(resolve => setTimeout(resolve, 40))
    }
    runtimeWindow.customEvents.on('mineflayerBotCreated', () => {
      const bot = runtimeWindow.bot
      bot?.once('spawn', () => notify({ type: 'ugn:client-state', state: 'loading-world' }))
      bot?.once('end', () => notify({ type: 'ugn:client-state', state: 'disconnected' }))
      bot?._client.once('error', () => notify({ type: 'ugn:client-error', code: 'CONNECTION_FAILED', message: 'The Minecraft connection ended. Return to WebPlay and reconnect.' }))
    })
    status('Joining Universal Gaming…')
    await runtime.connect({ server: 'play.universalgaming.us:25565', botVersion: '26.2', username: message.profile.name, saveServerToHistory: false, ignoreQs: true, onSuccessfulPlay: () => notify({ type: 'ugn:client-state', state: 'playing' }) })
  } catch {
    if (abort.signal.aborted) return
    status('Minecraft could not start. Return to WebPlay and retry.')
    notify({ type: 'ugn:client-error', code: 'CLIENT_START_FAILED', message: 'Minecraft could not start. Return to WebPlay and retry.' })
    disposeTransport()
  }
})
window.addEventListener('pagehide', () => { abort.abort(); disposeTransport(); disposeOfficialAssets() }, { once: true })
status(parent === window ? 'Launch Minecraft from UGN WebPlay.' : 'Waiting for UGN WebPlay…')
if (parent !== window) parent.postMessage({ type: 'ugn:client-ready' }, location.origin)
