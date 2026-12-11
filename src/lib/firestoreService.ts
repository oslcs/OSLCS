import type {
  ActivityAction,
  ActivityLogRecord,
  CardType,
  DownloadFormat,
  DownloadRecord,
  EmployeeRecord,
} from '../types/oslcs';
import { LOCAL_ADMIN_VAULT_TOKEN } from './adminAuthVault';

const IDB_NAME = 'oslcs_registry_db';
const IDB_VERSION = 1;
const STORE_EMPLOYEES = 'employees';
const STORE_DOWNLOADS = 'downloads';
const STORE_LOGS = 'activity_logs';
const STORE_META = 'meta';
const STARTING_SEQUENCE = 10119;
const ISSUANCE_CODE_META_KEY = 'customIssuanceCode';

let activeAdminToken: string | null = null;
let backendPersistent: boolean | null = null;

const employeeSubscribers = new Set<(rows: EmployeeRecord[]) => void>();
const downloadSubscribers = new Set<(rows: DownloadRecord[]) => void>();
const logSubscribers = new Set<(rows: ActivityLogRecord[]) => void>();

export function setRegistryAuthToken(token: string | null): void {
  activeAdminToken = token;
}

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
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

async function deriveCodeHash(code: string, saltHex: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      'raw',
      enc.encode(code),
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
  throw new Error('Secure Web Crypto API is unavailable in this browser.');
}

function openRegistryIdb(): Promise<IDBDatabase> {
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
    req.onerror = () => reject(req.error || new Error('Unable to open OSLCS registry database.'));
  });
}

interface StoredEmployeeRow {
  id: string;
  applicationNumber: string;
  employeeCode: string;
  codeKey: string;
  fullName: string;
  designation: string;
  mobileNumber: string;
  photoDataUrl: string;
  status: EmployeeRecord['status'];
  submittedAt: string | number;
  updatedAt: string | number;
  reviewedBy?: string;
  reviewedAt?: string | number;
  rejectionReason?: string;
}

interface StoredDownloadRow {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  format: DownloadFormat;
  cardType: CardType;
  actor: string;
  downloadedAt: string | number;
}

interface StoredLogRow {
  id: string;
  action: ActivityAction;
  employeeId?: string;
  employeeCode?: string;
  employeeName?: string;
  actor: string;
  details: string;
  createdAt: string | number;
}

interface StoredIssuanceCodeMeta {
  key: string;
  codeHash: string;
  salt: string;
  updatedAt: string;
}

function hydrateEmployee(r: StoredEmployeeRow): EmployeeRecord {
  return {
    id: String(r.id),
    applicationNumber: String(r.applicationNumber || ''),
    employeeCode: String(r.employeeCode || ''),
    codeKey: String(r.codeKey || ''),
    fullName: String(r.fullName || ''),
    designation: String(r.designation || ''),
    mobileNumber: String(r.mobileNumber || ''),
    photoDataUrl: String(r.photoDataUrl || ''),
    status: (r.status as EmployeeRecord['status']) || 'approved',
    submittedAt: new Date(r.submittedAt),
    updatedAt: new Date(r.updatedAt),
    reviewedBy: typeof r.reviewedBy === 'string' && r.reviewedBy ? r.reviewedBy : undefined,
    reviewedAt: r.reviewedAt ? new Date(r.reviewedAt) : undefined,
    rejectionReason:
      typeof r.rejectionReason === 'string' && r.rejectionReason ? r.rejectionReason : undefined,
  };
}

function hydrateDownload(r: StoredDownloadRow): DownloadRecord {
  return {
    id: String(r.id),
    employeeId: String(r.employeeId || ''),
    employeeCode: String(r.employeeCode || ''),
    employeeName: String(r.employeeName || ''),
    format: (r.format as DownloadFormat) || 'PNG',
    cardType: (r.cardType as CardType) || 'OFFICIAL',
    actor: String(r.actor || 'OSLCS Admin'),
    downloadedAt: new Date(r.downloadedAt),
  };
}

function hydrateLog(r: StoredLogRow): ActivityLogRecord {
  return {
    id: String(r.id),
    action: (r.action as ActivityAction) || 'REGISTERED',
    employeeId: typeof r.employeeId === 'string' ? r.employeeId : undefined,
    employeeCode: typeof r.employeeCode === 'string' ? r.employeeCode : undefined,
    employeeName: typeof r.employeeName === 'string' ? r.employeeName : undefined,
    actor: String(r.actor || 'OSLCS Admin'),
    details: String(r.details || ''),
    createdAt: new Date(r.createdAt),
  };
}

