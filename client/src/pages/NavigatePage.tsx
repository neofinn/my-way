import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { MapView, RouteLine, Endpoints, FitBounds, Follow, UserDot, AutoResize } from '../components/MapView.tsx';
import { api, type Mode, type Route } from '../lib/api.ts';
import { Navigator, planFromDirections, planFromTrack, followWaypoints, instruction, arrow, type NavPlan, type NavUpdate } from '../lib/navigation.ts';
import { projectOnPath, googleMapsUrl, appleMapsUrl, type LatLng } from '../../../shared/geo.ts';
import { dist, dur, eta, speed } from '../lib/format.ts';
import { speak, stopSpeaking } from '../lib/voice.ts';
import { useSettings, setSettings } from '../lib/settings.ts';
import { ModePicker } from '../components/Pickers.tsx';

type Fix = LatLng & { acc: number; heading: number | null; speed: number | null; t: number };

function useGeolocation(active: boolean) {
  const [fix, setFix] = useState<Fix | null>(null);
  const [error, setError] = useState('');
  const lastFixAt = useRef(0);
  useEffect(() => {
    if (!active || !('geolocation' in navigator)) return;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setError('');
        lastFixAt.current = Date.now();
        setFix({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, heading: p.coords.heading, speed: p.coords.speed, t: p.timestamp });
      },
      (e) => {
        if (e.code === e.PERMISSION_DENIED) setError('Location permission is needed to navigate.');
        else if (Date.now() - lastFixAt.current > 15_000) setError('Searching for GPS…');
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [active]);
  return { fix, error };
}

function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const get = () => navigator.wakeLock.request('screen').then((l) => (lock = l), () => {});
    get();
    const vis = () => document.visibilityState === 'visible' && get();
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); lock?.release(); };
  }, [on]);
}

