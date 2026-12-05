import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Route } from '../lib/api.ts';
import { dist, dur, date, modeIcon } from '../lib/format.ts';
import { RouteShape } from '../components/RouteShape.tsx';

function useList(load: () => Promise<Route[]>) {
  const [routes, setRoutes] = useState<Route[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { load().then(setRoutes, (e) => setError(e.message)); }, [load]);
  return { routes, error };
}

function RouteList({ routes, error, empty }: { routes: Route[] | null; error: string; empty: React.ReactNode }) {
  if (error) return <p className="banner warn">{error}</p>;
  if (!routes) return <p className="muted center">Loading…</p>;
  if (!routes.length) return <div className="empty">{empty}</div>;
  return (
    <ul className="cards">
      {routes.map((r) => (
        <li key={r.id}>
          <Link to={`/r/${r.shareId}`} className="card">
            <RouteShape path={r.path} />
            <div>
              <b>{r.name}</b>
              <span className="muted small">
                {modeIcon(r.mode)} {dist(r.distance)}{r.duration ? ` · ${dur(r.duration)}` : ''} · {date(r.createdAt)}
              </span>
              <span className="muted small">
                {r.visibility === 'public' ? '🌍 Public' : r.visibility === 'unlisted' ? '🔗 Link only' : '🔒 Private'}
                {r.views ? ` · ${r.views} view${r.views === 1 ? '' : 's'}` : ''}
              </span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function MyRoutesPage() {
  const list = useList(api.myRoutes);
  return (
    <div className="page">
      <h1>My routes</h1>
      <RouteList {...list} empty={<><p>No routes yet.</p><Link className="btn primary" to="/">⏺ Record your first route</Link></>} />
    </div>
  );
}

export function ExplorePage() {
  const list = useList(api.explore);
  return (
    <div className="page">
      <h1>Explore</h1>
      <p className="muted">Routes people have shared publicly.</p>
      <RouteList {...list} empty={<p>No public routes yet. Make one of yours public to share it here.</p>} />
    </div>
  );
}
