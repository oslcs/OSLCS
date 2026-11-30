import { signInWithPopup } from 'firebase/auth';
import { ArrowLeft, Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { auth, AUTHORIZED_ADMIN_EMAIL, googleAuthProvider } from '../lib/firebase';
import type { AdminSession } from '../types/oslcs';
import { OslcsLogo } from './OslcsLogo';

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
  const [loadingStatus, setLoadingStatus] = useState(true);

  // Login / Claim fields
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Forgot Password flow
  const [showForgotPanel, setShowForgotPanel] = useState(false);
  const [resetUsername, setResetUsername] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/admin/status')
      .then((res) => res.json() as Promise<AdminStatus>)
      .then((data) => {
        if (!active) return;
        setStatus(data);
        if (data.usernameHint) {
          setUsername((prev) => prev || data.usernameHint || '');
          setResetUsername((prev) => prev || data.usernameHint || '');
        }
      })
      .catch(() => {
        if (active) setError('Unable to reach authentication service.');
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
      const data = (await resp.json()) as { token?: string; username?: string; error?: string };
      if (!resp.ok || !data.token || !data.username) {
        throw new Error(data.error || 'Failed to configure administrator account.');
      }
      onLoginSuccess({ token: data.token, username: data.username });
      onNavigate('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize administrator account.');
    } finally {
      setBusy(false);
    }
  };

  const handleStandardLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const resp = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = (await resp.json()) as { token?: string; username?: string; error?: string };
      if (!resp.ok || !data.token || !data.username) {
        throw new Error(data.error || 'Invalid administrator credentials.');
      }
      onLoginSuccess({ token: data.token, username: data.username });
      onNavigate('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleAdminLogin = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      if (result.user.email !== AUTHORIZED_ADMIN_EMAIL) {
        await auth.signOut();
        throw new Error(
          'This Google account is not authorized for OSLCS administrator access.'
        );
      }
      const idToken = await result.user.getIdToken();
      const resp = await fetch('/api/admin/login-with-google', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      const data = (await resp.json()) as { token?: string; username?: string; error?: string };
      if (!resp.ok || !data.token || !data.username) {
        throw new Error(data.error || 'Google administrator sign-in failed.');
      }
      onLoginSuccess({ token: data.token, username: data.username });
      onNavigate('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (resetNewPassword !== resetConfirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    if (resetNewPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }

    setBusy(true);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      if (result.user.email !== AUTHORIZED_ADMIN_EMAIL) {
        throw new Error(
          'Only the authorized OSLCS administrator Google account can reset credentials.'
        );
      }
      const idToken = await result.user.getIdToken();
      const resp = await fetch('/api/admin/reset-password-with-google', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          username: resetUsername || 'admin',
          newPassword: resetNewPassword,
        }),
      });
      const data = (await resp.json()) as { token?: string; username?: string; error?: string };
      if (!resp.ok || !data.token || !data.username) {
        throw new Error(data.error || 'Password reset failed.');
      }
      setNotice('Administrator password updated securely. Signing you in...');
      onLoginSuccess({ token: data.token, username: data.username });
      onNavigate('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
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
            <p className="text-xs text-slate-500">
              Swarup Kumar Rout · Add. Secretary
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
        {notice && (
          <div className="mb-5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            {notice}
          </div>
        )}

        {loadingStatus ? (
          <div className="py-10 text-center text-sm text-slate-500">
            Verifying security state...
          </div>
        ) : showForgotPanel ? (
          <form onSubmit={handleForgotPasswordReset} className="space-y-4">
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
              Verify ownership with the authorized OSLCS Google account to securely reset your
              server-hashed administrator password.
            </div>

            {status?.envManaged ? (
              <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                Credentials are managed via the server <code>ADMIN_PASSCODE</code> environment
                secret. Update it in Settings → Secrets.
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor="reset-username" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Admin Username
                  </label>
                  <input
                    id="reset-username"
                    type="text"
                    required
                    value={resetUsername}
                    onChange={(e) => setResetUsername(e.target.value)}
                    placeholder="oslcs.admin"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                  />
                </div>
                <div>
                  <label htmlFor="reset-pass" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    New Password (min 8 chars)
                  </label>
                  <input
                    id="reset-pass"
                    type="password"
                    required
                    minLength={8}
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                  />
                </div>
                <div>
                  <label htmlFor="reset-pass-confirm" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Confirm New Password
                  </label>
                  <input
                    id="reset-pass-confirm"
                    type="password"
                    required
                    minLength={8}
                    value={resetConfirmPassword}
                    onChange={(e) => setResetConfirmPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 text-sm font-semibold text-white bg-[#5B047B] hover:bg-[#490363] disabled:opacity-50 rounded-lg transition-colors flex items-center justify-center gap-2"
                >
                  <KeyRound className="w-4 h-4" />
                  {busy ? 'Verifying Google Identity...' : 'Verify Google & Reset Password'}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                setShowForgotPanel(false);
                setError(null);
              }}
              className="w-full py-2 text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              Return to Login
            </button>
          </form>
        ) : !status?.initialized ? (
          <form onSubmit={handleClaimAdmin} className="space-y-4">
            <div className="p-3.5 rounded-lg bg-[#5B047B]/5 border border-[#5B047B]/20 text-xs text-slate-700 leading-relaxed">
              <strong className="text-[#5B047B]">First-Run Administrator Setup:</strong> Create your
              admin username and password. Your password is hashed on the server using salted scrypt
              before storage.
            </div>
            <div>
              <label htmlFor="claim-username" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Choose Admin Username
              </label>
              <input
                id="claim-username"
                type="text"
                required
                minLength={3}
                maxLength={40}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. oslcs.admin"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
              />
            </div>
            <div>
              <label htmlFor="claim-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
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
              <label htmlFor="claim-confirm" className="block text-xs font-semibold text-slate-700 mb-1.5">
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
              <label htmlFor="login-username" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Username
              </label>
              <input
                id="login-username"
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter administrator username"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="login-password" className="text-xs font-semibold text-slate-700">
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setShowForgotPanel(true);
                    setError(null);
                  }}
                  className="text-xs font-medium text-[#5B047B] hover:underline"
                >
                  Forgot password?
                </button>
              </div>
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

            <div className="relative py-2">
              <div className="absolute inset-0 flex items-center" aria-hidden="true">
                <div className="w-full border-t border-slate-200" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="bg-white px-2.5 text-slate-400">or</span>
              </div>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={handleGoogleAdminLogin}
              className="w-full py-2.5 text-sm font-semibold text-[#5B047B] bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors flex items-center justify-center gap-2"
            >
              <ShieldCheck className="w-4 h-4" />
              Sign in with Authorized Google Account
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
