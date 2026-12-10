import { useSyncExternalStore } from 'react';

export type Settings = {
  units: 'metric' | 'imperial';
  voice: boolean;
  displayName: string;
  defaultMode: 'driving' | 'walking' | 'bicycling';
  defaultVisibility: 'public' | 'unlisted' | 'private';
};

const KEY = 'myway.settings';
const defaults: Settings = {
  units: /^en-(US|LR|MM)$/.test(navigator.language) ? 'imperial' : 'metric',
  voice: true,
  displayName: '',
  defaultMode: 'driving',
  defaultVisibility: 'unlisted',
};

let current: Settings = { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
const listeners = new Set<() => void>();

export function getSettings() {
  return current;
}
export function setSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  localStorage.setItem(KEY, JSON.stringify(current));
  listeners.forEach((l) => l());
}
export function useSettings(): Settings {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => current,
  );
}
