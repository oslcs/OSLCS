import { useCallback, useEffect, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { AdminLogin } from './components/AdminLogin';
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
  // Keep admin session strictly in JS memory (never in localStorage/sessionStorage)
  const [adminSession, setAdminSession] = useState<AdminSession | null>(null);

  useEffect(() => {
    setRegistryAuthToken(adminSession?.token || null);
  }, [adminSession]);

  const navigate = useCallback((targetPath: string) => {
    const clean = normalizeRoute(targetPath);
    if (normalizeRoute(window.location.pathname) !== clean) {
      window.history.pushState({}, '', clean);
    }
    setRoute(clean);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setRoute(normalizeRoute(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleLoginSuccess = useCallback((session: AdminSession) => {
    setRegistryAuthToken(session.token);
    setAdminSession(session);
  }, []);

  const handleLogout = useCallback(() => {
    setRegistryAuthToken(null);
    setAdminSession(null);
  }, []);

  // Scroll smoothly to generator section when navigating directly to /generate
  useEffect(() => {
    if (route === '/generate') {
      const timer = setTimeout(() => {
        document.getElementById('generate')?.scrollIntoView({ behavior: 'smooth' });
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [route]);

  const renderContent = () => {
    if (route === '/admin/login') {
      if (adminSession) {
        return (
          <AdminDashboard
            session={adminSession}
            onLogout={handleLogout}
            onNavigate={navigate}
          />
        );
      }
      return <AdminLogin onLoginSuccess={handleLoginSuccess} onNavigate={navigate} />;
    }

    if (route === '/admin') {
      if (!adminSession) {
        return <AdminLogin onLoginSuccess={handleLoginSuccess} onNavigate={navigate} />;
      }
      return (
        <AdminDashboard
          session={adminSession}
          onLogout={handleLogout}
          onNavigate={navigate}
        />
      );
    }

    return (
      <PublicPortal
        onNavigate={navigate}
        focusGeneratorInitially={route === '/generate'}
      />
    );
  };

  return <ErrorBoundary>{renderContent()}</ErrorBoundary>;
}
