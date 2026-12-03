import assert from 'node:assert/strict'
import test from 'node:test'
import { configureLaunch, disposeTransport, getWebsocketStream, receiveTicket, authenticateVerifiedProfile, requestResourcePack, receiveResourcePack } from '../../patches/client/transport'

class FakeWebSocket extends EventTarget {
  static OPEN = 1
  static last: FakeWebSocket
  readyState = 0
  binaryType = ''
  bufferedAmount = 0
  sent: unknown[] = []
  url: string
  constructor(url: string) { super(); this.url = url; FakeWebSocket.last = this }
  send(value: unknown) { this.sent.push(value) }
  close() { this.readyState = 3; this.dispatchEvent(new Event('close')) }
  open() { this.readyState = 1; this.dispatchEvent(new Event('open')) }
  message(data: unknown) { this.dispatchEvent(new MessageEvent('message', { data })) }
}

test('verified transport consumes a correlated memory ticket, sends authorization first and separates control from Minecraft frames', async () => {
  const original = { window: globalThis.window, location: globalThis.location, parent: globalThis.parent, WebSocket: globalThis.WebSocket }
  const messages: Record<string, unknown>[] = []
  const owner = { postMessage(message: Record<string, unknown>, origin: string) { assert.equal(origin, 'https://webplay.example'); messages.push(message) } }
  Object.assign(globalThis, { window: { parent: owner }, parent: owner, location: { origin: 'https://webplay.example' }, WebSocket: FakeWebSocket })
  try {
    configureLaunch({ nonce: 'a'.repeat(32), gatewayUrl: 'wss://gateway.example/connect', profile: { id: '0'.repeat(32), name: 'VerifiedUGN' } })
    const pending = getWebsocketStream('attacker.example')
    const request = messages.at(-1)!
    assert.equal(request.type, 'ugn:client-ticket-request')
    const event = (source: unknown, origin: string, requestId: unknown) => ({ source, origin, data: { type: 'ugn:client-ticket', nonce: 'a'.repeat(32), requestId, ticket: 't'.repeat(43) } }) as MessageEvent
    receiveTicket(event({}, 'https://webplay.example', request.requestId))
    receiveTicket(event(owner, 'https://attacker.example', request.requestId))
    receiveTicket(event(owner, 'https://webplay.example', 'unrelated'))
    assert.equal(FakeWebSocket.last, undefined)
    receiveTicket(event(owner, 'https://webplay.example', request.requestId))
    await new Promise(resolve => setImmediate(resolve))
    const socket = FakeWebSocket.last
    assert.equal(socket.url, 'wss://gateway.example/connect')
    socket.open()
    const { mineflayerStream } = await pending
    assert.deepEqual(JSON.parse(socket.sent[0] as string), { type: 'authorize', ticket: 't'.repeat(43) })
    const packets: Buffer[] = []
    mineflayerStream.on('data', data => packets.push(data))
    socket.message(JSON.stringify({ type: 'ugn:connection-state', state: 'joining' }))
    socket.message(Uint8Array.from([1, 2, 3]).buffer)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(packets.length, 1)
    assert.deepEqual([...packets[0]], [1, 2, 3])
    mineflayerStream.write(Buffer.from([4, 5]))
    assert.deepEqual([...(socket.sent[1] as Buffer)], [4, 5])
    let connected = 0
    const client: { username?: string, uuid?: string } = {}
    const options = { connect(candidate: unknown) { assert.equal(candidate, client); connected++ } }
    authenticateVerifiedProfile(client, options)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(client.username, 'VerifiedUGN')
    assert.equal(client.uuid, '0'.repeat(32))
    assert.equal(connected, 1)
    assert.equal('session' in client, false)
    assert.equal('accessToken' in options, false)
    const packId = '12345678-1234-4567-8901-234567890123'
    await assert.rejects(requestResourcePack(packId), /PACK_LEASE_REQUIRED/)
    const descriptor = { type: 'ugn:resource-pack', leaseId: 'l'.repeat(43), packId, required: true }
    socket.message(JSON.stringify(descriptor))
    const abort = new AbortController()
    const cancelled = requestResourcePack(packId, abort.signal)
    const firstRequest = messages.at(-1)!
    assert.equal(firstRequest.type, 'ugn:resource-pack-request')
    assert.equal(firstRequest.leaseId, descriptor.leaseId)
    abort.abort()
    await assert.rejects(cancelled, /PACK_TRANSFER_CANCELLED/)
    assert.equal(messages.at(-1)!.type, 'ugn:resource-pack-cancel')
    assert.equal(messages.at(-1)!.requestId, firstRequest.requestId)
    socket.message(JSON.stringify(descriptor))
    const download = requestResourcePack(packId)
    const secondRequest = messages.at(-1)!
    const bytes = Uint8Array.from([0, 1, 2, 3]).buffer
    const packEvent = (source: unknown, origin: string) => ({ source, origin, data: { type: 'ugn:resource-pack-data', nonce: 'a'.repeat(32), requestId: secondRequest.requestId, bytes } }) as MessageEvent
    receiveResourcePack(packEvent({}, 'https://webplay.example'))
    receiveResourcePack(packEvent(owner, 'https://attacker.example'))
    receiveResourcePack(packEvent(owner, 'https://webplay.example'))
    assert.equal(await download, bytes)
    await assert.rejects(requestResourcePack(packId), /PACK_LEASE_REQUIRED/, 'Consumed descriptor cannot be replayed')
    socket.message(JSON.stringify(descriptor))
    const disconnectedDownload = requestResourcePack(packId)
    socket.message('{"type":"unexpected"}')
    assert.equal(socket.readyState, 3)
    await assert.rejects(disconnectedDownload, /LAUNCH_CANCELLED/)
  } finally { disposeTransport(); Object.assign(globalThis, original) }
})
