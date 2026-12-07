import { ArrowLeft, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AdminSession } from '../types/oslcs';
import { OslcsLogo } from './OslcsLogo';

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

interface AdminLoginProps {
  onLoginSuccess: (session: AdminSession) => void;
  onNavigate: (path: string) => void;
}

interface AdminStatus {
  initialized: boolean;
  envManaged: boolean;
  usernameHint: string | null;
}

export function AdminLogin({ onLoginSuccess, onNavigate }: AdminLoginProps) {
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [backendAvailable, setBackendAvailable] = useState(true);
  const [loadingStatus, setLoadingStatus] = useState(true);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/admin/status')
      .then(async (res) => {
        const data = await parseApiJson<AdminStatus & { error?: string }>(res);
        if (!res.ok) {
          throw new Error(data.error || 'Unable to reach authentication service.');
        }
        return data;
      })
      .then((data) => {
        if (!active) return;
        setBackendAvailable(true);
        setStatus(data);
        if (data.usernameHint) {
          setUsername((prev) => prev || data.usernameHint || '');
        }
      })
      .catch((err) => {
        if (!active) return;
        const msg = err instanceof Error ? err.message : '';
        setBackendAvailable(false);
        setStatus(null);
        if (msg !== 'STATIC_HOST_NO_API' && !msg.includes('Failed to fetch')) {
          setError(msg || 'Unable to reach server login API.');
        }
      })
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const resp = await fetch('/api/admin/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await parseApiJson<{ token?: string; username?: string; error?: string }>(resp);
      if (!resp.ok || !data.token || !data.username) {
        throw new Error(data.error || 'Failed to configure administrator account.');
      }
      onLoginSuccess({ token: data.token, username: data.username });
      onNavigate('/admin');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setError(
        msg === 'STATIC_HOST_NO_API'
          ? 'Backend /api login service is unavailable on static-only hosting. Deploy with Netlify Functions or Node server.'
          : msg || 'Unable to initialize administrator account.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleStandardLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const resp = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await parseApiJson<{ token?: string; username?: string; error?: string }>(resp);
      if (!resp.ok || !data.token || !data.username) {
        throw new Error(data.error || 'Invalid administrator username or password.');
      }
      onLoginSuccess({ token: data.token, username: data.username });
      onNavigate('/admin');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setError(
        msg === 'STATIC_HOST_NO_API'
          ? 'Backend /api login service is not active on this host. Deploy via GitHub to Netlify (with netlify.toml) and set ADMIN_USERNAME & ADMIN_PASSCODE.'
          : msg || 'Login failed.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between p-6">
      <div className="max-w-[1200px] w-full mx-auto">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('/');
          }}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to OSLCS Portal
        </a>
      </div>

      <div className="max-w-md w-full mx-auto my-8 bg-white border border-slate-200 rounded-2xl p-8">
        <div className="flex items-center gap-3 mb-6">
          <OslcsLogo size={44} />
          <div>
            <h1 className="text-xl font-bold text-slate-900">OSLCS Admin Portal</h1>
            <p className="text-xs text-slate-500">Swarup Kumar Rout · Add. Secretary</p>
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
          <div className="py-10 text-center text-sm text-slate-500">
            Verifying security state...
          </div>
        ) : !backendAvailable ? (
          <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed space-y-2">
            <p className="font-semibold text-amber-950">Serverless /api Backend Required</p>
            <p>
              To use single Username &amp; Password login on Netlify, deploy the project repository
              with <code className="bg-white px-1 rounded">netlify.toml</code> enabled and set{' '}
              <code className="bg-white px-1 rounded">ADMIN_USERNAME</code> and{' '}
              <code className="bg-white px-1 rounded">ADMIN_PASSCODE</code> in Netlify → Site
              configuration → Environment variables.
            </p>
          </div>
        ) : !status?.initialized ? (
          <form onSubmit={handleClaimAdmin} className="space-y-4">
            <div className="p-3.5 rounded-lg bg-[#5B047B]/5 border border-[#5B047B]/20 text-xs text-slate-700 leading-relaxed">
              <strong className="text-[#5B047B]">First-Run Administrator Setup:</strong> Set your
              single admin username and password. Your password is hashed on the server with salted
              scrypt before storage.
            </div>
            <div>
              <label
                htmlFor="claim-username"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Admin Username
              </label>
              <input
                id="claim-username"
                type="text"
                required
                minLength={3}
                maxLength={40}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter administrator username"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
              />
            </div>
            <div>
              <label
                htmlFor="claim-password"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Create Password (min 8 characters)
              </label>
              <div className="relative">
                <input
                  id="claim-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter strong password"
                  className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <div>
              <label
                htmlFor="claim-confirm"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Confirm Password
              </label>
              <input
                id="claim-confirm"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 text-sm font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-50 rounded-lg transition-colors flex items-center justify-center gap-2"
            >
              <ShieldCheck className="w-4 h-4" />
              {busy ? 'Creating Admin Account...' : 'Create Admin Account & Login'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleStandardLogin} className="space-y-4">
            <div>
              <label
                htmlFor="login-username"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Admin ID / Username
              </label>
              <input
                id="login-username"
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter administrator ID"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
              />
            </div>
            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 text-sm font-semibold text-white bg-[#C8102E] hover:bg-[#A50D25] disabled:opacity-50 rounded-lg transition-colors"
            >
              {busy ? 'Authenticating...' : 'Login'}
            </button>
          </form>
        )}
      </div>

      <div className="max-w-[1200px] w-full mx-auto text-center text-xs text-slate-500">
        Authorized Administrative Access Only · OSLCS Tamando, Bhubaneswar
      </div>
    </div>
  );
}
