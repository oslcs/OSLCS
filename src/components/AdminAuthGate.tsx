import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, UserCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  hasLocalAdminAccount,
  LOCAL_ADMIN_VAULT_TOKEN,
  setupLocalAdminAccount,
  verifyLocalAdminLogin,
} from '../lib/adminAuthVault';
import type { AdminSession } from '../types/oslcs';

interface AdminStatusResponse {
  initialized: boolean;
  envManaged: boolean;
  persistentAuth: boolean;
}

interface AdminAuthGateProps {
  onAuthenticated: (session: AdminSession) => void;
}

export function AdminAuthGate({ onAuthenticated }: AdminAuthGateProps) {
  const [status, setStatus] = useState<AdminStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);

  const [adminId, setAdminId] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadStatus = async () => {
      try {
        const resp = await fetch('/api/admin/status');
        const contentType = resp.headers.get('content-type') || '';
        if (resp.ok && contentType.includes('application/json')) {
          const data = (await resp.json()) as AdminStatusResponse;
          if (!active) return;

          if (!data.persistentAuth && !data.envManaged) {
            const localExists = await hasLocalAdminAccount();
            if (!active) return;
            setStatus({
              initialized: localExists,
              envManaged: false,
              persistentAuth: false,
            });
            return;
          }
          setStatus(data);
          return;
        }
      } catch {
        // Static-only fallback
      }

      const localExists = await hasLocalAdminAccount();
      if (!active) return;
      setStatus({
        initialized: localExists,
        envManaged: false,
        persistentAuth: false,
      });
    };

    void loadStatus().finally(() => {
      if (active) setLoadingStatus(false);
    });

    return () => {
      active = false;
    };
  }, []);

  const isSetupMode = status ? !status.initialized : false;
  const useLocalVault = status ? !status.persistentAuth && !status.envManaged : false;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !status) return;
    setError(null);

    const cleanId = adminId.trim();
    if (cleanId.length < 3) {
      setError('Admin ID must be at least 3 characters.');
      return;
    }
    if (!password) {
      setError('Please enter your Admin password.');
      return;
    }

    if (isSetupMode) {
      if (password.length < 6) {
        setError('Admin password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (useLocalVault) {
        if (isSetupMode) {
          const res = await setupLocalAdminAccount(cleanId, password);
          onAuthenticated({
            adminId: res.adminId,
            token: LOCAL_ADMIN_VAULT_TOKEN,
            mode: 'local',
          });
        } else {
          const res = await verifyLocalAdminLogin(cleanId, password);
          onAuthenticated({
            adminId: res.adminId,
            token: LOCAL_ADMIN_VAULT_TOKEN,
            mode: 'local',
          });
        }
        return;
      }

      const endpoint = isSetupMode ? '/api/admin/setup' : '/api/admin/login';
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adminId: cleanId, password }),
      });

      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Authentication endpoint unavailable. Please try refreshing.');
      }

      const data = (await resp.json()) as { token?: string; adminId?: string; error?: string };
      if (!resp.ok || !data.token) {
        throw new Error(data.error || 'Admin authentication failed.');
      }

      onAuthenticated({
        adminId: data.adminId || cleanId,
        token: data.token,
        mode: 'server',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in to Admin Panel.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loadingStatus) {
    return (
      <section className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
        Checking Admin Panel credentials...
      </section>
    );
  }

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-10">
      <div className="max-w-md mx-auto space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 mx-auto rounded-xl bg-[#5B047B]/10 text-[#5B047B] flex items-center justify-center">
            {isSetupMode ? <UserCheck className="w-6 h-6" /> : <Lock className="w-6 h-6" />}
          </div>
          <h3 className="text-xl font-bold text-slate-900">
            {isSetupMode ? 'Create Admin ID & Password' : 'Admin Panel Sign In'}
          </h3>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            {isSetupMode
              ? 'Set your Admin ID and password once to protect issued card counts, analytics, and employee records.'
              : 'Enter your Admin ID and password to open issued ID card counts, analytics, and management tools.'}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs sm:text-sm text-red-800"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="admin-panel-id"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Admin ID <span className="text-[#C8102E]">*</span>
            </label>
            <input
              id="admin-panel-id"
              type="text"
              required
              autoComplete="username"
              maxLength={64}
              value={adminId}
              onChange={(e) => setAdminId(e.target.value)}
              placeholder="e.g. oslcs_admin"
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30 focus:border-[#5B047B]"
            />
          </div>

          <div>
            <label
              htmlFor="admin-panel-password"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Admin Password <span className="text-[#C8102E]">*</span>
            </label>
            <div className="relative">
              <input
                id="admin-panel-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete={isSetupMode ? 'new-password' : 'current-password'}
                maxLength={128}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isSetupMode ? 'Minimum 6 characters' : 'Enter your password'}
                className="w-full pl-3.5 pr-10 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30 focus:border-[#5B047B]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {isSetupMode && (
            <div>
              <label
                htmlFor="admin-panel-confirm-password"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Confirm Admin Password <span className="text-[#C8102E]">*</span>
              </label>
              <input
                id="admin-panel-confirm-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="new-password"
                maxLength={128}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5B047B]/30 focus:border-[#5B047B]"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#5B047B] hover:bg-[#490363] disabled:opacity-50 rounded-lg transition-colors"
          >
            <KeyRound className="w-4 h-4" />
            {submitting
              ? isSetupMode
                ? 'Saving Admin Credentials...'
                : 'Verifying...'
              : isSetupMode
                ? 'Save Admin ID & Open Panel'
                : 'Sign In to Admin Panel'}
          </button>
        </form>

        <div className="pt-3 border-t border-slate-100 flex items-center justify-center gap-1.5 text-xs text-slate-500">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          <span>Direct ID Card Generator &amp; PDF Studio remain open without login.</span>
        </div>
      </div>
    </section>
  );
}
