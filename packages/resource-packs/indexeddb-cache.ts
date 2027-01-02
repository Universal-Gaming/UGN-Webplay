import { PackError, verifyPackHash, type PackCache, type PackHash } from './index.js';

export const RESOURCE_CACHE_DATABASE = 'ugn-webplay-resource-packs-v1';
const ASSETS = 'assets';
const METADATA = 'metadata';
interface Metadata { key: string; size: number; lastUsed: number }
interface StoredAsset { key: string; bytes: ArrayBuffer }
type StorePair = { assets: IDBObjectStore; metadata: IDBObjectStore };

function keyFor(hash: PackHash): string {
  const count = hash.algorithm === 'SHA-1' ? 40 : hash.algorithm === 'SHA-256' ? 64 : 0;
  if (!count || !new RegExp(`^[a-fA-F0-9]{${count}}$`).test(hash.hex)) throw new PackError('HASH', 'The resource cache requires a valid supported content hash.');
  return `${hash.algorithm}:${hash.hex.toLowerCase()}`;
}
function validKey(key: unknown): key is string {
  return typeof key === 'string' && /^(?:SHA-1:[a-f0-9]{40}|SHA-256:[a-f0-9]{64})$/.test(key);
}
function validMetadata(value: unknown): value is Metadata {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<Metadata>;
  return validKey(row.key) && typeof row.size === 'number' && Number.isSafeInteger(row.size) && row.size >= 0
    && typeof row.lastUsed === 'number' && Number.isSafeInteger(row.lastUsed) && row.lastUsed >= 0;
}
function storageError(error: unknown): PackError {
  if (error instanceof PackError) return error;
  return error && typeof error === 'object' && 'name' in error && error.name === 'QuotaExceededError'
    ? new PackError('CACHE_QUOTA', 'The browser could not reserve space for the resource pack cache.')
    : new PackError('CACHE_UNAVAILABLE', 'The browser resource pack cache is unavailable.');
}

/**
 * Optional browser-only persistence. The fixed database contains content hashes, resource bytes,
 * byte counts and LRU timestamps; it has no account, credential, URL, name or session fields.
 * IndexedDB serializes write transactions across tabs so LRU accounting stays atomic.
 */
export class IndexedDbPackCache implements PackCache {
  readonly budgetBytes: number;
  readonly maxEntries: number;
  private database: Promise<IDBDatabase> | undefined;
  private readonly factory: IDBFactory | undefined;

  constructor(options: { budgetBytes?: number; maxEntries?: number; factory?: IDBFactory } = {}) {
    this.budgetBytes = options.budgetBytes ?? 256 * 1024 * 1024;
    this.maxEntries = options.maxEntries ?? 64;
    this.factory = options.factory ?? globalThis.indexedDB;
    if (!Number.isSafeInteger(this.budgetBytes) || this.budgetBytes < 0 || this.budgetBytes > 2 * 1024 * 1024 * 1024
      || !Number.isSafeInteger(this.maxEntries) || this.maxEntries < 1 || this.maxEntries > 512) {
      throw new PackError('CONFIGURATION', 'The persistent resource cache budget is invalid.');
    }
  }

