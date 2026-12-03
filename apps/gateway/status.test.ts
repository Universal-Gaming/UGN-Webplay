import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, createConnection, type Server } from 'node:net';
import { createStatusService, decodeStatusResponse, encodeVarInt, TARGET_HOST, TARGET_PORT, validatePublicAddress } from './status.js';

function packet(data: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(data));
  const body = Buffer.concat([Buffer.from([0]), encodeVarInt(json.length), json]);
  return Buffer.concat([encodeVarInt(body.length), body]);
}
const sample = { version: { name: 'Test Java', protocol: 769 }, players: { online: 3, max: 20 }, description: { text: 'Fixture only' } };

test('public destination policy rejects SSRF and mapped private addresses', () => {
  for (const address of ['127.0.0.1', '10.0.0.1', '172.16.4.5', '192.168.0.1', '169.254.169.254', '100.64.0.1', '192.0.2.1', '198.51.100.1', '203.0.113.1', '224.0.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fc00::1', 'ff02::1', '2001:db8::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', 'fe80::1%eth0', 'invalid']) {
    assert.equal(validatePublicAddress(address), false, address);
  }
  assert.equal(validatePublicAddress('8.8.8.8'), true);
  assert.equal(validatePublicAddress('2606:4700:4700::1111'), true);
});

test('status parser handles fragmented packets and discards unneeded metadata', () => {
  const bytes = packet(sample);
  for (let index = 0; index < bytes.length; index++) assert.equal(decodeStatusResponse(bytes.subarray(0, index)), null);
  assert.deepEqual(decodeStatusResponse(bytes), { version: sample.version, players: sample.players });
});

test('status parser rejects malformed, oversized and invalid JSON frames', () => {
  assert.throws(() => decodeStatusResponse(Buffer.from([0xff, 0xff, 0xff, 0xff, 0x1f])));
  assert.throws(() => decodeStatusResponse(encodeVarInt(65_537)));
  assert.throws(() => decodeStatusResponse(Buffer.from([3, 1, 1, 0])));
  assert.throws(() => decodeStatusResponse(Buffer.from([3, 0, 1, 0xff])));
  assert.throws(() => decodeStatusResponse(packet({ version: { name: 'fake', protocol: -1 } })));
  assert.throws(() => decodeStatusResponse(Buffer.concat([packet(sample), Buffer.from([0])])));
  assert.deepEqual([...encodeVarInt(-1)], [255, 255, 255, 255, 15]);
});

test('all DNS answers must be approved before any socket is opened', async () => {
  let connections = 0;
  const service = createStatusService({
    resolve: async () => [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }],
    connect: () => { connections++; throw new Error('must not dial'); },
  });
  const status = await service.get();
  assert.equal(status.state, 'unavailable');
  assert.equal(connections, 0);
  assert.equal(status.host, TARGET_HOST);
  assert.equal(status.port, TARGET_PORT);
});

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return address.port;
}

test('actual loopback status exchange coalesces callers, bounds cache and pins resolved address', async (context) => {
  let queries = 0;
  const server = createServer((socket) => {
    socket.once('data', (bytes: Buffer) => {
      assert.ok(bytes.includes(Buffer.from(TARGET_HOST)));
      assert.deepEqual([...bytes.subarray(-2)], [1, 0]);
      queries++;
      const response = packet(sample);
      socket.write(response.subarray(0, 2));
      setTimeout(() => socket.end(response.subarray(2)), 5);
    });
  });
  const port = await listen(server);
  context.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  let now = 1_700_000_000_000;
  const service = createStatusService({
    now: () => now, cacheMs: 30_000,
    resolve: async () => [{ address: '8.8.8.8', family: 4 }],
    connect: (address) => {
      assert.deepEqual(address, { address: '8.8.8.8', family: 4 });
      return createConnection({ host: '127.0.0.1', port });
    },
  });
  const [first, second] = await Promise.all([service.get(), service.get()]);
  assert.equal(first.state, 'online');
  assert.deepEqual(first.players, sample.players);
  assert.equal(first.checkedAt, new Date(now).toISOString());
  assert.deepEqual(first, second);
  assert.equal(queries, 1);
  first.version!.name = 'mutated';
  assert.equal((await service.get()).version?.name, 'Test Java');
  now += 30_001;
  assert.equal((await service.get()).state, 'online');
  assert.equal(queries, 2);
});

test('DNS deadline cannot open a late connection', async () => {
  let connections = 0;
  const service = createStatusService({
    timeoutMs: 5,
    resolve: () => new Promise((resolve) => setTimeout(() => resolve([{ address: '8.8.8.8', family: 4 }]), 25)),
    connect: () => { connections++; throw new Error('late connection'); },
  });
  assert.equal((await service.get()).state, 'unavailable');
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(connections, 0);
});
