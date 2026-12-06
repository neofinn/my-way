import type { LatLng, TrackPoint, TravelMode } from '../../../shared/geo.ts';

export type Mode = Exclude<TravelMode, 'transit'>;
export type Visibility = 'public' | 'unlisted' | 'private';

export type Route = {
  id: string;
  shareId: string;
  name: string;
  description: string;
  mode: Mode;
  visibility: Visibility;
  path: LatLng[];
  track?: TrackPoint[];
  distance: number;
  duration: number;
  start: LatLng;
  end: LatLng;
  startedAt: number | null;
  endedAt: number | null;
  views: number;
  createdAt: number;
  isOwner: boolean;
};

export type Community = { rating: number | null; count: number };

export type PlaceSummary = {
  id: string;
  name: string;
  address: string;
  location: LatLng;
  rating: number | null;
  ratingCount: number;
  priceLevel: string | null;
  type: string | null;
  openNow: boolean | null;
  googleMapsUri: string | null;
  photo: string | null;
  alongM: number;
  offRouteM: number;
  community: Community;
};

export type PlaceDetails = Omit<PlaceSummary, 'alongM' | 'offRouteM'> & {
  phone: string | null;
  internationalPhone: string | null;
  website: string | null;
  businessStatus: string | null;
  summary: string | null;
  hours: string[] | null;
  photos: { name: string; attributions: { name: string; uri: string }[] }[];
  googleReviews: {
    author: string; authorUri: string | null; authorPhoto: string | null;
    rating: number; text: string; when: string;
  }[];
  features: string[];
};

export type Review = {
  id: string;
  author: string;
  rating: number;
  text: string;
  createdAt: number;
  mine: boolean;
  route: { shareId: string; name: string } | null;
};

export type Step = {
  distance: number;
  duration: number;
  name: string;
  ref: string | null;
  destinations: string | null;
  exits: string | null;
  rotaryName: string | null;
  mode: string;
  geometry: string;
  maneuver: {
    type: string;
    modifier: string | null;
    exit: number | null;
    location: LatLng;
    bearingAfter: number;
  };
};

export type Directions = {
  distance: number;
  duration: number;
  geometry: string;
  legs: { distance: number; duration: number; steps: Step[] }[];
};

export type Config = { googlePlaces: boolean; categories: { id: string; label: string }[] };

/** Anonymous device identity: owns the routes and reviews created on this device. */
export function ownerToken(): string {
  let t = localStorage.getItem('myway.owner');
  if (!t) {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    t = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    localStorage.setItem('myway.owner', t);
  }
  return t;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function req<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-Owner-Token': ownerToken(), ...init.headers },
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`);
  return body as T;
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const api = {
  config: () => req<Config>('/api/config'),
  createRoute: (b: { name: string; description: string; mode: Mode; visibility: Visibility; points: TrackPoint[] }) =>
    req<Route>('/api/routes', json('POST', b)),
  myRoutes: () => req<Route[]>('/api/routes'),
  explore: () => req<Route[]>('/api/explore'),
  route: (id: string, track = false) => req<Route>(`/api/routes/${encodeURIComponent(id)}${track ? '?track=1' : ''}`),
  updateRoute: (id: string, b: Partial<Pick<Route, 'name' | 'description' | 'mode' | 'visibility'>>) =>
    req<Route>(`/api/routes/${id}`, json('PATCH', b)),
  deleteRoute: (id: string) => req<void>(`/api/routes/${id}`, { method: 'DELETE' }),
  places: (id: string, category: string) =>
    req<{ enabled: boolean; places: PlaceSummary[] }>(`/api/routes/${encodeURIComponent(id)}/places?category=${category}`),
  place: (placeId: string) => req<PlaceDetails & { community: Community }>(`/api/places/${placeId}?lang=${navigator.language}`),
  reviews: (placeId: string) => req<Review[]>(`/api/places/${placeId}/reviews`),
  postReview: (placeId: string, b: { rating: number; text: string; author: string; routeId?: string }) =>
    req<Review>(`/api/places/${placeId}/reviews`, json('POST', b)),
  deleteReview: (id: string) => req<void>(`/api/reviews/${id}`, { method: 'DELETE' }),
  directions: (coords: LatLng[], mode: Mode) =>
    req<Directions>(
      `/api/directions?mode=${mode}&coords=${coords.map((c) => `${c.lng.toFixed(6)},${c.lat.toFixed(6)}`).join(';')}`,
    ),
};

export const photoUrl = (name: string, w = 600) => `/api/places/photo?name=${encodeURIComponent(name)}&w=${w}`;
export const gpxUrl = (id: string) => `/api/routes/${encodeURIComponent(id)}/gpx`;
export const kmlUrl = (id: string) => `/api/routes/${encodeURIComponent(id)}/kml`;
export const shareUrl = (shareId: string) => `${location.origin}/r/${shareId}`;
/** Short link that opens straight in the recipient's own maps app (like a WhatsApp location). */
export const mapsLinkUrl = (shareId: string) => `${location.origin}/m/${shareId}`;
