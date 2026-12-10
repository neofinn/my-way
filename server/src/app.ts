import express, { type Request, type Response, type NextFunction } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DB } from './db.ts';
import { GooglePlaces, GoogleError, CATEGORIES, isCategory } from './google.ts';
import {
  type TrackPoint, encodePolyline, decodePolyline, pathLength, simplify, projectOnPath,
  cumulative, toGPX, toKML, googleMapsUrl, appleMapsUrl, wazeUrl, type TravelMode,
} from '../../shared/geo.ts';

export type AppOptions = {
  db: DB;
  google: GooglePlaces;
  /** OSRM base URL; `{profile}` is replaced with car | foot | bike. */
  osrmUrl?: string;
  fetchFn?: typeof fetch;
  publicUrl?: string;
  clientDist?: string;
};

const MODES = ['driving', 'walking', 'bicycling'] as const;
type Mode = (typeof MODES)[number];
const VISIBILITY = ['public', 'unlisted', 'private'] as const;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const shareId = () => randomBytes(8).toString('base64url'); // 11 chars, unguessable

function ownerToken(req: Request): string | null {
  const t = req.get('x-owner-token');
  return t && /^[A-Za-z0-9_-]{16,128}$/.test(t) ? t : null;
}
function requireOwner(req: Request): string {
  const t = ownerToken(req);
  if (!t) throw new HttpError(401, 'Missing X-Owner-Token header');
  return t;
}

const str = (v: unknown, max: number, def = '') =>
  typeof v === 'string' ? v.trim().slice(0, max) : def;

function parseTrack(raw: unknown): TrackPoint[] {
  if (!Array.isArray(raw)) throw new HttpError(400, 'points must be an array');
  if (raw.length < 2) throw new HttpError(400, 'A route needs at least 2 points');
  if (raw.length > 100_000) throw new HttpError(413, 'Too many points');
  return raw.map((p: any, i) => {
    const lat = Number(p?.lat), lng = Number(p?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      throw new HttpError(400, `Invalid point at index ${i}`);
    }
    const t = Number.isFinite(Number(p?.t)) ? Number(p.t) : undefined;
    const alt = Number.isFinite(Number(p?.alt)) && p?.alt !== null ? Number(p.alt) : null;
    const acc = Number.isFinite(Number(p?.acc)) && p?.acc !== null ? Number(p.acc) : null;
    return { lat, lng, t, alt, acc };
  });
}

type RouteRow = {
  id: string; share_id: string; owner_token: string; name: string; description: string;
  mode: string; visibility: string; polyline: string; track_json: string; distance_m: number;
  duration_s: number; start_lat: number; start_lng: number; end_lat: number; end_lng: number;
  started_at: number | null; ended_at: number | null; views: number; created_at: number;
};

function routeJson(r: RouteRow, viewer: string | null, opts: { track?: boolean } = {}) {
  return {
    id: r.id,
    shareId: r.share_id,
    name: r.name,
    description: r.description,
    mode: r.mode,
    visibility: r.visibility,
    path: decodePolyline(r.polyline, 6),
    track: opts.track ? (JSON.parse(r.track_json) as TrackPoint[]) : undefined,
    distance: r.distance_m,
    duration: r.duration_s,
    start: { lat: r.start_lat, lng: r.start_lng },
    end: { lat: r.end_lat, lng: r.end_lng },
    startedAt: r.started_at,
    endedAt: r.ended_at,
    views: r.views,
    createdAt: r.created_at,
    isOwner: viewer != null && viewer === r.owner_token,
  };
}

const wrap =
  (fn: (req: Request, res: Response) => unknown) => (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res)).catch(next);

