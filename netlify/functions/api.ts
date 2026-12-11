import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const IN_MEMORY_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const STARTING_SEQUENCE = 10119;

function getSessionSecret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const adminId = (process.env.ADMIN_ID || '').trim();
  const password = (process.env.ADMIN_PASSWORD || '').trim();
  if (adminId && password) {
    const scope = process.env.SITE_ID || process.env.URL || 'oslcs-netlify';
    return crypto
      .createHmac('sha256', `${adminId}:${password}`)
      .update(`oslcs-netlify-admin:${scope}`)
      .digest('hex');
  }
  return IN_MEMORY_SESSION_SECRET;
}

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

function getAdminAuthStorePath(): string {
  return path.join(getDataDir(), 'admin-auth.json');
}

function getIssuanceCodeStorePath(): string {
  return path.join(getDataDir(), 'oslcs-issuance-code.json');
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
    const storePath = getAdminAuthStorePath();
    if (!fs.existsSync(storePath)) return null;
    const raw = fs.readFileSync(storePath, 'utf8');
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
  const storePath = getAdminAuthStorePath();
  const dir = path.dirname(storePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(storePath, JSON.stringify(record, null, 2), { mode: 0o600 });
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
    .createHmac('sha256', getSessionSecret())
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
    .createHmac('sha256', getSessionSecret())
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

function extractBearerToken(req: Request): string | null {
  const header = req.headers.get('authorization');
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim();
}

function requireAdminSession(req: Request): SessionPayload | Response {
  const token = extractBearerToken(req);
  if (!token) {
    return jsonResponse({ error: 'Admin ID and password sign-in required.' }, 401);
  }
  const session = verifyAdminSessionToken(token);
  if (!session) {
    return jsonResponse({ error: 'Admin session expired or invalid.' }, 401);
  }
  return session;
}

function readStoredIssuanceCode(): StoredIssuanceCode | null {
  try {
    const storePath = getIssuanceCodeStorePath();
    if (!fs.existsSync(storePath)) return null;
    const raw = fs.readFileSync(storePath, 'utf8');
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
  const storePath = getIssuanceCodeStorePath();
  const dir = path.dirname(storePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(storePath, JSON.stringify(record, null, 2), { mode: 0o600 });
}

function clearStoredIssuanceCode(): void {
  try {
    const storePath = getIssuanceCodeStorePath();
    if (fs.existsSync(storePath)) {
      fs.unlinkSync(storePath);
    }
  } catch {
    // Ignore cleanup errors
  }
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
    const maxExistingSeq = employees.reduce((max, emp) => {
      const m = String(emp.employeeCode || '').match(/^OSLCS\d{4}\/(\d+)$/);
      const num = m ? Number(m[1]) : 0;
      return Number.isFinite(num) ? Math.max(max, num) : max;
    }, STARTING_SEQUENCE - 1);
    return {
      nextSequence: Math.max(
        STARTING_SEQUENCE,
        Number(parsed.nextSequence || STARTING_SEQUENCE),
        maxExistingSeq + 1
      ),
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
    return jsonResponse({
      ok: true,
      persistent: !isServerlessRuntime(),
      service: 'oslcs-id-portal',
    });
  }

  if (method === 'GET' && routePath === '/admin/status') {
    const envCreds = getEnvAdminCredentials();
    if (envCreds) {
      return jsonResponse({ initialized: true, envManaged: true, persistentAuth: true });
    }
    const stored = readStoredAdminAuth();
    return jsonResponse({
      initialized: Boolean(stored),
      envManaged: false,
      persistentAuth: !isServerlessRuntime(),
    });
  }

  if (method === 'POST' && routePath === '/admin/setup') {
    if (getEnvAdminCredentials()) {
      return jsonResponse(
        { error: 'Admin ID and password are already configured via environment secrets.' },
        403
      );
    }
    if (readStoredAdminAuth()) {
      return jsonResponse({ error: 'Admin account is already configured.' }, 409);
    }
    const body = await parseJsonBody(req);
    const adminId = typeof body.adminId === 'string' ? body.adminId.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (adminId.length < 3 || adminId.length > 64) {
      return jsonResponse({ error: 'Admin ID must be between 3 and 64 characters.' }, 400);
    }
    if (password.length < 6 || password.length > 128) {
      return jsonResponse({ error: 'Password must be between 6 and 128 characters.' }, 400);
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const nowIso = new Date().toISOString();
    writeStoredAdminAuth({
      adminId,
      passwordHash: hashSecret(password, salt),
      salt,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    return jsonResponse({ token: signAdminSessionToken(adminId), adminId }, 201);
  }

  if (method === 'POST' && routePath === '/admin/login') {
    const body = await parseJsonBody(req);
    const adminId = typeof body.adminId === 'string' ? body.adminId.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!adminId || !password) {
      return jsonResponse({ error: 'Admin ID and password are required.' }, 400);
    }

    const envCreds = getEnvAdminCredentials();
    if (envCreds) {
      const idMatches = timingSafeStringEqual(
        adminId.toLowerCase(),
        envCreds.adminId.toLowerCase()
      );
      const pwMatches = timingSafeStringEqual(password, envCreds.password);
      if (!idMatches || !pwMatches) {
        return jsonResponse({ error: 'Invalid Admin ID or password.' }, 401);
      }
      return jsonResponse({ token: signAdminSessionToken(envCreds.adminId), adminId: envCreds.adminId });
    }

    const stored = readStoredAdminAuth();
    if (!stored) {
      return jsonResponse(
        {
          error:
            'Admin ID and password are not yet configured. Complete setup or set ADMIN_ID and ADMIN_PASSWORD in Netlify Environment Variables.',
        },
        409
      );
    }

    const idMatches = timingSafeStringEqual(
      adminId.toLowerCase(),
      stored.adminId.toLowerCase()
    );
    const candidateHash = hashSecret(password, stored.salt);
    const pwMatches = timingSafeHexEqual(candidateHash, stored.passwordHash);
    if (!idMatches || !pwMatches) {
      return jsonResponse({ error: 'Invalid Admin ID or password.' }, 401);
    }

    return jsonResponse({ token: signAdminSessionToken(stored.adminId), adminId: stored.adminId });
  }

  if (method === 'GET' && routePath === '/admin/session') {
    const authResult = requireAdminSession(req);
    if (authResult instanceof Response) return authResult;
    return jsonResponse({ valid: true, adminId: authResult.sub });
  }

  if (method === 'POST' && routePath === '/admin/logout') {
    const token = extractBearerToken(req);
    if (!token || !verifyAdminSessionToken(token)) {
      return jsonResponse({ error: 'Admin sign-in required.' }, 401);
    }
    revokedTokens.add(token);
    return jsonResponse({ ok: true });
  }

  if (method === 'POST' && routePath === '/admin/change-credentials') {
    const authResult = requireAdminSession(req);
    if (authResult instanceof Response) return authResult;
    if (getEnvAdminCredentials()) {
      return jsonResponse(
        { error: 'Admin credentials are managed via ADMIN_ID and ADMIN_PASSWORD environment secrets.' },
        400
      );
    }
    const stored = readStoredAdminAuth();
    if (!stored) {
      return jsonResponse({ error: 'Admin credential record not found.' }, 404);
    }
    const body = await parseJsonBody(req);
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const nextAdminId =
      typeof body.newAdminId === 'string' && body.newAdminId.trim()
        ? body.newAdminId.trim()
        : stored.adminId;
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (!currentPassword || !newPassword) {
      return jsonResponse({ error: 'Current password and new password are required.' }, 400);
    }
    if (nextAdminId.length < 3 || nextAdminId.length > 64) {
      return jsonResponse({ error: 'Admin ID must be between 3 and 64 characters.' }, 400);
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      return jsonResponse({ error: 'New password must be between 6 and 128 characters.' }, 400);
    }
    const currentHash = hashSecret(currentPassword, stored.salt);
    if (!timingSafeHexEqual(currentHash, stored.passwordHash)) {
      return jsonResponse({ error: 'Current password is incorrect.' }, 401);
    }
    const nextSalt = crypto.randomBytes(16).toString('hex');
    writeStoredAdminAuth({
      ...stored,
      adminId: nextAdminId,
      passwordHash: hashSecret(newPassword, nextSalt),
      salt: nextSalt,
      updatedAt: new Date().toISOString(),
    });
    return jsonResponse({ ok: true, adminId: nextAdminId });
  }

  if (method === 'GET' && routePath === '/issuance-code') {
    const stored = readStoredIssuanceCode();
    return jsonResponse({
      persistent: !isServerlessRuntime(),
      customEnabled: Boolean(stored),
    });
  }

  if (method === 'POST' && routePath === '/issuance-code') {
    const authResult = requireAdminSession(req);
    if (authResult instanceof Response) return authResult;
    const body = await parseJsonBody(req);
    const rawCode = typeof body.code === 'string' ? body.code.trim() : '';
    if (!rawCode) {
      clearStoredIssuanceCode();
      return jsonResponse({ persistent: !isServerlessRuntime(), customEnabled: false });
    }
    if (rawCode.length < 4 || rawCode.length > 64) {
      return jsonResponse(
        { error: 'Generation code must be between 4 and 64 characters.' },
        400
      );
    }
    const salt = crypto.randomBytes(16).toString('hex');
    writeStoredIssuanceCode({
      codeHash: hashSecret(rawCode, salt),
      salt,
      updatedAt: new Date().toISOString(),
    });
    return jsonResponse({ persistent: !isServerlessRuntime(), customEnabled: true });
  }

  if (method === 'GET' && routePath === '/registry') {
    const authResult = requireAdminSession(req);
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
    const body = await parseJsonBody(req);

    const fullName =
      typeof body.fullName === 'string' ? body.fullName.trim().replace(/\s+/g, ' ') : '';
    const designation =
      typeof body.designation === 'string' ? body.designation.trim().replace(/\s+/g, ' ') : '';
    const mobileNumber = typeof body.mobileNumber === 'string' ? body.mobileNumber.trim() : '';
    const photoDataUrl = typeof body.photoDataUrl === 'string' ? body.photoDataUrl.trim() : '';
    const issuanceCode = typeof body.issuanceCode === 'string' ? body.issuanceCode.trim() : '';
    const actor =
      typeof body.actor === 'string' && body.actor.trim()
        ? body.actor.trim().slice(0, 120)
        : 'Direct ID Portal';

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

    const storedCode = readStoredIssuanceCode();
    if (storedCode) {
      if (!issuanceCode) {
        return jsonResponse(
          { error: 'Please enter the ID card generation code before generating.' },
          403
        );
      }
      const candidateHash = hashSecret(issuanceCode, storedCode.salt);
      if (!timingSafeHexEqual(candidateHash, storedCode.codeHash)) {
        return jsonResponse(
          { error: 'Invalid ID card generation code. Card was not generated.' },
          403
        );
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
    writeStoredRegistry(registry);

    return jsonResponse({ employee, nextSequence: registry.nextSequence }, 201);
  }

  const statusMatch = routePath.match(/^\/registry\/employees\/([^/]+)\/status$/);
  if (method === 'PATCH' && statusMatch) {
    const authResult = requireAdminSession(req);
    if (authResult instanceof Response) return authResult;
    const id = decodeURIComponent(statusMatch[1]);
    const body = await parseJsonBody(req);
    const status = body.status;
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 240) : '';
    const actor =
      typeof body.actor === 'string' && body.actor.trim()
        ? body.actor.trim().slice(0, 120)
        : authResult.sub || 'OSLCS Admin';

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
    const authResult = requireAdminSession(req);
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
    const body = await parseJsonBody(req);
    const employeeId = typeof body.employeeId === 'string' ? body.employeeId.slice(0, 128) : '';
    const employeeCode = typeof body.employeeCode === 'string' ? body.employeeCode.slice(0, 40) : '';
    const employeeName = typeof body.employeeName === 'string' ? body.employeeName.slice(0, 80) : '';
    const format = body.format;
    const cardType = body.cardType;
    const actor =
      typeof body.actor === 'string' && body.actor.trim()
        ? body.actor.trim().slice(0, 120)
        : 'Direct ID Portal';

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
