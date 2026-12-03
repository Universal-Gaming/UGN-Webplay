import { test, expect, type Page } from '@playwright/test';

const gateway = 'http://127.0.0.1:8080';
const status = { gateway: 'online', authenticationConfigured: false, gameplay: { ready: false, reason: 'release checks incomplete' }, server: { state: 'online', version: {name: 'Velocity 1.7.2-26.3', protocol: 777}, players: {online: 0, max: 420}, latencyMs: 48 } };
async function mockGateway(page: Page, configured = false): Promise<void> {
  await page.route(`${gateway}/**`, route => {
    const path = new URL(route.request().url()).pathname;
    const json = path === '/api/status' ? {...status, authenticationConfigured: configured} : {authenticated: false, remembered: false, gameplayAuthorized: false};
    return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': 'http://127.0.0.1:5173', 'Access-Control-Allow-Credentials': 'true' } });
  });
}
test('homepage loads a real 3D universe with above-fold Play and no overflow', async ({page}, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockGateway(page); await page.goto('/');
  await expect(page.locator('#hero-title')).toContainText('ONE CLICK AWAY.');
  await expect(page.locator('#universe-view')).toHaveAttribute('data-renderer', 'webgl2');
  const play = page.locator('.hero [data-play]'); const bounds = await play.boundingBox(); expect(bounds!.y + bounds!.height).toBeLessThan(page.viewportSize()!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await expect(page.locator('#server-status')).toContainText('Online');
  await page.screenshot({ path: `artifacts/${info.project.name}-homepage.png`, fullPage: false });
  expect(errors).toEqual([]);
});
test('stations, educational flight tabs and FAQ respond to real interaction', async ({page}) => {
  await mockGateway(page); await page.goto('/');
  await page.locator('.station-tab[data-station="collections"]').click(); await expect(page.locator('#station-title')).toContainText('personality'); await expect(page.locator('#station-disclosure')).toContainText('authorized UGN pack');
  await page.locator('#flight-1').click(); await page.keyboard.press('ArrowRight'); await expect(page.locator('#flight-2')).toHaveAttribute('aria-selected', 'true'); await expect(page.locator('#flight-title')).toContainText('carefully checked');
  const faq = page.locator('#faq-list details').first(); await faq.locator('summary').click(); await expect(faq).toHaveAttribute('open', ''); await expect(faq.locator('p')).toContainText('not yet available');
});
test('settings dispose 3D resources and restore it without persistent credentials', async ({page}) => {
  await mockGateway(page); await page.goto('/'); await expect(page.locator('#universe-view')).toHaveAttribute('data-renderer', 'webgl2');
  await page.locator('#settings-open').click(); await page.locator('#setting-effects').uncheck(); await page.getByRole('button', {name:'Done', exact:true}).click();
  await expect(page.locator('#universe-view')).toHaveAttribute('data-renderer', 'fallback'); await expect(page.locator('#universe-canvas')).toBeHidden();
  await page.locator('#settings-open').click(); await page.locator('#setting-effects').check(); await page.getByRole('button', {name:'Done', exact:true}).click(); await expect(page.locator('#universe-view')).toHaveAttribute('data-renderer', 'webgl2');
  const persisted = await page.evaluate(() => Object.keys(localStorage).map(key => [key, localStorage.getItem(key)])); expect(persisted).toHaveLength(1); expect(persisted[0][0]).toBe('ugn.webplay.preferences.v1'); expect(persisted[0][1]).not.toMatch(/token|cookie|profile|session/i);
});
test('reduced motion and no-WebGL fallback retain accessible navigation and Play', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'}); await page.addInitScript(() => { const original = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function(this: HTMLCanvasElement, context: string, ...args: unknown[]) { if (context.startsWith('webgl')) return null; return Reflect.apply(original, this, [context, ...args]); } as typeof original; });
  await mockGateway(page); await page.goto('/'); await expect(page.locator('html')).toHaveClass(/reduce-motion/); await expect(page.locator('#universe-view')).toHaveAttribute('data-renderer', 'fallback');
  await expect(page.locator('.hero [data-play]')).toBeVisible(); await page.locator('.hero [data-play]').click(); await expect(page.locator('#launch-dialog')).toBeVisible(); await expect(page.locator('#launch-message')).toContainText('Microsoft sign-in needs an approved application');
});
test('gateway outage stays honest, can be cancelled, and retry uses current status', async ({page}) => {
  await page.route(`${gateway}/**`, route => route.abort('failed')); await page.goto('/'); await expect(page.locator('#gateway-status')).toContainText('Unavailable');
  await page.locator('.hero [data-play]').click(); await expect(page.locator('#launch-dialog-title')).toContainText('couldn’t reach'); await page.getByRole('button', {name:'Cancel', exact:true}).click(); await expect(page.locator('#launch-dialog')).not.toBeVisible();
  await page.unroute(`${gateway}/**`); await mockGateway(page); await page.locator('.hero [data-play]').click(); await expect(page.locator('#launch-dialog-title')).toContainText('taking shape'); await expect(page.locator('#launch-checks')).toContainText('not released');
});
test('Microsoft sign-in uses a top-level gateway redirect and contains no credentials', async ({page}) => {
  await mockGateway(page, true); await page.goto('/'); await page.locator('.hero [data-play]').click(); await page.locator('#remember-browser').uncheck();
  const request = page.waitForRequest(request => request.url().startsWith(`${gateway}/auth/start`)); await page.getByRole('button', {name:'Sign in with Microsoft', exact:true}).click(); const url = new URL((await request).url()); expect(url.searchParams.get('remember')).toBe('0'); expect(url.searchParams.get('returnTo')).toBe('http://127.0.0.1:5173/'); expect(url.searchParams.has('token')).toBe(false);
});
test('returning profiles render safely and logout clears the current session', async ({page}) => {
  await mockGateway(page); await page.route(`${gateway}/api/session`, route => route.fulfill({json:{authenticated:true, remembered:true, profile:{id:'a'.repeat(32),name:'VerifiedPlayer'},minecraftAuthenticationValid:false,gameplayAuthorized:false,csrfToken:'mock-csrf'},headers:{'Access-Control-Allow-Origin':'http://127.0.0.1:5173','Access-Control-Allow-Credentials':'true'}}));
  await page.goto('/'); await page.locator('.hero [data-play]').click(); await expect(page.locator('#profile-name')).toContainText('VerifiedPlayer'); await expect(page.locator('#profile-session')).toContainText('renewal');
  const logout = page.waitForRequest(request => request.url().endsWith('/auth/logout') && request.method() === 'POST'); await page.locator('#signout').click(); expect((await logout).headers()['x-ugn-csrf']).toBe('mock-csrf');
});
test('switch account uses a CSRF-protected top-level POST to the official gateway flow', async ({page}) => {
  await mockGateway(page, true);
  await page.route(`${gateway}/api/session`, route => route.fulfill({json:{authenticated:true,remembered:true,profile:{id:'a'.repeat(32),name:'VerifiedPlayer'},minecraftAuthenticationValid:true,gameplayAuthorized:false,csrfToken:'mock-switch-csrf'},headers:{'Access-Control-Allow-Origin':'http://127.0.0.1:5173','Access-Control-Allow-Credentials':'true'}}));
  await page.goto('/'); await page.locator('.hero [data-play]').click();
  const posted = page.waitForRequest(request => request.url().endsWith('/auth/switch') && request.method() === 'POST');
  await page.locator('#switch-account').click(); const request = await posted; const form = new URLSearchParams(request.postData() || '');
  expect(form.get('csrf')).toBe('mock-switch-csrf'); expect(form.get('returnTo')).toBe('http://127.0.0.1:5173/'); expect(form.get('remember')).toBe('1'); expect(form.has('access_token')).toBe(false);
});
test('compatibility check, privacy, diagnostics and mobile navigation work', async ({page}, info) => {
  await mockGateway(page); await page.goto('/');
  if (info.project.name.includes('mobile')) { await page.locator('#menu-toggle').click(); await expect(page.locator('#mobile-nav')).toBeVisible(); await page.locator('#mobile-nav a[href="#requirements"]').click(); await expect(page.locator('#mobile-nav')).toBeHidden(); }
  await page.locator('#compatibility-check').click(); await expect(page.locator('#info-title')).toContainText('pre-flight'); await expect(page.locator('#info-content')).toContainText('WebGL2'); await page.getByRole('button', {name:'Close',exact:true}).click();
  await page.getByRole('button',{name:'Privacy',exact:true}).click(); await expect(page.locator('#info-content')).toContainText('never persisted'); await page.getByRole('button', {name:'Close',exact:true}).click(); await page.locator('#diagnostics-open').click(); await expect(page.locator('#info-content pre')).not.toContainText('mock-csrf'); await expect(page.locator('#info-content pre')).toContainText('not verified');
});