export function NavigatePage() {
  const { id = '' } = useParams();
  const settings = useSettings();
  const [route, setRoute] = useState<Route | null>(null);
  const [loadError, setLoadError] = useState('');
  const [mode, setMode] = useState<Mode>('driving');
  const [phase, setPhase] = useState<'preview' | 'planning' | 'active' | 'arrived'>('preview');
  const [plan, setPlan] = useState<NavPlan | null>(null);
  const [planNote, setPlanNote] = useState('');
  const [u, setU] = useState<NavUpdate | null>(null);
  const [follow, setFollow] = useState(true);
  const [rerouting, setRerouting] = useState(false);
  const navRef = useRef<Navigator | null>(null);
  const progressRef = useRef(0); // furthest point reached on the *recorded* route
  const lastReroute = useRef(0);
  const { fix, error: gpsError } = useGeolocation(true);
  useWakeLock(phase === 'active');

  useEffect(() => {
    api.route(id).then((r) => { setRoute(r); setMode(r.mode); }, (e) => setLoadError(e.message));
    return () => stopSpeaking();
  }, [id]);

  const buildPlan = useCallback(async (here: LatLng | null, fromAlong: number): Promise<NavPlan> => {
    if (!route) throw new Error('no route');
    try {
      const d = await api.directions(followWaypoints(route.path, here, 23, fromAlong), mode);
      setPlanNote('');
      return planFromDirections(d);
    } catch {
      // Offline or routing server unavailable: guide along the recorded track itself.
      setPlanNote('Turn-by-turn street names unavailable — guiding along the recorded track.');
      return planFromTrack(route.path, mode);
    }
  }, [route, mode]);

  const start = async () => {
    setPhase('planning');
    const p = await buildPlan(fix, 0);
    navRef.current = new Navigator(p, mode, settings.units);
    progressRef.current = 0;
    setPlan(p);
    setPhase('active');
    setFollow(true);
    if (fix) setU(navRef.current.update(fix, fix.acc));
  };

  // Feed GPS fixes into the navigator.
  useEffect(() => {
    const nav = navRef.current;
    if (!fix || !nav || !route || phase !== 'active') return;
    const proj = projectOnPath(fix, route.path);
    if (proj.distance < 60) progressRef.current = Math.max(progressRef.current, proj.along);
    const upd = nav.update(fix, fix.acc);
    setU(upd);
    if (upd.speak) speak(upd.speak);
    if (upd.arrived) {
      setPhase('arrived');
      return;
    }
    if (upd.isOffRoute && !rerouting && Date.now() - lastReroute.current > 15_000) {
      lastReroute.current = Date.now();
      setRerouting(true);
      speak('Rerouting');
      buildPlan(fix, progressRef.current).then((p) => {
        navRef.current = new Navigator(p, mode, settings.units);
        setPlan(p);
        setRerouting(false);
      });
    }
  }, [fix, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  const steps = plan?.steps ?? [];
  const upcoming = useMemo(() => (u ? steps.slice(u.stepIndex + 1, u.stepIndex + 6) : []), [u, steps]);

  if (loadError) return <div className="page"><p className="banner warn">{loadError}</p><Link to="/" className="btn">Home</Link></div>;
  if (!route) return <div className="page"><p className="muted center">Loading…</p></div>;

  const next = u?.next;
  const geometry = plan?.geometry ?? route.path;
  const passedIdx = u && plan ? plan.cum.findIndex((c) => c > u.along) : 0;
  const travelled = u && plan ? plan.geometry.slice(0, passedIdx < 0 ? plan.geometry.length : Math.max(1, passedIdx)) : [];

  return (
    <div className="nav-page">
      <MapView center={fix ?? route.start} zoom={16} className="map nav-map">
        <AutoResize />
        {phase !== 'active' && <FitBounds points={fix ? [...route.path, fix] : route.path} fitKey={phase} padding={60} />}
        <RouteLine path={route.path} color="#8c959f" weight={4} dashed={phase === 'active'} />
        {plan && <RouteLine path={geometry} color="#1f6feb" weight={7} />}
        {travelled.length > 0 && <RouteLine path={[...travelled, u!.snapped]} color="#8c959f" weight={7} />}
        <Endpoints start={route.start} end={route.end} />
        {fix && <UserDot point={u?.snapped ?? fix} heading={fix.heading} />}
        {phase === 'active' && <Follow point={u?.snapped ?? fix} enabled={follow} zoom={mode === 'driving' ? 17 : 18} />}
      </MapView>

      <div className="nav-top">
        {phase === 'active' && next && (
          <div className={`maneuver${rerouting ? ' dim' : ''}`}>
            <span className="arrow">{arrow(next)}</span>
            <div>
              <b className="dist">{dist(u!.distanceToNext)}</b>
              <span>{instruction(next)}</span>
            </div>
          </div>
        )}
        {rerouting && <div className="banner">Rerouting…</div>}
        {phase === 'active' && u?.isOffRoute && !rerouting && <div className="banner warn">Off route — head back to the blue line</div>}
        {planNote && phase === 'active' && <div className="banner small">{planNote}</div>}
        {gpsError && <div className="banner warn">{gpsError}</div>}
        {phase === 'active' && upcoming.length > 1 && (
          <details className="upcoming">
            <summary>Then: {arrow(upcoming[1])} {instruction(upcoming[1])}</summary>
            <ol>{upcoming.slice(1).map((s, i) => <li key={i}><span>{arrow(s)}</span> {instruction(s)} <span className="muted">· {dist(s.distance)}</span></li>)}</ol>
          </details>
        )}
      </div>

      {phase === 'active' && (
        <div className="nav-fabs">
          <button className="fab" onClick={() => setSettings({ voice: !settings.voice })} aria-label="Toggle voice">{settings.voice ? '🔊' : '🔇'}</button>
          <button className="fab" onClick={() => setFollow((f) => !f)} aria-label="Toggle follow">{follow ? '🗺️' : '◎'}</button>
        </div>
      )}

      <div className="sheet nav-bottom">
        {phase === 'preview' || phase === 'planning' ? (
          <>
            <h2>{route.name}</h2>
            <p className="muted small">{dist(route.distance)} recorded route{fix ? '' : ' · waiting for your location'}</p>
            <ModePicker value={mode} onChange={setMode} />
            <div className="row">
              <Link className="btn" to={`/r/${route.shareId}`}>Back</Link>
              <button className="btn primary big" onClick={start} disabled={phase === 'planning'}>
                {phase === 'planning' ? 'Planning…' : '▶ Start'}
              </button>
            </div>
            <p className="muted small">Prefer another app? <a href={googleMapsUrl(route.path, mode)} target="_blank" rel="noopener">Google Maps</a> · <a href={appleMapsUrl(route.path, mode)} target="_blank" rel="noopener">Apple Maps</a></p>
          </>
        ) : phase === 'arrived' ? (
          <>
            <h2>🏁 You’ve arrived</h2>
            <p className="muted">You followed “{route.name}”.</p>
            <div className="row">
              <Link className="btn primary" to={`/r/${route.shareId}`}>Rate places on this route</Link>
              <Link className="btn" to="/">Done</Link>
            </div>
          </>
        ) : (
          <div className="nav-summary">
            <div>
              <b>{u ? eta(u.remainingDuration) : '–'}</b>
              <span className="muted small">{u ? `${dur(u.remainingDuration)} · ${dist(u.remainingDistance)}` : ''}{fix?.speed != null ? ` · ${speed(fix.speed)}` : ''}</span>
            </div>
            <button className="btn danger" onClick={() => { stopSpeaking(); setPhase('preview'); setPlan(null); setU(null); navRef.current = null; }}>End</button>
          </div>
        )}
      </div>
    </div>
  );
}
