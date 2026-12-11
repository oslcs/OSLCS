import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const PORT = 3000;
const DATA_DIR = path.resolve(process.cwd(), '.data');
const ADMIN_AUTH_STORE_PATH = path.join(DATA_DIR, 'admin-auth.json');
const ISSUANCE_CODE_STORE_PATH = path.join(DATA_DIR, 'oslcs-issuance-code.json');
const REGISTRY_STORE_PATH = path.join(DATA_DIR, 'oslcs-registry.json');
const IN_MEMORY_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_SECRET = process.env.SESSION_SECRET || IN_MEMORY_SESSION_SECRET;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const STARTING_SEQUENCE = 10119;

interface StoredAdminAuth {
  adminId: string;
  passwordHash: string;
  salt: string;
  createdAt: string;
  updatedAt: string;
}

interface SessionPayload {
  sub: string;
  scope: 'admin';
  iat: number;
  exp: number;
  jti: string;
}

interface StoredIssuanceCode {
  codeHash: string;
  salt: string;
  updatedAt: string;
}

interface StoredEmployee {
  id: string;
  applicationNumber: string;
  employeeCode: string;
  codeKey: string;
  fullName: string;
  designation: string;
  mobileNumber: string;
  photoDataUrl: string;
  status: 'pending' | 'approved' | 'rejected';
  submittedAt: string;
  updatedAt: string;
  reviewedBy?: string;
  reviewedAt?: string;
  rejectionReason?: string;
}

interface StoredDownload {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  format: 'PNG' | 'PDF' | 'PRINT' | 'ZIP';
  cardType: 'PREVIEW' | 'OFFICIAL';
  actor: string;
  downloadedAt: string;
}

interface StoredActivityLog {
  id: string;
  action: 'REGISTERED' | 'APPROVED' | 'REJECTED' | 'DOWNLOADED' | 'DELETED' | 'ADMIN_LOGIN';
  employeeId?: string;
  employeeCode?: string;
  employeeName?: string;
  actor: string;
  details: string;
  createdAt: string;
}

interface StoredRegistry {
  nextSequence: number;
  employees: StoredEmployee[];
  downloads: StoredDownload[];
  activityLogs: StoredActivityLog[];
}

const revokedTokens = new Set<string>();
const contactMessages: Array<{
  id: string;
  name: string;
  email: string;
  phone: string;
  message: string;
  createdAt: string;
}> = [];

