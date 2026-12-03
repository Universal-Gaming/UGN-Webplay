import { Duplex } from 'stream'
import type { Client, ClientOptions } from 'minecraft-protocol'

type Launch = { nonce: string, gatewayUrl: string, profile: { id: string, name: string }, resourcePackHosts?: readonly string[] }
let context: Launch | undefined
let websocket: WebSocket | undefined
let stream: Duplex | undefined
let ticketRequest: { id: string, resolve: (ticket: string) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> } | undefined
const packDescriptors = new Map<string, { leaseId: string, packId: string, required: boolean }>()
const packRequests = new Map<string, { resolve: (bytes: ArrayBuffer) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout>, cleanup: () => void }>()
const uuidPattern = /^[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}$/
function cancelPackRequests() {
  packDescriptors.clear()
  for (const [requestId, request] of packRequests) { clearTimeout(request.timer); request.cleanup(); notify({ type: 'ugn:resource-pack-cancel', requestId }); request.reject(new Error('LAUNCH_CANCELLED')) }
  packRequests.clear()
}

export function notify(message: Record<string, unknown>) {
  if (window.parent !== window && context) window.parent.postMessage({ ...message, nonce: context.nonce }, location.origin)
}
export function configureLaunch(value: Launch) { if (context) throw new Error('ALREADY_LAUNCHED'); context = value }
export function verifiedProfile() { if (!context) throw new Error('LAUNCH_REQUIRED'); return context.profile }
export function getLaunchContext() {
  if (!context) throw new Error('LAUNCH_REQUIRED')
  return { nonce: context.nonce, gatewayUrl: context.gatewayUrl, profile: { ...context.profile }, resourcePackHosts: [...(context.resourcePackHosts ?? [])] }
}
export function requestResourcePack(packId: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  if (signal?.aborted) return Promise.reject(new Error('PACK_TRANSFER_CANCELLED'))
  const descriptor = packDescriptors.get(packId)
  if (!context || !descriptor) return Promise.reject(new Error('PACK_LEASE_REQUIRED'))
  if (packRequests.size >= 8) return Promise.reject(new Error('PACK_REQUEST_LIMIT'))
  packDescriptors.delete(packId)
  return new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID()
    const abort = () => { clearTimeout(timer); packRequests.delete(requestId); cleanup(); notify({ type: 'ugn:resource-pack-cancel', requestId }); reject(new Error('PACK_TRANSFER_CANCELLED')) }
    const cleanup = () => signal?.removeEventListener('abort', abort)
    const timer = setTimeout(() => { packRequests.delete(requestId); cleanup(); notify({ type: 'ugn:resource-pack-cancel', requestId }); reject(new Error('PACK_TRANSFER_TIMEOUT')) }, 300_000)
    packRequests.set(requestId, { resolve, reject, timer, cleanup })
    signal?.addEventListener('abort', abort, { once: true })
    notify({ type: 'ugn:resource-pack-request', requestId, leaseId: descriptor.leaseId, packId: descriptor.packId })
  })
}
export function receiveResourcePack(event: MessageEvent) {
  if (!context || event.source !== parent || event.origin !== location.origin) return
  const message = event.data
  if (!message || message.nonce !== context.nonce || typeof message.requestId !== 'string') return
  const request = packRequests.get(message.requestId)
  if (!request) return
  if (message.type === 'ugn:resource-pack-progress' && Number.isSafeInteger(message.downloaded) && message.downloaded >= 0 && Number.isSafeInteger(message.total) && message.total >= message.downloaded && message.total <= 256 * 1024 * 1024) {
    notify({ type: 'ugn:client-state', state: 'resource-pack', downloaded: message.downloaded, total: message.total }); return
  }
  if (message.type !== 'ugn:resource-pack-data' && message.type !== 'ugn:resource-pack-error') return
  clearTimeout(request.timer); request.cleanup(); packRequests.delete(message.requestId)
  if (message.type === 'ugn:resource-pack-data' && message.bytes instanceof ArrayBuffer && message.bytes.byteLength > 0 && message.bytes.byteLength <= 256 * 1024 * 1024) request.resolve(message.bytes)
  else request.reject(new Error('PACK_TRANSFER_FAILED'))
}
export function receiveTicket(event: MessageEvent) {
  if (!context || !ticketRequest || event.source !== parent || event.origin !== location.origin) return
  const message = event.data
  if (!message || message.nonce !== context.nonce || message.requestId !== ticketRequest.id) return
  if (message.type === 'ugn:client-ticket' && typeof message.ticket === 'string' && /^[A-Za-z0-9_-]{32,256}$/.test(message.ticket)) {
    const pending = ticketRequest; ticketRequest = undefined; clearTimeout(pending.timer); pending.resolve(message.ticket)
  } else if (message.type === 'ugn:client-ticket-error') {
    const pending = ticketRequest; ticketRequest = undefined; clearTimeout(pending.timer); pending.reject(new Error('TICKET_UNAVAILABLE'))
  }
}

