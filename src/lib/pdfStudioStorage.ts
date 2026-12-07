import type { PdfHistoryRecord } from '../types/pdfStudio';

const IDB_NAME = 'oslcs_pdf_studio_db';
const IDB_VERSION = 2;
const IDB_STORE = 'pdf_binaries';
const IDB_META_STORE = 'pdf_history_meta';

export interface LocalPdfBinaries {
  id: string;
  originalBytes: Uint8Array;
  currentBytes: Uint8Array;
}

interface StoredLocalMeta {
  id: string;
  originalFilename: string;
  modifiedFilename: string;
  fileSizeBytes: number;
  originalSizeBytes: number;
  pageCount: number;
  operationsSummary: string;
  operationsCount: number;
  downloadCount: number;
  isEncrypted: boolean;
  actor: string;
  uploadedAtMs: number;
  lastModifiedAtMs: number;
}

const localMetaSubscribers = new Set<(docs: PdfHistoryRecord[]) => void>();

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains(IDB_STORE)) {
        database.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains(IDB_META_STORE)) {
        database.createObjectStore(IDB_META_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Unable to open local PDF cache.'));
  });
}

async function listLocalMetaRecords(): Promise<PdfHistoryRecord[]> {
  try {
    const database = await openIdb();
    const rows = await new Promise<StoredLocalMeta[]>((resolve, reject) => {
      const tx = database.transaction(IDB_META_STORE, 'readonly');
      const req = tx.objectStore(IDB_META_STORE).getAll();
      req.onsuccess = () => resolve((req.result as StoredLocalMeta[]) || []);
      req.onerror = () => reject(req.error);
    });
    database.close();
    return rows
      .map((r) => ({
        id: r.id,
        originalFilename: r.originalFilename,
        modifiedFilename: r.modifiedFilename,
        fileSizeBytes: r.fileSizeBytes,
        originalSizeBytes: r.originalSizeBytes,
        pageCount: r.pageCount,
        operationsSummary: r.operationsSummary,
        operationsCount: r.operationsCount,
        downloadCount: r.downloadCount,
        isEncrypted: r.isEncrypted,
        actor: r.actor,
        uploadedAt: new Date(r.uploadedAtMs),
        lastModifiedAt: new Date(r.lastModifiedAtMs),
      }))
      .sort((a, b) => b.lastModifiedAt.getTime() - a.lastModifiedAt.getTime());
  } catch {
    return [];
  }
}

async function notifyLocalMetaSubscribers(): Promise<void> {
  if (localMetaSubscribers.size === 0) return;
  const rows = await listLocalMetaRecords();
  localMetaSubscribers.forEach((cb) => cb(rows));
}

