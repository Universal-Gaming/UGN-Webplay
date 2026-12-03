import { loadConfig } from './config.js'
import { createGateway } from './server.js'

async function main(): Promise<void> {
  const config = loadConfig()
  const {server, sessions} = createGateway(config)
  await sessions.load()
  server.listen(config.port, config.bind, () => {
    console.info(`UGN gateway listening at ${config.publicUrl}. Gameplay remains disabled pending release verification.`)
  })
  const shutdown = () => {
    server.close(() => process.exit(0))
    server.closeIdleConnections()
    const deadline = setTimeout(() => { server.closeAllConnections(); process.exit(1) }, 10_000)
    deadline.unref()
  }
  process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown)
  server.on('error', () => { console.error('UGN gateway could not start. Check the configured address and port.'); process.exitCode = 1; server.close() })
}
void main().catch(() => { console.error('UGN gateway configuration or remembered-session storage is invalid. No credentials were logged.'); process.exitCode = 1 })
