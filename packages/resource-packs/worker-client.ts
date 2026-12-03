import { DEFAULT_PACK_LIMITS, PackError, type PackLimits, type ValidatedPack } from './index.js';

/** A dedicated worker keeps archive and image decompression away from the UI. Cancellation terminates it. */
export function validateArchiveOffThread(bytes: Uint8Array, options: { limits?: Partial<PackLimits>; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<ValidatedPack> {
  if (options.signal?.aborted) return Promise.reject(new PackError('CANCELLED', 'Resource pack preparation was cancelled.'));
  if (bytes.length > (options.limits?.compressedBytes ?? DEFAULT_PACK_LIMITS.compressedBytes)) return Promise.reject(new PackError('ZIP_LIMIT', 'The resource pack exceeds the worker input budget.'));
  if (typeof Worker === 'undefined') return Promise.reject(new PackError('WORKER_UNAVAILABLE', 'This browser does not support isolated resource pack processing.'));
  const timeoutMs = options.timeoutMs ?? 60_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) return Promise.reject(new PackError('CONFIGURATION', 'The resource pack worker deadline is invalid.'));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'ugn-resource-pack-validator' });
    const id = crypto.randomUUID();
    let finished = false;
    const finish = (result: ValidatedPack | PackError): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      worker.terminate();
      if (result instanceof PackError) reject(result); else resolve(result);
    };
    const abort = (): void => finish(new PackError('CANCELLED', 'Resource pack preparation was cancelled.'));
    const timer = setTimeout(() => finish(new PackError('TIMEOUT', 'The resource pack processing deadline was exceeded.')), timeoutMs);
    options.signal?.addEventListener('abort', abort, { once: true });
    worker.onerror = () => finish(new PackError('WORKER', 'The resource pack processing worker failed.'));
    worker.onmessageerror = () => finish(new PackError('WORKER', 'The resource pack processing worker returned an invalid result.'));
    worker.onmessage = (event: MessageEvent<{
      id: string; ok: boolean; code: string; message: string; metadata: ValidatedPack['metadata'];
      expandedBytes: number; decodedImageBytes: number; files: { name: string; bytes: ArrayBuffer }[];
    }>) => {
      const result = event.data;
      if (result.id !== id) return;
      if (!result.ok) { finish(new PackError(result.code, result.message)); return; }
      if (!Number.isSafeInteger(result.decodedImageBytes) || result.decodedImageBytes < 0) { finish(new PackError('WORKER', 'The resource pack worker did not verify its decoded texture memory.')); return; }
      finish({ metadata: result.metadata, expandedBytes: result.expandedBytes, decodedImageBytes: result.decodedImageBytes, files: new Map(result.files.map((file) => [file.name, new Uint8Array(file.bytes)])) });
    };
    const input = bytes.slice().buffer;
    try { worker.postMessage({ id, bytes: input, limits: options.limits }, [input]); }
    catch { finish(new PackError('WORKER', 'The resource pack could not be transferred to its processing worker.')); }
  });
}
