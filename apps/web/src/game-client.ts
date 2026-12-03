export interface ClientProfile {id: string; name: string}
export interface GameClientState {state: string; message?: string; downloaded?: number; total?: number}
export class GameClientError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'GameClientError'; }
}
/** The iframe receives a one-use UGN connection ticket, never Microsoft/Minecraft credentials. */
export class GameClientHost {
  #frame: HTMLIFrameElement | null = null;
  #cancel: (() => void) | null = null;
  #version = 0;
  constructor(readonly container: HTMLElement) {}
  async start(options: {gatewayUrl: string; profile: ClientProfile; resourcePackHosts?: readonly string[]; getTicket: (signal?: AbortSignal) => Promise<{ticket: string; expiresAt: number; profile: ClientProfile}>; getPack: (leaseId: string, packId: string, signal?: AbortSignal, onProgress?: (downloaded: number, total: number | null) => void) => Promise<ArrayBuffer>; signal?: AbortSignal; onState: (state: GameClientState) => void; onError?: (error: GameClientError) => void}): Promise<void> {
    this.stop();
    const version = ++this.#version;
    if (options.signal?.aborted) throw new GameClientError('CANCELLED', 'Joining was cancelled.');
    const base = new URL(`${import.meta.env.BASE_URL}client/`, location.href);
    options.onState({state: 'preparing-client', message: 'Preparing the native Minecraft client.'});
    const response = await fetch(new URL('runtime-manifest.json', base), {credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(10000), ...(options.signal ? [options.signal] : [])])});
    if (!response.ok || Number(response.headers.get('Content-Length') || 0) > 65536) throw new GameClientError('CLIENT_UNAVAILABLE', 'This WebPlay deployment does not have a native client installed yet.');
    const text = await response.text(); if (text.length > 65536) throw new GameClientError('CLIENT_UNAVAILABLE', 'The game client manifest is invalid.');
    let manifest: Record<string, unknown>; try { manifest = JSON.parse(text) as Record<string, unknown>; } catch { throw new GameClientError('CLIENT_UNAVAILABLE', 'This WebPlay deployment does not have a native client installed yet.'); }
    if (manifest?.version !== '26.2' || manifest.protocol !== 776 || manifest.entry !== 'index.html') throw new GameClientError('VERSION', 'A native Java 26.2 client is required to join Universal SMP.');
    if (version !== this.#version || options.signal?.aborted) throw new GameClientError('CANCELLED', 'Joining was cancelled.');
    const nonce = crypto.randomUUID();
    const frame = document.createElement('iframe'); this.#frame = frame; frame.title = 'Universal SMP Minecraft client'; frame.src = new URL('index.html', base).href;
    frame.allowFullscreen = true; frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock allow-downloads'); frame.allow = 'fullscreen; gamepad';
    this.container.replaceChildren(frame); this.container.hidden = false;
    return new Promise<void>((resolve, reject) => {
      let initialized = false, playing = false, settled = false;
      const ticketRequests = new Set<string>();
      const packRequests = new Set<string>(); let activePacks = 0;
      const packControllers = new Map<string, AbortController>();
      let inactivity = setTimeout(() => fail(new GameClientError('CLIENT_TIMEOUT', 'The game client did not respond. Please try again.')), 60000);
      // The gateway verifies the full pack hash before exposing response bytes;
      // its approved-host deadline can be300s without intermediate progress.
      const expectProgress = (resourcePack = false): void => { clearTimeout(inactivity); if (!playing) inactivity = setTimeout(() => fail(new GameClientError('CLIENT_TIMEOUT', 'The game connection stopped making progress.')), resourcePack ? 360000 : 60000); };
      const notify = (message: unknown, transfer: Transferable[] = []): void => frame.contentWindow?.postMessage(message, location.origin, transfer);
      const clean = (): void => { clearTimeout(inactivity); removeEventListener('message', receive); options.signal?.removeEventListener('abort', abort); for (const controller of packControllers.values()) controller.abort(); packControllers.clear(); this.#cancel = null; };
      const fail = (error: GameClientError): void => { if (settled) return; settled = true; clean(); notify({type: 'ugn:disconnect', nonce}); frame.remove(); const current = version === this.#version; if (current) { this.#frame = null; this.container.hidden = true; } if (playing && current) options.onError?.(error); else reject(error); };
      const abort = (): void => fail(new GameClientError('CANCELLED', 'Joining was cancelled.'));
      const receive = (event: MessageEvent): void => {
        if (event.source !== frame.contentWindow || event.origin !== location.origin || !event.data || typeof event.data !== 'object') return;
        const message = event.data as Record<string, unknown>;
        if (message.type === 'ugn:client-ready') {
          if (initialized) return; initialized = true;
          const endpoint = new URL('/connect', options.gatewayUrl); endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
          notify({type: 'ugn:launch', nonce, gatewayUrl: endpoint.href, profile: options.profile, resourcePackHosts: options.resourcePackHosts || []}); return;
        }
        if (!initialized || message.nonce !== nonce) return;
        if (message.type === 'ugn:resource-pack-cancel' && typeof message.requestId === 'string') { packControllers.get(message.requestId)?.abort(); return; }
        if (message.type === 'ugn:resource-pack-request') {
          if (typeof message.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(message.requestId) || typeof message.leaseId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(message.leaseId) || typeof message.packId !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(message.packId) || packRequests.has(message.requestId) || packRequests.size >= 64 || activePacks >= 2) { fail(new GameClientError('RESOURCE_PACK', 'The client requested an invalid resource pack.')); return; }
          const requestId = message.requestId; packRequests.add(requestId); activePacks++;
          expectProgress(true);
          const controller = new AbortController(); packControllers.set(requestId, controller);
          const packSignal = AbortSignal.any([controller.signal, ...(options.signal ? [options.signal] : [])]);
          void options.getPack(message.leaseId, message.packId, packSignal, (downloaded, total) => { if (!settled) notify({type: 'ugn:resource-pack-progress', nonce, requestId, downloaded, total}); }).then(bytes => {
            if (settled) return;
            if (packSignal.aborted) throw new GameClientError('CANCELLED', 'Resource pack download was cancelled.');
            if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > 268435456) throw new GameClientError('RESOURCE_PACK', 'The server resource pack exceeds the download budget.');
            notify({type: 'ugn:resource-pack-data', nonce, requestId, bytes}, [bytes]);
          }).catch(() => { if (!settled) notify({type: 'ugn:resource-pack-error', nonce, requestId, code: packSignal.aborted ? 'CANCELLED' : 'DOWNLOAD', message: packSignal.aborted ? 'Resource pack download was cancelled.' : 'The approved server resource pack could not be downloaded. Return to WebPlay and retry.'}); }).finally(() => { activePacks--; packControllers.delete(requestId); }); return;
        }
        if (message.type === 'ugn:client-ticket-request') {
          if (typeof message.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(message.requestId) || ticketRequests.has(message.requestId) || ticketRequests.size >= 3) { fail(new GameClientError('ADMISSION', 'The client requested an invalid connection authorization.')); return; }
          const requestId = message.requestId; ticketRequests.add(requestId);
          void options.getTicket(options.signal).then(ticket => {
            if (settled) return;
            if (ticket.profile.id !== options.profile.id || ticket.profile.name !== options.profile.name) throw new GameClientError('IDENTITY', 'The authenticated Minecraft profile changed.');
            notify({type: 'ugn:client-ticket', nonce, requestId, ticket: ticket.ticket, expiresAt: ticket.expiresAt});
          }).catch(() => { notify({type: 'ugn:client-ticket-error', nonce, requestId, message: 'Current Microsoft authentication is required. Return to WebPlay and sign in again.'}); fail(new GameClientError('ADMISSION', 'Current Microsoft authentication is required. Please sign in again.')); }); return;
        }
        if (message.type === 'ugn:client-error') { fail(new GameClientError('CLIENT_ERROR', typeof message.message === 'string' ? message.message.slice(0, 400) : 'The Minecraft client could not join.')); return; }
        if (message.type !== 'ugn:client-state' || typeof message.state !== 'string' || message.state.length > 64) return;
        if (message.state === 'playing') clearTimeout(inactivity);
        else expectProgress(message.state.startsWith('resource-pack') || activePacks > 0);
        options.onState({state: message.state, ...(typeof message.message === 'string' ? {message: message.message.slice(0, 400)} : {}), ...(typeof message.downloaded === 'number' && Number.isFinite(message.downloaded) && message.downloaded >= 0 ? {downloaded: message.downloaded} : {}), ...(typeof message.total === 'number' && Number.isFinite(message.total) && message.total > 0 ? {total: message.total} : {})});
        if (message.state === 'playing' && !playing) { playing = true; resolve(); }
        if (message.state === 'disconnected') fail(new GameClientError('DISCONNECTED', 'You disconnected from Universal SMP.'));
      };
      this.#cancel = abort; addEventListener('message', receive); options.signal?.addEventListener('abort', abort, {once: true});
      options.onState({state: 'client-mounted', message: 'Starting the native Minecraft client.'});
      if (options.signal?.aborted) abort();
    });
  }
  stop(): void { this.#version++; this.#cancel?.(); this.#frame?.remove(); this.#frame = null; this.container.hidden = true; }
}
