import { loadConfig } from './config.js'
import { createGateway } from './server.js'
import { inspectRuntime } from './runtime-readiness.js'
import { createGameplayTransport } from './transport/server.js'

async function main(): Promise<void> {
  const config = loadConfig()
  const runtime = await inspectRuntime()
  const {server, sessions, transport, resourcePacks} = createGateway(config, {runtime,
    ...(runtime.ready && config.authenticationConfigured ? {transportFactory: (authority, resourcePacks) => createGameplayTransport({authority, packs: resourcePacks, protocol: runtime.protocol, publicOrigin: config.publicUrl, allowedOrigins: config.allowedOrigins, maxConnections: config.maxConnections})} : {})})
  await sessions.load()
  server.listen(config.port, config.bind, () => {
    console.info(`UGN gateway listening at ${config.publicUrl}. ${transport ? 'Native client transport is installed; live acceptance remains pending.' : 'Sign-in and native-client configuration must be completed before gameplay.'}`)
  })
  const shutdown = () => {
    transport?.close()
    resourcePacks.close()
    server.close(() => process.exit(0))
    server.closeIdleConnections()
    const deadline = setTimeout(() => { server.closeAllConnections(); process.exit(1) }, 10_000)
    deadline.unref()
  }
  process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown)
  server.on('error', () => { console.error('UGN gateway could not start. Check the configured address and port.'); process.exitCode = 1; server.close() })
}
void main().catch(() => { console.error('UGN gateway configuration or remembered-session storage is invalid. No credentials were logged.'); process.exitCode = 1 })
