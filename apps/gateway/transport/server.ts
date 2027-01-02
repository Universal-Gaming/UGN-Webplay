import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import { bridgeGameplay, type GameplayAuthority, type BridgeOptions } from './bridge.js';

export function createGameplayTransport(options: {authority: GameplayAuthority; protocol: number; publicOrigin: string; allowedOrigins: ReadonlySet<string>; maxConnections?: number; packs?: BridgeOptions['packs']}) {
  const server = new WebSocketServer({noServer: true, perMessageDeflate: false, maxPayload: 2097151});
  const connections = new Set<{close: () => void}>();
  const reject = (socket: Duplex, status: number): void => { socket.end(`HTTP/1.1 ${status} Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
  return {
    handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
      const origin = request.headers.origin;
      if (request.url !== '/connect' || request.headers.host !== new URL(options.publicOrigin).host || !origin || !options.allowedOrigins.has(origin)) { reject(socket, 403); return; }
      if (connections.size >= (options.maxConnections ?? 32)) { reject(socket, 503); return; }
      server.handleUpgrade(request, socket, head, websocket => {
        const connection = bridgeGameplay(websocket, {authority: options.authority, protocol: options.protocol, origin, packs: options.packs});
        connections.add(connection); websocket.once('close', () => connections.delete(connection));
      });
    },
    close(): void { for (const connection of connections) connection.close(); connections.clear(); server.close(); },
  };
}
