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
  // Keep access session token strictly in JS memory (never in localStorage/sessionStorage)
  const [accessSession, setAccessSession] = useState<AdminSession | null>(null);

  useEffect(() => {
    setRegistryAuthToken(accessSession?.token || null);
  }, [accessSession]);

  useEffect(() => {
    const handlePopState = () => {
      setRoute(normalizeRoute(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleUnlocked = useCallback((session: AdminSession) => {
    setRegistryAuthToken(session.token);
    setAccessSession(session);
  }, []);

  const handleLock = useCallback(() => {
    setRegistryAuthToken(null);
    setAccessSession(null);
  }, []);

  // Scroll smoothly to the direct studio section when visiting /generate, /pdf-studio, or legacy /admin routes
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
      : route === '/admin'
        ? 'registry'
        : 'generator';

  return (
    <ErrorBoundary>
      <PublicPortal
        accessSession={accessSession}
        initialStudioTab={initialStudioTab}
        onUnlocked={handleUnlocked}
        onLock={handleLock}
      />
    </ErrorBoundary>
  );
}
