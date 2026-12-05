import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MapView, RouteLine, UserDot, Follow, FitBounds, AutoResize } from '../components/MapView.tsx';
import { recorder, useRecorder, watch, elapsedMs, type RecorderState } from '../lib/recorder.ts';
import { api, type Mode, type Visibility } from '../lib/api.ts';
import { dist, clock, speed } from '../lib/format.ts';
import { useSettings } from '../lib/settings.ts';
import { ModePicker, VisibilityPicker } from '../components/Pickers.tsx';

export function RecordPage() {
  const rec = useRecorder();
  const [follow, setFollow] = useState(true);
  const [saving, setSaving] = useState<RecorderState | null>(null);
  const [, tick] = useState(0);

  useEffect(() => { watch(); }, []);
  useEffect(() => {
    if (rec.status !== 'recording') return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [rec.status]);

  const here = rec.last;
  const elapsed = elapsedMs(rec);
  const avg = elapsed > 0 ? rec.distance / (elapsed / 1000) : null;

  return (
    <div className="page-map">
      <MapView center={here ?? undefined} zoom={here ? 16 : 2}>
        <AutoResize />
        {rec.points.length > 1 && <RouteLine path={rec.points} color="#cf222e" />}
        {here && <UserDot point={here} heading={here.heading} />}
        <Follow point={here} enabled={follow && rec.status !== 'paused'} />
        {!here && rec.points.length > 1 && <FitBounds points={rec.points} />}
      </MapView>

      {!follow && here && (
        <button className="fab recenter" onClick={() => setFollow(true)} aria-label="Re-centre">◎</button>
      )}

      <div className="sheet record-sheet" onPointerDown={() => setFollow(true)}>
        {rec.error && <p className="banner warn">{rec.error}</p>}
        {rec.status === 'idle' ? (
          <>
            <h1 className="brand">My Way</h1>
            <p className="muted">Record the route you take, then share it so anyone can follow it — in My Way, Google Maps or Apple Maps.</p>
            <button className="btn primary big" onClick={() => recorder.start()} disabled={!here && !!rec.error}>
              ⏺ Start recording
            </button>
            {!here && !rec.error && <p className="muted small center">Getting your location…</p>}
          </>
        ) : (
          <>
            <div className="stats">
              <Stat label="Distance" value={dist(rec.distance)} />
              <Stat label="Time" value={clock(elapsed)} />
              <Stat label="Speed" value={speed(here?.speed)} />
              <Stat label="Avg" value={speed(avg)} />
            </div>
            <div className="row">
              {rec.status === 'recording' ? (
                <button className="btn" onClick={() => recorder.pause()}>⏸ Pause</button>
              ) : (
                <button className="btn" onClick={() => recorder.resume()}>▶ Resume</button>
              )}
              <button className="btn danger" onClick={() => setSaving(recorder.stop())}>⏹ Finish</button>
            </div>
            <p className="muted small center">
              {rec.status === 'recording' ? '● Recording — keep this screen open for best accuracy' : 'Paused'} · {rec.points.length} points
            </p>
          </>
        )}
      </div>

      {saving && <SaveDialog state={saving} onClose={() => setSaving(null)} />}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="stat"><b>{value}</b><span>{label}</span></div>;
}

function guessMode(s: RecorderState): Mode {
  const secs = elapsedMs(s) / 1000;
  const v = secs > 0 ? s.distance / secs : 0;
  return v > 7 ? 'driving' : v > 2.5 ? 'bicycling' : 'walking';
}

function SaveDialog({ state, onClose }: { state: RecorderState; onClose: () => void }) {
  const settings = useSettings();
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState<Mode>(() => guessMode(state));
  const [visibility, setVisibility] = useState<Visibility>(settings.defaultVisibility);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const tooShort = state.points.length < 2;

  async function save() {
    setBusy(true);
    setError('');
    try {
      const r = await api.createRoute({ name, description, mode, visibility, points: state.points });
      recorder.discard();
      nav(`/r/${r.shareId}?saved=1`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="modal" role="dialog" aria-modal="true">
      <div className="modal-card">
        <h2>Save route</h2>
        <p className="muted">{dist(state.distance)} · {clock(elapsedMs(state))} · {state.points.length} points</p>
        {tooShort ? (
          <p className="banner warn">Not enough of a route was recorded yet. Keep moving and try again.</p>
        ) : (
          <>
            <label>Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sunday coast ride" maxLength={120} autoFocus /></label>
            <label>Notes<textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Tips for anyone following this route" maxLength={2000} rows={3} /></label>
            <ModePicker value={mode} onChange={setMode} />
            <VisibilityPicker value={visibility} onChange={setVisibility} />
          </>
        )}
        {error && <p className="banner warn">{error}</p>}
        <div className="row">
          <button className="btn" onClick={() => { recorder.resume(); onClose(); }}>Keep recording</button>
          {!tooShort && <button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>}
        </div>
        <button className="link danger" onClick={() => { if (confirm('Discard this recording?')) { recorder.discard(); onClose(); } }}>
          Discard recording
        </button>
      </div>
    </div>
  );
}
