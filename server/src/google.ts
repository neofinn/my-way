// Google Maps Platform — Places API (New) client.
// Docs: https://developers.google.com/maps/documentation/places/web-service/op-overview
//
// The API key stays on the server. Place details are cached in memory only for
// a short time (Google's terms only allow place IDs to be stored indefinitely).

type Fetch = typeof fetch;

export const CATEGORIES = {
  food: { label: 'Food', query: 'restaurants' },
  coffee: { label: 'Coffee', query: 'coffee shops and cafes' },
  fuel: { label: 'Fuel', query: 'gas stations' },
  ev: { label: 'EV charging', query: 'EV charging stations' },
  grocery: { label: 'Groceries', query: 'grocery stores and supermarkets' },
  shopping: { label: 'Shopping', query: 'shops' },
  lodging: { label: 'Hotels', query: 'hotels' },
  sights: { label: 'Sights', query: 'tourist attractions' },
  pharmacy: { label: 'Pharmacy', query: 'pharmacies' },
} as const;
export type Category = keyof typeof CATEGORIES;
export const isCategory = (c: unknown): c is Category => typeof c === 'string' && c in CATEGORIES;

export type PlaceSummary = {
  id: string;
  name: string;
  address: string;
  location: { lat: number; lng: number };
  rating: number | null;
  ratingCount: number;
  priceLevel: string | null;
  type: string | null;
  openNow: boolean | null;
  googleMapsUri: string | null;
  photo: string | null; // photo resource name, fetch through /api/places/photo
};

export type PlaceDetails = PlaceSummary & {
  phone: string | null;
  internationalPhone: string | null;
  website: string | null;
  businessStatus: string | null;
  summary: string | null;
  hours: string[] | null;
  photos: { name: string; attributions: { name: string; uri: string }[] }[];
  googleReviews: {
    author: string;
    authorUri: string | null;
    authorPhoto: string | null;
    rating: number;
    text: string;
    when: string; // relative, e.g. "2 weeks ago"
    publishTime: string | null;
  }[];
  features: string[];
};

const BASE = 'https://places.googleapis.com/v1';

const SUMMARY_FIELDS = [
  'id', 'displayName', 'formattedAddress', 'shortFormattedAddress', 'location', 'rating',
  'userRatingCount', 'priceLevel', 'primaryTypeDisplayName', 'currentOpeningHours.openNow',
  'googleMapsUri', 'photos',
];
const DETAIL_FIELDS = [
  ...SUMMARY_FIELDS, 'nationalPhoneNumber', 'internationalPhoneNumber', 'websiteUri',
  'businessStatus', 'editorialSummary', 'regularOpeningHours.weekdayDescriptions', 'reviews',
  'takeout', 'delivery', 'dineIn', 'outdoorSeating', 'servesVegetarianFood', 'goodForChildren',
  'allowsDogs', 'restroom', 'accessibilityOptions', 'parkingOptions', 'paymentOptions',
];

export class GoogleError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

class TTLCache<V> {
  private m = new Map<string, { v: V; exp: number }>();
  private ttlMs: number;
  private max: number;
  constructor(ttlMs: number, max = 2000) {
    this.ttlMs = ttlMs;
    this.max = max;
  }
  get(k: string): V | undefined {
    const e = this.m.get(k);
    if (!e) return undefined;
    if (e.exp < Date.now()) {
      this.m.delete(k);
      return undefined;
    }
    return e.v;
  }
  set(k: string, v: V) {
    if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value!);
    this.m.set(k, { v, exp: Date.now() + this.ttlMs });
  }
}

const pick = <T>(v: T | undefined | null): T | null => (v === undefined ? null : v);

function toSummary(p: any): PlaceSummary {
  return {
    id: p.id,
    name: p.displayName?.text ?? 'Unnamed place',
    address: p.shortFormattedAddress ?? p.formattedAddress ?? '',
    location: { lat: p.location?.latitude, lng: p.location?.longitude },
    rating: pick(p.rating),
    ratingCount: p.userRatingCount ?? 0,
    priceLevel: pick(p.priceLevel),
    type: p.primaryTypeDisplayName?.text ?? null,
    openNow: pick(p.currentOpeningHours?.openNow),
    googleMapsUri: pick(p.googleMapsUri),
    photo: p.photos?.[0]?.name ?? null,
  };
}

const FEATURE_FLAGS: [string, string][] = [
  ['dineIn', 'Dine-in'], ['takeout', 'Takeout'], ['delivery', 'Delivery'],
  ['outdoorSeating', 'Outdoor seating'], ['servesVegetarianFood', 'Vegetarian options'],
  ['goodForChildren', 'Good for kids'], ['allowsDogs', 'Dogs allowed'], ['restroom', 'Restroom'],
];

