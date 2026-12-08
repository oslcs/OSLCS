import { Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  hasLocalAccessCode,
  setupLocalAccessCode,
  verifyLocalAccessCode,
} from '../lib/localAccessVault';
import type { AdminSession } from '../types/oslcs';

async function parseApiJson<T>(resp: Response): Promise<T> {
  const contentType = resp.headers.get('content-type') || '';
  const text = await resp.text();
  if (!text) return {} as T;
  if (!contentType.includes('application/json') && text.trim().startsWith('<')) {
    throw new Error('STATIC_HOST_NO_API');
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error('STATIC_HOST_NO_API');
  }
}

interface AccessStatus {
  initialized: boolean;
  envManaged: boolean;
  persistentAuth?: boolean;
}

interface AccessCodeGateProps {
  onUnlocked: (session: AdminSession) => void;
  targetLabel?: string;
}

export function AccessCodeGate({ onUnlocked, targetLabel }: AccessCodeGateProps) {
  const [status, setStatus] = useState<AccessStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [authMode, setAuthMode] = useState<'server' | 'local'>('server');

  const [code, setCode] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const detectAuthMode = async () => {
      try {
        const res = await fetch('/api/access/status');
        const data = await parseApiJson<AccessStatus & { error?: string }>(res);
        if (!res.ok) throw new Error(data.error || 'STATIC_HOST_NO_API');

        // Use server verification only when backed by Node disk storage or Netlify env secrets
        if (data.persistentAuth !== false) {
          if (!active) return;
          setAuthMode('server');
          setStatus(data);
          return;
        }
      } catch {
        // Fall through to browser Web Crypto vault for Netlify Drop / serverless without env secrets
      }

      const localInitialized = await hasLocalAccessCode();
      if (!active) return;
      setAuthMode('local');
      setStatus({
        initialized: localInitialized,
        envManaged: false,
        persistentAuth: false,
      });
    };

    void detectAuthMode().finally(() => {
      if (active) setLoadingStatus(false);
    });

    return () => {
      active = false;
    };
  }, []);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (code !== confirmCode) {
      setError('Access codes do not match.');
      return;
    }
    setBusy(true);
    try {
      if (authMode === 'local') {
        const token = await setupLocalAccessCode(code);
        onUnlocked({ token, mode: 'local' });
        return;
      }

      const resp = await fetch('/api/access/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await parseApiJson<{ token?: string; error?: string }>(resp);
      if (!resp.ok || !data.token) {
        throw new Error(data.error || 'Unable to save access code.');
      }
      onUnlocked({ token: data.token, mode: 'server' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (authMode === 'local') {
        const token = await verifyLocalAccessCode(code);
        onUnlocked({ token, mode: 'local' });
        return;
      }

      const resp = await fetch('/api/access/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await parseApiJson<{ token?: string; error?: string }>(resp);
      if (!resp.ok || !data.token) {
        throw new Error(data.error || 'Invalid access code.');
      }
      onUnlocked({ token: data.token, mode: 'server' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'STATIC_HOST_NO_API') {
        try {
          const localReady = await hasLocalAccessCode();
          setAuthMode('local');
          setStatus({ initialized: localReady, envManaged: false, persistentAuth: false });
          if (localReady) {
            const token = await verifyLocalAccessCode(code);
            onUnlocked({ token, mode: 'local' });
            return;
          }
          setError('Complete one-time access code setup below to unlock.');
        } catch (localErr) {
          setError(localErr instanceof Error ? localErr.message : 'Invalid access code.');
        }
      } else {
        setError(msg || 'Invalid access code.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 max-w-xl mx-auto shadow-xs">
      <div className="flex items-start gap-4 mb-6">
        <div className="w-11 h-11 rounded-xl bg-[#5B047B]/10 text-[#5B047B] flex items-center justify-center shrink-0">
          <KeyRound className="w-5 h-5" />
        </div>
        <div>
          <p className="text-xs font-semibold text-[#C8102E]">Single Access Code Protection</p>
          <h3 className="text-lg font-bold text-slate-900 mt-0.5">
            {targetLabel
              ? `Enter Access Code to Open ${targetLabel}`
              : 'Apply Access Code to Unlock ID Card & PDF Studio'}
          </h3>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">
            No username or login form required. Applying the single authorized OSLCS code unlocks
            direct ID card generation, PDF editing, and issued card history.
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800"
        >
          {error}
        </div>
      )}

      {loadingStatus ? (
        <div className="py-8 text-center text-sm text-slate-500">
          Checking access verification service...
        </div>
      ) : !status?.initialized ? (
        <form onSubmit={handleSetup} className="space-y-4">
          <div className="p-3.5 rounded-lg bg-[#5B047B]/5 border border-[#5B047B]/20 text-xs text-slate-700 leading-relaxed">
            <strong className="text-[#5B047B]">One-Time Setup:</strong> Set your single official
            access code (min 6 characters). Only this code will allow ID card generation and PDF
            editing.
            {authMode === 'local' && (
              <span className="block mt-1 text-slate-500">
                Tip: To enforce the same code across all devices on Netlify, you can also set{' '}
                <code className="bg-white px-1 rounded border border-slate-200">ACCESS_CODE</code> in
                Netlify Site Environment Variables.
              </span>
            )}
          </div>
          <div>
            <label htmlFor="setup-code" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Create Access Code
            </label>
            <div className="relative">
              <input
                id="setup-code"
                type={showCode ? 'text' : 'password'}
                required
                minLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Enter access code (min 6 chars)"
                className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
              />
              <button
                type="button"
                onClick={() => setShowCode((prev) => !prev)}
                aria-label={showCode ? 'Hide code' : 'Show code'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                {showCode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <div>
            <label
              htmlFor="setup-code-confirm"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Confirm Access Code
            </label>
            <input
              id="setup-code-confirm"
              type={showCode ? 'text' : 'password'}
              required
              minLength={6}
              value={confirmCode}
              onChange={(e) => setConfirmCode(e.target.value)}
              placeholder="Re-enter access code"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 text-sm font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-50 rounded-lg transition-colors flex items-center justify-center gap-2"
          >
            <ShieldCheck className="w-4 h-4" />
            {busy ? 'Saving Code...' : 'Save & Apply Access Code'}
          </button>
        </form>
      ) : (
        <form onSubmit={handleVerify} className="space-y-4">
          <div>
            <label htmlFor="access-code-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Official Access Code
            </label>
            <div className="relative">
              <input
                id="access-code-input"
                type={showCode ? 'text' : 'password'}
                required
                autoComplete="off"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Enter access code to unlock..."
                className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30 focus:border-[#5B047B]"
              />
              <button
                type="button"
                onClick={() => setShowCode((prev) => !prev)}
                aria-label={showCode ? 'Hide access code' : 'Show access code'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                {showCode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 text-sm font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-50 rounded-lg transition-colors flex items-center justify-center gap-2"
          >
            <Lock className="w-4 h-4" />
            {busy ? 'Verifying Code...' : 'Apply Code & Unlock'}
          </button>
        </form>
      )}
    </div>
  );
}
