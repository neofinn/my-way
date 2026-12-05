// GPS track recorder. Lives outside React so recording continues while the
// user moves between screens, and is persisted so a reload doesn't lose it.

import { useSyncExternalStore } from 'react';
import { haversine, type TrackPoint } from '../../../shared/geo.ts';

export type RecorderState = {
  status: 'idle' | 'recording' | 'paused';
  points: TrackPoint[];
  distance: number;
  startedAt: number | null;
  /** ms spent paused, excluded from moving time */
  pausedMs: number;
  pausedAt: number | null;
  last: (TrackPoint & { speed: number | null; heading: number | null }) | null;
  error: string | null;
};

const KEY = 'myway.recording';
const MAX_ACCURACY_M = 50;
const MAX_SPEED_MS = 85; // ~300 km/h: anything faster is a GPS glitch

const empty: RecorderState = {
  status: 'idle', points: [], distance: 0, startedAt: null, pausedMs: 0, pausedAt: null, last: null, error: null,
};

let state: RecorderState = load();
let watchId: number | null = null;
let wakeLock: WakeLockSentinel | null = null;
const listeners = new Set<() => void>();

function load(): RecorderState {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && Array.isArray(s.points)) return { ...empty, ...s, last: null, error: null };
  } catch { /* ignore */ }
  return empty;
}

let saveTimer: number | undefined;
function set(patch: Partial<RecorderState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    if (state.status === 'idle' && !state.points.length) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify({ ...state, last: null }));
  }, 500);
}

function onPosition(pos: GeolocationPosition) {
  const { latitude: lat, longitude: lng, accuracy, altitude, speed, heading } = pos.coords;
  const p: TrackPoint = { lat, lng, t: pos.timestamp, acc: accuracy, alt: altitude };
  const last = { ...p, speed, heading };
  if (state.error) set({ error: null });
  if (state.status !== 'recording') return set({ last });

  const pts = state.points;
  const prev = pts[pts.length - 1];
  if (accuracy > MAX_ACCURACY_M && pts.length > 0) return set({ last });
  if (prev) {
    const d = haversine(prev, p);
    const dt = (p.t! - (prev.t ?? p.t!)) / 1000;
    // Ignore jitter while standing still, and impossible jumps.
    if (d < Math.max(3, accuracy / 2)) return set({ last });
    if (dt > 0 && d / dt > MAX_SPEED_MS) return set({ last });
    set({ points: [...pts, p], distance: state.distance + d, last, error: null });
  } else {
    set({ points: [p], last, error: null });
  }
}

function onError(err: GeolocationPositionError) {
  // Transient errors between good fixes are common; only surface persistent ones.
  if (err.code !== err.PERMISSION_DENIED && state.last && Date.now() - (state.last.t ?? 0) < 15_000) return;
  const msg = err.code === err.PERMISSION_DENIED
    ? 'Location permission denied. Enable it in your browser settings to record routes.'
    : err.code === err.TIMEOUT ? 'Waiting for GPS signal…' : 'Location unavailable.';
  set({ error: msg });
}

async function holdWakeLock(on: boolean) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* not supported or denied */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.status === 'recording') {
    wakeLock = null;
    holdWakeLock(true);
  }
});

export function watch() {
  if (watchId != null || !('geolocation' in navigator)) {
    if (!('geolocation' in navigator)) set({ error: 'This device has no location support.' });
    return;
  }
  watchId = navigator.geolocation.watchPosition(onPosition, onError, {
    enableHighAccuracy: true, maximumAge: 0, timeout: 20_000,
  });
}

export const recorder = {
  start() {
    watch();
    holdWakeLock(true);
    // Seed with the current fix if it is fresh and accurate, so the route starts where you are.
    const l = state.last;
    const fresh = l && Date.now() - (l.t ?? 0) < 15_000 && (l.acc ?? 99) <= MAX_ACCURACY_M;
    const seed: TrackPoint[] = fresh ? [{ lat: l.lat, lng: l.lng, t: Date.now(), acc: l.acc, alt: l.alt }] : [];
    set({ ...empty, status: 'recording', startedAt: Date.now(), last: l, points: seed });
  },
  pause() {
    holdWakeLock(false);
    set({ status: 'paused', pausedAt: Date.now() });
  },
  resume() {
    watch();
    holdWakeLock(true);
    set({ status: 'recording', pausedMs: state.pausedMs + (Date.now() - (state.pausedAt ?? Date.now())), pausedAt: null });
  },
  /** Stop and hand back the track; caller decides whether to save or discard. */
  stop(): RecorderState {
    holdWakeLock(false);
    const final = { ...state, pausedMs: state.pausedMs + (state.pausedAt ? Date.now() - state.pausedAt : 0) };
    set({ status: 'paused', pausedAt: state.pausedAt ?? Date.now() });
    return final;
  },
  discard() {
    holdWakeLock(false);
    set({ ...empty, last: state.last });
  },
  /** Resume an interrupted recording after reload. */
  restoreIfNeeded() {
    if (state.status === 'recording') {
      watch();
      holdWakeLock(true);
    }
  },
};

export function useRecorder(): RecorderState {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state);
}

export function elapsedMs(s: RecorderState, now = Date.now()) {
  if (!s.startedAt) return 0;
  const end = s.pausedAt ?? now;
  return Math.max(0, end - s.startedAt - s.pausedMs);
}
