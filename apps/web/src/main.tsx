import { StrictMode, Suspense, lazy, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import './styles.css';
import { AppPage, AppShell } from './app/AppShell';
import Rail from './app/Rail';
import Landing from './landing/Landing';
import { Loading } from './components/ui';

/**
 * A page chunk that fails to load is almost always a tab left open across a redeploy: its chunk names are gone.
 * Reload once to pick up the new build instead of showing an error; a second failure is a real one.
 */
function page$<T>(load: () => Promise<T>): () => Promise<T> {
  return () =>
    load().catch((e) => {
      const key = 'sworn:chunk-reload';
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, String(Date.now()));
        location.reload();
        return new Promise<T>(() => undefined);
      }
      throw e;
    });
}
window.addEventListener('load', () => setTimeout(() => sessionStorage.removeItem('sworn:chunk-reload'), 10_000));

const Overview = lazy(page$(() => import('./pages/Overview')));
const Reports = lazy(page$(() => import('./pages/Reports')));
const Report = lazy(page$(() => import('./pages/Report')));
const Programmes = lazy(page$(() => import('./pages/Programmes')));
const Programme = lazy(page$(() => import('./pages/Programme')));
const Agents = lazy(page$(() => import('./pages/Agents')));
const Ledger = lazy(page$(() => import('./pages/Ledger')));
const Verify = lazy(page$(() => import('./pages/Verify')));
const Account = lazy(page$(() => import('./pages/Account')));

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

const page = (el: ReactNode) => (
  <AppPage>
    <Suspense fallback={<Loading label="Loading" />}>{el}</Suspense>
  </AppPage>
);

function Dashboard() {
  return (
    <AppShell>
      <Routes>
        <Route path="/app" element={page(<Overview />)} />
        <Route path="/rail" element={<Rail />} />
        <Route path="/reports" element={page(<Reports />)} />
        <Route path="/report/:c" element={page(<Report />)} />
        <Route path="/programmes" element={page(<Programmes />)} />
        <Route path="/programme/:id" element={page(<Programme />)} />
        <Route path="/agents" element={page(<Agents />)} />
        <Route path="/ledger" element={page(<Ledger />)} />
        <Route path="/verify" element={page(<Verify />)} />
        <Route path="/account" element={page(<Account />)} />
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Routes>
    </AppShell>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <ScrollTop />
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="*" element={<Dashboard />} />
      </Routes>
    </HashRouter>
  </StrictMode>,
);
