import './style.css';
import './responsive.css';
import './game-client.css';
import { stations, flightSteps, faqs, documents } from './content';
import { defaultPreferences, loadPreferences, savePreferences, type Preferences } from './preferences';
import type { Universe, SceneQuality } from './universe';
import { BrowserAuthSession, AuthSessionError, type BrowserIdentity } from './auth-session';
import { GameClientHost, GameClientError, type GameClientState } from './game-client';

declare const __BUILD_ID__: string;
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const element = document.getElementById(id); if (!element) throw new Error(`Missing interface element ${id}`); return element as T;
};
const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
let preferences: Preferences;
try { preferences = loadPreferences(localStorage, motionQuery.matches); } catch { preferences = defaultPreferences(motionQuery.matches); }
let scene: Universe | null = null;
let sceneLoading = false;
let sceneGeneration = 0;
let userPaused = false;
let activeDialog = false;
let gameVisible = false;
let openingGame = false;
let audio: AudioContext | null = null;
let audioGain: GainNode | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
const canvas = $<HTMLCanvasElement>('universe-canvas');
const sceneView = $('universe-view');
const configuredGateway = import.meta.env.VITE_GATEWAY_URL as string | undefined;
function safeGateway(input?: string): string | null {
  if (!input) return null;
  try { const url = new URL(input); if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null; if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) && ['localhost', '127.0.0.1'].includes(location.hostname))) return null; return url.origin; } catch { return null; }
}
const gateway = safeGateway(configuredGateway);
const returnTo = new URL(import.meta.env.BASE_URL, location.href).href.split('#')[0].split('?')[0];
const browserAuth = gateway ? new BrowserAuthSession({gatewayUrl: gateway, returnTo}) : null;
const gameView = document.createElement('section'); gameView.id = 'gameplay-view'; gameView.hidden = true; gameView.setAttribute('aria-label', 'Universal SMP Minecraft client'); document.body.append(gameView);
const gameHost = new GameClientHost(gameView);
const leaveGame = document.createElement('button'); leaveGame.id = 'leave-game'; leaveGame.className = 'button button-outline'; leaveGame.textContent = 'Leave Universal SMP'; leaveGame.hidden = true; document.body.append(leaveGame);
interface Status { gateway: 'online'; authenticationConfigured: boolean; gameplay: {ready: boolean; reason: string}; resourcePacks?: {approvedHosts: string[]}; server: {state: string; version: {name: string; protocol: number} | null; players?: {online: number; max: number}; latencyMs?: number} }
interface Session { authenticated: boolean; remembered: boolean; profile?: {id: string; name: string}; minecraftAuthenticationValid?: boolean; gameplayAuthorized: boolean; csrfToken?: string }
let status: Status | null = null;
let session: Session | null = null;
let statusBusy = false;
let launchAbort: AbortController | null = null;
let launchVersion = 0;

