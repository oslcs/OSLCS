const VAULT_DB_NAME = 'oslcs_access_vault';
const VAULT_DB_VERSION = 1;
const VAULT_STORE = 'vault';
const VAULT_KEY = 'official_access_code';
const PBKDF2_ITERATIONS = 100_000;

export const LOCAL_VAULT_SESSION_TOKEN = 'local_vault_session';

interface StoredVaultRecord {
  key: string;
  saltHex: string;
  hashHex: string;
  createdAt: string;
  updatedAt: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length) return false;
  let diff = 0;
  for (let i = 0; i < aHex.length; i += 1) {
    diff |= aHex.charCodeAt(i) ^ bHex.charCodeAt(i);
  }
  return diff === 0;
}

async function deriveAccessHash(code: string, salt: Uint8Array): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Secure Web Crypto API is required in this browser.');
  }
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(code),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const saltBuffer = new Uint8Array(salt).buffer;
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

function openVaultIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable.'));
      return;
    }
    const req = indexedDB.open(VAULT_DB_NAME, VAULT_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(VAULT_STORE)) {
        db.createObjectStore(VAULT_STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Unable to open access vault.'));
  });
}

async function readVaultRecord(): Promise<StoredVaultRecord | null> {
  try {
    const db = await openVaultIdb();
    const record = await new Promise<StoredVaultRecord | null>((resolve, reject) => {
      const tx = db.transaction(VAULT_STORE, 'readonly');
      const req = tx.objectStore(VAULT_STORE).get(VAULT_KEY);
      req.onsuccess = () => resolve((req.result as StoredVaultRecord) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (record && record.saltHex && record.hashHex) return record;
    return null;
  } catch {
    return null;
  }
}

async function writeVaultRecord(record: StoredVaultRecord): Promise<void> {
  const db = await openVaultIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(VAULT_STORE, 'readwrite');
    tx.objectStore(VAULT_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Unable to save access vault.'));
  });
  db.close();
}

export async function hasLocalAccessCode(): Promise<boolean> {
  const existing = await readVaultRecord();
  return Boolean(existing);
}

export async function setupLocalAccessCode(code: string): Promise<string> {
  const clean = code.trim();
  if (clean.length < 6 || clean.length > 128) {
    throw new Error('Access code must be between 6 and 128 characters.');
  }
  const existing = await readVaultRecord();
  if (existing) {
    throw new Error('Access code is already configured. Enter your access code to unlock.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hashHex = await deriveAccessHash(clean, salt);
  const nowIso = new Date().toISOString();
  await writeVaultRecord({
    key: VAULT_KEY,
    saltHex: bytesToHex(salt),
    hashHex,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
  return LOCAL_VAULT_SESSION_TOKEN;
}

export async function verifyLocalAccessCode(code: string): Promise<string> {
  const clean = code.trim();
  if (!clean) {
    throw new Error('Please enter the official access code.');
  }
  const existing = await readVaultRecord();
  if (!existing) {
    throw new Error('Access code is not configured yet. Complete one-time setup first.');
  }
  const candidateHex = await deriveAccessHash(clean, hexToBytes(existing.saltHex));
  if (!timingSafeHexEqual(candidateHex, existing.hashHex)) {
    throw new Error('Invalid access code. Only the authorized code unlocks ID Card & PDF Studio.');
  }
  return LOCAL_VAULT_SESSION_TOKEN;
}

export async function changeLocalAccessCode(currentCode: string, newCode: string): Promise<void> {
  const cleanCurrent = currentCode.trim();
  const cleanNew = newCode.trim();
  if (!cleanCurrent || !cleanNew) {
    throw new Error('Current access code and new access code are required.');
  }
  if (cleanNew.length < 6 || cleanNew.length > 128) {
    throw new Error('New access code must be between 6 and 128 characters.');
  }
  const existing = await readVaultRecord();
  if (!existing) {
    throw new Error('Access code record not found.');
  }
  const currentCandidate = await deriveAccessHash(cleanCurrent, hexToBytes(existing.saltHex));
  if (!timingSafeHexEqual(currentCandidate, existing.hashHex)) {
    throw new Error('Current access code is incorrect.');
  }
  const nextSalt = crypto.getRandomValues(new Uint8Array(16));
  const nextHash = await deriveAccessHash(cleanNew, nextSalt);
  await writeVaultRecord({
    ...existing,
    saltHex: bytesToHex(nextSalt),
    hashHex: nextHash,
    updatedAt: new Date().toISOString(),
  });
}
