import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { openDb } from '../src/db.ts';
import { GooglePlaces } from '../src/google.ts';
import { createApp } from '../src/app.ts';

const calls: { url: string; init?: RequestInit }[] = [];
const PLACE = 'ChIJN1t_tDeuEmsRUsoyG83frY4';

// Fake Google + OSRM upstreams.
const fakeFetch = (async (url: string, init?: RequestInit) => {
  calls.push({ url: String(url), init });
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  const u = String(url);
  if (u.includes('places:searchText')) {
    return json({
      places: [
        { id: PLACE, displayName: { text: 'Cafe B' }, location: { latitude: 0.00005, longitude: 0.008 }, rating: 4.5, userRatingCount: 10 },
        { id: 'ChIJaaaaaaaaaaaaaaaaaaaa', displayName: { text: 'Cafe A' }, location: { latitude: 0, longitude: 0.002 } },
      ],
    });
  }
  if (u.includes('/media?')) return json({ photoUri: 'https://lh3.example/photo.jpg' });
  if (u.includes(`/places/${PLACE}`)) {
    return json({
      id: PLACE, displayName: { text: 'Cafe B' }, location: { latitude: 0, longitude: 0.008 },
      nationalPhoneNumber: '(02) 1234 5678', websiteUri: 'https://cafe.example', dineIn: true,
      regularOpeningHours: { weekdayDescriptions: ['Monday: 8–5'] },
      reviews: [{ rating: 5, text: { text: 'Great' }, authorAttribution: { displayName: 'Jo' }, relativePublishTimeDescription: 'a week ago' }],
      photos: [{ name: `places/${PLACE}/photos/abc`, authorAttributions: [] }],
    });
  }
  if (u.includes('/route/v1/')) {
    return json({
      code: 'Ok',
      routes: [{ distance: 900, duration: 120, geometry: '??', legs: [{ distance: 900, duration: 120, steps: [
        { distance: 900, duration: 120, name: 'Main St', mode: 'driving', geometry: '??',
          maneuver: { type: 'depart', location: [0, 0], bearing_after: 90 } },
        { distance: 0, duration: 0, name: 'Main St', mode: 'driving', geometry: '??',
          maneuver: { type: 'arrive', location: [0.008, 0], bearing_after: 0 } },
      ] }] }],
    });
  }
  return json({ error: { message: 'unexpected ' + u } }, 500);
}) as typeof fetch;

let server: Server;
let base = '';
const OWNER = 'owner-token-aaaaaaaaaaaa';
const OTHER = 'other-token-bbbbbbbbbbbb';

before(async () => {
  const app = createApp({ db: openDb(':memory:'), google: new GooglePlaces('test-key', fakeFetch), fetchFn: fakeFetch });
  await new Promise<void>((r) => { server = app.listen(0, () => r()); });
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});
after(() => server.close());

const api = (path: string, init: RequestInit & { owner?: string; body?: any } = {}) =>
  fetch(base + path, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.owner ? { 'x-owner-token': init.owner } : {}) },
    body: init.body && typeof init.body !== 'string' ? JSON.stringify(init.body) : init.body,
  });

const points = Array.from({ length: 11 }, (_, i) => ({ lat: 0, lng: i * 0.001, t: 1_700_000_000_000 + i * 10_000 }));
let route: any;

test('create route requires an owner token and valid points', async () => {
  assert.equal((await api('/api/routes', { method: 'POST', body: { points } })).status, 401);
  assert.equal((await api('/api/routes', { method: 'POST', owner: OWNER, body: { points: [points[0]] } })).status, 400);
  const res = await api('/api/routes', { method: 'POST', owner: OWNER, body: { points, name: 'Beach run', mode: 'walking', visibility: 'public' } });
  assert.equal(res.status, 201);
  route = await res.json();
  assert.equal(route.name, 'Beach run');
  assert.equal(route.mode, 'walking');
  assert.ok(Math.abs(route.distance - 1112) < 5, String(route.distance));
  assert.equal(route.duration, 100);
  assert.equal(route.path.length, 2); // straight line simplifies to 2 points
  assert.equal(route.isOwner, true);
  assert.match(route.shareId, /^[A-Za-z0-9_-]{11}$/);
});

test('shared link works for others; private routes do not', async () => {
  const other = await (await api(`/api/routes/${route.shareId}?track=1`, { owner: OTHER })).json();
  assert.equal(other.isOwner, false);
  assert.equal(other.track.length, 11);
  const explore = await (await api('/api/explore')).json();
  assert.equal(explore.length, 1);

  await api(`/api/routes/${route.id}`, { method: 'PATCH', owner: OTHER, body: { visibility: 'private' } })
    .then((r) => assert.equal(r.status, 403));
  await api(`/api/routes/${route.id}`, { method: 'PATCH', owner: OWNER, body: { visibility: 'private' } });
  assert.equal((await api(`/api/routes/${route.shareId}`, { owner: OTHER })).status, 404);
  assert.equal((await api(`/api/routes/${route.shareId}`, { owner: OWNER })).status, 200);
  await api(`/api/routes/${route.id}`, { method: 'PATCH', owner: OWNER, body: { visibility: 'unlisted' } });
  assert.equal((await (await api('/api/explore')).json()).length, 0);
});