function toast(message: string): void { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4500); }
function openDialog(id: string): void { const dialog = $<HTMLDialogElement>(id); if (!dialog.open) dialog.showModal(); activeDialog = true; scene?.pause(true); void audio?.suspend(); }
function releaseDialog(): void { activeDialog = Array.from(document.querySelectorAll('dialog')).some(dialog => dialog.open); if (!activeDialog && !gameVisible) { scene?.pause(preferences.motion || userPaused); if (preferences.audio && !document.hidden) void audio?.resume(); } }
document.querySelectorAll<HTMLDialogElement>('dialog').forEach(dialog => { dialog.addEventListener('close', releaseDialog); dialog.addEventListener('click', event => { if (event.target === dialog) { const rect = dialog.getBoundingClientRect(); const pointer = event as MouseEvent; if (pointer.clientX < rect.left || pointer.clientX > rect.right || pointer.clientY < rect.top || pointer.clientY > rect.bottom) dialog.close(); } }); });
document.querySelectorAll<HTMLButtonElement>('[data-close]').forEach(button => button.addEventListener('click', () => $<HTMLDialogElement>(button.dataset.close!).close()));
function selectStation(id: string, scroll = false): void {
  const station = stations.find(station => station.id === id); if (!station) return;
  $('station-category').textContent = station.category; $('station-icon').textContent = station.icon; $('station-title').replaceChildren(...station.title.split('\n').flatMap((line, index) => index ? [document.createElement('br'), document.createTextNode(line)] : [document.createTextNode(line)]));
  $('station-description').textContent = station.description; $('station-disclosure').textContent = station.disclosure;
  document.querySelectorAll<HTMLElement>('[data-station]').forEach(button => { const selected = button.dataset.station === id; button.classList.toggle('selected', selected); button.setAttribute('aria-pressed', String(selected)); });
  scene?.focus(id);
  if (scroll) { location.hash = 'explore'; }
}
for (const station of stations) { const button = document.createElement('button'); button.className = 'station-tab'; button.dataset.station = station.id; button.setAttribute('aria-pressed', String(station.id === 'survival')); const icon = document.createElement('span'); icon.textContent = station.icon; icon.setAttribute('aria-hidden', 'true'); button.append(icon, document.createTextNode(station.name)); $('features').append(button); }
document.querySelectorAll<HTMLButtonElement>('[data-station]').forEach(button => button.addEventListener('click', () => selectStation(button.dataset.station!)));
$('planet-explore').addEventListener('click', () => selectStation('survival', true));
selectStation('survival');
for (const [question, answer] of faqs) { const detail = document.createElement('details'); const summary = document.createElement('summary'); summary.textContent = question; const paragraph = document.createElement('p'); paragraph.textContent = answer; detail.append(summary, paragraph); $('faq-list').append(detail); }
function selectStep(index: number): void { document.querySelectorAll<HTMLButtonElement>('[data-step]').forEach(button => { const selected = Number(button.dataset.step) === index; button.setAttribute('aria-selected', String(selected)); button.tabIndex = selected ? 0 : -1; }); $('flight-title').textContent = flightSteps[index][0]; $('flight-description').textContent = flightSteps[index][1]; $('flight-detail').setAttribute('aria-labelledby', `flight-${index}`); }
document.querySelectorAll<HTMLButtonElement>('[data-step]').forEach(button => { button.addEventListener('click', () => selectStep(Number(button.dataset.step))); button.addEventListener('keydown', event => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { event.preventDefault(); const index = event.key === 'Home' ? 0 : event.key === 'End' ? 4 : (Number(button.dataset.step) + (event.key === 'ArrowRight' ? 1 : 4)) % 5; selectStep(index); $(`flight-${index}`).focus(); } }); });
const menu = $('mobile-nav');
$('menu-toggle').addEventListener('click', () => { menu.hidden = !menu.hidden; $('menu-toggle').setAttribute('aria-expanded', String(!menu.hidden)); $('menu-toggle').setAttribute('aria-label', menu.hidden ? 'Open navigation' : 'Close navigation'); });
menu.querySelectorAll('a').forEach(link => link.addEventListener('click', () => { menu.hidden = true; $('menu-toggle').setAttribute('aria-expanded', 'false'); }));
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !menu.hidden) { menu.hidden = true; $('menu-toggle').setAttribute('aria-expanded', 'false'); $('menu-toggle').focus(); } });
addEventListener('scroll', () => document.querySelector('.site-header')?.classList.toggle('compact', scrollY > 40), { passive: true });

