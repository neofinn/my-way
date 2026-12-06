import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MapView, RouteLine, Endpoints, FitBounds, PlacePin, AutoResize } from '../components/MapView.tsx';
import { api, ApiError, gpxUrl, kmlUrl, shareUrl, mapsLinkUrl, type Route, type Visibility } from '../lib/api.ts';
import { dist, dur, date, modeIcon, modeLabel, speed } from '../lib/format.ts';
import { googleMapsUrl, appleMapsUrl, appleMapsLegacyUrl, wazeUrl } from '../../../shared/geo.ts';
import { PlacesPanel, type PlacesState } from '../components/PlacesPanel.tsx';
import { PlaceSheet } from '../components/PlaceSheet.tsx';
import { VisibilityPicker } from '../components/Pickers.tsx';

export function RoutePage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const [route, setRoute] = useState<Route | null>(null);
  const [error, setError] = useState('');
  const [places, setPlaces] = useState<PlacesState>({ category: null, list: [], loading: false, enabled: true, error: '' });
  const [openPlace, setOpenPlace] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [shareOpen, setShareOpen] = useState(params.get('saved') === '1');

  useEffect(() => {
    setRoute(null);
    api.route(id).then(setRoute, (e: ApiError) => setError(e.status === 404 ? 'This route does not exist or is private.' : e.message));
  }, [id]);

  if (error) return <div className="page"><p className="banner warn">{error}</p><Link to="/" className="btn">Go home</Link></div>;
  if (!route) return <div className="page"><p className="muted center">Loading route…</p></div>;

  return (
    <div className="page-split">
      <div className="split-map">
        <MapView>
          <AutoResize />
          <RouteLine path={route.path} />
          <Endpoints start={route.start} end={route.end} />
          <FitBounds points={route.path} fitKey={route.id} />
          {places.list.map((p, i) => (
            <PlacePin key={p.id} point={p.location} label={String(i + 1)} active={openPlace === p.id} onClick={() => setOpenPlace(p.id)} />
          ))}
        </MapView>
      </div>

      <div className="split-body">
        <header className="route-head">
          <div>
            <h1>{route.name}</h1>
            <p className="muted small">
              {modeIcon(route.mode)} {modeLabel(route.mode)} · {date(route.createdAt)}
              {route.isOwner && <> · {route.visibility === 'public' ? '🌍 Public' : route.visibility === 'unlisted' ? '🔗 Link only' : '🔒 Private'}</>}
            </p>
          </div>
          {route.isOwner && <button className="btn small" onClick={() => setEditing(true)}>Edit</button>}
        </header>

        <div className="stats">
          <div className="stat"><b>{dist(route.distance)}</b><span>Distance</span></div>
          {route.duration > 0 && <div className="stat"><b>{dur(route.duration)}</b><span>Recorded time</span></div>}
          {route.duration > 0 && <div className="stat"><b>{speed(route.distance / route.duration)}</b><span>Avg speed</span></div>}
        </div>

        {route.description && <p className="description">{route.description}</p>}

        <div className="actions">
          <Link className="btn primary big" to={`/r/${route.shareId}/navigate`}>▶ Navigate this route</Link>
          <button className="btn big" onClick={() => setShareOpen(true)}>⤴ Share</button>
        </div>

        <OpenIn route={route} />

        <PlacesPanel route={route} state={places} setState={setPlaces} onOpen={setOpenPlace} />
      </div>

      {openPlace && <PlaceSheet placeId={openPlace} route={route} onClose={() => setOpenPlace(null)} />}
      {shareOpen && <ShareSheet route={route} fresh={params.get('saved') === '1'} onClose={() => setShareOpen(false)} />}
      {editing && <EditDialog route={route} onSaved={(r) => { setRoute(r); setEditing(false); }} onClose={() => setEditing(false)} />}
    </div>
  );
}

const platform = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) ? 'apple'
  : /Android/.test(navigator.userAgent) ? 'android' : 'desktop';

