// Pure geo helpers shared by the client and the server. No dependencies.

export type LatLng = { lat: number; lng: number };
export type TrackPoint = LatLng & { t?: number; alt?: number | null; acc?: number | null };

const R = 6371008.8; // mean Earth radius in metres
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

/** Great-circle distance in metres. */
export function haversine(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Initial bearing from a to b, degrees 0..360 (0 = north). */
export function bearing(a: LatLng, b: LatLng): number {
  const φ1 = toRad(a.lat);
  const φ2 = toRad(b.lat);
  const Δλ = toRad(b.lng - a.lng);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Total length of a path in metres. */
export function pathLength(points: LatLng[]): number {
  let d = 0;
  for (let i = 1; i < points.length; i++) d += haversine(points[i - 1], points[i]);
  return d;
}

/** Cumulative distance at each vertex. */
export function cumulative(points: LatLng[]): number[] {
  const out = new Array<number>(points.length);
  let d = 0;
  for (let i = 0; i < points.length; i++) {
    if (i > 0) d += haversine(points[i - 1], points[i]);
    out[i] = d;
  }
  return out;
}

// Local equirectangular projection (metres) around a reference point: accurate
// enough for the short segments we deal with and much cheaper than geodesics.
function project(p: LatLng, ref: LatLng): [number, number] {
  const x = toRad(p.lng - ref.lng) * Math.cos(toRad(ref.lat)) * R;
  const y = toRad(p.lat - ref.lat) * R;
  return [x, y];
}

export type Projection = {
  /** Distance in metres from the point to the path. */
  distance: number;
  /** Index of the segment start vertex. */
  index: number;
  /** Fraction along the segment, 0..1. */
  t: number;
  /** Distance along the path from its start to the projected point. */
  along: number;
  /** The nearest point on the path. */
  point: LatLng;
};

/** Nearest point on a polyline. `cum` may be passed to avoid recomputing. */
export function projectOnPath(p: LatLng, path: LatLng[], cum = cumulative(path)): Projection {
  if (path.length === 0) throw new Error('empty path');
  if (path.length === 1) {
    return { distance: haversine(p, path[0]), index: 0, t: 0, along: 0, point: path[0] };
  }
  let best: Projection | null = null;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const [bx, by] = project(b, a);
    const [px, py] = project(p, a);
    const len2 = bx * bx + by * by;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / len2));
    const dx = px - t * bx;
    const dy = py - t * by;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (!best || distance < best.distance) {
      const point = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
      best = { distance, index: i, t, along: cum[i] + (cum[i + 1] - cum[i]) * t, point };
    }
  }
  return best!;
}

