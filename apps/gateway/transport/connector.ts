import { lookup } from 'node:dns/promises';
import { createConnection, type Socket } from 'node:net';
import { SERVER_HOST, SERVER_PORT } from '../config.js';
import { validatePublicAddress } from '../status.js';
import { TransportError } from './codec.js';

/** No host, port or SRV destination comes from a browser or connection ticket. */
export async function connectUgn(signal: AbortSignal, timeoutMs = 5000): Promise<Socket> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  const resolved = lookup(SERVER_HOST, {all: true, verbatim: true});
  const addresses = await new Promise<Awaited<typeof resolved>>((resolve, reject) => {
    const abort = (): void => reject(new TransportError('CONNECT_CANCELLED'));
    deadline.addEventListener('abort', abort, {once: true});
    resolved.then(resolve, () => reject(new TransportError('DESTINATION_UNAVAILABLE'))).finally(() => deadline.removeEventListener('abort', abort));
    if (deadline.aborted) abort();
  });
  deadline.throwIfAborted();
  if (!addresses.length || addresses.some(item => !validatePublicAddress(item.address))) throw new TransportError('DESTINATION_POLICY');
  const address = addresses[0];
  return new Promise((resolve, reject) => {
    const socket = createConnection({host: address.address, family: address.family, port: SERVER_PORT});
    const abort = (): void => { socket.destroy(); reject(new TransportError('CONNECT_CANCELLED')); };
    deadline.addEventListener('abort', abort, {once: true});
    socket.once('error', () => { deadline.removeEventListener('abort', abort); reject(new TransportError('DESTINATION_UNAVAILABLE')); });
    socket.once('connect', () => { deadline.removeEventListener('abort', abort); if (deadline.aborted) { abort(); return; } socket.setNoDelay(true); resolve(socket); });
    if (deadline.aborted) abort();
  });
}