function OpenIn({ route }: { route: Route }) {
  const links = useMemo(() => {
    const end = route.end;
    const google = { label: 'Google Maps', href: googleMapsUrl(route.path, route.mode) };
    const apple = { label: 'Apple Maps', href: appleMapsUrl(route.path, route.mode) };
    const waze = { label: 'Waze', href: wazeUrl(route.path) };
    // geo: lets Android offer every installed map app (destination only).
    const other = { label: 'Other map app', href: `geo:${end.lat},${end.lng}?q=${end.lat},${end.lng}(${encodeURIComponent(route.name)})` };
    return platform === 'apple' ? [apple, google, waze]
      : platform === 'android' ? [google, waze, other]
      : [google, apple, waze];
  }, [route]);
  return (
    <section className="panel">
      <h2>Open in your maps app</h2>
      <div className="open-in">
        {links.map((l, i) => (
          <a key={l.label} className={`btn${i === 0 ? ' primary' : ''}`} href={l.href} target="_blank" rel="noopener">{l.label}</a>
        ))}
      </div>
      <p className="muted small">
        Google and Apple Maps get the route's key turns as stops, so they follow the same way. Waze and “Other map app” only get the destination.
        On iPhones older than iOS 18.4, use <a href={appleMapsLegacyUrl(route.path, route.mode)} target="_blank" rel="noopener">start → end in Apple Maps</a>.
      </p>
      <div className="open-in">
        <a className="btn small" href={gpxUrl(route.shareId)} download>⬇ GPX</a>
        <a className="btn small" href={kmlUrl(route.shareId)} download>⬇ KML</a>
      </div>
      <p className="muted small">GPX works with Garmin, Komoot, OsmAnd, Organic Maps, Strava and most nav apps. KML imports into Google My Maps and Google Earth for the exact path.</p>
    </section>
  );
}

function ShareSheet({ route, fresh, onClose }: { route: Route; fresh: boolean; onClose: () => void }) {
  const url = shareUrl(route.shareId);
  const [copied, setCopied] = useState('');
  const maps = mapsLinkUrl(route.shareId);
  const title = `${route.name} — ${dist(route.distance)} ${modeLabel(route.mode).toLowerCase()} route`;
  // Like a WhatsApp location: the first link opens straight in their maps app.
  const text = `${title}\n🗺️ Open in maps: ${maps}\n▶ Route details & turn-by-turn: ${url}`;
  const copy = async (s: string, what: string) => {
    try { await navigator.clipboard.writeText(s); setCopied(what); } catch { prompt('Copy this link', s); }
  };
  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <h2>{fresh ? '✅ Route saved' : 'Share route'}</h2>
        {route.visibility === 'private' && <p className="banner warn">This route is private. Change it to “Link only” or “Public” so others can open the link.</p>}
        <span className="label">Opens in their maps app — Apple Maps on iPhone, Google Maps on Android</span>
        <div className="share-url"><input readOnly value={maps} onFocus={(e) => e.target.select()} /><button className="btn small" onClick={() => copy(maps, 'maps')}>{copied === 'maps' ? 'Copied' : 'Copy'}</button></div>
        <span className="label">Route page with map, notes and turn-by-turn navigation</span>
        <div className="share-url"><input readOnly value={url} onFocus={(e) => e.target.select()} /><button className="btn small" onClick={() => copy(url, 'link')}>{copied === 'link' ? 'Copied' : 'Copy'}</button></div>
        <div className="row">
          {'share' in navigator && (
            <button className="btn primary" onClick={() => navigator.share({ title: route.name, text }).catch(() => {})}>Share…</button>
          )}
          <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener">WhatsApp</a>
          <a className="btn" href={`sms:?&body=${encodeURIComponent(text)}`}>SMS</a>
          <a className="btn" href={`mailto:?subject=${encodeURIComponent(route.name)}&body=${encodeURIComponent(text)}`}>Email</a>
        </div>
        <p className="muted small">The message includes both links. You can also copy a link for one specific app:</p>
        <div className="row">
          <button className="btn small" onClick={() => copy(googleMapsUrl(route.path, route.mode), 'g')}>{copied === 'g' ? 'Copied' : 'Copy Google Maps link'}</button>
          <button className="btn small" onClick={() => copy(appleMapsUrl(route.path, route.mode), 'a')}>{copied === 'a' ? 'Copied' : 'Copy Apple Maps link'}</button>
        </div>
        <button className="btn" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}

function EditDialog({ route, onSaved, onClose }: { route: Route; onSaved: (r: Route) => void; onClose: () => void }) {
  const nav = useNavigate();
  const [name, setName] = useState(route.name);
  const [description, setDescription] = useState(route.description);
  const [visibility, setVisibility] = useState<Visibility>(route.visibility);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { onSaved(await api.updateRoute(route.id, { name, description, visibility })); }
    catch (e) { alert((e as Error).message); setBusy(false); }
  };
  const del = async () => {
    if (!confirm(`Delete “${route.name}”? Shared links will stop working.`)) return;
    await api.deleteRoute(route.id);
    nav('/routes');
  };
  return (
    <div className="modal">
      <div className="modal-card">
        <h2>Edit route</h2>
        <label>Name<input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></label>
        <label>Notes<textarea value={description} maxLength={2000} rows={3} onChange={(e) => setDescription(e.target.value)} /></label>
        <VisibilityPicker value={visibility} onChange={setVisibility} />
        <div className="row">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save}>Save</button>
        </div>
        <button className="link danger" onClick={del}>Delete route</button>
      </div>
    </div>
  );
}
