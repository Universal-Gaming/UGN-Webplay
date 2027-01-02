import {test, expect, type Page} from '@playwright/test';
import type {GameClientHost} from '../../apps/web/src/game-client';

interface Harness {
  host: GameClientHost; controller: AbortController; result: string;
  states: string[]; errors: string[]; ticketCalls: number; packCalls: number; packCancelled: boolean;
}
declare global { interface Window { hostHarness: Harness } }

const lease = 'l'.repeat(43);
const pack = '12345678-1234-4234-8234-123456789012';
const profile = {id: 'a'.repeat(32), name: 'VerifiedPlayer'};
async function setup(page: Page, mode = 'ready', mismatch = false): Promise<void> {
  await page.route('**/host-harness', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><div id="game"></div>'}));
  await page.route('**/client/runtime-manifest.json', route => route.fulfill({json: {version: '26.2', protocol: 776, entry: 'index.html'}}));
  await page.route('**/client/index.html', route => route.fulfill({contentType: 'text/html', body: `<!doctype html><script>
    let launch;
    const send = message => parent.postMessage({...message, nonce: launch.nonce}, location.origin);
    addEventListener('message', event => {
      const m = event.data;
      if (event.source !== parent || event.origin !== location.origin) return;
      if (m.type === 'ugn:launch') {
        launch = m; document.body.dataset.launch = JSON.stringify(m);
        if (${JSON.stringify(mode)} === 'spoof') {
          parent.postMessage({type:'ugn:client-state',nonce:'wrong',state:'playing'}, location.origin);
          return;
        }
        setTimeout(() => send({type:'ugn:client-ticket-request',requestId:'ticket1'}), 25);
      }
      if (m.type === 'ugn:client-ticket') {
        send({type:'ugn:resource-pack-request',requestId:'pack1',leaseId:${JSON.stringify(lease)},packId:${JSON.stringify(pack)}});
        if (['cancelpack', 'cancelrace'].includes(${JSON.stringify(mode)})) setTimeout(() => send({type:'ugn:resource-pack-cancel',requestId:'pack1'}), 20);
      }
      if (m.type === 'ugn:resource-pack-progress') document.body.dataset.progress = String(m.downloaded);
      if (m.type === 'ugn:resource-pack-error') document.body.dataset.packError = m.code;
      if (m.type === 'ugn:resource-pack-data') {
        document.body.dataset.bytes = Array.from(new Uint8Array(m.bytes)).join(',');
        send({type:'ugn:client-state',state:'playing'});
      }
    });
    parent.postMessage({type:'ugn:client-ready'}, location.origin);
  </script>`}));
  await page.goto('/host-harness');
  await page.evaluate(async ({identity, mismatch, mode}) => {
    const modulePath = '/src/game-client.ts';
    const {GameClientHost} = await import(/* @vite-ignore */ modulePath) as typeof import('../../apps/web/src/game-client');
    const harness: Harness = {host: new GameClientHost(document.querySelector('#game')!), controller: new AbortController(), result: 'pending', states: [], errors: [], ticketCalls: 0, packCalls: 0, packCancelled: false};
    window.hostHarness = harness;
    void harness.host.start({gatewayUrl: 'https://gateway.example.org', profile: identity, resourcePackHosts: ['packs.example.org'], signal: harness.controller.signal,
      onState: state => harness.states.push(state.state), onError: error => harness.errors.push(error.code),
      getTicket: async () => {harness.ticketCalls++; return {ticket: 'fixture-one-use-ticket', expiresAt: Date.now() + 30000, profile: mismatch ? {...identity, name: 'OtherPlayer'} : identity};},
      getPack: async (leaseId, packId, signal, progress) => {
        if (leaseId !== 'l'.repeat(43) || packId !== '12345678-1234-4234-8234-123456789012') throw new Error('wrong pack');
        harness.packCalls++; progress?.(3, 3);
        if (mode === 'cancelpack') await new Promise<void>((_resolve, reject) => signal!.addEventListener('abort', () => {harness.packCancelled = true; reject(new Error('cancelled'));}, {once: true}));
        if (mode === 'slowpack') await new Promise<void>((resolve, reject) => {const timer = setTimeout(resolve, 125000); signal!.addEventListener('abort', () => {clearTimeout(timer); reject(new Error('cancelled'));}, {once: true});});
        if (mode === 'cancelrace') await new Promise<void>(resolve => setTimeout(resolve, 100));
        return new Uint8Array([8, 9, 10]).buffer;
      },
    }).then(() => {harness.result = 'playing';}, error => {harness.result = error.code || 'error';});
  }, {identity: profile, mismatch, mode});
}

test('iframe launch requests a fresh ticket after initialization and transfers only the lease-bound pack', async ({page}) => {
  await page.clock.install();
  await setup(page);
  await expect.poll(() => page.evaluate(() => window.hostHarness.result)).toBe('playing');
  const child = page.frameLocator('#game iframe');
  const launch = JSON.parse((await child.locator('body').getAttribute('data-launch'))!);
  expect(launch.gatewayUrl).toBe('wss://gateway.example.org/connect'); expect(launch.profile).toEqual(profile);
  expect(launch).not.toHaveProperty('ticket'); expect(launch.resourcePackHosts).toEqual(['packs.example.org']);
  await expect(child.locator('body')).toHaveAttribute('data-bytes', '8,9,10'); await expect(child.locator('body')).toHaveAttribute('data-progress', '3');
  expect(await page.evaluate(() => [window.hostHarness.ticketCalls, window.hostHarness.packCalls])).toEqual([1, 1]);
  await page.clock.fastForward(61000);
  expect(await page.evaluate(() => window.hostHarness.errors)).toEqual([]); await expect(page.locator('#game iframe')).toHaveCount(1);
  await page.evaluate(() => window.hostHarness.host.stop()); await expect(page.locator('#game iframe')).toHaveCount(0);
});

test('wrong nonces and messages from the parent cannot report a world as ready', async ({page}) => {
  await setup(page, 'spoof');
  await expect(page.locator('#game iframe')).toHaveCount(1);
  await page.evaluate(() => {window.postMessage({type: 'ugn:client-state', state: 'playing'}, location.origin);});
  await expect.poll(() => page.evaluate(() => window.hostHarness.states)).toEqual(['preparing-client', 'client-mounted']);
  expect(await page.evaluate(() => window.hostHarness.ticketCalls)).toBe(0);
  await page.evaluate(() => window.hostHarness.controller.abort());
  await expect.poll(() => page.evaluate(() => window.hostHarness.result)).toBe('CANCELLED'); await expect(page.locator('#game iframe')).toHaveCount(0);
});

test('a changed authenticated profile cancels admission and removes the client', async ({page}) => {
  await setup(page, 'ready', true);
  await expect.poll(() => page.evaluate(() => window.hostHarness.result)).toBe('ADMISSION');
  expect(await page.evaluate(() => window.hostHarness.packCalls)).toBe(0); await expect(page.locator('#game iframe')).toHaveCount(0);
});

test('resource-pack cancellation aborts the actual parent download and never enters playing', async ({page}) => {
  await setup(page, 'cancelpack');
  await expect.poll(() => page.evaluate(() => window.hostHarness.packCancelled)).toBe(true);
  expect(await page.evaluate(() => window.hostHarness.result)).toBe('pending');
  await page.evaluate(() => window.hostHarness.host.stop());
  await expect.poll(() => page.evaluate(() => window.hostHarness.result)).toBe('CANCELLED');
});

test('a bounded hash-before-response pack download can exceed the normal connection inactivity window', async ({page}) => {
  await page.clock.install(); await setup(page, 'slowpack');
  await expect.poll(() => page.evaluate(() => window.hostHarness.packCalls)).toBe(1);
  await page.clock.fastForward(61000);
  expect(await page.evaluate(() => window.hostHarness.result)).toBe('pending'); await expect(page.locator('#game iframe')).toHaveCount(1);
  await page.clock.fastForward(64000);
  await expect.poll(() => page.evaluate(() => window.hostHarness.result)).toBe('playing');
  await page.evaluate(() => window.hostHarness.host.stop());
});

test('pack bytes resolving after cancellation cannot reach the child renderer', async ({page}) => {
  await setup(page, 'cancelrace');
  await expect(page.frameLocator('#game iframe').locator('body')).toHaveAttribute('data-pack-error', 'CANCELLED');
  expect(await page.evaluate(() => window.hostHarness.result)).toBe('pending');
  await expect(page.frameLocator('#game iframe').locator('body')).not.toHaveAttribute('data-bytes');
  await page.evaluate(() => window.hostHarness.host.stop());
});
