import { useSettings, setSettings } from '../lib/settings.ts';
import { ModePicker, VisibilityPicker } from '../components/Pickers.tsx';
import { speak } from '../lib/voice.ts';

export function SettingsPage() {
  const s = useSettings();
  return (
    <div className="page">
      <h1>Settings</h1>
      <section className="panel">
        <label>Your name (shown on reviews)
          <input value={s.displayName} maxLength={60} placeholder="Anonymous traveller" onChange={(e) => setSettings({ displayName: e.target.value })} />
        </label>
        <div>
          <span className="label">Units</span>
          <div className="seg">
            <button className={s.units === 'metric' ? 'on' : ''} onClick={() => setSettings({ units: 'metric' })}>Kilometres</button>
            <button className={s.units === 'imperial' ? 'on' : ''} onClick={() => setSettings({ units: 'imperial' })}>Miles</button>
          </div>
        </div>
        <label className="check">
          <input type="checkbox" checked={s.voice} onChange={(e) => setSettings({ voice: e.target.checked })} /> Voice guidance while navigating
          <button className="link" type="button" onClick={() => speak('In 200 metres, turn right onto Main Street', true)}>Test</button>
        </label>
        <div><span className="label">Default travel mode</span><ModePicker value={s.defaultMode} onChange={(defaultMode) => setSettings({ defaultMode })} /></div>
        <div><span className="label">New routes are</span><VisibilityPicker value={s.defaultVisibility} onChange={(defaultVisibility) => setSettings({ defaultVisibility })} /></div>
      </section>
      <section className="panel muted small">
        <p>Your routes and reviews are tied to this device — no account needed. Clearing your browser data will lose access to editing them (shared links keep working).</p>
        <p>Maps © OpenStreetMap contributors. Business info from Google. Routing by OSRM.</p>
      </section>
    </div>
  );
}
