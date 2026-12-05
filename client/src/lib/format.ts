import { formatDistance as fd, formatDuration } from '../../../shared/geo.ts';
import { getSettings } from './settings.ts';

export const dist = (m: number) => fd(m, getSettings().units);
export const dur = formatDuration;
export function speed(ms: number | null | undefined) {
  if (ms == null || !Number.isFinite(ms)) return '–';
  return getSettings().units === 'imperial' ? `${(ms * 2.23694).toFixed(0)} mph` : `${(ms * 3.6).toFixed(0)} km/h`;
}
export function clock(ms: number) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${h ? h + ':' : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(sec).padStart(2, '0')}`;
}
export function eta(secondsFromNow: number) {
  return new Date(Date.now() + secondsFromNow * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
export function date(ts: number) {
  return new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}
export const modeIcon = (m: string) => ({ driving: '🚗', walking: '🚶', bicycling: '🚲' })[m] ?? '📍';
export const modeLabel = (m: string) => ({ driving: 'Drive', walking: 'Walk', bicycling: 'Cycle' })[m] ?? m;
export const stars = (r: number | null) => (r == null ? '' : '★'.repeat(Math.round(r)) + '☆'.repeat(5 - Math.round(r)));
