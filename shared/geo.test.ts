import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  haversine, bearing, pathLength, simplify, projectOnPath, pickWaypoints, samplePath,
  encodePolyline, decodePolyline, googleMapsUrl, appleMapsUrl, toGPX, toKML, formatDistance,
  formatDuration,
} from './geo.ts';

const A = { lat: 51.5007, lng: -0.1246 }; // Big Ben
const B = { lat: 48.8584, lng: 2.2945 }; // Eiffel Tower

test('haversine London→Paris ≈ 340 km', () => {
  const d = haversine(A, B);
  assert.ok(d > 335_000 && d < 345_000, String(d));
});

test('bearing east and north', () => {
  assert.ok(Math.abs(bearing({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }) - 90) < 1e-6);
  assert.ok(Math.abs(bearing({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })) < 1e-6);
});

// An L-shaped path with noise along the straight parts.
const L = [
  ...Array.from({ length: 50 }, (_, i) => ({ lat: 0 + (i % 2) * 1e-6, lng: i * 0.0001 })),
  ...Array.from({ length: 50 }, (_, i) => ({ lat: (i + 1) * 0.0001, lng: 49 * 0.0001 + (i % 2) * 1e-6 })),
];

test('simplify keeps the corner and drops noise', () => {
  const s = simplify(L, 2);
  assert.equal(s.length, 3);
  assert.deepEqual(s[1], L[49]);
});

test('projectOnPath finds distance and along', () => {
  const path = [{ lat: 0, lng: 0 }, { lat: 0, lng: 0.01 }];
  const p = projectOnPath({ lat: 0.0001, lng: 0.005 }, path);
  assert.ok(Math.abs(p.distance - 11.1) < 0.5, String(p.distance));
  assert.ok(Math.abs(p.along - pathLength(path) / 2) < 1);
  assert.equal(p.index, 0);
});

test('pickWaypoints returns the corner for an L, and even points for a line', () => {
  const w = pickWaypoints(L, 3);
  assert.ok(w.length >= 1 && w.length <= 3);
  assert.ok(w.some((p) => haversine(p, L[49]) < 1));
  const line = [{ lat: 0, lng: 0 }, { lat: 0, lng: 0.1 }];
  const even = pickWaypoints(line, 3);
  assert.equal(even.length, 3);
});

test('samplePath respects max', () => {
  assert.equal(samplePath(L, 1, 10).length, 10);
});

test('polyline round-trip', () => {
  const pts = [{ lat: 38.5, lng: -120.2 }, { lat: 40.7, lng: -120.95 }, { lat: 43.252, lng: -126.453 }];
  assert.equal(encodePolyline(pts), '_p~iF~ps|U_ulLnnqC_mqNvxq`@'); // Google's reference example
  const back = decodePolyline(encodePolyline(L, 6), 6);
  back.forEach((p, i) => assert.ok(haversine(p, L[i]) < 0.2));
});

test('map app urls', () => {
  const g = new URL(googleMapsUrl(L, 'walking'));
  assert.equal(g.hostname, 'www.google.com');
  assert.equal(g.searchParams.get('travelmode'), 'walking');
  assert.ok(g.searchParams.get('waypoints'));
  const a = new URL(appleMapsUrl(L, 'bicycling'));
  assert.equal(a.pathname, '/directions');
  assert.equal(a.searchParams.get('mode'), 'cycling');
  assert.ok(a.searchParams.getAll('waypoint').length >= 1);
});

test('GPX and KML are well-formed-ish and escape names', () => {
  const gpx = toGPX('A & B <test>', [{ ...A, t: 0 }, B]);
  assert.match(gpx, /A &amp; B &lt;test&gt;/);
  assert.equal((gpx.match(/<trkpt/g) || []).length, 2);
  const kml = toKML('x', [A, B]);
  assert.match(kml, /<LineString>/);
});

test('formatting', () => {
  assert.equal(formatDistance(450), '450 m');
  assert.equal(formatDistance(12_345), '12 km');
  assert.equal(formatDistance(1609.344 * 2, 'imperial'), '2.0 mi');
  assert.equal(formatDuration(3720), '1 h 2 min');
});