async function initializeScene(): Promise<void> {
  if (gameVisible || !preferences.effects || scene || sceneLoading) return;
  sceneLoading = true; const generation = ++sceneGeneration;
  try {
    const { createUniverse } = await import('./universe');
    if (generation !== sceneGeneration || !preferences.effects) return;
    scene = createUniverse(canvas, id => selectStation(id, true), { reducedMotion: preferences.motion || userPaused || activeDialog, quality: preferences.quality });
    sceneView.classList.add('ready'); sceneView.dataset.renderer = 'webgl2'; $('scene-hint').textContent = 'Drag to rotate · Select a station';
  } catch { sceneView.dataset.renderer = 'fallback'; $('scene-hint').textContent = 'Lightweight universe view'; }
  finally { sceneLoading = false; }
}
function syncPreferences(save = true): void {
  document.documentElement.classList.toggle('reduce-motion', preferences.motion); document.documentElement.classList.toggle('high-contrast', preferences.contrast); document.documentElement.classList.toggle('effects-disabled', !preferences.effects);
  $<HTMLInputElement>('setting-effects').checked = preferences.effects; $<HTMLInputElement>('setting-motion').checked = preferences.motion; $<HTMLInputElement>('setting-contrast').checked = preferences.contrast; $<HTMLSelectElement>('setting-quality').value = preferences.quality; $<HTMLInputElement>('setting-audio').checked = preferences.audio; $<HTMLInputElement>('setting-volume').value = String(preferences.volume);
  const paused = preferences.motion || userPaused; $('motion-toggle').setAttribute('aria-pressed', String(paused)); $('motion-toggle').setAttribute('aria-label', paused ? 'Resume universe animation' : 'Pause universe animation'); $('motion-toggle').textContent = paused ? '▷' : 'Ⅱ';
  if (!preferences.effects) { sceneGeneration++; scene?.dispose(); scene = null; sceneView.classList.remove('ready'); sceneView.dataset.renderer = 'fallback'; } else { void initializeScene(); scene?.setQuality(preferences.quality); scene?.pause(paused || activeDialog); }
  if (audioGain && audio) audioGain.gain.setTargetAtTime(preferences.audio ? preferences.volume / 100 * .045 : 0, audio.currentTime, .1);
  if (!preferences.audio) void audio?.suspend();
  if (save) { try { if (!savePreferences(localStorage, preferences)) toast('Preferences could not be saved on this browser.'); } catch { toast('Preferences apply for this visit. Browser storage is unavailable.'); } }
}
async function toggleAudio(enabled: boolean): Promise<void> {
  if (!enabled) { preferences.audio = false; syncPreferences(); return; }
  try {
    if (!audio) { audio = new AudioContext(); audioGain = audio.createGain(); audioGain.gain.value = 0; audioGain.connect(audio.destination); for (const frequency of [55, 82.407, 110.15]) { const oscillator = audio.createOscillator(); oscillator.type = 'sine'; oscillator.frequency.value = frequency; const gain = audio.createGain(); gain.gain.value = .25; oscillator.connect(gain).connect(audioGain); oscillator.start(); } }
    await audio.resume(); preferences.audio = true; syncPreferences();
  } catch { preferences.audio = false; syncPreferences(); toast('Ambient audio is unavailable in this browser.'); }
}
const cacheRow = document.createElement('div'); cacheRow.className = 'setting-row';
const cacheDescription = document.createElement('span'); cacheDescription.textContent = 'Resource pack cache'; const cacheLabel = document.createElement('small'); cacheLabel.id = 'cache-status'; cacheLabel.textContent = 'No pack loaded in this development preview.'; cacheDescription.append(cacheLabel);
const clearCache = document.createElement('button'); clearCache.className = 'text-button'; clearCache.id = 'clear-pack-cache'; clearCache.textContent = 'Clear cache'; cacheRow.append(cacheDescription, clearCache);
$('settings-dialog').insertBefore(cacheRow, $('settings-dialog').querySelector('.dialog-actions'));
const rememberRow = document.createElement('label'); rememberRow.className = 'setting-row';
const rememberText = document.createElement('span'); rememberText.textContent = 'Remember this browser'; const rememberHelp = document.createElement('small'); rememberHelp.textContent = 'Uncheck before Play on a shared computer. Only a UGN session is remembered; Microsoft credentials are never saved.'; rememberText.append(rememberHelp);
const rememberSetting = document.createElement('input'); rememberSetting.type = 'checkbox'; rememberSetting.id = 'setting-remember'; rememberSetting.checked = $<HTMLInputElement>('remember-browser').checked; rememberRow.append(rememberText, rememberSetting); $('settings-dialog').insertBefore(rememberRow, cacheRow);
rememberSetting.addEventListener('change', () => { $<HTMLInputElement>('remember-browser').checked = rememberSetting.checked; });
$('remember-browser').addEventListener('change', () => { rememberSetting.checked = $<HTMLInputElement>('remember-browser').checked; });
async function updateCacheStatus(): Promise<void> {
  try { const { resourcePackCacheStatus } = await import('./pack-diagnostics'); const cache = await resourcePackCacheStatus(); cacheLabel.textContent = `${(cache.bytes / 1024 / 1024).toFixed(1)} MiB used · ${Math.round(cache.budgetBytes / 1024 / 1024)} MiB budget · ${cache.persistence === 'indexeddb' ? 'on this device' : 'this visit only'}`; }
  catch { cacheLabel.textContent = 'Cache storage is unavailable in this browser.'; }
}
clearCache.addEventListener('click', () => { clearCache.disabled = true; void import('./pack-diagnostics').then(async ({ clearResourcePackCache }) => { await clearResourcePackCache(); await updateCacheStatus(); toast('Resource pack cache cleared.'); }).catch(() => toast('The cache could not be cleared. Browser storage may be restricted.')).finally(() => { clearCache.disabled = false; }); });
$('settings-open').addEventListener('click', () => { openDialog('settings-dialog'); void updateCacheStatus(); });
for (const [id, property] of [['setting-effects', 'effects'], ['setting-motion', 'motion'], ['setting-contrast', 'contrast']] as const) $<HTMLInputElement>(id).addEventListener('change', () => { preferences[property] = $<HTMLInputElement>(id).checked; if (property === 'motion') userPaused = false; syncPreferences(); });
$<HTMLSelectElement>('setting-quality').addEventListener('change', () => { preferences.quality = $<HTMLSelectElement>('setting-quality').value as SceneQuality; syncPreferences(); });
$<HTMLInputElement>('setting-audio').addEventListener('change', () => { void toggleAudio($<HTMLInputElement>('setting-audio').checked); });
$<HTMLInputElement>('setting-volume').addEventListener('input', () => { preferences.volume = Number($<HTMLInputElement>('setting-volume').value); syncPreferences(); });
$('restore-defaults').addEventListener('click', () => { preferences = defaultPreferences(motionQuery.matches); userPaused = false; syncPreferences(); toast('Default preferences restored.'); });
$('motion-toggle').addEventListener('click', () => { if (preferences.motion) { preferences.motion = false; userPaused = false; } else userPaused = !userPaused; syncPreferences(); });
$('scene-reset').addEventListener('click', () => { scene?.focus(null); toast('Universe view reset.'); });
motionQuery.addEventListener('change', event => { preferences.motion = event.matches; syncPreferences(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) void audio?.suspend(); else if (preferences.audio && !activeDialog) void audio?.resume(); });
canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); sceneView.classList.remove('ready'); sceneView.dataset.renderer = 'fallback'; toast('The 3D view paused. All navigation remains available.'); });
canvas.addEventListener('webglcontextrestored', () => { scene?.dispose(); scene = null; void initializeScene(); });
syncPreferences(false);