async function readAllFromIdb(): Promise<{
  employees: EmployeeRecord[];
  downloads: DownloadRecord[];
  logs: ActivityLogRecord[];
}> {
  try {
    const db = await openRegistryIdb();
    const [empRows, dlRows, logRows] = await new Promise<
      [StoredEmployeeRow[], StoredDownloadRow[], StoredLogRow[]]
    >((resolve, reject) => {
      const tx = db.transaction([STORE_EMPLOYEES, STORE_DOWNLOADS, STORE_LOGS], 'readonly');
      const r1 = tx.objectStore(STORE_EMPLOYEES).getAll();
      const r2 = tx.objectStore(STORE_DOWNLOADS).getAll();
      const r3 = tx.objectStore(STORE_LOGS).getAll();
      tx.oncomplete = () =>
        resolve([
          (r1.result as StoredEmployeeRow[]) || [],
          (r2.result as StoredDownloadRow[]) || [],
          (r3.result as StoredLogRow[]) || [],
        ]);
      tx.onerror = () => reject(tx.error);
    });
    db.close();

    return {
      employees: empRows
        .map(hydrateEmployee)
        .sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime()),
      downloads: dlRows
        .map(hydrateDownload)
        .sort((a, b) => b.downloadedAt.getTime() - a.downloadedAt.getTime()),
      logs: logRows
        .map(hydrateLog)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    };
  } catch {
    return { employees: [], downloads: [], logs: [] };
  }
}

async function replaceAllInIdb(payload: {
  nextSequence: number;
  employees: StoredEmployeeRow[];
  downloads: StoredDownloadRow[];
  activityLogs: StoredLogRow[];
}): Promise<void> {
  try {
    const db = await openRegistryIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_EMPLOYEES, STORE_DOWNLOADS, STORE_LOGS, STORE_META],
        'readwrite'
      );
      const empStore = tx.objectStore(STORE_EMPLOYEES);
      const dlStore = tx.objectStore(STORE_DOWNLOADS);
      const logStore = tx.objectStore(STORE_LOGS);
      const metaStore = tx.objectStore(STORE_META);

      empStore.clear();
      dlStore.clear();
      logStore.clear();

      payload.employees.forEach((e) => empStore.put(e));
      payload.downloads.forEach((d) => dlStore.put(d));
      payload.activityLogs.forEach((l) => logStore.put(l));
      metaStore.put({ key: 'nextSequence', value: payload.nextSequence });

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IDB cache sync issues
  }
}

async function notifyAllSubscribers(): Promise<void> {
  const { employees, downloads, logs } = await readAllFromIdb();
  employeeSubscribers.forEach((cb) => cb(employees));
  downloadSubscribers.forEach((cb) => cb(downloads));
  logSubscribers.forEach((cb) => cb(logs));
}

async function detectBackendPersistence(): Promise<boolean> {
  if (backendPersistent !== null) return backendPersistent;
  try {
    const resp = await fetch('/api/health');
    const contentType = resp.headers.get('content-type') || '';
    if (!resp.ok || !contentType.includes('application/json')) {
      backendPersistent = false;
      return false;
    }
    const data = (await resp.json()) as { persistent?: boolean };
    backendPersistent = Boolean(data.persistent);
    return backendPersistent;
  } catch {
    backendPersistent = false;
    return false;
  }
}