export function createApp(o: AppOptions) {
  const { db, google } = o;
  const fetchFn = o.fetchFn ?? fetch;
  const osrmUrl = o.osrmUrl ?? 'https://routing.openstreetmap.de/routed-{profile}';
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(express.json({ limit: '8mb' }));

  const getRoute = (shareIdOrId: string): RouteRow => {
    const r = db
      .prepare('SELECT * FROM routes WHERE share_id = ? OR id = ?')
      .get(shareIdOrId, shareIdOrId) as RouteRow | undefined;
    if (!r) throw new HttpError(404, 'Route not found');
    return r;
  };
  // Anyone with the share link can view unless the route is private.
  const getViewableRoute = (req: Request): RouteRow => {
    const r = getRoute(String(req.params.id));
    if (r.visibility === 'private' && ownerToken(req) !== r.owner_token) throw new HttpError(404, 'Route not found');
    return r;
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, google: google.enabled });
  });

  app.get('/api/config', (_req, res) => {
    res.json({
      googlePlaces: google.enabled,
      categories: Object.entries(CATEGORIES).map(([id, c]) => ({ id, label: c.label })),
    });
  });

  // ---------------------------------------------------------------- routes
  app.post('/api/routes', wrap((req, res) => {
    const owner = requireOwner(req);
    const b = req.body ?? {};
    const track = parseTrack(b.points);
    const mode: Mode = MODES.includes(b.mode) ? b.mode : 'driving';
    const visibility = VISIBILITY.includes(b.visibility) ? b.visibility : 'unlisted';
    const name = str(b.name, 120) || `Route on ${new Date(track[0].t ?? Date.now()).toDateString()}`;
    const description = str(b.description, 2000);
    const distance = pathLength(track);
    const t0 = track[0].t ?? null;
    const t1 = track[track.length - 1].t ?? null;
    const duration = t0 && t1 ? Math.max(0, (t1 - t0) / 1000) : Number(b.duration) || 0;
    // A display polyline accurate to ~3 m keeps payloads small for long trips.
    const display = simplify(track, 3);
    const id = randomUUID();
    const sid = shareId();
    const s = track[0], e = track[track.length - 1];
    db.prepare(
      `INSERT INTO routes (id, share_id, owner_token, name, description, mode, visibility, polyline,
         track_json, distance_m, duration_s, start_lat, start_lng, end_lat, end_lng, started_at, ended_at, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(id, sid, owner, name, description, mode, visibility, encodePolyline(display, 6),
      JSON.stringify(track), distance, duration, s.lat, s.lng, e.lat, e.lng, t0, t1, Date.now());
    res.status(201).json(routeJson(getRoute(id), owner));
  }));

  app.get('/api/routes', wrap((req, res) => {
    const owner = requireOwner(req);
    const rows = db
      .prepare('SELECT * FROM routes WHERE owner_token = ? ORDER BY created_at DESC LIMIT 500')
      .all(owner) as RouteRow[];
    res.json(rows.map((r) => routeJson(r, owner)));
  }));

  app.get('/api/explore', wrap((req, res) => {
    const limit = Math.min(100, Number(req.query.limit) || 50);
    const rows = db
      .prepare("SELECT * FROM routes WHERE visibility = 'public' ORDER BY created_at DESC LIMIT ?")
      .all(limit) as RouteRow[];
    res.json(rows.map((r) => routeJson(r, ownerToken(req))));
  }));

  app.get('/api/routes/:id', wrap((req, res) => {
    const r = getViewableRoute(req);
    const viewer = ownerToken(req);
    if (viewer !== r.owner_token) db.prepare('UPDATE routes SET views = views + 1 WHERE id = ?').run(r.id);
    res.json(routeJson(r, viewer, { track: req.query.track === '1' }));
  }));

  app.patch('/api/routes/:id', wrap((req, res) => {
    const owner = requireOwner(req);
    const r = getRoute(String(req.params.id));
    if (r.owner_token !== owner) throw new HttpError(403, 'Not your route');
    const b = req.body ?? {};
    const name = b.name !== undefined ? str(b.name, 120) || r.name : r.name;
    const description = b.description !== undefined ? str(b.description, 2000) : r.description;
    const mode = MODES.includes(b.mode) ? b.mode : r.mode;
    const visibility = VISIBILITY.includes(b.visibility) ? b.visibility : r.visibility;
    db.prepare('UPDATE routes SET name=?, description=?, mode=?, visibility=? WHERE id=?')
      .run(name, description, mode, visibility, r.id);
    res.json(routeJson(getRoute(r.id), owner));
  }));

  app.delete('/api/routes/:id', wrap((req, res) => {
    const owner = requireOwner(req);
    const r = getRoute(String(req.params.id));
    if (r.owner_token !== owner) throw new HttpError(403, 'Not your route');
    db.prepare('DELETE FROM routes WHERE id = ?').run(r.id);
    res.status(204).end();
  }));

  const safeName = (s: string) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'route';

  // One short link that opens the route in the phone's own maps app, the way a
  // WhatsApp location link does: Apple devices → Apple Maps, everything else →
  // Google Maps (Android hands Google Maps links to whichever map app is set up).
  // ?app=google|apple|waze forces a choice.
  app.get('/m/:id', (req, res) => {
    let r: RouteRow;
    try {
      r = getViewableRoute(req);
    } catch {
      res.status(404).type('html').send('<!doctype html><meta name="viewport" content="width=device-width"><p style="font:18px system-ui;padding:24px">This route does not exist or is private.</p>');
      return;
    }
    const path = decodePolyline(r.polyline, 6);
    const mode = r.mode as TravelMode;
    const ua = req.get('user-agent') ?? '';
    const asked = String(req.query.app ?? '');
    const app = ['google', 'apple', 'waze'].includes(asked) ? asked
      : /iPhone|iPad|iPod|Macintosh/.test(ua) ? 'apple' : 'google';
    const url = app === 'apple' ? appleMapsUrl(path, mode) : app === 'waze' ? wazeUrl(path) : googleMapsUrl(path, mode);
    if (ownerToken(req) !== r.owner_token) db.prepare('UPDATE routes SET views = views + 1 WHERE id = ?').run(r.id);
    res.set('Cache-Control', 'no-store').redirect(302, url);
  });

  app.get('/api/routes/:id/gpx', wrap((req, res) => {
    const r = getViewableRoute(req);
    res.type('application/gpx+xml')
      .attachment(`${safeName(r.name)}.gpx`)
      .send(toGPX(r.name, JSON.parse(r.track_json), r.description));
  }));

  app.get('/api/routes/:id/kml', wrap((req, res) => {
    const r = getViewableRoute(req);
    res.type('application/vnd.google-earth.kml+xml')
      .attachment(`${safeName(r.name)}.kml`)
      .send(toKML(r.name, decodePolyline(r.polyline, 6), r.description));
  }));

  // ------------------------------------------------------- places on route
  app.get('/api/routes/:id/places', wrap(async (req, res) => {
    const r = getViewableRoute(req);
    const category = req.query.category ?? 'food';
    if (!isCategory(category)) throw new HttpError(400, 'Unknown category');
    if (!google.enabled) {
      res.json({ enabled: false, places: [] });
      return;
    }
    const path = decodePolyline(r.polyline, 6);
    // Google's along-route search wants a modest polyline (precision 5).
    let tol = 10;
    let simple = simplify(path, tol);
    while (simple.length > 400) simple = simplify(path, (tol *= 2));
    const places = await google.searchAlongRoute(encodePolyline(simple, 5), category);
    const cum = cumulative(path);
    const withAlong = places
      .map((p) => {
        const proj = projectOnPath(p.location, path, cum);
        return { ...p, alongM: proj.along, offRouteM: proj.distance };
      })
      .sort((a, b) => a.alongM - b.alongM);

    // Persist only IDs + position (allowed to keep), so community reviews link up.
    const ins = db.prepare(
      'INSERT OR REPLACE INTO route_places (route_id, place_id, category, along_m) VALUES (?,?,?,?)',
    );
    for (const p of withAlong) ins.run(r.id, p.id, category, p.alongM);
    db.prepare('INSERT OR REPLACE INTO route_place_searches (route_id, category, searched_at) VALUES (?,?,?)')
      .run(r.id, category, Date.now());

    const stats = communityStats(withAlong.map((p) => p.id));
    res.json({
      enabled: true,
      places: withAlong.map((p) => ({ ...p, community: stats.get(p.id) ?? { rating: null, count: 0 } })),
    });
  }));

  function communityStats(ids: string[]) {
    const out = new Map<string, { rating: number | null; count: number }>();
    if (!ids.length) return out;
    const rows = db
      .prepare(
        `SELECT place_id, AVG(rating) AS avg, COUNT(*) AS n FROM reviews
         WHERE place_id IN (${ids.map(() => '?').join(',')}) GROUP BY place_id`,
      )
      .all(...ids) as { place_id: string; avg: number; n: number }[];
    for (const row of rows) out.set(row.place_id, { rating: Math.round(row.avg * 10) / 10, count: row.n });
    return out;
  }

  // -------------------------------------------------------------- places
  app.get('/api/places/photo', wrap(async (req, res) => {
    const url = await google.photoUrl(String(req.query.name ?? ''), Number(req.query.w) || 800);
    res.set('Cache-Control', 'private, max-age=600').redirect(302, url);
  }));

  app.get('/api/places/:placeId', wrap(async (req, res) => {
    const lang = typeof req.query.lang === 'string' && /^[a-zA-Z-]{2,10}$/.test(req.query.lang) ? req.query.lang : undefined;
    const d = await google.getDetails(String(req.params.placeId), lang);
    const stats = communityStats([d.id]).get(d.id) ?? { rating: null, count: 0 };
    res.json({ ...d, community: stats });
  }));

  app.get('/api/places/:placeId/reviews', wrap((req, res) => {
    const viewer = ownerToken(req);
    const rows = db
      .prepare(
        `SELECT rv.*, r.share_id AS route_share_id, r.name AS route_name, r.visibility AS route_visibility
         FROM reviews rv LEFT JOIN routes r ON r.id = rv.route_id
         WHERE rv.place_id = ? ORDER BY rv.created_at DESC LIMIT 200`,
      )
      .all(String(req.params.placeId)) as any[];
    res.json(rows.map((rv) => ({
      id: rv.id,
      author: rv.author_name,
      rating: rv.rating,
      text: rv.text,
      createdAt: rv.created_at,
      mine: viewer != null && viewer === rv.owner_token,
      route: rv.route_share_id && rv.route_visibility !== 'private'
        ? { shareId: rv.route_share_id, name: rv.route_name } : null,
    })));
  }));

  app.post('/api/places/:placeId/reviews', wrap((req, res) => {
    const owner = requireOwner(req);
    const placeId = String(req.params.placeId);
    if (!/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) throw new HttpError(400, 'Invalid place id');
    const b = req.body ?? {};
    const rating = Number(b.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'rating must be 1–5');
    const author = str(b.author, 60) || 'Anonymous traveller';
    const text = str(b.text, 4000);
    let routeId: string | null = null;
    if (b.routeId) {
      try { routeId = getRoute(String(b.routeId)).id; } catch { routeId = null; }
    }
    // One review per person per place: update if it exists.
    const existing = db
      .prepare('SELECT id FROM reviews WHERE place_id = ? AND owner_token = ?')
      .get(placeId, owner) as { id: string } | undefined;
    const id = existing?.id ?? randomUUID();
    if (existing) {
      db.prepare('UPDATE reviews SET rating=?, text=?, author_name=?, route_id=COALESCE(?, route_id), created_at=? WHERE id=?')
        .run(rating, text, author, routeId, Date.now(), id);
    } else {
      db.prepare(
        'INSERT INTO reviews (id, place_id, route_id, owner_token, author_name, rating, text, created_at) VALUES (?,?,?,?,?,?,?,?)',
      ).run(id, placeId, routeId, owner, author, rating, text, Date.now());
    }
    res.status(existing ? 200 : 201).json({ id, rating, text, author, mine: true });
  }));

  app.delete('/api/reviews/:id', wrap((req, res) => {
    const owner = requireOwner(req);
    const info = db.prepare('DELETE FROM reviews WHERE id = ? AND owner_token = ?').run(String(req.params.id), owner);
    if (!info.changes) throw new HttpError(404, 'Review not found');
    res.status(204).end();
  }));

  // ------------------------------------------------------------ directions
  // Turn-by-turn via an OSRM-compatible server. coords = "lng,lat;lng,lat;…"
  app.get('/api/directions', wrap(async (req, res) => {
    const coords = String(req.query.coords ?? '');
    if (!/^-?\d+(\.\d+)?,-?\d+(\.\d+)?(;-?\d+(\.\d+)?,-?\d+(\.\d+)?){1,49}$/.test(coords)) {
      throw new HttpError(400, 'coords must be 2–50 "lng,lat" pairs separated by ;');
    }
    const mode = MODES.includes(req.query.mode as Mode) ? (req.query.mode as Mode) : 'driving';
    const profile = { driving: 'car', walking: 'foot', bicycling: 'bike' }[mode];
    const base = osrmUrl.replace('{profile}', profile);
    const n = coords.split(';').length;
    const url = `${base}/route/v1/driving/${coords}?overview=full&geometries=polyline6&steps=true` +
      `&continue_straight=true&radiuses=${Array(n).fill('50').join(';')}`;
    const r = await fetchFn(url, { headers: { 'User-Agent': 'MyWay/0.1' } });
    const body: any = await r.json().catch(() => ({}));
    if (!r.ok || body.code !== 'Ok') {
      throw new HttpError(502, body?.message ?? `Routing failed (${body?.code ?? r.status})`);
    }
    const route = body.routes[0];
    res.json({
      distance: route.distance,
      duration: route.duration,
      geometry: route.geometry, // polyline6
      legs: route.legs.map((l: any) => ({
        distance: l.distance,
        duration: l.duration,
        steps: l.steps.map((s: any) => ({
          distance: s.distance,
          duration: s.duration,
          name: s.name,
          ref: s.ref ?? null,
          destinations: s.destinations ?? null,
          exits: s.exits ?? null,
          rotaryName: s.rotary_name ?? null,
          mode: s.mode,
          geometry: s.geometry,
          maneuver: {
            type: s.maneuver.type,
            modifier: s.maneuver.modifier ?? null,
            exit: s.maneuver.exit ?? null,
            location: { lat: s.maneuver.location[1], lng: s.maneuver.location[0] },
            bearingAfter: s.maneuver.bearing_after,
          },
        })),
      })),
    });
  }));

  // ---------------------------------------------------- static client & SPA
  const dist = o.clientDist;
  if (dist && existsSync(join(dist, 'index.html'))) {
    const indexHtml = readFileSync(join(dist, 'index.html'), 'utf8');
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    // Shared route links get link-preview metadata for messaging apps.
    app.get('/r/:id', (req, res) => {
      let html = indexHtml;
      try {
        const r = getRoute(String(req.params.id));
        if (r.visibility !== 'private') {
          const km = (r.distance_m / 1000).toFixed(1);
          const title = `${r.name} · ${km} km on My Way`;
          const desc = r.description || `A ${km} km ${r.mode} route. Open it in Google Maps, Apple Maps or navigate in My Way.`;
          const base = o.publicUrl || `${req.protocol}://${req.get('host')}`;
          html = html.replace(
            '</head>',
            `<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">` +
              `<meta property="og:type" content="website"><meta property="og:url" content="${esc(base + req.originalUrl)}">` +
              `<meta name="twitter:card" content="summary"></head>`,
          ).replace(/<title>.*?<\/title>/, `<title>${esc(title)}</title>`);
        }
      } catch { /* unknown route: plain SPA shell */ }
      res.type('html').send(html);
    });
    app.get(/^(?!\/api\/).*/, (_req, res) => res.type('html').send(indexHtml));
  }

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err instanceof HttpError || err instanceof GoogleError ? err.status
      : err?.type === 'entity.too.large' ? 413 : err?.status === 400 ? 400 : 500;
    if (status >= 500 && status !== 503) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Internal error' : err.message });
  });

  return app;
}

