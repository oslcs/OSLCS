import { useCallback, useEffect, useState } from 'react';
import type { StudioTab } from './components/DirectStudioWorkspace';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PublicPortal } from './components/PublicPortal';
import { setRegistryAuthToken } from './lib/firestoreService';
import type { AdminSession } from './types/oslcs';

function normalizeRoute(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return clean;
}

export default function App() {
  const [route, setRoute] = useState<string>(() => normalizeRoute(window.location.pathname));
  // Hold Admin session token strictly in React JS memory (never in localStorage/sessionStorage)
  const [adminSession, setAdminSession] = useState<AdminSession | null>(null);

  useEffect(() => {
    setRegistryAuthToken(adminSession?.token || null);
  }, [adminSession]);

  useEffect(() => {
    const handlePopState = () => {
      setRoute(normalizeRoute(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleAdminLogin = useCallback((session: AdminSession) => {
    setRegistryAuthToken(session.token);
    setAdminSession(session);
  }, []);

  const handleAdminLogout = useCallback(() => {
    setRegistryAuthToken(null);
    setAdminSession(null);
  }, []);

  // Scroll smoothly to the studio section when visiting /generate, /pdf-studio, or /admin routes
  useEffect(() => {
    if (
      route === '/generate' ||
      route === '/pdf-studio' ||
      route === '/admin' ||
      route === '/admin/login'
    ) {
      const timer = setTimeout(() => {
        document.getElementById('generate')?.scrollIntoView({ behavior: 'smooth' });
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [route]);

  const initialStudioTab: StudioTab =
    route === '/pdf-studio'
      ? 'pdf-studio'
      : route === '/admin' || route === '/admin/login'
        ? 'admin-panel'
        : 'generator';

  return (
    <ErrorBoundary>
      <PublicPortal
        adminSession={adminSession}
        initialStudioTab={initialStudioTab}
        onAdminLogin={handleAdminLogin}
        onAdminLogout={handleAdminLogout}
      />
    </ErrorBoundary>
  );
}
