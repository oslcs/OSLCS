import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

dotenv.config();

const PORT = 3000;
const ADMIN_AUTHORIZED_EMAIL = 'noreply.dhanexatechologies@gmail.com';
const DATA_DIR = path.resolve(process.cwd(), '.data');
const ADMIN_STORE_PATH = path.join(DATA_DIR, 'admin-auth.json');
const IN_MEMORY_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_SECRET = process.env.SESSION_SECRET || IN_MEMORY_SESSION_SECRET;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

interface StoredAdminAuth {
  username: string;
  passwordHash: string;
  salt: string;
  createdAt: string;
  updatedAt: string;
}

interface SessionPayload {
  username: string;
  iat: number;
  exp: number;
  jti: string;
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

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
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

function readStoredAdmin(): StoredAdminAuth | null {
  try {
    if (!fs.existsSync(ADMIN_STORE_PATH)) return null;
    const raw = fs.readFileSync(ADMIN_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as StoredAdminAuth;
    if (!parsed.username || !parsed.passwordHash || !parsed.salt) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredAdmin(record: StoredAdminAuth): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(ADMIN_STORE_PATH, JSON.stringify(record, null, 2), { mode: 0o600 });
}

function getEnvAdminConfig(): { username: string; passcode: string } | null {
  const passcode = (process.env.ADMIN_PASSCODE || '').trim();
  if (!passcode) return null;
  const username = (process.env.ADMIN_USERNAME || 'admin').trim() || 'admin';
  return { username, passcode };
}

function signSessionToken(username: string): string {
  const now = Date.now();
  const payload: SessionPayload = {
    username,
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
    if (!payload.username || typeof payload.exp !== 'number' || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (cachedGoogleCerts && Date.now() < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Unable to fetch Google public certificates.');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  cachedGoogleCerts = { certs, expiresAt: Date.now() + ttlMs };
  return certs;
}

async function verifyFirebaseIdToken(
  idToken: string
): Promise<{ uid: string; email: string; email_verified: boolean }> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Invalid token format');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token header');
  }
  const certs = await getGooglePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error('Matching certificate not found');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  const isValidSig = verifier.verify(cert, Buffer.from(sigB64, 'base64url'));
  if (!isValidSig) {
    throw new Error('Invalid token signature');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== firebaseConfig.projectId ||
    payload.iss !== `https://securetoken.google.com/${firebaseConfig.projectId}` ||
    !payload.sub ||
    !payload.exp ||
    payload.exp <= nowSec ||
    !payload.email ||
    payload.email_verified !== true
  ) {
    throw new Error('Token claims verification failed');
  }

  return {
    uid: payload.sub,
    email: payload.email,
    email_verified: true,
  };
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
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Session expired or invalid.' });
    return;
  }
  (req as express.Request & { adminSession?: SessionPayload; adminToken?: string }).adminSession =
    session;
  (req as express.Request & { adminToken?: string }).adminToken = token;
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'oslcs-id-portal' });
  });

  app.get('/api/admin/status', (_req, res) => {
    const envConfig = getEnvAdminConfig();
    if (envConfig) {
      res.json({
        initialized: true,
        envManaged: true,
        usernameHint: envConfig.username,
      });
      return;
    }
    const stored = readStoredAdmin();
    res.json({
      initialized: Boolean(stored),
      envManaged: false,
      usernameHint: stored ? stored.username : null,
    });
  });

  app.post('/api/admin/claim', (req, res) => {
    const envConfig = getEnvAdminConfig();
    if (envConfig) {
      res.status(403).json({
        error: 'Administrator credentials are already managed via environment secrets.',
      });
      return;
    }
    const existing = readStoredAdmin();
    if (existing) {
      res.status(409).json({
        error: 'Administrator account has already been initialized. Please sign in.',
      });
      return;
    }

    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(username)) {
      res.status(400).json({
        error: 'Username must be 3–40 characters using letters, numbers, dots, underscores, or hyphens.',
      });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({
        error: 'Password must be between 8 and 128 characters.',
      });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPassword(password, salt);
    const nowIso = new Date().toISOString();
    writeStoredAdmin({
      username,
      passwordHash,
      salt,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const token = signSessionToken(username);
    res.status(201).json({ token, username });
  });

  app.post('/api/admin/login', (req, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';

    if (!username || !password) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const envConfig = getEnvAdminConfig();
    if (envConfig) {
      const validUser = timingSafeStringEqual(
        username.toLowerCase(),
        envConfig.username.toLowerCase()
      );
      const validPass = timingSafeStringEqual(password, envConfig.passcode);
      if (!validUser || !validPass) {
        res.status(401).json({ error: 'Invalid administrator username or password.' });
        return;
      }
      const token = signSessionToken(envConfig.username);
      res.json({ token, username: envConfig.username });
      return;
    }

    const stored = readStoredAdmin();
    if (!stored) {
      res.status(409).json({
        error: 'Administrator account is not yet configured. Complete first-run setup.',
      });
      return;
    }

    const validUser = timingSafeStringEqual(
      username.toLowerCase(),
      stored.username.toLowerCase()
    );
    const candidateHash = hashPassword(password, stored.salt);
    const validPass = timingSafeHexEqual(candidateHash, stored.passwordHash);

    if (!validUser || !validPass) {
      res.status(401).json({ error: 'Invalid administrator username or password.' });
      return;
    }

    const token = signSessionToken(stored.username);
    res.json({ token, username: stored.username });
  });

  app.post('/api/admin/login-with-google', async (req, res) => {
    const idToken = extractBearerToken(req);
    if (!idToken) {
      res.status(401).json({ error: 'Verified Google authorization token is required.' });
      return;
    }

    try {
      const verified = await verifyFirebaseIdToken(idToken);
      if (verified.email !== ADMIN_AUTHORIZED_EMAIL) {
        res.status(403).json({
          error: 'This Google account is not authorized for OSLCS administration.',
        });
        return;
      }

      const envConfig = getEnvAdminConfig();
      const stored = readStoredAdmin();
      const adminUsername = envConfig?.username || stored?.username || 'Swarup Kumar Rout';
      const token = signSessionToken(adminUsername);
      res.json({ token, username: adminUsername });
    } catch {
      res.status(401).json({ error: 'Unable to verify Google identity token.' });
    }
  });

  app.get('/api/admin/session', requireAdminSession, (req, res) => {
    const session = (req as express.Request & { adminSession?: SessionPayload }).adminSession;
    res.json({ valid: true, username: session?.username });
  });

  app.post('/api/admin/logout', requireAdminSession, (req, res) => {
    const token = (req as express.Request & { adminToken?: string }).adminToken;
    if (token) {
      revokedTokens.add(token);
    }
    res.json({ ok: true });
  });

  app.post('/api/admin/change-password', requireAdminSession, (req, res) => {
    const envConfig = getEnvAdminConfig();
    if (envConfig) {
      res.status(400).json({
        error: 'Password is managed via ADMIN_PASSCODE environment secret. Update it in Settings -> Secrets.',
      });
      return;
    }

    const stored = readStoredAdmin();
    if (!stored) {
      res.status(404).json({ error: 'Administrator record not found.' });
      return;
    }

    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!currentPassword || !newPassword) {
      res.status(400).json({ error: 'Current password and new password are required.' });
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
      return;
    }

    const currentHash = hashPassword(currentPassword, stored.salt);
    if (!timingSafeHexEqual(currentHash, stored.passwordHash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    const nextSalt = crypto.randomBytes(16).toString('hex');
    const nextHash = hashPassword(newPassword, nextSalt);
    writeStoredAdmin({
      ...stored,
      passwordHash: nextHash,
      salt: nextSalt,
      updatedAt: new Date().toISOString(),
    });

    res.json({ ok: true });
  });

  app.post('/api/admin/reset-password-with-google', async (req, res) => {
    const envConfig = getEnvAdminConfig();
    if (envConfig) {
      res.status(400).json({
        error: 'Password is managed via ADMIN_PASSCODE environment secret.',
      });
      return;
    }

    const idToken = extractBearerToken(req);
    if (!idToken) {
      res.status(401).json({ error: 'Verified Google authorization token is required.' });
      return;
    }

    try {
      const verified = await verifyFirebaseIdToken(idToken);
      if (verified.email !== ADMIN_AUTHORIZED_EMAIL) {
        res.status(403).json({
          error: 'Google account is not authorized to reset OSLCS administrator credentials.',
        });
        return;
      }

      const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(username)) {
        res.status(400).json({ error: 'Valid username (3–40 characters) is required.' });
        return;
      }
      if (newPassword.length < 8 || newPassword.length > 128) {
        res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
        return;
      }

      const stored = readStoredAdmin();
      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = hashPassword(newPassword, salt);
      const nowIso = new Date().toISOString();
      writeStoredAdmin({
        username,
        passwordHash,
        salt,
        createdAt: stored?.createdAt || nowIso,
        updatedAt: nowIso,
      });

      const token = signSessionToken(username);
      res.json({ ok: true, token, username });
    } catch {
      res.status(401).json({ error: 'Unable to verify Google identity token.' });
    }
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
