export const LOCAL_ADMIN_VAULT_TOKEN = 'LOCAL_ADMIN_VAULT_SESSION';

const IDB_NAME = 'oslcs_registry_db';
const IDB_VERSION = 1;
const STORE_EMPLOYEES = 'employees';
const STORE_DOWNLOADS = 'downloads';
const STORE_LOGS = 'activity_logs';
const STORE_META = 'meta';
const ADMIN_AUTH_KEY = 'localAdminCredentials';

interface LocalAdminAuthRecord {
  key: string;
  adminId: string;
  passwordHash: string;
  salt: string;
  updatedAt: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.trim();
  const buffer = new ArrayBuffer(Math.floor(clean.length / 2));
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function derivePasswordHash(password: string, saltHex: string): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Secure Web Crypto API is unavailable in this browser.');
  }
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: hexToBytes(saltHex),
      iterations: 100000,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

function openVaultIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_EMPLOYEES)) {
        db.createObjectStore(STORE_EMPLOYEES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_DOWNLOADS)) {
        db.createObjectStore(STORE_DOWNLOADS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_LOGS)) {
        db.createObjectStore(STORE_LOGS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Unable to open Admin credential store.'));
  });
}

async function readLocalAdminRecord(): Promise<LocalAdminAuthRecord | null> {
  try {
    const db = await openVaultIdb();
    const record = await new Promise<LocalAdminAuthRecord | undefined>((resolve, reject) => {
      const tx = db.transaction([STORE_META], 'readonly');
      const req = tx.objectStore(STORE_META).get(ADMIN_AUTH_KEY);
      req.onsuccess = () => resolve(req.result as LocalAdminAuthRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!record || !record.adminId || !record.passwordHash || !record.salt) return null;
    return record;
  } catch {
    return null;
  }
}

async function writeLocalAdminRecord(record: LocalAdminAuthRecord): Promise<void> {
  const db = await openVaultIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META], 'readwrite');
    tx.objectStore(STORE_META).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function hasLocalAdminAccount(): Promise<boolean> {
  const rec = await readLocalAdminRecord();
  return Boolean(rec);
}

export async function setupLocalAdminAccount(
  adminId: string,
  password: string
): Promise<{ adminId: string }> {
  const cleanId = adminId.trim();
  if (cleanId.length < 3 || cleanId.length > 64) {
    throw new Error('Admin ID must be between 3 and 64 characters.');
  }
  if (password.length < 6 || password.length > 128) {
    throw new Error('Password must be between 6 and 128 characters.');
  }
  const existing = await readLocalAdminRecord();
  if (existing) {
    throw new Error('Admin account is already set up. Please sign in.');
  }
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = bytesToHex(saltBytes);
  const passwordHash = await derivePasswordHash(password, salt);
  await writeLocalAdminRecord({
    key: ADMIN_AUTH_KEY,
    adminId: cleanId,
    passwordHash,
    salt,
    updatedAt: new Date().toISOString(),
  });
  return { adminId: cleanId };
}

export async function verifyLocalAdminLogin(
  adminId: string,
  password: string
): Promise<{ adminId: string }> {
  const rec = await readLocalAdminRecord();
  if (!rec) {
    throw new Error('Admin ID and password are not yet configured. Complete first-run setup.');
  }
  if (adminId.trim().toLowerCase() !== rec.adminId.trim().toLowerCase()) {
    throw new Error('Invalid Admin ID or password.');
  }
  const candidateHash = await derivePasswordHash(password, rec.salt);
  if (!timingSafeHexEqual(candidateHash, rec.passwordHash)) {
    throw new Error('Invalid Admin ID or password.');
  }
  return { adminId: rec.adminId };
}

export async function changeLocalAdminCredentials(
  currentPassword: string,
  newAdminId: string,
  newPassword: string
): Promise<{ adminId: string }> {
  const rec = await readLocalAdminRecord();
  if (!rec) {
    throw new Error('Admin account not found.');
  }
  const currentHash = await derivePasswordHash(currentPassword, rec.salt);
  if (!timingSafeHexEqual(currentHash, rec.passwordHash)) {
    throw new Error('Current password is incorrect.');
  }
  const cleanId = newAdminId.trim() || rec.adminId;
  if (cleanId.length < 3 || cleanId.length > 64) {
    throw new Error('Admin ID must be between 3 and 64 characters.');
  }
  if (newPassword.length < 6 || newPassword.length > 128) {
    throw new Error('New password must be between 6 and 128 characters.');
  }
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = bytesToHex(saltBytes);
  const passwordHash = await derivePasswordHash(newPassword, salt);
  await writeLocalAdminRecord({
    key: ADMIN_AUTH_KEY,
    adminId: cleanId,
    passwordHash,
    salt,
    updatedAt: new Date().toISOString(),
  });
  return { adminId: cleanId };
}