/** Ramer–Douglas–Peucker simplification with a tolerance in metres. */
export function simplify<T extends LatLng>(points: T[], tolerance: number): T[] {
  if (points.length <= 2) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = -1;
    let idx = -1;
    const a = points[s];
    const [bx, by] = project(points[e], a);
    const len2 = bx * bx + by * by;
    for (let i = s + 1; i < e; i++) {
      const [px, py] = project(points[i], a);
      let d: number;
      if (len2 === 0) d = Math.hypot(px, py);
      else {
        const t = Math.max(0, Math.min(1, (px * bx + py * by) / len2));
        d = Math.hypot(px - t * bx, py - t * by);
      }
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > tolerance && idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Point at a given distance along the path. */
export function pointAlong(path: LatLng[], distance: number, cum = cumulative(path)): LatLng {
  if (distance <= 0) return path[0];
  const total = cum[cum.length - 1];
  if (distance >= total) return path[path.length - 1];
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= distance) lo = mid;
    else hi = mid;
  }
  const seg = cum[hi] - cum[lo];
  const t = seg === 0 ? 0 : (distance - cum[lo]) / seg;
  const a = path[lo];
  const b = path[hi];
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

/**
 * Pick up to `count` intermediate waypoints that best preserve the path's shape:
 * the most significant Douglas–Peucker vertices first, then the remaining slots
 * fill the largest gaps so the external router can't take a big shortcut.
 * Returned points exclude the start and end.
 */
export function pickWaypoints(path: LatLng[], count: number): LatLng[] {
  if (count <= 0 || path.length < 2) return [];
  const cum = cumulative(path);
  const total = cum[cum.length - 1];
  if (total === 0) return [];
  // Tag vertices with their along-distance so we can order them.
  const tagged = path.map((p, i) => ({ lat: p.lat, lng: p.lng, along: cum[i] }));
  let tol = Math.max(5, total / 2000);
  let simplified = simplify(tagged, tol);
  for (let i = 0; i < 40 && simplified.length > count + 2; i++) {
    tol *= 1.5;
    simplified = simplify(tagged, tol);
  }
  const alongs = simplified.map((p) => p.along);
  while (alongs.length < count + 2) {
    let gap = -1, at = 0;
    for (let i = 1; i < alongs.length; i++) {
      if (alongs[i] - alongs[i - 1] > gap) { gap = alongs[i] - alongs[i - 1]; at = i; }
    }
    alongs.splice(at, 0, (alongs[at - 1] + alongs[at]) / 2);
  }
  return alongs.slice(1, -1).map((d) => pointAlong(path, d, cum));
}

/** Evenly spaced sample points along a path (used for searching businesses). */
export function samplePath(path: LatLng[], spacing: number, max = 25): LatLng[] {
  if (path.length === 0) return [];
  const total = pathLength(path);
  const n = Math.min(max, Math.max(1, Math.floor(total / spacing) + 1));
  const cum = cumulative(path);
  if (n === 1) return [pointAlong(path, total / 2, cum)];
  const out: LatLng[] = [];
  for (let i = 0; i < n; i++) out.push(pointAlong(path, (total * i) / (n - 1), cum));
  return out;
}

export function bounds(points: LatLng[]) {
  let south = 90, north = -90, west = 180, east = -180;
  for (const p of points) {
    if (p.lat < south) south = p.lat;
    if (p.lat > north) north = p.lat;
    if (p.lng < west) west = p.lng;
    if (p.lng > east) east = p.lng;
  }
  return { south, west, north, east };
}

// ---------------------------------------------------------------------------
// Encoded polyline (Google format, precision 5). Compact for URLs & storage.

export function encodePolyline(points: LatLng[], precision = 5): string {
  const f = 10 ** precision;
  let lastLat = 0, lastLng = 0, out = '';
  const enc = (v: number) => {
    v = v < 0 ? ~(v << 1) : v << 1;
    let s = '';
    while (v >= 0x20) {
      s += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    return s + String.fromCharCode(v + 63);
  };
  for (const p of points) {
    const lat = Math.round(p.lat * f);
    const lng = Math.round(p.lng * f);
    out += enc(lat - lastLat) + enc(lng - lastLng);
    lastLat = lat;
    lastLng = lng;
  }
  return out;
}

export function decodePolyline(str: string, precision = 5): LatLng[] {
  const f = 10 ** precision;
  const out: LatLng[] = [];
  let i = 0, lat = 0, lng = 0;
  const next = () => {
    let result = 0, shift = 0, b: number;
    do {
      b = str.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < str.length) {
    lat += next();
    lng += next();
    out.push({ lat: lat / f, lng: lng / f });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Links that open a route in other map apps.

export type TravelMode = 'driving' | 'walking' | 'bicycling' | 'transit';

const fmt = (p: LatLng) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

/**
 * Google Maps directions URL (works on web, Android and iOS app).
 * Google allows up to 9 waypoints on desktop/app (3 in some mobile browsers).
 */
export function googleMapsUrl(path: LatLng[], mode: TravelMode = 'driving', waypoints = 8): string {
  const origin = path[0];
  const dest = path[path.length - 1];
  const wps = pickWaypoints(path, Math.min(9, waypoints));
  const q = new URLSearchParams({
    api: '1',
    origin: fmt(origin),
    destination: fmt(dest),
    travelmode: mode,
  });
  if (wps.length) q.set('waypoints', wps.map(fmt).join('|'));
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}

/**
 * Apple Maps directions URL. Uses the multi-stop `directions` format
 * (iOS 18.4+/macOS 15.4+); older versions fall back to start → end.
 */
export function appleMapsUrl(path: LatLng[], mode: TravelMode = 'driving', waypoints = 8): string {
  const origin = path[0];
  const dest = path[path.length - 1];
  const wps = pickWaypoints(path, Math.min(14, waypoints));
  const q = new URLSearchParams();
  q.set('source', fmt(origin));
  for (const w of wps) q.append('waypoint', fmt(w));
  q.set('destination', fmt(dest));
  const m = { driving: 'driving', walking: 'walking', bicycling: 'cycling', transit: 'transit' }[mode];
  q.set('mode', m);
  return `https://maps.apple.com/directions?${q.toString()}`;
}

/** Legacy Apple Maps URL (start → end only) for older devices. */
export function appleMapsLegacyUrl(path: LatLng[], mode: TravelMode = 'driving'): string {
  const dirflg = { driving: 'd', walking: 'w', bicycling: 'd', transit: 'r' }[mode];
  return `https://maps.apple.com/?saddr=${fmt(path[0])}&daddr=${fmt(path[path.length - 1])}&dirflg=${dirflg}`;
}

/** Waze only supports a single destination. */
export function wazeUrl(path: LatLng[]): string {
  return `https://waze.com/ul?ll=${fmt(path[path.length - 1])}&navigate=yes`;
}

/** geo: URI for the generic "open in any map app" chooser on Android. */
export function geoUri(p: LatLng, label?: string): string {
  return `geo:${fmt(p)}?q=${fmt(p)}${label ? `(${encodeURIComponent(label)})` : ''}`;
}

// ---------------------------------------------------------------------------
// File exports. GPX imports into most nav apps; KML imports into Google My Maps / Earth.

const esc = (s: string) =>
  s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);

export function toGPX(name: string, points: TrackPoint[], description = ''): string {
  const pts = points
    .map((p) => {
      const ele = p.alt != null ? `<ele>${p.alt.toFixed(1)}</ele>` : '';
      const time = p.t ? `<time>${new Date(p.t).toISOString()}</time>` : '';
      return `      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lng.toFixed(7)}">${ele}${time}</trkpt>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="My Way" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(name)}</name><desc>${esc(description)}</desc></metadata>
  <trk>
    <name>${esc(name)}</name>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>
`;
}

export function toKML(name: string, points: LatLng[], description = ''): string {
  const coords = points.map((p) => `${p.lng.toFixed(7)},${p.lat.toFixed(7)},0`).join(' ');
  const s = points[0];
  const e = points[points.length - 1];
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${esc(name)}</name>
    <description>${esc(description)}</description>
    <Style id="route"><LineStyle><color>ffe5772b</color><width>5</width></LineStyle></Style>
    <Placemark><name>${esc(name)}</name><styleUrl>#route</styleUrl>
      <LineString><tessellate>1</tessellate><coordinates>${coords}</coordinates></LineString>
    </Placemark>
    <Placemark><name>Start</name><Point><coordinates>${s.lng},${s.lat},0</coordinates></Point></Placemark>
    <Placemark><name>End</name><Point><coordinates>${e.lng},${e.lat},0</coordinates></Point></Placemark>
  </Document>
</kml>
`;
}

// ---------------------------------------------------------------------------
// Formatting

export function formatDistance(m: number, units: 'metric' | 'imperial' = 'metric'): string {
  if (units === 'imperial') {
    const ft = m * 3.28084;
    if (ft < 1000) return `${Math.round(ft / 10) * 10} ft`;
    const mi = m / 1609.344;
    return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
  }
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  const km = m / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

export function formatDuration(sec: number): string {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min`;
  return `${sec} s`;
}