async function fetchServerRegistryIfAdmin(): Promise<boolean> {
  if (!activeAdminToken || activeAdminToken === LOCAL_ADMIN_VAULT_TOKEN) {
    return false;
  }
  try {
    const resp = await fetch('/api/registry', {
      headers: { Authorization: `Bearer ${activeAdminToken}` },
    });
    if (!resp.ok) {
      return false;
    }
    const contentType = resp.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      backendPersistent = false;
      return false;
    }
    const data = (await resp.json()) as {
      persistent?: boolean;
      nextSequence?: number;
      employees?: StoredEmployeeRow[];
      downloads?: StoredDownloadRow[];
      activityLogs?: StoredLogRow[];
    };
    backendPersistent = Boolean(data.persistent);
    if (backendPersistent) {
      await replaceAllInIdb({
        nextSequence: data.nextSequence || STARTING_SEQUENCE,
        employees: Array.isArray(data.employees) ? data.employees : [],
        downloads: Array.isArray(data.downloads) ? data.downloads : [],
        activityLogs: Array.isArray(data.activityLogs) ? data.activityLogs : [],
      });
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function readIdbCustomIssuanceCode(): Promise<StoredIssuanceCodeMeta | null> {
  try {
    const db = await openRegistryIdb();
    const record = await new Promise<StoredIssuanceCodeMeta | undefined>((resolve, reject) => {
      const tx = db.transaction([STORE_META], 'readonly');
      const req = tx.objectStore(STORE_META).get(ISSUANCE_CODE_META_KEY);
      req.onsuccess = () => resolve(req.result as StoredIssuanceCodeMeta | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!record || !record.codeHash || !record.salt) return null;
    return record;
  } catch {
    return null;
  }
}

export async function getIssuanceCodeStatus(): Promise<{ customEnabled: boolean }> {
  const isPersistent = await detectBackendPersistence();
  if (isPersistent) {
    try {
      const resp = await fetch('/api/issuance-code');
      const contentType = resp.headers.get('content-type') || '';
      if (resp.ok && contentType.includes('application/json')) {
        const data = (await resp.json()) as { customEnabled?: boolean };
        return { customEnabled: Boolean(data.customEnabled) };
      }
    } catch {
      // Fall back to browser IndexedDB check
    }
  }
  const stored = await readIdbCustomIssuanceCode();
  return { customEnabled: Boolean(stored) };
}

export async function saveCustomIssuanceCode(code: string): Promise<{ customEnabled: boolean }> {
  const trimmed = code.trim();
  if (trimmed && (trimmed.length < 4 || trimmed.length > 64)) {
    throw new Error('Generation code must be between 4 and 64 characters.');
  }

  const isPersistent = await detectBackendPersistence();
  if (isPersistent && activeAdminToken && activeAdminToken !== LOCAL_ADMIN_VAULT_TOKEN) {
    const resp = await fetch('/api/issuance-code', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${activeAdminToken}`,
      },
      body: JSON.stringify({ code: trimmed }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      customEnabled?: boolean;
      error?: string;
    };
    if (!resp.ok) {
      throw new Error(data.error || 'Unable to update ID card generation code.');
    }
    return { customEnabled: Boolean(data.customEnabled) };
  }

  const db = await openRegistryIdb();
  if (!trimmed) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_META], 'readwrite');
      tx.objectStore(STORE_META).delete(ISSUANCE_CODE_META_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return { customEnabled: false };
  }

  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = bytesToHex(saltBytes);
  const codeHash = await deriveCodeHash(trimmed, salt);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META], 'readwrite');
    tx.objectStore(STORE_META).put({
      key: ISSUANCE_CODE_META_KEY,
      codeHash,
      salt,
      updatedAt: new Date().toISOString(),
    } satisfies StoredIssuanceCodeMeta);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return { customEnabled: true };
}

export async function verifyCustomIssuanceCode(candidate: string): Promise<boolean> {
  const stored = await readIdbCustomIssuanceCode();
  if (!stored) return true;
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  const candidateHash = await deriveCodeHash(trimmed, stored.salt);
  return timingSafeHexEqual(candidateHash, stored.codeHash);
}

export interface SubmitEmployeeInput {
  fullName: string;
  designation: string;
  mobileNumber: string;
  photoDataUrl: string;
  issuanceCode?: string;
  actor?: string;
}

export async function submitEmployeeApplication(
  input: SubmitEmployeeInput
): Promise<EmployeeRecord> {
  const cleanName = input.fullName.trim().replace(/\s+/g, ' ');
  const cleanDesig = input.designation.trim().replace(/\s+/g, ' ');
  const cleanMobile = input.mobileNumber.trim();
  const cleanIssuanceCode = (input.issuanceCode || '').trim();
  const actor = ((input.actor || cleanName.toUpperCase()).trim() || 'Direct ID Portal').slice(0, 120);

  if (cleanName.length < 2 || cleanName.length > 80) {
    throw new Error('Full Name must be between 2 and 80 characters.');
  }
  if (cleanDesig.length < 2 || cleanDesig.length > 80) {
    throw new Error('Designation must be between 2 and 80 characters.');
  }
  if (!/^[6-9][0-9]{9}$/.test(cleanMobile)) {
    throw new Error('Please enter a valid 10-digit Indian mobile number.');
  }
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(input.photoDataUrl)) {
    throw new Error('Please upload a valid employee photograph.');
  }

  const isPersistent = await detectBackendPersistence();
  if (isPersistent) {
    try {
      const resp = await fetch('/api/registry/employees', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fullName: cleanName,
          designation: cleanDesig,
          mobileNumber: cleanMobile,
          photoDataUrl: input.photoDataUrl,
          issuanceCode: cleanIssuanceCode,
          actor,
        }),
      });
      const contentType = resp.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = (await resp.json()) as {
          employee?: StoredEmployeeRow;
          error?: string;
        };
        if (!resp.ok) {
          throw new Error(data.error || 'Unable to save employee record.');
        }
        if (data.employee) {
          if (activeAdminToken && activeAdminToken !== LOCAL_ADMIN_VAULT_TOKEN) {
            await fetchServerRegistryIfAdmin();
            await notifyAllSubscribers();
          }
          return hydrateEmployee(data.employee);
        }
      }
    } catch (err) {
      if (isPersistent) throw err;
    }
  }

  // Enforce optional Admin custom issuance code in browser IndexedDB mode (Netlify / static)
  const isCodeValid = await verifyCustomIssuanceCode(cleanIssuanceCode);
  if (!isCodeValid) {
    throw new Error('Invalid ID card generation code. Card was not generated.');
  }

  // Browser IndexedDB atomic sequential ID assignment (Netlify / static fallback)
  const db = await openRegistryIdb();
  const createdRow = await new Promise<StoredEmployeeRow>((resolve, reject) => {
    const tx = db.transaction([STORE_EMPLOYEES, STORE_LOGS, STORE_META], 'readwrite');
    const empStore = tx.objectStore(STORE_EMPLOYEES);
    const logStore = tx.objectStore(STORE_LOGS);
    const metaStore = tx.objectStore(STORE_META);

    const existingReq = empStore.getAll();
    const seqReq = metaStore.get('nextSequence');

    tx.onabort = () => reject(tx.error || new Error('Failed to store employee record.'));
    tx.onerror = () => reject(tx.error || new Error('Failed to store employee record.'));

    seqReq.onsuccess = () => {
      existingReq.onsuccess = () => {
        const existingRows = (existingReq.result as StoredEmployeeRow[]) || [];
        const usedCodes = new Set(existingRows.map((e) => e.employeeCode));
        const maxExisting = existingRows.reduce((max, emp) => {
          const m = String(emp.employeeCode || '').match(/^OSLCS\d{4}\/(\d+)$/);
          const n = m ? Number(m[1]) : 0;
          return Number.isFinite(n) ? Math.max(max, n) : max;
        }, STARTING_SEQUENCE - 1);

        const storedSeq = Number((seqReq.result as { value?: number } | undefined)?.value || 0);
        let nextSeq = Math.max(STARTING_SEQUENCE, storedSeq, maxExisting + 1);
        const year = 2024;
        while (usedCodes.has(`OSLCS${year}/${String(nextSeq).padStart(5, '0')}`)) {
          nextSeq += 1;
        }

        const padded = String(nextSeq).padStart(5, '0');
        const employeeCode = `OSLCS${year}/${padded}`;
        const codeKey = `OSLCS${year}_${padded}`;
        const applicationNumber = `APP${year}-${padded}`;
        const nowIso = new Date().toISOString();
        const employeeId = generateId('emp');

        const newEmp: StoredEmployeeRow = {
          id: employeeId,
          applicationNumber,
          employeeCode,
          codeKey,
          fullName: cleanName.toUpperCase(),
          designation: cleanDesig.toUpperCase(),
          mobileNumber: cleanMobile,
          photoDataUrl: input.photoDataUrl,
          status: 'approved',
          submittedAt: nowIso,
          updatedAt: nowIso,
        };

        const newLog: StoredLogRow = {
          id: generateId('log'),
          action: 'REGISTERED',
          employeeId,
          employeeCode,
          employeeName: cleanName.toUpperCase(),
          actor,
          details: `Official ID card issued (${employeeCode}) for ${cleanDesig.toUpperCase()}.`.slice(
            0,
            240
          ),
          createdAt: nowIso,
        };

        metaStore.put({ key: 'nextSequence', value: nextSeq + 1 });
        empStore.put(newEmp);
        logStore.put(newLog);

        tx.oncomplete = () => resolve(newEmp);
      };
    };
  });
  db.close();

  await notifyAllSubscribers();
  return hydrateEmployee(createdRow);
}

export async function logCardDownload(params: {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  format: DownloadFormat;
  cardType: CardType;
  actor: string;
}): Promise<void> {
  const safeActor = (params.actor.trim() || 'Direct ID Portal').slice(0, 120);
  const isPersistent = await detectBackendPersistence();

  if (isPersistent) {
    try {
      await fetch('/api/registry/downloads', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          employeeId: params.employeeId,
          employeeCode: params.employeeCode,
          employeeName: params.employeeName.slice(0, 80),
          format: params.format,
          cardType: params.cardType,
          actor: safeActor,
        }),
      });
      if (activeAdminToken && activeAdminToken !== LOCAL_ADMIN_VAULT_TOKEN) {
        await fetchServerRegistryIfAdmin();
        await notifyAllSubscribers();
      }
      return;
    } catch {
      // Fall through to local cache
    }
  }

  try {
    const db = await openRegistryIdb();
    const nowIso = new Date().toISOString();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_DOWNLOADS, STORE_LOGS], 'readwrite');
      tx.objectStore(STORE_DOWNLOADS).put({
        id: generateId('dl'),
        employeeId: params.employeeId,
        employeeCode: params.employeeCode,
        employeeName: params.employeeName.slice(0, 80),
        format: params.format,
        cardType: params.cardType,
        actor: safeActor,
        downloadedAt: nowIso,
      } satisfies StoredDownloadRow);
      tx.objectStore(STORE_LOGS).put({
        id: generateId('log'),
        action: 'DOWNLOADED',
        employeeId: params.employeeId,
        employeeCode: params.employeeCode,
        employeeName: params.employeeName.slice(0, 80),
        actor: safeActor,
        details: `${params.cardType} ID card exported as ${params.format} (${params.employeeCode}).`.slice(
          0,
          240
        ),
        createdAt: nowIso,
      } satisfies StoredLogRow);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    await notifyAllSubscribers();
  } catch (err) {
    console.warn('Unable to record download history locally:', err);
  }
}

export function subscribeEmployees(
  onData: (employees: EmployeeRecord[]) => void,
  onError: (error: Error) => void
): () => void {
  employeeSubscribers.add(onData);
  void (async () => {
    try {
      await fetchServerRegistryIfAdmin();
      const { employees } = await readAllFromIdb();
      onData(employees);
    } catch (err) {
      onError(err instanceof Error ? err : new Error(String(err)));
    }
  })();

  return () => {
    employeeSubscribers.delete(onData);
  };
}

export function subscribeDownloads(
  onData: (downloads: DownloadRecord[]) => void,
  onError: (error: Error) => void
): () => void {
  downloadSubscribers.add(onData);
  void readAllFromIdb()
    .then(({ downloads }) => onData(downloads))
    .catch((err) => onError(err instanceof Error ? err : new Error(String(err))));

  return () => {
    downloadSubscribers.delete(onData);
  };
}

export function subscribeActivityLogs(
  onData: (logs: ActivityLogRecord[]) => void,
  onError: (error: Error) => void
): () => void {
  logSubscribers.add(onData);
  void readAllFromIdb()
    .then(({ logs }) => onData(logs))
    .catch((err) => onError(err instanceof Error ? err : new Error(String(err))));

  return () => {
    logSubscribers.delete(onData);
  };
}

export async function approveEmployeeApplication(
  employee: EmployeeRecord,
  adminActor: string
): Promise<void> {
  const safeActor = (adminActor.trim() || 'OSLCS Admin').slice(0, 120);
  const isPersistent = await detectBackendPersistence();

  if (isPersistent && activeAdminToken && activeAdminToken !== LOCAL_ADMIN_VAULT_TOKEN) {
    const resp = await fetch(`/api/registry/employees/${encodeURIComponent(employee.id)}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${activeAdminToken}`,
      },
      body: JSON.stringify({ status: 'approved', actor: safeActor }),
    });
    if (!resp.ok) {
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Approval failed.');
    }
    await fetchServerRegistryIfAdmin();
    await notifyAllSubscribers();
    return;
  }

  const db = await openRegistryIdb();
  const nowIso = new Date().toISOString();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_EMPLOYEES, STORE_LOGS], 'readwrite');
    const empStore = tx.objectStore(STORE_EMPLOYEES);
    const req = empStore.get(employee.id);
    req.onsuccess = () => {
      const existing = req.result as StoredEmployeeRow | undefined;
      if (!existing) {
        reject(new Error('Employee record not found.'));
        return;
      }
      empStore.put({
        ...existing,
        status: 'approved',
        reviewedBy: safeActor,
        reviewedAt: nowIso,
        rejectionReason: '',
        updatedAt: nowIso,
      });
      tx.objectStore(STORE_LOGS).put({
        id: generateId('log'),
        action: 'APPROVED',
        employeeId: employee.id,
        employeeCode: employee.employeeCode,
        employeeName: employee.fullName,
        actor: safeActor,
        details: `Approved ID card application ${employee.applicationNumber} (${employee.employeeCode}).`.slice(
          0,
          240
        ),
        createdAt: nowIso,
      } satisfies StoredLogRow);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  await notifyAllSubscribers();
}

export async function rejectEmployeeApplication(
  employee: EmployeeRecord,
  reason: string,
  adminActor: string
): Promise<void> {
  const safeActor = (adminActor.trim() || 'OSLCS Admin').slice(0, 120);
  const cleanReason = reason.trim().slice(0, 240) || 'Rejected by administrator';
  const isPersistent = await detectBackendPersistence();

  if (isPersistent && activeAdminToken && activeAdminToken !== LOCAL_ADMIN_VAULT_TOKEN) {
    const resp = await fetch(`/api/registry/employees/${encodeURIComponent(employee.id)}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${activeAdminToken}`,
      },
      body: JSON.stringify({ status: 'rejected', reason: cleanReason, actor: safeActor }),
    });
    if (!resp.ok) {
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Rejection failed.');
    }
    await fetchServerRegistryIfAdmin();
    await notifyAllSubscribers();
    return;
  }

  const db = await openRegistryIdb();
  const nowIso = new Date().toISOString();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_EMPLOYEES, STORE_LOGS], 'readwrite');
    const empStore = tx.objectStore(STORE_EMPLOYEES);
    const req = empStore.get(employee.id);
    req.onsuccess = () => {
      const existing = req.result as StoredEmployeeRow | undefined;
      if (!existing) {
        reject(new Error('Employee record not found.'));
        return;
      }
      empStore.put({
        ...existing,
        status: 'rejected',
        reviewedBy: safeActor,
        reviewedAt: nowIso,
        rejectionReason: cleanReason,
        updatedAt: nowIso,
      });
      tx.objectStore(STORE_LOGS).put({
        id: generateId('log'),
        action: 'REJECTED',
        employeeId: employee.id,
        employeeCode: employee.employeeCode,
        employeeName: employee.fullName,
        actor: safeActor,
        details: `Rejected application ${employee.applicationNumber}: ${cleanReason}`.slice(0, 240),
        createdAt: nowIso,
      } satisfies StoredLogRow);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  await notifyAllSubscribers();
}

export async function deleteEmployeeRecord(
  employee: EmployeeRecord,
  adminActor: string
): Promise<void> {
  const safeActor = (adminActor.trim() || 'OSLCS Admin').slice(0, 120);
  const isPersistent = await detectBackendPersistence();

  if (isPersistent && activeAdminToken && activeAdminToken !== LOCAL_ADMIN_VAULT_TOKEN) {
    const resp = await fetch(`/api/registry/employees/${encodeURIComponent(employee.id)}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${activeAdminToken}`,
      },
      body: JSON.stringify({ actor: safeActor }),
    });
    if (!resp.ok) {
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Delete failed.');
    }
    await fetchServerRegistryIfAdmin();
    await notifyAllSubscribers();
    return;
  }

  const db = await openRegistryIdb();
  const nowIso = new Date().toISOString();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_EMPLOYEES, STORE_LOGS], 'readwrite');
    tx.objectStore(STORE_EMPLOYEES).delete(employee.id);
    tx.objectStore(STORE_LOGS).put({
      id: generateId('log'),
      action: 'DELETED',
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      employeeName: employee.fullName,
      actor: safeActor,
      details: `Removed employee record ${employee.employeeCode} (${employee.fullName}).`.slice(
        0,
        240
      ),
      createdAt: nowIso,
    } satisfies StoredLogRow);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  await notifyAllSubscribers();
}