async function putLocalMetaRecord(record: StoredLocalMeta): Promise<void> {
  try {
    const database = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(IDB_META_STORE, 'readwrite');
      tx.objectStore(IDB_META_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    database.close();
    await notifyLocalMetaSubscribers();
  } catch {
    // Ignore local metadata storage errors
  }
}

async function getLocalMetaRecord(id: string): Promise<StoredLocalMeta | null> {
  try {
    const database = await openIdb();
    const res = await new Promise<StoredLocalMeta | null>((resolve, reject) => {
      const tx = database.transaction(IDB_META_STORE, 'readonly');
      const req = tx.objectStore(IDB_META_STORE).get(id);
      req.onsuccess = () => resolve((req.result as StoredLocalMeta) || null);
      req.onerror = () => reject(req.error);
    });
    database.close();
    return res;
  } catch {
    return null;
  }
}

async function deleteLocalMetaRecord(id: string): Promise<void> {
  try {
    const database = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(IDB_META_STORE, 'readwrite');
      tx.objectStore(IDB_META_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    database.close();
    await notifyLocalMetaSubscribers();
  } catch {
    // Ignore cleanup error
  }
}

export async function saveLocalPdfBinaries(entry: LocalPdfBinaries): Promise<void> {
  const database = await openIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    store.put({
      id: entry.id,
      originalBytes: entry.originalBytes.slice(),
      currentBytes: entry.currentBytes.slice(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to store PDF locally.'));
  });
  database.close();
}

export async function loadLocalPdfBinaries(id: string): Promise<LocalPdfBinaries | null> {
  try {
    const database = await openIdb();
    const record = await new Promise<LocalPdfBinaries | null>((resolve, reject) => {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(id);
      req.onsuccess = () => {
        const res = req.result as LocalPdfBinaries | undefined;
        if (!res) {
          resolve(null);
          return;
        }
        resolve({
          id: res.id,
          originalBytes: new Uint8Array(res.originalBytes),
          currentBytes: new Uint8Array(res.currentBytes),
        });
      };
      req.onerror = () => reject(req.error);
    });
    database.close();
    return record;
  } catch {
    return null;
  }
}

export async function deleteLocalPdfBinaries(id: string): Promise<void> {
  try {
    const database = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    database.close();
  } catch {
    // Ignore local cleanup failures
  }
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function generatePdfDocId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `pdf_${Date.now()}_${rand}`;
}

export function subscribePdfDocuments(
  onData: (docs: PdfHistoryRecord[]) => void,
  _onError: (err: Error) => void
): () => void {
  localMetaSubscribers.add(onData);
  void listLocalMetaRecords().then(onData);
  return () => {
    localMetaSubscribers.delete(onData);
  };
}

export async function createPdfHistoryEntry(params: {
  id: string;
  originalFilename: string;
  modifiedFilename: string;
  originalBytes: Uint8Array;
  currentBytes: Uint8Array;
  pageCount: number;
  operationsSummary: string;
  operationsCount: number;
  isEncrypted: boolean;
  actor: string;
}): Promise<void> {
  await saveLocalPdfBinaries({
    id: params.id,
    originalBytes: params.originalBytes,
    currentBytes: params.currentBytes,
  });

  const nowMs = Date.now();
  const cleanOrig = (params.originalFilename.trim() || 'document.pdf').slice(0, 160);
  const cleanMod = (params.modifiedFilename.trim() || 'document.pdf').slice(0, 160);
  const fileSizeBytes = Math.max(1, Math.min(26214400, params.currentBytes.length));
  const originalSizeBytes = Math.max(1, Math.min(26214400, params.originalBytes.length));
  const pageCount = Math.max(1, Math.min(2000, params.pageCount));
  const operationsSummary = (params.operationsSummary.trim() || 'Uploaded').slice(0, 500);
  const operationsCount = Math.max(0, Math.min(500, params.operationsCount));
  const isEncrypted = Boolean(params.isEncrypted);
  const actor = (params.actor.trim() || 'OSLCS Admin').slice(0, 120);

  await putLocalMetaRecord({
    id: params.id,
    originalFilename: cleanOrig,
    modifiedFilename: cleanMod,
    fileSizeBytes,
    originalSizeBytes,
    pageCount,
    operationsSummary,
    operationsCount,
    downloadCount: 0,
    isEncrypted,
    actor,
    uploadedAtMs: nowMs,
    lastModifiedAtMs: nowMs,
  });
}

export async function updatePdfHistoryEntry(params: {
  id: string;
  modifiedFilename: string;
  originalBytes: Uint8Array;
  currentBytes: Uint8Array;
  pageCount: number;
  operationsSummary: string;
  operationsCount: number;
  downloadCount: number;
  isEncrypted: boolean;
  actor: string;
}): Promise<void> {
  await saveLocalPdfBinaries({
    id: params.id,
    originalBytes: params.originalBytes,
    currentBytes: params.currentBytes,
  });

  const existingLocal = await getLocalMetaRecord(params.id);
  const nowMs = Date.now();
  const cleanMod = (params.modifiedFilename.trim() || 'document.pdf').slice(0, 160);
  const fileSizeBytes = Math.max(1, Math.min(26214400, params.currentBytes.length));
  const pageCount = Math.max(1, Math.min(2000, params.pageCount));
  const operationsSummary = (params.operationsSummary.trim() || 'Edited').slice(0, 500);
  const operationsCount = Math.max(0, Math.min(500, params.operationsCount));
  const downloadCount = Math.max(0, Math.min(10000, params.downloadCount));
  const isEncrypted = Boolean(params.isEncrypted);
  const actor = (params.actor.trim() || 'OSLCS Admin').slice(0, 120);

  await putLocalMetaRecord({
    id: params.id,
    originalFilename: existingLocal?.originalFilename || cleanMod,
    modifiedFilename: cleanMod,
    fileSizeBytes,
    originalSizeBytes:
      existingLocal?.originalSizeBytes ||
      Math.max(1, Math.min(26214400, params.originalBytes.length)),
    pageCount,
    operationsSummary,
    operationsCount,
    downloadCount,
    isEncrypted,
    actor,
    uploadedAtMs: existingLocal?.uploadedAtMs || nowMs,
    lastModifiedAtMs: nowMs,
  });
}

export async function incrementPdfDownloadCount(id: string, currentCount: number): Promise<void> {
  if (currentCount >= 10000) return;

  const existingLocal = await getLocalMetaRecord(id);
  if (existingLocal) {
    await putLocalMetaRecord({
      ...existingLocal,
      downloadCount: Math.min(10000, existingLocal.downloadCount + 1),
      lastModifiedAtMs: Date.now(),
    });
  }
}

export async function deletePdfHistoryEntry(id: string): Promise<void> {
  await deleteLocalPdfBinaries(id);
  await deleteLocalMetaRecord(id);
}