  private open(): Promise<IDBDatabase> {
    if (this.database) return this.database;
    if (!this.factory) return Promise.reject(new PackError('CACHE_UNAVAILABLE', 'This browser does not provide IndexedDB resource caching.'));
    const factory = this.factory;
    this.database = new Promise<IDBDatabase>((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown): void => {
        if (settled) return;
        settled = true; clearTimeout(timer); reject(storageError(error));
      };
      const timer = setTimeout(() => fail(new PackError('CACHE_UNAVAILABLE', 'Opening the browser resource cache timed out.')), 5000);
      let request: IDBOpenDBRequest;
      try { request = factory.open(RESOURCE_CACHE_DATABASE, 1); }
      catch (error) { fail(error); return; }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(ASSETS)) db.createObjectStore(ASSETS, { keyPath: 'key' });
        if (!db.objectStoreNames.contains(METADATA)) db.createObjectStore(METADATA, { keyPath: 'key' });
      };
      request.onerror = () => fail(request.error);
      request.onblocked = () => fail(new PackError('CACHE_UNAVAILABLE', 'Another browser tab is blocking the resource cache upgrade.'));
      request.onsuccess = () => {
        const db = request.result;
        if (settled) { db.close(); return; }
        settled = true; clearTimeout(timer);
        db.onversionchange = () => { db.close(); this.database = undefined; };
        resolve(db);
      };
    }).catch((error: unknown) => { this.database = undefined; throw error; });
    return this.database;
  }

  private async transaction<T>(mode: IDBTransactionMode, queue: (stores: StorePair, result: (value: T) => void) => void): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      let value: T;
      let transaction: IDBTransaction;
      try { transaction = db.transaction([ASSETS, METADATA], mode); }
      catch (error) { reject(storageError(error)); return; }
      transaction.oncomplete = () => resolve(value);
      transaction.onabort = () => reject(storageError(transaction.error));
      transaction.onerror = () => { /* IndexedDB aborts the transaction and reports the error above. */ };
      try {
        queue({ assets: transaction.objectStore(ASSETS), metadata: transaction.objectStore(METADATA) }, (result) => { value = result; });
      } catch (error) {
        try { transaction.abort(); } catch { /* Already aborted. */ }
        reject(storageError(error));
      }
    });
  }

  private rows(values: unknown[], stores: StorePair): Metadata[] {
    const rows: Metadata[] = [];
    for (const value of values) {
      if (validMetadata(value) && value.size <= this.budgetBytes) rows.push(value);
      else if (value && typeof value === 'object' && 'key' in value && typeof value.key === 'string') {
        stores.assets.delete(value.key); stores.metadata.delete(value.key);
      }
    }
    return rows.sort((first, second) => first.lastUsed - second.lastUsed || first.key.localeCompare(second.key));
  }

  private trim(rows: Metadata[], stores: StorePair): Metadata[] {
    let size = rows.reduce((total, row) => total + row.size, 0);
    while (rows.length && (size > this.budgetBytes || rows.length > this.maxEntries)) {
      const oldest = rows.shift()!;
      size -= oldest.size; stores.assets.delete(oldest.key); stores.metadata.delete(oldest.key);
    }
    return rows;
  }

  async get(hash: PackHash): Promise<Uint8Array | undefined> {
    const expected = { ...hash };
    const key = keyFor(expected);
    const bytes = await this.transaction<Uint8Array | undefined>('readwrite', (stores, result) => {
      const assetRequest = stores.assets.get(key) as IDBRequest<StoredAsset | undefined>;
      const rowsRequest = stores.metadata.getAll() as IDBRequest<unknown[]>;
      let assetDone = false, rowsDone = false;
      const finish = (): void => {
        if (!assetDone || !rowsDone) return;
        const rows = this.trim(this.rows(rowsRequest.result, stores), stores);
        const metadata = rows.find((row) => row.key === key);
        const asset = assetRequest.result;
        if (!metadata || !asset || asset.key !== key || !(asset.bytes instanceof ArrayBuffer) || asset.bytes.byteLength !== metadata.size) {
          stores.assets.delete(key); stores.metadata.delete(key); result(undefined); return;
        }
        const time = Math.max(Date.now(), ...rows.map((row) => row.lastUsed + 1));
        stores.metadata.put({ key, size: metadata.size, lastUsed: time } satisfies Metadata);
        result(new Uint8Array(asset.bytes));
      };
      assetRequest.onsuccess = () => { assetDone = true; finish(); };
      rowsRequest.onsuccess = () => { rowsDone = true; finish(); };
    });
    if (!bytes) return undefined;
    try { await verifyPackHash(bytes, expected); }
    catch (error) {
      if (!(error instanceof PackError) || error.code !== 'HASH_MISMATCH') throw error;
      await this.delete(expected); return undefined;
    }
    return bytes;
  }

  private async write(key: string, bytes: Uint8Array): Promise<boolean> {
    return this.transaction<boolean>('readwrite', (stores, result) => {
      const request = stores.metadata.getAll() as IDBRequest<unknown[]>;
      request.onsuccess = () => {
        const all = this.rows(request.result, stores);
        const rows = all.filter((row) => row.key !== key);
        let used = rows.reduce((total, row) => total + row.size, 0);
        while (rows.length && (used + bytes.length > this.budgetBytes || rows.length + 1 > this.maxEntries)) {
          const oldest = rows.shift()!;
          used -= oldest.size; stores.assets.delete(oldest.key); stores.metadata.delete(oldest.key);
        }
        const lastUsed = Math.max(Date.now(), ...all.map((row) => row.lastUsed + 1));
        stores.assets.put({ key, bytes: bytes.slice().buffer } satisfies StoredAsset);
        stores.metadata.put({ key, size: bytes.length, lastUsed } satisfies Metadata);
        result(true);
      };
    });
  }

  private async evictOldest(exceptKey: string): Promise<boolean> {
    return this.transaction<boolean>('readwrite', (stores, result) => {
      const request = stores.metadata.getAll() as IDBRequest<unknown[]>;
      request.onsuccess = () => {
        const oldest = this.rows(request.result, stores).find((row) => row.key !== exceptKey);
        if (!oldest) { result(false); return; }
        stores.assets.delete(oldest.key); stores.metadata.delete(oldest.key); result(true);
      };
    });
  }

  async put(hash: PackHash, bytes: Uint8Array): Promise<boolean> {
    const expected = { ...hash };
    const key = keyFor(expected);
    if (bytes.length > this.budgetBytes || this.budgetBytes === 0) return false;
    const snapshot = bytes.slice();
    // Validate again at the persistence boundary, including direct callers outside ResourcePackStack.
    await verifyPackHash(snapshot, expected);
    for (let attempt = 0; attempt <= this.maxEntries; attempt++) {
      try { return await this.write(key, snapshot); }
      catch (error) {
        if (!(error instanceof PackError) || error.code !== 'CACHE_QUOTA' || !await this.evictOldest(key)) throw error;
      }
    }
    throw new PackError('CACHE_QUOTA', 'The browser resource cache could not fit this pack after eviction.');
  }

  async delete(hash: PackHash): Promise<void> {
    const key = keyFor(hash);
    await this.transaction<void>('readwrite', (stores, result) => {
      stores.assets.delete(key); stores.metadata.delete(key); result(undefined);
    });
  }

  async clear(): Promise<void> {
    await this.transaction<void>('readwrite', (stores, result) => {
      stores.assets.clear(); stores.metadata.clear(); result(undefined);
    });
  }

  async getSizeBytes(): Promise<number> {
    return this.transaction<number>('readwrite', (stores, result) => {
      const request = stores.metadata.getAll() as IDBRequest<unknown[]>;
      request.onsuccess = () => {
        const rows = this.trim(this.rows(request.result, stores), stores);
        result(rows.reduce((total, row) => total + row.size, 0));
      };
    });
  }

  async close(): Promise<void> {
    const connection = this.database;
    this.database = undefined;
    if (connection) (await connection).close();
  }
}
