import { PackError, validateArchive, type PackLimits } from './index.js';

type Request = { id: string; bytes: ArrayBuffer; limits?: Partial<PackLimits> };
const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};
scope.onmessage = (event) => {
  const request = event.data;
  void validateArchive(new Uint8Array(request.bytes), { limits: request.limits }).then((pack) => {
    const files = [...pack.files].map(([name, bytes]) => ({ name, bytes: bytes.buffer as ArrayBuffer }));
    scope.postMessage({ id: request.id, ok: true, metadata: pack.metadata, expandedBytes: pack.expandedBytes, decodedImageBytes: pack.decodedImageBytes, files }, files.map((file) => file.bytes));
  }).catch((error: unknown) => {
    scope.postMessage({ id: request.id, ok: false, code: error instanceof PackError ? error.code : 'ZIP', message: error instanceof PackError ? error.message : 'The resource pack could not be safely processed.' });
  });
};