function hashSecret(secret: string, salt: string): string {
  return crypto.scryptSync(secret, salt, 64).toString('hex');
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function getEnvAdminCredentials(): { adminId: string; password: string } | null {
  const adminId = (process.env.ADMIN_ID || '').trim();
  const password = (process.env.ADMIN_PASSWORD || '').trim();
  if (adminId && password) {
    return { adminId, password };
  }
  return null;
}

function readStoredAdminAuth(): StoredAdminAuth | null {
  try {
    if (!fs.existsSync(ADMIN_AUTH_STORE_PATH)) return null;
    const raw = fs.readFileSync(ADMIN_AUTH_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredAdminAuth>;
    const adminId = typeof parsed.adminId === 'string' ? parsed.adminId.trim() : '';
    if (!adminId || !parsed.passwordHash || !parsed.salt) return null;
    return {
      adminId,
      passwordHash: String(parsed.passwordHash),
      salt: String(parsed.salt),
      createdAt: String(parsed.createdAt || new Date().toISOString()),
      updatedAt: String(parsed.updatedAt || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

function writeStoredAdminAuth(record: StoredAdminAuth): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(ADMIN_AUTH_STORE_PATH, JSON.stringify(record, null, 2), { mode: 0o600 });
}

function signAdminSessionToken(adminId: string): string {
  const now = Date.now();
  const payload: SessionPayload = {
    sub: adminId,
    scope: 'admin',
    iat: now,
    exp: now + SESSION_TTL_MS,
    jti: crypto.randomUUID(),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

function verifyAdminSessionToken(token: string): SessionPayload | null {
  if (!token || revokedTokens.has(token)) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  if (!timingSafeStringEqual(signature, expectedSig)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (
      payload.scope !== 'admin' ||
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      Date.now() > payload.exp
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim();
}

function requireAdminSession(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Admin ID and password sign-in required.' });
    return;
  }
  const session = verifyAdminSessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Admin session expired or invalid. Please sign in again.' });
    return;
  }
  (req as express.Request & { adminSession?: SessionPayload; adminToken?: string }).adminSession =
    session;
  (req as express.Request & { adminSession?: SessionPayload; adminToken?: string }).adminToken =
    token;
  next();
}

function readStoredIssuanceCode(): StoredIssuanceCode | null {
  try {
    if (!fs.existsSync(ISSUANCE_CODE_STORE_PATH)) return null;
    const raw = fs.readFileSync(ISSUANCE_CODE_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredIssuanceCode>;
    if (!parsed.codeHash || !parsed.salt) return null;
    return {
      codeHash: String(parsed.codeHash),
      salt: String(parsed.salt),
      updatedAt: String(parsed.updatedAt || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

function writeStoredIssuanceCode(record: StoredIssuanceCode): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(ISSUANCE_CODE_STORE_PATH, JSON.stringify(record, null, 2), { mode: 0o600 });
}

function clearStoredIssuanceCode(): void {
  try {
    if (fs.existsSync(ISSUANCE_CODE_STORE_PATH)) {
      fs.unlinkSync(ISSUANCE_CODE_STORE_PATH);
    }
  } catch {
    // Ignore file deletion error if already removed
  }
}

function readStoredRegistry(): StoredRegistry {
  try {
    if (!fs.existsSync(REGISTRY_STORE_PATH)) {
      return {
        nextSequence: STARTING_SEQUENCE,
        employees: [],
        downloads: [],
        activityLogs: [],
      };
    }
    const raw = fs.readFileSync(REGISTRY_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredRegistry>;
    const employees = Array.isArray(parsed.employees) ? parsed.employees : [];
    const maxExistingSeq = employees.reduce((max, emp) => {
      const m = String(emp.employeeCode || '').match(/^OSLCS\d{4}\/(\d+)$/);
      const num = m ? Number(m[1]) : 0;
      return Number.isFinite(num) ? Math.max(max, num) : max;
    }, STARTING_SEQUENCE - 1);
    const nextSequence = Math.max(
      STARTING_SEQUENCE,
      Number(parsed.nextSequence || STARTING_SEQUENCE),
      maxExistingSeq + 1
    );
    return {
      nextSequence,
      employees,
      downloads: Array.isArray(parsed.downloads) ? parsed.downloads : [],
      activityLogs: Array.isArray(parsed.activityLogs) ? parsed.activityLogs : [],
    };
  } catch {
    return {
      nextSequence: STARTING_SEQUENCE,
      employees: [],
      downloads: [],
      activityLogs: [],
    };
  }
}

function writeStoredRegistry(registry: StoredRegistry): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(REGISTRY_STORE_PATH, JSON.stringify(registry, null, 2), { mode: 0o600 });
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function appendAdminLoginLog(adminId: string): void {
  const registry = readStoredRegistry();
  registry.activityLogs.unshift({
    id: generateId('log'),
    action: 'ADMIN_LOGIN',
    actor: adminId,
    details: 'Administrator signed in to the OSLCS Admin Panel.',
    createdAt: new Date().toISOString(),
  });
  if (registry.activityLogs.length > 1000) registry.activityLogs.length = 1000;
  writeStoredRegistry(registry);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, persistent: true, service: 'oslcs-id-portal' });
  });

  // Admin Panel ID + Password Authentication Endpoints
  app.get('/api/admin/status', (_req, res) => {
    const envCreds = getEnvAdminCredentials();
    if (envCreds) {
      res.json({ initialized: true, envManaged: true, persistentAuth: true });
      return;
    }
    const stored = readStoredAdminAuth();
    res.json({ initialized: Boolean(stored), envManaged: false, persistentAuth: true });
  });

  app.post('/api/admin/setup', (req, res) => {
    if (getEnvAdminCredentials()) {
      res.status(403).json({
        error: 'Admin ID and password are already configured via environment secrets.',
      });
      return;
    }
    if (readStoredAdminAuth()) {
      res.status(409).json({
        error: 'Admin account is already configured. Sign in with your Admin ID and password.',
      });
      return;
    }

    const adminId = typeof req.body?.adminId === 'string' ? req.body.adminId.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (adminId.length < 3 || adminId.length > 64) {
      res.status(400).json({ error: 'Admin ID must be between 3 and 64 characters.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashSecret(password, salt);
    const nowIso = new Date().toISOString();
    writeStoredAdminAuth({
      adminId,
      passwordHash,
      salt,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    appendAdminLoginLog(adminId);
    const token = signAdminSessionToken(adminId);
    res.status(201).json({ token, adminId });
  });

  app.post('/api/admin/login', (req, res) => {
    const adminId = typeof req.body?.adminId === 'string' ? req.body.adminId.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!adminId || !password) {
      res.status(400).json({ error: 'Admin ID and password are required.' });
      return;
    }

    const envCreds = getEnvAdminCredentials();
    if (envCreds) {
      const idMatches = timingSafeStringEqual(
        adminId.toLowerCase(),
        envCreds.adminId.toLowerCase()
      );
      const pwMatches = timingSafeStringEqual(password, envCreds.password);
      if (!idMatches || !pwMatches) {
        res.status(401).json({ error: 'Invalid Admin ID or password.' });
        return;
      }
      appendAdminLoginLog(envCreds.adminId);
      const token = signAdminSessionToken(envCreds.adminId);
      res.json({ token, adminId: envCreds.adminId });
      return;
    }

    const stored = readStoredAdminAuth();
    if (!stored) {
      res.status(409).json({
        error: 'Admin ID and password have not been set up yet. Complete first-run setup.',
      });
      return;
    }

    const idMatches = timingSafeStringEqual(
      adminId.toLowerCase(),
      stored.adminId.toLowerCase()
    );
    const candidateHash = hashSecret(password, stored.salt);
    const pwMatches = timingSafeHexEqual(candidateHash, stored.passwordHash);

    if (!idMatches || !pwMatches) {
      res.status(401).json({ error: 'Invalid Admin ID or password.' });
      return;
    }

    appendAdminLoginLog(stored.adminId);
    const token = signAdminSessionToken(stored.adminId);
    res.json({ token, adminId: stored.adminId });
  });

  app.get('/api/admin/session', requireAdminSession, (req, res) => {
    const session = (req as express.Request & { adminSession?: SessionPayload }).adminSession;
    res.json({ valid: true, adminId: session?.sub });
  });

  app.post('/api/admin/logout', requireAdminSession, (req, res) => {
    const token = (req as express.Request & { adminToken?: string }).adminToken;
    if (token) revokedTokens.add(token);
    res.json({ ok: true });
  });

  app.post('/api/admin/change-credentials', requireAdminSession, (req, res) => {
    if (getEnvAdminCredentials()) {
      res.status(400).json({
        error: 'Admin credentials are managed via ADMIN_ID and ADMIN_PASSWORD environment secrets.',
      });
      return;
    }

    const stored = readStoredAdminAuth();
    if (!stored) {
      res.status(404).json({ error: 'Admin credential record not found.' });
      return;
    }

    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const nextAdminId =
      typeof req.body?.newAdminId === 'string' && req.body.newAdminId.trim()
        ? req.body.newAdminId.trim()
        : stored.adminId;
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!currentPassword || !newPassword) {
      res.status(400).json({ error: 'Current password and new password are required.' });
      return;
    }
    if (nextAdminId.length < 3 || nextAdminId.length > 64) {
      res.status(400).json({ error: 'Admin ID must be between 3 and 64 characters.' });
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be between 6 and 128 characters.' });
      return;
    }

    const currentHash = hashSecret(currentPassword, stored.salt);
    if (!timingSafeHexEqual(currentHash, stored.passwordHash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    const nextSalt = crypto.randomBytes(16).toString('hex');
    writeStoredAdminAuth({
      ...stored,
      adminId: nextAdminId,
      passwordHash: hashSecret(newPassword, nextSalt),
      salt: nextSalt,
      updatedAt: new Date().toISOString(),
    });

    res.json({ ok: true, adminId: nextAdminId });
  });

  // Public check whether custom issuance code is enabled (never exposes the code)
  app.get('/api/issuance-code', (_req, res) => {
    const stored = readStoredIssuanceCode();
    res.json({ persistent: true, customEnabled: Boolean(stored) });
  });

  // Protected Admin Panel route to set/clear custom final-step ID generation code
  app.post('/api/issuance-code', requireAdminSession, (req, res) => {
    const rawCode = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!rawCode) {
      clearStoredIssuanceCode();
      res.json({ persistent: true, customEnabled: false });
      return;
    }
    if (rawCode.length < 4 || rawCode.length > 64) {
      res.status(400).json({ error: 'Generation code must be between 4 and 64 characters.' });
      return;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const codeHash = hashSecret(rawCode, salt);
    writeStoredIssuanceCode({
      codeHash,
      salt,
      updatedAt: new Date().toISOString(),
    });
    res.json({ persistent: true, customEnabled: true });
  });

  // Protected Admin Panel Registry Read & Management Endpoints
  app.get('/api/registry', requireAdminSession, (_req, res) => {
    const registry = readStoredRegistry();
    res.json({
      persistent: true,
      nextSequence: registry.nextSequence,
      employees: registry.employees,
      downloads: registry.downloads,
      activityLogs: registry.activityLogs,
    });
  });

  // Public Direct ID Card Generation Endpoint (enforces final-step issuance code when set)
  app.post('/api/registry/employees', (req, res) => {
    const fullName =
      typeof req.body?.fullName === 'string'
        ? req.body.fullName.trim().replace(/\s+/g, ' ')
        : '';
    const designation =
      typeof req.body?.designation === 'string'
        ? req.body.designation.trim().replace(/\s+/g, ' ')
        : '';
    const mobileNumber =
      typeof req.body?.mobileNumber === 'string' ? req.body.mobileNumber.trim() : '';
    const photoDataUrl =
      typeof req.body?.photoDataUrl === 'string' ? req.body.photoDataUrl.trim() : '';
    const issuanceCode =
      typeof req.body?.issuanceCode === 'string' ? req.body.issuanceCode.trim() : '';
    const actor =
      typeof req.body?.actor === 'string' && req.body.actor.trim()
        ? req.body.actor.trim().slice(0, 120)
        : 'Direct ID Portal';

    if (fullName.length < 2 || fullName.length > 80) {
      res.status(400).json({ error: 'Full Name must be between 2 and 80 characters.' });
      return;
    }
    if (designation.length < 2 || designation.length > 80) {
      res.status(400).json({ error: 'Designation must be between 2 and 80 characters.' });
      return;
    }
    if (!/^[6-9][0-9]{9}$/.test(mobileNumber)) {
      res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number.' });
      return;
    }
    if (
      photoDataUrl.length > 650000 ||
      !/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photoDataUrl)
    ) {
      res.status(400).json({ error: 'Please upload a valid employee photograph.' });
      return;
    }

    const storedCode = readStoredIssuanceCode();
    if (storedCode) {
      if (!issuanceCode) {
        res.status(403).json({ error: 'Please enter the ID card generation code before generating.' });
        return;
      }
      const candidateHash = hashSecret(issuanceCode, storedCode.salt);
      if (!timingSafeHexEqual(candidateHash, storedCode.codeHash)) {
        res.status(403).json({ error: 'Invalid ID card generation code. Card was not generated.' });
        return;
      }
    }

    const registry = readStoredRegistry();
    const usedCodes = new Set(registry.employees.map((e) => e.employeeCode));
    let seq = Math.max(STARTING_SEQUENCE, registry.nextSequence);
    const year = 2024;
    while (usedCodes.has(`OSLCS${year}/${String(seq).padStart(5, '0')}`)) {
      seq += 1;
    }

    const padded = String(seq).padStart(5, '0');
    const employeeCode = `OSLCS${year}/${padded}`;
    const codeKey = `OSLCS${year}_${padded}`;
    const applicationNumber = `APP${year}-${padded}`;
    const nowIso = new Date().toISOString();

    const employee: StoredEmployee = {
      id: generateId('emp'),
      applicationNumber,
      employeeCode,
      codeKey,
      fullName: fullName.toUpperCase(),
      designation: designation.toUpperCase(),
      mobileNumber,
      photoDataUrl,
      status: 'approved',
      submittedAt: nowIso,
      updatedAt: nowIso,
    };

    registry.nextSequence = seq + 1;
    registry.employees.unshift(employee);
    registry.activityLogs.unshift({
      id: generateId('log'),
      action: 'REGISTERED',
      employeeId: employee.id,
      employeeCode: employee.employeeCode,
      employeeName: employee.fullName,
      actor,
      details: `Official ID card issued (${employee.employeeCode}) for ${employee.designation}.`.slice(
        0,
        240
      ),
      createdAt: nowIso,
    });
    if (registry.activityLogs.length > 1000) registry.activityLogs.length = 1000;

    writeStoredRegistry(registry);
    res.status(201).json({ employee, nextSequence: registry.nextSequence });
  });

  app.patch('/api/registry/employees/:id/status', requireAdminSession, (req, res) => {
    const id = req.params.id;
    const status = req.body?.status;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 240) : '';
    const session = (req as express.Request & { adminSession?: SessionPayload }).adminSession;
    const actor =
      typeof req.body?.actor === 'string' && req.body.actor.trim()
        ? req.body.actor.trim().slice(0, 120)
        : session?.sub || 'OSLCS Admin';

    if (status !== 'approved' && status !== 'rejected') {
      res.status(400).json({ error: 'Invalid status value.' });
      return;
    }

    const registry = readStoredRegistry();
    const target = registry.employees.find((e) => e.id === id);
    if (!target) {
      res.status(404).json({ error: 'Employee record not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    target.status = status;
    target.reviewedBy = actor;
    target.reviewedAt = nowIso;
    target.updatedAt = nowIso;
    target.rejectionReason = status === 'rejected' ? reason || 'Rejected by administrator' : '';

    registry.activityLogs.unshift({
      id: generateId('log'),
      action: status === 'approved' ? 'APPROVED' : 'REJECTED',
      employeeId: target.id,
      employeeCode: target.employeeCode,
      employeeName: target.fullName,
      actor,
      details:
        status === 'approved'
          ? `Approved ID card application ${target.applicationNumber} (${target.employeeCode}).`.slice(
              0,
              240
            )
          : `Rejected application ${target.applicationNumber}: ${target.rejectionReason}`.slice(
              0,
              240
            ),
      createdAt: nowIso,
    });
    if (registry.activityLogs.length > 1000) registry.activityLogs.length = 1000;

    writeStoredRegistry(registry);
    res.json({ employee: target });
  });

  app.delete('/api/registry/employees/:id', requireAdminSession, (req, res) => {
    const id = req.params.id;
    const session = (req as express.Request & { adminSession?: SessionPayload }).adminSession;
    const actor =
      typeof req.body?.actor === 'string' && req.body.actor.trim()
        ? req.body.actor.trim().slice(0, 120)
        : session?.sub || 'OSLCS Admin';

    const registry = readStoredRegistry();
    const idx = registry.employees.findIndex((e) => e.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Employee record not found.' });
      return;
    }

    const [removed] = registry.employees.splice(idx, 1);
    const nowIso = new Date().toISOString();
    registry.activityLogs.unshift({
      id: generateId('log'),
      action: 'DELETED',
      employeeId: removed.id,
      employeeCode: removed.employeeCode,
      employeeName: removed.fullName,
      actor,
      details: `Removed employee record ${removed.employeeCode} (${removed.fullName}).`.slice(
        0,
        240
      ),
      createdAt: nowIso,
    });
    if (registry.activityLogs.length > 1000) registry.activityLogs.length = 1000;

    writeStoredRegistry(registry);
    res.json({ ok: true });
  });

  app.post('/api/registry/downloads', (req, res) => {
    const employeeId = typeof req.body?.employeeId === 'string' ? req.body.employeeId.slice(0, 128) : '';
    const employeeCode =
      typeof req.body?.employeeCode === 'string' ? req.body.employeeCode.slice(0, 40) : '';
    const employeeName =
      typeof req.body?.employeeName === 'string' ? req.body.employeeName.slice(0, 80) : '';
    const format = req.body?.format;
    const cardType = req.body?.cardType;
    const actor =
      typeof req.body?.actor === 'string' && req.body.actor.trim()
        ? req.body.actor.trim().slice(0, 120)
        : 'Direct ID Portal';

    if (
      !employeeId ||
      !employeeCode ||
      !employeeName ||
      !['PNG', 'PDF', 'PRINT', 'ZIP'].includes(format) ||
      !['PREVIEW', 'OFFICIAL'].includes(cardType)
    ) {
      res.status(400).json({ error: 'Invalid download telemetry payload.' });
      return;
    }

    const registry = readStoredRegistry();
    const nowIso = new Date().toISOString();
    const downloadEntry: StoredDownload = {
      id: generateId('dl'),
      employeeId,
      employeeCode,
      employeeName,
      format,
      cardType,
      actor,
      downloadedAt: nowIso,
    };

    registry.downloads.unshift(downloadEntry);
    if (registry.downloads.length > 1000) registry.downloads.length = 1000;

    registry.activityLogs.unshift({
      id: generateId('log'),
      action: 'DOWNLOADED',
      employeeId,
      employeeCode,
      employeeName,
      actor,
      details: `${cardType} ID card exported as ${format} (${employeeCode}).`.slice(0, 240),
      createdAt: nowIso,
    });
    if (registry.activityLogs.length > 1000) registry.activityLogs.length = 1000;

    writeStoredRegistry(registry);
    res.status(201).json({ download: downloadEntry });
  });

  app.post('/api/contact', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';

    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Please provide your full name.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (phone && !/^[0-9+\-\s]{7,15}$/.test(phone)) {
      res.status(400).json({ error: 'Please provide a valid phone number.' });
      return;
    }
    if (message.length < 5 || message.length > 1000) {
      res.status(400).json({ error: 'Message must be between 5 and 1000 characters.' });
      return;
    }

    const entry = {
      id: `INQ-${Date.now()}`,
      name,
      email,
      phone,
      message,
      createdAt: new Date().toISOString(),
    };
    contactMessages.unshift(entry);
    if (contactMessages.length > 100) contactMessages.pop();
    res.status(201).json({ ok: true, inquiryId: entry.id });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OSLCS server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start OSLCS server:', err);
  process.exit(1);
});