test('/m/:id opens the route in the device\'s own maps app', async () => {
  const go = (ua: string, q = '') => fetch(`${base}/m/${route.shareId}${q}`, { redirect: 'manual', headers: { 'user-agent': ua } });
  const iphone = await go('Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X)');
  assert.equal(iphone.status, 302);
  assert.match(iphone.headers.get('location')!, /^https:\/\/maps\.apple\.com\/directions\?/);
  const android = await go('Mozilla/5.0 (Linux; Android 15; Pixel 9)');
  assert.match(android.headers.get('location')!, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/);
  assert.match(android.headers.get('location')!, /travelmode=walking/);
  const waze = await go('Mozilla/5.0 (Linux; Android 15)', '?app=waze');
  assert.match(waze.headers.get('location')!, /^https:\/\/waze\.com\/ul/);
  assert.equal((await fetch(`${base}/m/nope`, { redirect: 'manual' })).status, 404);
});

test('GPX/KML export', async () => {
  const gpx = await api(`/api/routes/${route.shareId}/gpx`);
  assert.match(gpx.headers.get('content-disposition') ?? '', /Beach-run\.gpx/);
  assert.equal(((await gpx.text()).match(/<trkpt/g) ?? []).length, 11);
  const kml = await (await api(`/api/routes/${route.shareId}/kml`)).text();
  assert.match(kml, /<LineString>/);
});

test('places along route are ordered by distance along the route', async () => {
  const res = await (await api(`/api/routes/${route.shareId}/places?category=coffee`)).json();
  assert.equal(res.enabled, true);
  assert.deepEqual(res.places.map((p: any) => p.name), ['Cafe A', 'Cafe B']);
  assert.ok(res.places[1].alongM > 880 && res.places[1].alongM < 900);
  const search = calls.find((c) => c.url.includes('places:searchText'))!;
  const body = JSON.parse(String(search.init!.body));
  assert.ok(body.searchAlongRouteParameters.polyline.encodedPolyline);
  assert.equal((search.init!.headers as any)['X-Goog-Api-Key'], 'test-key');
  assert.equal((await api(`/api/routes/${route.shareId}/places?category=nope`)).status, 400);
});

test('place details are enriched from Google and merged with community rating', async () => {
  await api(`/api/places/${PLACE}/reviews`, { method: 'POST', owner: OWNER, body: { rating: 4, text: 'Nice flat white', author: 'Sam', routeId: route.shareId } })
    .then((r) => assert.equal(r.status, 201));
  await api(`/api/places/${PLACE}/reviews`, { method: 'POST', owner: OTHER, body: { rating: 2 } });
  // Same person again updates rather than duplicates.
  await api(`/api/places/${PLACE}/reviews`, { method: 'POST', owner: OTHER, body: { rating: 3 } })
    .then((r) => assert.equal(r.status, 200));
  assert.equal((await api(`/api/places/${PLACE}/reviews`, { method: 'POST', owner: OWNER, body: { rating: 9 } })).status, 400);

  const d = await (await api(`/api/places/${PLACE}`)).json();
  assert.equal(d.website, 'https://cafe.example');
  assert.deepEqual(d.hours, ['Monday: 8–5']);
  assert.equal(d.googleReviews[0].text, 'Great');
  assert.ok(d.features.includes('Dine-in'));
  assert.deepEqual(d.community, { rating: 3.5, count: 2 });

  const reviews = await (await api(`/api/places/${PLACE}/reviews`, { owner: OWNER })).json();
  assert.equal(reviews.length, 2);
  const mine = reviews.find((r: any) => r.mine);
  assert.equal(mine.author, 'Sam');
  assert.equal(mine.route.shareId, route.shareId);
  assert.equal((await api(`/api/reviews/${mine.id}`, { method: 'DELETE', owner: OTHER })).status, 404);
  assert.equal((await api(`/api/reviews/${mine.id}`, { method: 'DELETE', owner: OWNER })).status, 204);
});

test('photo proxy redirects without exposing the key', async () => {
  const res = await fetch(`${base}/api/places/photo?name=places/${PLACE}/photos/abc`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), 'https://lh3.example/photo.jpg');
  assert.equal((await api('/api/places/photo?name=../../etc')).status, 400);
});

test('directions proxy validates and normalises OSRM output', async () => {
  assert.equal((await api('/api/directions?coords=bad')).status, 400);
  const d = await (await api('/api/directions?coords=0,0;0.008,0&mode=walking')).json();
  assert.equal(d.legs[0].steps[0].maneuver.type, 'depart');
  assert.deepEqual(d.legs[0].steps[1].maneuver.location, { lat: 0, lng: 0.008 });
  assert.ok(calls.some((c) => c.url.includes('routed-foot/route/v1/')));
});

test('owners can list and delete their routes', async () => {
  assert.equal((await (await api('/api/routes', { owner: OTHER })).json()).length, 0);
  assert.equal((await (await api('/api/routes', { owner: OWNER })).json()).length, 1);
  assert.equal((await api(`/api/routes/${route.id}`, { method: 'DELETE', owner: OTHER })).status, 403);
  assert.equal((await api(`/api/routes/${route.id}`, { method: 'DELETE', owner: OWNER })).status, 204);
  assert.equal((await api(`/api/routes/${route.shareId}`)).status, 404);
});

test('without a Google key, places are reported as disabled', async () => {
  const app = createApp({ db: openDb(':memory:'), google: new GooglePlaces(undefined) });
  const s = app.listen(0);
  await new Promise((r) => s.once('listening', r));
  const port = (s.address() as any).port;
  const h = { 'content-type': 'application/json', 'x-owner-token': OWNER };
  const r = await (await fetch(`http://127.0.0.1:${port}/api/routes`, { method: 'POST', headers: h, body: JSON.stringify({ points }) })).json();
  const p = await (await fetch(`http://127.0.0.1:${port}/api/routes/${r.shareId}/places`)).json();
  assert.deepEqual(p, { enabled: false, places: [] });
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/places/${PLACE}`)).status, 503);
  s.close();
});
