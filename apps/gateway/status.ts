import { lookup } from 'node:dns/promises';
import { createConnection, type Socket } from 'node:net';
import { performance } from 'node:perf_hooks';
import ipaddr from 'ipaddr.js';

export const TARGET_HOST = 'play.universalgaming.us';
export const TARGET_PORT = 25565;
const MAX_PACKET_BYTES = 65_536;

export interface ServerStatus {
  state: 'online' | 'offline' | 'unavailable' | 'unknown';
  host: string;
  port: number;
  version: { name: string; protocol: number } | null;
  players: { online: number; max: number } | null;
  latencyMs: number | null;
  checkedAt: string | null;
}

interface Address { address: string; family: number }
interface StatusDependencies {
  resolve?: () => Promise<Address[]>;
  connect?: (address: Address) => Socket;
  now?: () => number;
  timeoutMs?: number;
  cacheMs?: number;
}

/** Only global unicast addresses may be dialled; normalize mapped IPv4 first. */
export function validatePublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address) || address.includes('%')) return false;
  const parsed = ipaddr.process(address);
  return parsed.range() === 'unicast';
}

export function encodeVarInt(value: number): Buffer {
  if (!Number.isInteger(value) || value < -2_147_483_648 || value > 2_147_483_647) {
    throw new Error('Invalid Minecraft VarInt');
  }
  let remaining = value >>> 0;
  const bytes: number[] = [];
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining) byte |= 0x80;
    bytes.push(byte);
  } while (remaining);
  return Buffer.from(bytes);
}

function readVarInt(bytes: Buffer, start: number): { value: number; next: number } | null {
  let value = 0;
  for (let index = 0; index < 5; index++) {
    const byte = bytes[start + index];
    if (byte === undefined) return null;
    if (index === 4 && (byte & 0xf0) !== 0) throw new Error('Oversized VarInt');
    value |= (byte & 0x7f) << (index * 7);
    if (!(byte & 0x80)) return { value: value >>> 0, next: start + index + 1 };
  }
  throw new Error('Malformed VarInt');
}

function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647;
}

/** Parses one complete bounded Minecraft status packet; null means more bytes are needed. */
export function decodeStatusResponse(bytes: Buffer): Pick<ServerStatus, 'version' | 'players'> | null {
  const frame = readVarInt(bytes, 0);
  if (!frame) return null;
  if (frame.value < 3 || frame.value > MAX_PACKET_BYTES) throw new Error('Invalid status frame size');
  const end = frame.next + frame.value;
  if (bytes.length < end) return null;
  if (bytes.length !== end) throw new Error('Unexpected trailing status data');
  const packet = readVarInt(bytes, frame.next);
  if (!packet || packet.value !== 0) throw new Error('Unexpected status packet');
  const jsonLength = readVarInt(bytes, packet.next);
  if (!jsonLength || jsonLength.next + jsonLength.value !== end) throw new Error('Invalid status JSON length');
  const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(jsonLength.next, end));
  const data: unknown = JSON.parse(json);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid server status');
  const record = data as Record<string, unknown>;
  const version = record.version as Record<string, unknown> | undefined;
  if (!version || typeof version.name !== 'string' || !integer(version.protocol)) throw new Error('Invalid advertised version');
  const name = Array.from(version.name.replace(/\u00a7[0-9a-fk-or]/giu, ''))
    .filter((character) => character.charCodeAt(0) > 31 && character.charCodeAt(0) !== 127).join('').slice(0, 100).trim();
  if (!name) throw new Error('Empty advertised version');
  const players = record.players as Record<string, unknown> | undefined;
  return {
    version: { name, protocol: version.protocol },
    players: players && integer(players.online) && integer(players.max)
      ? { online: players.online, max: players.max } : null,
  };
}

function statusRequest(): Buffer {
  const host = Buffer.from(TARGET_HOST, 'utf8');
  const port = Buffer.alloc(2);
  port.writeUInt16BE(TARGET_PORT);
  const handshake = Buffer.concat([Buffer.from([0]), encodeVarInt(-1), encodeVarInt(host.length), host, port, Buffer.from([1])]);
  return Buffer.concat([encodeVarInt(handshake.length), handshake, Buffer.from([1, 0])]);
}

function copy(status: ServerStatus): ServerStatus {
  return { ...status, version: status.version ? { ...status.version } : null, players: status.players ? { ...status.players } : null };
}

/** Dependencies are injected by isolated tests, never from HTTP or environment input. */
export function createStatusService(dependencies: StatusDependencies = {}): { get: () => Promise<ServerStatus> } {
  const resolve = dependencies.resolve ?? (() => lookup(TARGET_HOST, { all: true, verbatim: true }));
  const connect = dependencies.connect ?? ((address: Address) => createConnection({ host: address.address, family: address.family, port: TARGET_PORT }));
  const now = dependencies.now ?? Date.now;
  const timeoutMs = Math.min(5000, Math.max(1, dependencies.timeoutMs ?? 5000));
  const cacheMs = Math.max(0, dependencies.cacheMs ?? 30_000);
  let cached: ServerStatus | undefined;
  let cachedAt = 0;
  let pending: Promise<ServerStatus> | undefined;

  const probe = (): Promise<ServerStatus> => new Promise((fulfill) => {
    let finished = false;
    let socket: Socket | undefined;
    let received = Buffer.alloc(0);
    const started = performance.now();
    const finish = (state: ServerStatus['state'], details?: Pick<ServerStatus, 'version' | 'players'>): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket?.destroy();
      fulfill({
        state, host: TARGET_HOST, port: TARGET_PORT,
        version: details?.version ?? null, players: details?.players ?? null,
        latencyMs: state === 'online' ? Math.max(0, Math.round(performance.now() - started)) : null,
        checkedAt: new Date(now()).toISOString(),
      });
    };
    const timer = setTimeout(() => finish('unavailable'), timeoutMs);
    void resolve().then((addresses) => {
      if (finished) return;
      if (!addresses.length || addresses.some((address) => !validatePublicAddress(address.address) || ![4, 6].includes(address.family))) {
        finish('unavailable');
        return;
      }
      const address = addresses.find((candidate) => candidate.family === 4) ?? addresses[0];
      if (!address) { finish('unavailable'); return; }
      try { socket = connect(address); } catch { finish('unavailable'); return; }
      socket.once('connect', () => socket?.write(statusRequest()));
      socket.on('data', (chunk: Buffer) => {
        if (finished) return;
        if (received.length + chunk.length > MAX_PACKET_BYTES + 5) { finish('unavailable'); return; }
        received = Buffer.concat([received, chunk]);
        try {
          const decoded = decodeStatusResponse(received);
          if (decoded) finish('online', decoded);
        } catch { finish('unavailable'); }
      });
      socket.once('error', (error: NodeJS.ErrnoException) => finish(error.code === 'ECONNREFUSED' ? 'offline' : 'unavailable'));
      socket.once('close', () => finish('unavailable'));
    }).catch(() => finish('unavailable'));
  });

  return { get: async () => {
    if (cached && now() - cachedAt < cacheMs) return copy(cached);
    if (!pending) pending = probe().then((result) => { cached = result; cachedAt = now(); return result; }).finally(() => { pending = undefined; });
    return copy(await pending);
  } };
}

const statusService = createStatusService();
export const getServerStatus = (): Promise<ServerStatus> => statusService.get();