async function request<T>(path: string, signal?: AbortSignal, init?: RequestInit): Promise<T> {
  if (!gateway) throw new Error('No gateway configured');
  if (signal?.aborted) throw new Error('Request cancelled');
  const controller = new AbortController(); const abort = (): void => controller.abort(); signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 6500);
  const headers = new Headers(browserAuth?.headers()); new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
  try { const response = await fetch(`${gateway}${path}`, { credentials: 'include', cache: 'no-store', redirect: 'error', ...init, headers, signal: controller.signal }); if (!response.ok) throw new Error('Gateway unavailable'); return await response.json() as T; }
  finally { clearTimeout(timeout); signal?.removeEventListener('abort', abort); }
}
function metric(id: string, label: string, color = 'muted'): void { const dot = document.createElement('span'); dot.className = `status-dot ${color}`; $(id).replaceChildren(dot, document.createTextNode(label)); }
async function refreshStatus(): Promise<void> {
  if (statusBusy) return;
  if (!gateway) { metric('gateway-status', 'Not configured'); metric('server-status', 'Unknown'); return; }
  statusBusy = true; $<HTMLButtonElement>('refresh-status').disabled = true; metric('gateway-status', 'Checking');
  try {
    const next = await request<Status>('/api/status'); if (next.gateway !== 'online' || !next.server || typeof next.gameplay?.ready !== 'boolean') throw new Error('Invalid status'); status = next;
    metric('gateway-status', 'Online', ''); const state = next.server.state; metric('server-status', state === 'online' ? 'Online' : state === 'offline' ? 'Offline' : 'Unknown', state === 'online' ? '' : 'muted');
    $('server-version').textContent = next.server.version ? `${next.server.version.name} · proxy report` : 'Awaiting verification';
  } catch { status = null; metric('gateway-status', 'Unavailable', 'offline'); metric('server-status', 'Unknown'); $('server-version').textContent = 'Awaiting verification'; }
  finally { statusBusy = false; $<HTMLButtonElement>('refresh-status').disabled = false; }
}
$('refresh-status').addEventListener('click', () => { void refreshStatus(); });
void refreshStatus();
async function restoreSession(): Promise<void> { if (!gateway) return; try { session = await request<Session>('/api/session'); updateProfile(); } catch { session = null; } }
void restoreSession();
function launchCheck(title: string, description: string, ok = false): void { const row = document.createElement('div'); row.className = 'launch-check'; const icon = document.createElement('span'); icon.textContent = ok ? '✓' : '◇'; if (ok) icon.style.color = '#80e8aa'; const text = document.createElement('span'); text.textContent = title; const small = document.createElement('small'); small.textContent = description; text.append(small); row.append(icon, text); $('launch-checks').append(row); }
function updateProfile(): void { const profile = session?.authenticated ? session.profile : undefined; $('profile-panel').hidden = !profile; if (profile) { $('profile-name').textContent = `Welcome back, ${profile.name}`; $('profile-session').textContent = session?.minecraftAuthenticationValid ? 'Current Minecraft authentication is valid.' : 'Browser remembered. Current Microsoft authentication needs renewal.'; } }
function restoreHomepage(): void {
  gameVisible = false; gameHost.stop(); leaveGame.hidden = true; document.documentElement.classList.remove('in-game');
  void initializeScene(); if (preferences.audio && !activeDialog && !document.hidden) void audio?.resume();
}
leaveGame.addEventListener('click', () => { launchAbort?.abort(); restoreHomepage(); toast('Disconnected from Universal SMP.'); });
function clientState(state: GameClientState): void {
  if (state.state === 'client-mounted') {
    gameVisible = true; sceneGeneration++; scene?.dispose(); scene = null; sceneView.classList.remove('ready'); void audio?.suspend();
    document.documentElement.classList.add('in-game'); leaveGame.hidden = false; openingGame = true; $<HTMLDialogElement>('launch-dialog').close(); return;
  }
  $('launch-message').textContent = state.message || state.state.replaceAll('-', ' ');
  if (state.downloaded !== undefined) $('launch-message').textContent += ` · ${(state.downloaded / 1048576).toFixed(1)} MiB${state.total ? ` of ${(state.total / 1048576).toFixed(1)} MiB` : ''}`;
}
async function authenticateAndJoin(next: Status, signal: AbortSignal, pending?: Promise<BrowserIdentity>): Promise<void> {
  if (!browserAuth || !gateway) return;
  const action = $<HTMLButtonElement>('launch-action'); action.disabled = true;
  $('launch-message').textContent = 'Waiting for secure Microsoft sign-in and Minecraft ownership verification.';
  try {
    const identity = await (pending || browserAuth.signIn({remember: $<HTMLInputElement>('remember-browser').checked, signal}));
    if (signal.aborted) return;
    await restoreSession(); updateProfile(); launchCheck('Minecraft profile verified', identity.profile.name, true);
    if (!next.gameplay.ready) {
      $('launch-dialog-title').textContent = `Welcome, ${identity.profile.name}.`;
      $('launch-message').textContent = 'Your Minecraft sign-in is verified. The native game client is still being prepared on this gateway.';
      action.disabled = false; action.textContent = 'Check again'; action.onclick = () => { void launch(); }; return;
    }
    $('launch-dialog-title').textContent = 'Preparing Universal SMP.';
    await gameHost.start({gatewayUrl: gateway, profile: identity.profile, resourcePackHosts: next.resourcePacks?.approvedHosts, getTicket: requestSignal => browserAuth.requestConnectionTicket(requestSignal), getPack: (leaseId, packId, requestSignal, onProgress) => browserAuth.fetchResourcePack(leaseId, packId, requestSignal, onProgress), signal, onState: clientState,
      onError: error => { restoreHomepage(); if (error.code !== 'CANCELLED') { openDialog('launch-dialog'); $('launch-dialog-title').textContent = 'Your connection ended.'; $('launch-message').textContent = error.message; action.disabled = false; action.textContent = 'Try again'; action.onclick = () => { void launch(); }; } },
    });
  } catch (error) {
    if (signal.aborted) return;
    restoreHomepage(); $('launch-dialog-title').textContent = 'Launch could not complete.';
    $('launch-message').textContent = error instanceof AuthSessionError || error instanceof GameClientError ? error.message : 'The secure connection could not complete. Please try again.';
    action.disabled = false; action.textContent = 'Try again'; action.onclick = () => { void launch(); };
  }
}
async function launch(): Promise<void> {
  const version = ++launchVersion; launchAbort?.abort(); launchAbort = new AbortController(); const signal = launchAbort.signal;
  openDialog('launch-dialog'); $('launch-dialog-title').textContent = 'Prepare for adventure.'; $('launch-message').textContent = 'Checking launch readiness…'; $('launch-checks').replaceChildren(); const action = $<HTMLButtonElement>('launch-action'); action.disabled = true; action.textContent = 'Checking…'; action.onclick = null;
  if (!gateway) {
    $('launch-dialog-title').textContent = 'Still preparing for liftoff.'; $('launch-message').textContent = 'This development preview has no public gameplay gateway configured. Explore the universe while the connection is prepared.';
    launchCheck('Gateway not configured', 'A secure UGN gateway is required before Microsoft sign-in or multiplayer can begin.'); launchCheck('Gameplay release checks pending', 'Native Java 26.2 support, online-mode identity, and the actual server resource pack still need verification.'); action.textContent = 'Visit UGN Discord'; action.disabled = false; action.onclick = () => { window.open('https://discord.universalgaming.us/', '_blank', 'noopener,noreferrer'); }; updateProfile(); return;
  }
  // Preserve the click gesture for the Microsoft popup when readiness is already known.
  const pending = status?.gameplay.ready && status.authenticationConfigured && browserAuth ? browserAuth.signIn({remember: $<HTMLInputElement>('remember-browser').checked, signal}) : undefined;
  const pendingResult = pending?.then(identity => ({identity}), error => ({error}));
  try {
    const [next, current] = await Promise.all([request<Status>('/api/status', signal), request<Session>('/api/session', signal).catch(() => null)]);
    if (signal.aborted || version !== launchVersion) return;
    if (next.gateway !== 'online' || typeof next.gameplay?.ready !== 'boolean') throw new Error('Invalid readiness response');
    status = next; session = current; updateProfile();
    launchCheck('Gateway reachable', 'The secure gateway answered the current request.', true);
    launchCheck(next.server.state === 'online' ? 'Server answered' : 'Server status unverified', next.server.version ? `${next.server.version.name} is the advertised proxy version; backend native compatibility is a separate check.` : 'The gateway has not verified a current Minecraft status response.', next.server.state === 'online');
    launchCheck(next.gameplay.ready ? 'Native client installed' : 'Native client still being prepared', next.gameplay.reason, next.gameplay.ready);
    $('launch-dialog-title').textContent = next.gameplay.ready ? 'Ready for your next adventure.' : 'The universe is taking shape.';
    $('launch-message').textContent = next.authenticationConfigured ? 'Sign in through Microsoft to verify your Minecraft profile and continue.' : 'The gateway is online. Microsoft sign-in needs an approved application, and gameplay remains unavailable.';
    if (next.authenticationConfigured) {
      if (pendingResult) { const result = await pendingResult; if ('error' in result) throw result.error; await authenticateAndJoin(next, signal, Promise.resolve(result.identity)); }
      else if (browserAuth?.current() && next.gameplay.ready) await authenticateAndJoin(next, signal);
      else { action.textContent = browserAuth?.current() ? 'Continue to Universal SMP' : 'Sign in with Microsoft'; action.disabled = false; action.onclick = () => { void authenticateAndJoin(next, signal); }; }
    } else { action.textContent = 'Check again'; action.disabled = false; action.onclick = () => { void launch(); }; }
  } catch (error) {
    if (signal.aborted || version !== launchVersion) return;
    const authenticationError = error instanceof AuthSessionError;
    $('launch-dialog-title').textContent = authenticationError ? 'Sign-in could not complete.' : 'We couldn’t reach launch control.';
    $('launch-message').textContent = authenticationError ? error.message : 'The WebPlay gateway is unavailable. This does not confirm whether Universal SMP itself is offline.';
    launchCheck(authenticationError ? 'Sign-in needs attention' : 'Gateway unavailable', authenticationError ? 'Open secure sign-in again to continue.' : 'Check your connection or try again shortly.');
    action.textContent = 'Try again'; action.disabled = false; action.onclick = () => { void launch(); };
  }
}
document.querySelectorAll<HTMLButtonElement>('[data-play]').forEach(button => button.addEventListener('click', () => { void launch(); }));
$<HTMLDialogElement>('launch-dialog').addEventListener('close', () => { if (openingGame) { openingGame = false; return; } launchVersion++; launchAbort?.abort(); });
async function signOut(switchAccount = false): Promise<void> {
  if (!gateway) return;
  launchAbort?.abort(); restoreHomepage();
  if (browserAuth?.current() || switchAccount) {
    try {
      if (switchAccount && browserAuth) { const identity = await browserAuth.signIn({remember: $<HTMLInputElement>('remember-browser').checked, switchAccount: true}); session = {authenticated: true, remembered: identity.remembered, profile: identity.profile, minecraftAuthenticationValid: true, gameplayAuthorized: false}; updateProfile(); toast('Your Minecraft account has been switched.'); }
      else { await browserAuth?.logout(); session = null; updateProfile(); toast('Your UGN session has been signed out.'); }
    } catch { toast('Open secure launch again to complete account verification or sign-out.'); }
    return;
  }
  if (!session?.csrfToken) { const url = new URL('/launch', gateway); url.searchParams.set('returnTo', returnTo); location.assign(url.href); return; }
  if (switchAccount) {
    const form = document.createElement('form'); form.method = 'post'; form.action = `${gateway}/auth/switch`;
    for (const [name, value] of Object.entries({ csrf: session.csrfToken, returnTo, remember: $<HTMLInputElement>('remember-browser').checked ? '1' : '0' })) { const field = document.createElement('input'); field.type = 'hidden'; field.name = name; field.value = value; form.append(field); }
    document.body.append(form); form.submit(); return;
  }
  try { await request('/auth/logout', undefined, { method: 'POST', headers: { 'X-UGN-CSRF': session.csrfToken } }); session = null; updateProfile(); toast('Your UGN session has been signed out.'); if (switchAccount) { const url = new URL('/launch', gateway); url.searchParams.set('returnTo', returnTo); location.assign(url.href); } else void launch(); }
  catch { toast('Sign-out could not be verified. Open secure launch to sign out directly.'); }
}
$('signout').addEventListener('click', () => { void signOut(); }); $('switch-account').addEventListener('click', () => { void signOut(true); });
function showInfo(title: string, paragraphs: string[], eyebrow = 'UGN WEBPLAY'): void { $('info-title').textContent = title; $('info-eyebrow').textContent = eyebrow; $('info-content').replaceChildren(...paragraphs.map(text => { const p = document.createElement('p'); p.textContent = text; return p; })); openDialog('info-dialog'); }
document.querySelectorAll<HTMLButtonElement>('[data-document]').forEach(button => button.addEventListener('click', () => {
  const entry = documents[button.dataset.document!]; if (!entry) return;
  showInfo(entry.title, entry.paragraphs);
  if (button.dataset.document === 'attribution') {
    for (const [label, path] of [['Bundled software notices', 'THIRD_PARTY_NOTICES.txt'], ['Library sources and rebuilding', 'REBUILD.md']]) {
      const paragraph = document.createElement('p'), link = document.createElement('a');
      link.href = `${import.meta.env.BASE_URL}client/licenses/${path}`; link.textContent = label; link.target = '_blank'; link.rel = 'noopener noreferrer'; paragraph.append(link); $('info-content').append(paragraph);
    }
  }
}));
async function compatibility(): Promise<void> {
  showInfo('Your pre-flight check.', ['Checking browser capabilities on this device…'], 'DEVICE-LOCAL CHECK');
  const probe = document.createElement('canvas'); const gl = probe.getContext('webgl2'); const webgl2 = Boolean(gl); let webgl = webgl2;
  if (!gl) { const fallback = document.createElement('canvas'); const context = fallback.getContext('webgl'); webgl = Boolean(context); context?.getExtension('WEBGL_lose_context')?.loseContext(); }
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  let storage = 'Not available'; try { const estimate = await navigator.storage?.estimate(); if (estimate?.quota !== undefined) storage = `${Math.round(Math.max(0, estimate.quota - (estimate.usage || 0)) / 1024 / 1024)} MiB estimated available`; } catch { /* Browser can decline storage estimates. */ }
  const rows = [ ['WebGL graphics', webgl ? 'Available' : 'Use lightweight view'], ['WebGL2', webgl2 ? 'Available' : 'Unavailable'], ['WebGPU', 'gpu' in navigator ? 'API exposed · unverified' : 'Not exposed'], ['WebSockets', typeof WebSocket === 'function' ? 'Available' : 'Unavailable'], ['Secure context', isSecureContext ? 'Yes' : 'HTTPS required'], ['Pointer lock', 'requestPointerLock' in HTMLElement.prototype ? 'Available' : 'Unavailable'], ['Asset storage', storage], ['3D scene', scene ? `${scene.metrics().fps || 'Paused / measuring'} FPS · ${scene.metrics().drawCalls} draw calls` : 'Lightweight view'], ['Java 26.2 gameplay', 'Not release verified'] ];
  $('info-content').replaceChildren(); for (const [label, value] of rows) { const row = document.createElement('div'); row.className = 'compatibility-row'; const name = document.createElement('span'); name.textContent = label; const result = document.createElement('span'); result.textContent = value; row.append(name, result); $('info-content').append(row); }
  const note = document.createElement('p'); note.textContent = 'API availability does not certify gameplay or device performance. Results stay on this device and are not saved or sent.'; $('info-content').append(note);
}
$('compatibility-check').addEventListener('click', () => { void compatibility(); });
function diagnostics(): void {
  const summary = { build: __BUILD_ID__, client: '0.1.0 development', nativeGameplay: 'not verified', gateway: !gateway ? 'not configured' : status ? 'reachable' : 'unavailable / unchecked', server: status?.server.state || 'unknown', advertisedVersion: status?.server.version || null, renderer: sceneView.dataset.renderer || 'fallback', scene: scene?.metrics() || null, reducedMotion: preferences.motion, effectsEnabled: preferences.effects };
  showInfo('Flight diagnostics.', ['This report excludes account identifiers, cookies, tokens, authorization codes, private endpoints, and browser hardware identifiers.'], 'SAFE TO REVIEW'); const pre = document.createElement('pre'); pre.textContent = JSON.stringify(summary, null, 2); $('info-content').append(pre);
  const copy = document.createElement('button'); copy.className = 'button button-outline'; copy.textContent = 'Copy diagnostics'; copy.addEventListener('click', () => { if (!navigator.clipboard) { toast('Clipboard unavailable. Select the report text to copy.'); return; } void navigator.clipboard.writeText(JSON.stringify(summary, null, 2)).then(() => toast('Diagnostics copied.'), () => toast('Clipboard unavailable. Select the report text to copy.')); }); $('info-content').append(copy);
}
$('diagnostics-open').addEventListener('click', diagnostics);
$('build-label').textContent = `v0.1.0 · ${__BUILD_ID__ === 'local' ? 'development' : __BUILD_ID__.slice(0, 7)}`;
addEventListener('pagehide', () => { sceneGeneration++; scene?.dispose(); scene = null; sceneView.classList.remove('ready'); void audio?.close(); audio = null; audioGain = null; preferences.audio = false; launchAbort?.abort(); gameHost.stop(); browserAuth?.dispose(); gameVisible = false; leaveGame.hidden = true; document.documentElement.classList.remove('in-game'); });
addEventListener('pageshow', event => { if (event.persisted) { document.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach(dialog => dialog.close()); sceneLoading = false; syncPreferences(false); void refreshStatus(); void restoreSession(); } });
