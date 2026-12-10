import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, NavLink, Outlet, useLocation } from 'react-router-dom';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import { RecordPage } from './pages/RecordPage.tsx';
import { MyRoutesPage, ExplorePage } from './pages/RoutesPage.tsx';
import { RoutePage } from './pages/RoutePage.tsx';
import { NavigatePage } from './pages/NavigatePage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { recorder, useRecorder } from './lib/recorder.ts';

recorder.restoreIfNeeded();

function Layout() {
  const rec = useRecorder();
  const { pathname } = useLocation();
  return (
    <div className="app">
      <main className="content"><Outlet /></main>
      <nav className="tabs">
        <NavLink to="/" end>
          <span>{rec.status === 'recording' && pathname !== '/' ? '🔴' : '⏺'}</span>Record
        </NavLink>
        <NavLink to="/routes"><span>🗺️</span>My routes</NavLink>
        <NavLink to="/explore"><span>🧭</span>Explore</NavLink>
        <NavLink to="/settings"><span>⚙️</span>Settings</NavLink>
      </nav>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<RecordPage />} />
          <Route path="/routes" element={<MyRoutesPage />} />
          <Route path="/explore" element={<ExplorePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/r/:id" element={<RoutePage />} />
        </Route>
        <Route path="/r/:id/navigate" element={<NavigatePage />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
