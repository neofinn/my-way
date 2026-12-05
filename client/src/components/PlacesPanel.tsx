import { useEffect, useState } from 'react';
import { api, photoUrl, type Config, type PlaceSummary, type Route } from '../lib/api.ts';
import { dist } from '../lib/format.ts';
import { Rating } from './Rating.tsx';

export type PlacesState = {
  category: string | null;
  list: PlaceSummary[];
  loading: boolean;
  enabled: boolean;
  error: string;
};

let configPromise: Promise<Config> | null = null;
const getConfig = () => (configPromise ??= api.config());

export function PlacesPanel({ route, state, setState, onOpen }: {
  route: Route;
  state: PlacesState;
  setState: (s: PlacesState | ((s: PlacesState) => PlacesState)) => void;
  onOpen: (placeId: string) => void;
}) {
  const [config, setConfig] = useState<Config | null>(null);
  useEffect(() => { getConfig().then(setConfig, () => {}); }, []);

  const load = async (category: string) => {
    setState((s) => ({ ...s, category, loading: true, error: '' }));
    try {
      const r = await api.places(route.shareId, category);
      setState({ category, list: r.places, loading: false, enabled: r.enabled, error: '' });
    } catch (e) {
      setState((s) => ({ ...s, loading: false, list: [], error: (e as Error).message }));
    }
  };

  if (config && !config.googlePlaces) {
    return (
      <section className="panel">
        <h2>Businesses along this route</h2>
        <p className="muted small">Business search isn’t configured on this server. Add a Google Maps API key (GOOGLE_MAPS_API_KEY) to enable it.</p>
      </section>
    );
  }

  return (
    <section className="panel">
      <h2>Businesses along this route</h2>
      <div className="chips">
        {(config?.categories ?? []).map((c) => (
          <button key={c.id} className={`chip${state.category === c.id ? ' on' : ''}`} onClick={() => load(c.id)}>{c.label}</button>
        ))}
      </div>
      {!state.category && <p className="muted small">Pick a category to find places on the way, with ratings, hours and reviews.</p>}
      {state.loading && <p className="muted small">Searching along the route…</p>}
      {state.error && <p className="banner warn">{state.error}</p>}
      {state.category && !state.loading && !state.error && state.list.length === 0 && <p className="muted small">Nothing found along this route.</p>}
      <ol className="places">
        {state.list.map((p, i) => (
          <li key={p.id}>
            <button className="place" onClick={() => onOpen(p.id)}>
              <span className="num">{i + 1}</span>
              {p.photo ? <img src={photoUrl(p.photo, 160)} alt="" loading="lazy" /> : <span className="noimg">🏪</span>}
              <span className="info">
                <b>{p.name}</b>
                <span className="small">
                  {p.rating != null && <><Rating value={p.rating} /> {p.rating.toFixed(1)} <span className="muted">({p.ratingCount})</span></>}
                  {p.community.count > 0 && <span className="community"> · My Way {p.community.rating?.toFixed(1)}★ ({p.community.count})</span>}
                </span>
                <span className="muted small">
                  {p.type ? `${p.type} · ` : ''}{dist(p.alongM)} in{p.offRouteM > 75 ? ` · ${dist(p.offRouteM)} off route` : ''}
                  {p.openNow != null && <span className={p.openNow ? 'open' : 'closed'}> · {p.openNow ? 'Open' : 'Closed'}</span>}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ol>
      {state.list.length > 0 && <p className="attribution">Business data © Google</p>}
    </section>
  );
}