export async function getWebsocketStream(_host?: string) {
  if (!context || websocket) throw new Error('TRANSPORT_LAUNCH_REQUIRED')
  const ticket = await new Promise<string>((resolve, reject) => {
    const id = crypto.randomUUID()
    const timer = setTimeout(() => { if (ticketRequest?.id === id) { ticketRequest = undefined; reject(new Error('TICKET_TIMEOUT')) } }, 20_000)
    ticketRequest = { id, resolve, reject, timer }
    notify({ type: 'ugn:client-ticket-request', requestId: id })
  })
  if (!context) throw new Error('LAUNCH_CANCELLED')
  const ws = new WebSocket(context.gatewayUrl)
  websocket = ws
  ws.binaryType = 'arraybuffer'
  const duplex = new Duplex({
    read() {},
    write(chunk, _encoding, callback) {
      if (ws.readyState !== WebSocket.OPEN) { callback(new Error('TRANSPORT_CLOSED')); return }
      if (ws.bufferedAmount > 4 * 1024 * 1024) { callback(new Error('TRANSPORT_BACKPRESSURE')); ws.close(1009); return }
      ws.send(chunk); callback()
    },
    destroy(error, callback) { ws.close(1000); callback(error) },
  })
  stream = duplex
  duplex.on('error', () => {})
  ws.addEventListener('message', event => {
    if (typeof event.data === 'string') {
      if (event.data.length > 2048) { ws.close(1008); return }
      try {
        const message = JSON.parse(event.data)
        if (message.type === 'ugn:resource-pack') {
          if (typeof message.leaseId !== 'string' || !/^[A-Za-z0-9_-]{24,128}$/.test(message.leaseId) || typeof message.packId !== 'string' || !uuidPattern.test(message.packId) || typeof message.required !== 'boolean' || packDescriptors.size >= 32) { ws.close(1008); return }
          packDescriptors.set(message.packId, { leaseId: message.leaseId, packId: message.packId, required: message.required }); return
        }
        if (message.type !== 'ugn:connection-state' || typeof message.state !== 'string') { ws.close(1008); return }
        notify({ type: 'ugn:client-state', state: message.state })
      } catch { ws.close(1008) }
      return
    }
    if (!(event.data instanceof ArrayBuffer) || event.data.byteLength > 2 * 1024 * 1024) { ws.close(1009); return }
    duplex.push(Buffer.from(event.data))
  })
  ws.addEventListener('close', () => { cancelPackRequests(); duplex.push(null); duplex.end(); notify({ type: 'ugn:client-state', state: 'disconnected' }) })
  ws.addEventListener('error', () => { duplex.destroy(new Error('TRANSPORT_ERROR')) })
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => { ws.send(JSON.stringify({ type: 'authorize', ticket })); resolve() }, { once: true })
    ws.addEventListener('error', () => reject(new Error('TRANSPORT_OPEN_FAILED')), { once: true })
    ws.addEventListener('close', () => reject(new Error('TRANSPORT_CLOSED')), { once: true })
  })
  return { mineflayerStream: duplex, ws }
}

export function disposeTransport() {
  if (ticketRequest) { clearTimeout(ticketRequest.timer); ticketRequest.reject(new Error('LAUNCH_CANCELLED')); ticketRequest = undefined }
  stream?.destroy(); stream = undefined
  websocket?.close(1000); websocket = undefined
  cancelPackRequests()
  context = undefined
}

export function authenticateVerifiedProfile(client: Client, options: ClientOptions) {
  const profile = verifiedProfile()
  const connect = options.connect
  if (typeof connect !== 'function') throw new Error('TRANSPORT_CONNECT_REQUIRED')
  client.username = profile.name
  client.uuid = profile.id.replaceAll('-', '')
  options.username = profile.name
  options.auth = authenticateVerifiedProfile
  // The gateway owns official session joining and wire encryption. No access
  // token, password, refresh token or fictitious offline UUID exists here.
  queueMicrotask(() => connect(client))
}