function toDetails(p: any): PlaceDetails {
  const features = FEATURE_FLAGS.filter(([k]) => p[k] === true).map(([, l]) => l);
  if (p.accessibilityOptions?.wheelchairAccessibleEntrance) features.push('Wheelchair accessible');
  if (p.parkingOptions?.freeParkingLot || p.parkingOptions?.freeStreetParking) features.push('Free parking');
  if (p.paymentOptions?.acceptsNfc) features.push('Contactless pay');
  return {
    ...toSummary(p),
    phone: pick(p.nationalPhoneNumber),
    internationalPhone: pick(p.internationalPhoneNumber),
    website: pick(p.websiteUri),
    businessStatus: pick(p.businessStatus),
    summary: p.editorialSummary?.text ?? null,
    hours: p.regularOpeningHours?.weekdayDescriptions ?? null,
    photos: (p.photos ?? []).slice(0, 8).map((ph: any) => ({
      name: ph.name,
      attributions: (ph.authorAttributions ?? []).map((a: any) => ({ name: a.displayName, uri: a.uri })),
    })),
    googleReviews: (p.reviews ?? []).map((r: any) => ({
      author: r.authorAttribution?.displayName ?? 'Google user',
      authorUri: pick(r.authorAttribution?.uri),
      authorPhoto: pick(r.authorAttribution?.photoUri),
      rating: r.rating,
      text: r.text?.text ?? r.originalText?.text ?? '',
      when: r.relativePublishTimeDescription ?? '',
      publishTime: pick(r.publishTime),
    })),
    features,
  };
}

export class GooglePlaces {
  private details = new TTLCache<PlaceDetails>(60 * 60 * 1000);
  private photos = new TTLCache<string>(30 * 60 * 1000);

  private key: string | undefined;
  private fetchFn: Fetch;
  constructor(key: string | undefined, fetchFn: Fetch = fetch) {
    this.key = key;
    this.fetchFn = fetchFn;
  }

  get enabled() {
    return !!this.key;
  }

  private async call(url: string, init: RequestInit & { fields?: string[] } = {}) {
    if (!this.key) throw new GoogleError(503, 'Google Places is not configured on this server');
    const headers: Record<string, string> = {
      'X-Goog-Api-Key': this.key,
      'Content-Type': 'application/json',
    };
    if (init.fields) headers['X-Goog-FieldMask'] = init.fields.join(',');
    const res = await this.fetchFn(url, { ...init, headers });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new GoogleError(res.status === 404 ? 404 : 502, body?.error?.message ?? `Google API error ${res.status}`);
    return body;
  }

  /**
   * Text Search (New) with searchAlongRouteParameters: finds businesses of a
   * category near an encoded polyline (precision 5).
   */
  async searchAlongRoute(encodedPolyline: string, category: Category, max = 20): Promise<PlaceSummary[]> {
    const body = await this.call(`${BASE}/places:searchText`, {
      method: 'POST',
      fields: SUMMARY_FIELDS.map((f) => `places.${f}`),
      body: JSON.stringify({
        textQuery: CATEGORIES[category].query,
        pageSize: Math.min(20, max),
        searchAlongRouteParameters: { polyline: { encodedPolyline } },
      }),
    });
    return (body.places ?? []).map(toSummary);
  }

  async getDetails(placeId: string, lang?: string): Promise<PlaceDetails> {
    if (!/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) throw new GoogleError(400, 'Invalid place id');
    const ck = `${placeId}|${lang ?? ''}`;
    const hit = this.details.get(ck);
    if (hit) return hit;
    const q = lang ? `?languageCode=${encodeURIComponent(lang)}` : '';
    const body = await this.call(`${BASE}/places/${placeId}${q}`, { fields: DETAIL_FIELDS });
    const d = toDetails(body);
    this.details.set(ck, d);
    return d;
  }

  /** Resolve a photo resource name to a short-lived image URL (no key in it). */
  async photoUrl(name: string, maxWidth = 800): Promise<string> {
    if (!/^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/.test(name)) throw new GoogleError(400, 'Invalid photo name');
    const ck = `${name}|${maxWidth}`;
    const hit = this.photos.get(ck);
    if (hit) return hit;
    const body = await this.call(
      `${BASE}/${name}/media?maxWidthPx=${Math.max(64, Math.min(1600, maxWidth))}&skipHttpRedirect=true`,
    );
    if (!body.photoUri) throw new GoogleError(502, 'No photo returned');
    this.photos.set(ck, body.photoUri);
    return body.photoUri;
  }
}
