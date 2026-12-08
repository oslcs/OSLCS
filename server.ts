import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const PORT = 3000;
const DATA_DIR = path.resolve(process.cwd(), '.data');
const ACCESS_STORE_PATH = path.join(DATA_DIR, 'admin-auth.json');
const REGISTRY_STORE_PATH = path.join(DATA_DIR, 'oslcs-registry.json');
const IN_MEMORY_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_SECRET = process.env.SESSION_SECRET || IN_MEMORY_SESSION_SECRET;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const STARTING_SEQUENCE = 10119;

interface StoredAccessAuth {
  username?: string;
  passwordHash: string;
  salt: string;
  createdAt: string;
  updatedAt: string;
}

interface SessionPayload {
  scope: 'studio';
  iat: number;
  exp: number;
  jti: string;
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

function readStoredAccess(): StoredAccessAuth | null {
  try {
    if (!fs.existsSync(ACCESS_STORE_PATH)) return null;
    const raw = fs.readFileSync(ACCESS_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as StoredAccessAuth;
    if (!parsed.passwordHash || !parsed.salt) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredAccess(record: StoredAccessAuth): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(ACCESS_STORE_PATH, JSON.stringify(record, null, 2), { mode: 0o600 });
}

function getEnvAccessCode(): string | null {
  const code = (process.env.ACCESS_CODE || process.env.ADMIN_PASSCODE || '').trim();
  return code || null;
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

function signSessionToken(): string {
  const now = Date.now();
  const payload: SessionPayload = {
    scope: 'studio',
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

function verifySessionToken(token: string): SessionPayload | null {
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
    if (payload.scope !== 'studio' || typeof payload.exp !== 'number' || Date.now() > payload.exp) {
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

function requireAccessSession(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Access code required. Please enter and apply the access code.' });
    return;
  }
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Access session expired or invalid. Please re-enter the access code.' });
    return;
  }
  (req as express.Request & { accessToken?: string }).accessToken = token;
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'oslcs-id-portal' });
  });

  // Single Access Code Authentication Endpoints (no username/login clutter)
  app.get('/api/access/status', (_req, res) => {
    const envCode = getEnvAccessCode();
    if (envCode) {
      res.json({ initialized: true, envManaged: true, persistentAuth: true });
      return;
    }
    const stored = readStoredAccess();
    res.json({ initialized: Boolean(stored), envManaged: false, persistentAuth: true });
  });

  app.post('/api/access/setup', (req, res) => {
    const envCode = getEnvAccessCode();
    if (envCode) {
      res.status(403).json({
        error: 'Access code is already configured via environment secrets.',
      });
      return;
    }
    if (readStoredAccess()) {
      res.status(409).json({
        error: 'Access code is already initialized. Enter your access code to unlock.',
      });
      return;
    }

    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (code.length < 6 || code.length > 128) {
      res.status(400).json({ error: 'Access code must be between 6 and 128 characters.' });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashSecret(code, salt);
    const nowIso = new Date().toISOString();
    writeStoredAccess({
      passwordHash,
      salt,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const token = signSessionToken();
    res.status(201).json({ token });
  });

  app.post('/api/access/verify', (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!code) {
      res.status(400).json({ error: 'Please enter the official access code.' });
      return;
    }

    const envCode = getEnvAccessCode();
    if (envCode) {
      if (!timingSafeStringEqual(code, envCode)) {
        res.status(401).json({ error: 'Invalid access code. Only the authorized code unlocks ID Card & PDF Studio.' });
        return;
      }
      const token = signSessionToken();
      res.json({ token });
      return;
    }

    const stored = readStoredAccess();
    if (!stored) {
      res.status(409).json({
        error: 'Access code is not configured yet. Complete one-time setup first.',
      });
      return;
    }

    const candidateHash = hashSecret(code, stored.salt);
    if (!timingSafeHexEqual(candidateHash, stored.passwordHash)) {
      res.status(401).json({ error: 'Invalid access code. Only the authorized code unlocks ID Card & PDF Studio.' });
      return;
    }

    const token = signSessionToken();
    res.json({ token });
  });

  app.get('/api/access/session', requireAccessSession, (_req, res) => {
    res.json({ valid: true });
  });

  app.post('/api/access/logout', requireAccessSession, (req, res) => {
    const token = (req as express.Request & { accessToken?: string }).accessToken;
    if (token) revokedTokens.add(token);
    res.json({ ok: true });
  });

  app.post('/api/access/change-code', requireAccessSession, (req, res) => {
    if (getEnvAccessCode()) {
      res.status(400).json({
        error: 'Access code is managed via ACCESS_CODE / ADMIN_PASSCODE environment secret. Update it in Settings -> Secrets or Netlify Environment Variables.',
      });
      return;
    }

    const stored = readStoredAccess();
    if (!stored) {
      res.status(404).json({ error: 'Access code record not found.' });
      return;
    }

    const currentCode = typeof req.body?.currentCode === 'string' ? req.body.currentCode.trim() : '';
    const newCode = typeof req.body?.newCode === 'string' ? req.body.newCode.trim() : '';

    if (!currentCode || !newCode) {
      res.status(400).json({ error: 'Current access code and new access code are required.' });
      return;
    }
    if (newCode.length < 6 || newCode.length > 128) {
      res.status(400).json({ error: 'New access code must be between 6 and 128 characters.' });
      return;
    }

    const currentHash = hashSecret(currentCode, stored.salt);
    if (!timingSafeHexEqual(currentHash, stored.passwordHash)) {
      res.status(401).json({ error: 'Current access code is incorrect.' });
      return;
    }

    const nextSalt = crypto.randomBytes(16).toString('hex');
    const nextHash = hashSecret(newCode, nextSalt);
    writeStoredAccess({
      ...stored,
      passwordHash: nextHash,
      salt: nextSalt,
      updatedAt: new Date().toISOString(),
    });

    res.json({ ok: true });
  });

  // Protected Employee Registry & Audit Log API
  app.get('/api/registry', requireAccessSession, (_req, res) => {
    const registry = readStoredRegistry();
    res.json({
      persistent: true,
      nextSequence: registry.nextSequence,
      employees: registry.employees,
      downloads: registry.downloads,
      activityLogs: registry.activityLogs,
    });
  });

  app.post('/api/registry/employees', requireAccessSession, (req, res) => {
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
    const actor =
      typeof req.body?.actor === 'string' && req.body.actor.trim()
        ? req.body.actor.trim().slice(0, 120)
        : 'Swarup Kumar Rout (Add. Secretary)';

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

  app.patch('/api/registry/employees/:id/status', requireAccessSession, (req, res) => {
    const id = req.params.id;
    const status = req.body?.status;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 240) : '';
    const actor =
      typeof req.body?.actor === 'string' && req.body.actor.trim()
        ? req.body.actor.trim().slice(0, 120)
        : 'Swarup Kumar Rout (Add. Secretary)';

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

  app.delete('/api/registry/employees/:id', requireAccessSession, (req, res) => {
    const id = req.params.id;
    const actor =
      typeof req.body?.actor === 'string' && req.body.actor.trim()
        ? req.body.actor.trim().slice(0, 120)
        : 'Swarup Kumar Rout (Add. Secretary)';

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

  app.post('/api/registry/downloads', requireAccessSession, (req, res) => {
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
        : 'Swarup Kumar Rout (Add. Secretary)';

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
