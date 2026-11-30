import { useCallback, useEffect, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { AdminLogin } from './components/AdminLogin';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PublicPortal } from './components/PublicPortal';
import type { AdminSession } from './types/oslcs';

function normalizeRoute(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return clean;
}

export default function App() {
  const [route, setRoute] = useState<string>(() => normalizeRoute(window.location.pathname));
  // Keep admin Bearer session strictly in JS memory (never in localStorage/sessionStorage)
  const [adminSession, setAdminSession] = useState<AdminSession | null>(null);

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
            onLogout={() => setAdminSession(null)}
            onNavigate={navigate}
          />
        );
      }
      return <AdminLogin onLoginSuccess={setAdminSession} onNavigate={navigate} />;
    }

    if (route === '/admin') {
      if (!adminSession) {
        return <AdminLogin onLoginSuccess={setAdminSession} onNavigate={navigate} />;
      }
      return (
        <AdminDashboard
          session={adminSession}
          onLogout={() => setAdminSession(null)}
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
