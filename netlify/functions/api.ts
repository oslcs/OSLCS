import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const IN_MEMORY_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const STARTING_SEQUENCE = 10119;

function getSessionSecret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const code = (process.env.ACCESS_CODE || process.env.ADMIN_PASSCODE || '').trim();
  if (code) {
    const scope = process.env.SITE_ID || process.env.URL || 'oslcs-netlify';
    return crypto
      .createHmac('sha256', code)
      .update(`oslcs-netlify-session:${scope}`)
      .digest('hex');
  }
  return IN_MEMORY_SESSION_SECRET;
}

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

function isServerlessRuntime(): boolean {
  return Boolean(
    process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.LAMBDA_TASK_ROOT
  );
}

function getDataDir(): string {
  return isServerlessRuntime()
    ? path.join(os.tmpdir(), 'oslcs-data')
    : path.resolve(process.cwd(), '.data');
}

function getAccessStorePath(): string {
  return path.join(getDataDir(), 'admin-auth.json');
}

function getRegistryStorePath(): string {
  return path.join(getDataDir(), 'oslcs-registry.json');
}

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
    const storePath = getAccessStorePath();
    if (!fs.existsSync(storePath)) return null;
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = JSON.parse(raw) as StoredAccessAuth;
    if (!parsed.passwordHash || !parsed.salt) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredAccess(record: StoredAccessAuth): void {
  const storePath = getAccessStorePath();
  const dir = path.dirname(storePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(storePath, JSON.stringify(record, null, 2), { mode: 0o600 });
}

function readStoredRegistry(): StoredRegistry {
  try {
    const storePath = getRegistryStorePath();
    if (!fs.existsSync(storePath)) {
      return {
        nextSequence: STARTING_SEQUENCE,
        employees: [],
        downloads: [],
        activityLogs: [],
      };
    }
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredRegistry>;
    const employees = Array.isArray(parsed.employees) ? parsed.employees : [];
    return {
      nextSequence: Math.max(STARTING_SEQUENCE, Number(parsed.nextSequence || STARTING_SEQUENCE)),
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
  const storePath = getRegistryStorePath();
  const dir = path.dirname(storePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(storePath, JSON.stringify(registry, null, 2), { mode: 0o600 });
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function getEnvAccessCode(): string | null {
  const code = (process.env.ACCESS_CODE || process.env.ADMIN_PASSCODE || '').trim();
  return code || null;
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
    .createHmac('sha256', getSessionSecret())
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
    .createHmac('sha256', getSessionSecret())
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

function extractBearerToken(req: Request): string | null {
  const header = req.headers.get('authorization');
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim();
}

function requireSession(req: Request): SessionPayload | Response {
  const token = extractBearerToken(req);
  if (!token) {
    return jsonResponse({ error: 'Access code required.' }, 401);
  }
  const session = verifySessionToken(token);
  if (!session) {
    return jsonResponse({ error: 'Access session expired or invalid.' }, 401);
  }
  return session;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

async function parseJsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const text = await req.text();
    if (!text) return {};
    const parsed = JSON.parse(text) as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const routePath =
    url.pathname.replace(/^\/\.netlify\/functions\/api/, '').replace(/^\/api/, '') || '/';
  const method = req.method.toUpperCase();

  if (method === 'GET' && routePath === '/health') {
    return jsonResponse({ ok: true, service: 'oslcs-id-portal' });
  }

  if (method === 'GET' && routePath === '/access/status') {
    const envCode = getEnvAccessCode();
    if (envCode) {
      return jsonResponse({ initialized: true, envManaged: true, persistentAuth: true });
    }
    const stored = readStoredAccess();
    return jsonResponse({
      initialized: Boolean(stored),
      envManaged: false,
      persistentAuth: !isServerlessRuntime(),
    });
  }

  if (method === 'POST' && routePath === '/access/setup') {
    if (getEnvAccessCode()) {
      return jsonResponse({ error: 'Access code is already managed via environment secrets.' }, 403);
    }
    if (readStoredAccess()) {
      return jsonResponse({ error: 'Access code has already been configured.' }, 409);
    }
    const body = await parseJsonBody(req);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (code.length < 6 || code.length > 128) {
      return jsonResponse({ error: 'Access code must be between 6 and 128 characters.' }, 400);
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
    return jsonResponse({ token: signSessionToken() }, 201);
  }

  if (method === 'POST' && routePath === '/access/verify') {
    const body = await parseJsonBody(req);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!code) {
      return jsonResponse({ error: 'Please enter the official access code.' }, 400);
    }

    const envCode = getEnvAccessCode();
    if (envCode) {
      if (!timingSafeStringEqual(code, envCode)) {
        return jsonResponse({ error: 'Invalid access code.' }, 401);
      }
      return jsonResponse({ token: signSessionToken() });
    }

    const stored = readStoredAccess();
    if (!stored) {
      return jsonResponse(
        {
          error:
            'Access code is not yet configured. Complete one-time setup or set ACCESS_CODE in Netlify Environment Variables.',
        },
        409
      );
    }

    const candidateHash = hashSecret(code, stored.salt);
    if (!timingSafeHexEqual(candidateHash, stored.passwordHash)) {
      return jsonResponse({ error: 'Invalid access code.' }, 401);
    }

    return jsonResponse({ token: signSessionToken() });
  }

  if (method === 'GET' && routePath === '/access/session') {
    const authResult = requireSession(req);
    if (authResult instanceof Response) return authResult;
    return jsonResponse({ valid: true });
  }

  if (method === 'POST' && routePath === '/access/logout') {
    const token = extractBearerToken(req);
    if (!token || !verifySessionToken(token)) {
      return jsonResponse({ error: 'Authentication required.' }, 401);
    }
    revokedTokens.add(token);
    return jsonResponse({ ok: true });
  }

  if (method === 'POST' && routePath === '/access/change-code') {
    const authResult = requireSession(req);
    if (authResult instanceof Response) return authResult;
    if (getEnvAccessCode()) {
      return jsonResponse(
        { error: 'Access code is managed via ACCESS_CODE environment secret.' },
        400
      );
    }
    const stored = readStoredAccess();
    if (!stored) {
      return jsonResponse({ error: 'Access code record not found.' }, 404);
    }
    const body = await parseJsonBody(req);
    const currentCode = typeof body.currentCode === 'string' ? body.currentCode.trim() : '';
    const newCode = typeof body.newCode === 'string' ? body.newCode.trim() : '';
    if (!currentCode || !newCode) {
      return jsonResponse({ error: 'Current and new access codes are required.' }, 400);
    }
    if (newCode.length < 6 || newCode.length > 128) {
      return jsonResponse({ error: 'New access code must be between 6 and 128 characters.' }, 400);
    }
    const currentHash = hashSecret(currentCode, stored.salt);
    if (!timingSafeHexEqual(currentHash, stored.passwordHash)) {
      return jsonResponse({ error: 'Current access code is incorrect.' }, 401);
    }
    const nextSalt = crypto.randomBytes(16).toString('hex');
    writeStoredAccess({
      ...stored,
      passwordHash: hashSecret(newCode, nextSalt),
      salt: nextSalt,
      updatedAt: new Date().toISOString(),
    });
    return jsonResponse({ ok: true });
  }

  if (method === 'GET' && routePath === '/registry') {
    const authResult = requireSession(req);
    if (authResult instanceof Response) return authResult;
    const registry = readStoredRegistry();
    return jsonResponse({
      persistent: !isServerlessRuntime(),
      nextSequence: registry.nextSequence,
      employees: registry.employees,
      downloads: registry.downloads,
      activityLogs: registry.activityLogs,
    });
  }

  if (method === 'POST' && routePath === '/registry/employees') {
    const authResult = requireSession(req);
    if (authResult instanceof Response) return authResult;
    const body = await parseJsonBody(req);

    const fullName =
      typeof body.fullName === 'string' ? body.fullName.trim().replace(/\s+/g, ' ') : '';
    const designation =
      typeof body.designation === 'string' ? body.designation.trim().replace(/\s+/g, ' ') : '';
    const mobileNumber = typeof body.mobileNumber === 'string' ? body.mobileNumber.trim() : '';
    const photoDataUrl = typeof body.photoDataUrl === 'string' ? body.photoDataUrl.trim() : '';
    const actor =
      typeof body.actor === 'string' && body.actor.trim()
        ? body.actor.trim().slice(0, 120)
        : 'Swarup Kumar Rout (Add. Secretary)';

    if (fullName.length < 2 || fullName.length > 80) {
      return jsonResponse({ error: 'Full Name must be between 2 and 80 characters.' }, 400);
    }
    if (designation.length < 2 || designation.length > 80) {
      return jsonResponse({ error: 'Designation must be between 2 and 80 characters.' }, 400);
    }
    if (!/^[6-9][0-9]{9}$/.test(mobileNumber)) {
      return jsonResponse({ error: 'Please enter a valid 10-digit Indian mobile number.' }, 400);
    }
    if (
      photoDataUrl.length > 650000 ||
      !/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photoDataUrl)
    ) {
      return jsonResponse({ error: 'Please upload a valid employee photograph.' }, 400);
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
    writeStoredRegistry(registry);

    return jsonResponse({ employee, nextSequence: registry.nextSequence }, 201);
  }

  const statusMatch = routePath.match(/^\/registry\/employees\/([^/]+)\/status$/);
  if (method === 'PATCH' && statusMatch) {
    const authResult = requireSession(req);
    if (authResult instanceof Response) return authResult;
    const id = decodeURIComponent(statusMatch[1]);
    const body = await parseJsonBody(req);
    const status = body.status;
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 240) : '';
    const actor =
      typeof body.actor === 'string' && body.actor.trim()
        ? body.actor.trim().slice(0, 120)
        : 'Swarup Kumar Rout (Add. Secretary)';

    if (status !== 'approved' && status !== 'rejected') {
      return jsonResponse({ error: 'Invalid status value.' }, 400);
    }

    const registry = readStoredRegistry();
    const target = registry.employees.find((e) => e.id === id);
    if (!target) {
      return jsonResponse({ error: 'Employee record not found.' }, 404);
    }

    const nowIso = new Date().toISOString();
    target.status = status;
    target.reviewedBy = actor;
    target.reviewedAt = nowIso;
    target.updatedAt = nowIso;
    target.rejectionReason = status === 'rejected' ? reason || 'Rejected by administrator' : '';
    writeStoredRegistry(registry);
    return jsonResponse({ employee: target });
  }

  const deleteMatch = routePath.match(/^\/registry\/employees\/([^/]+)$/);
  if (method === 'DELETE' && deleteMatch) {
    const authResult = requireSession(req);
    if (authResult instanceof Response) return authResult;
    const id = decodeURIComponent(deleteMatch[1]);
    const registry = readStoredRegistry();
    const idx = registry.employees.findIndex((e) => e.id === id);
    if (idx === -1) {
      return jsonResponse({ error: 'Employee record not found.' }, 404);
    }
    registry.employees.splice(idx, 1);
    writeStoredRegistry(registry);
    return jsonResponse({ ok: true });
  }

  if (method === 'POST' && routePath === '/registry/downloads') {
    const authResult = requireSession(req);
    if (authResult instanceof Response) return authResult;
    const body = await parseJsonBody(req);
    const employeeId = typeof body.employeeId === 'string' ? body.employeeId.slice(0, 128) : '';
    const employeeCode = typeof body.employeeCode === 'string' ? body.employeeCode.slice(0, 40) : '';
    const employeeName = typeof body.employeeName === 'string' ? body.employeeName.slice(0, 80) : '';
    const format = body.format;
    const cardType = body.cardType;
    const actor =
      typeof body.actor === 'string' && body.actor.trim()
        ? body.actor.trim().slice(0, 120)
        : 'Swarup Kumar Rout (Add. Secretary)';

    if (
      !employeeId ||
      !employeeCode ||
      !employeeName ||
      !['PNG', 'PDF', 'PRINT', 'ZIP'].includes(String(format)) ||
      !['PREVIEW', 'OFFICIAL'].includes(String(cardType))
    ) {
      return jsonResponse({ error: 'Invalid download telemetry payload.' }, 400);
    }

    const registry = readStoredRegistry();
    const downloadEntry: StoredDownload = {
      id: generateId('dl'),
      employeeId,
      employeeCode,
      employeeName,
      format: format as StoredDownload['format'],
      cardType: cardType as StoredDownload['cardType'],
      actor,
      downloadedAt: new Date().toISOString(),
    };
    registry.downloads.unshift(downloadEntry);
    writeStoredRegistry(registry);
    return jsonResponse({ download: downloadEntry }, 201);
  }

  if (method === 'POST' && routePath === '/contact') {
    const body = await parseJsonBody(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';

    if (name.length < 2 || name.length > 80) {
      return jsonResponse({ error: 'Please provide your full name.' }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ error: 'Please provide a valid email address.' }, 400);
    }
    if (phone && !/^[0-9+\-\s]{7,15}$/.test(phone)) {
      return jsonResponse({ error: 'Please provide a valid phone number.' }, 400);
    }
    if (message.length < 5 || message.length > 1000) {
      return jsonResponse({ error: 'Message must be between 5 and 1000 characters.' }, 400);
    }

    return jsonResponse({ ok: true, inquiryId: `INQ-${Date.now()}` }, 201);
  }

  return jsonResponse({ error: 'API route not found.' }, 404);
}
