import { DatabaseSync } from 'node:sqlite';

export type DB = DatabaseSync;

export function openDb(path: string): DB {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS routes (
      id           TEXT PRIMARY KEY,
      share_id     TEXT NOT NULL UNIQUE,
      owner_token  TEXT NOT NULL,
      name         TEXT NOT NULL,
      description  TEXT NOT NULL DEFAULT '',
      mode         TEXT NOT NULL DEFAULT 'driving',
      visibility   TEXT NOT NULL DEFAULT 'unlisted',  -- 'public' | 'unlisted' | 'private'
      polyline     TEXT NOT NULL,                     -- encoded, precision 6, simplified for display
      track_json   TEXT NOT NULL,                     -- full recorded track [{lat,lng,t,alt,acc}]
      distance_m   REAL NOT NULL,
      duration_s   REAL NOT NULL,
      start_lat    REAL NOT NULL, start_lng REAL NOT NULL,
      end_lat      REAL NOT NULL, end_lng   REAL NOT NULL,
      started_at   INTEGER,
      ended_at     INTEGER,
      views        INTEGER NOT NULL DEFAULT 0,
      created_at   INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS routes_owner ON routes(owner_token, created_at DESC);
    CREATE INDEX IF NOT EXISTS routes_public ON routes(visibility, created_at DESC);

    -- Businesses found along a route. Only Google place IDs are stored long-term
    -- (allowed by the Google Maps Platform terms); details are fetched live.
    CREATE TABLE IF NOT EXISTS route_places (
      route_id    TEXT NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
      place_id    TEXT NOT NULL,
      category    TEXT NOT NULL,
      along_m     REAL,
      PRIMARY KEY (route_id, place_id)
    );
    CREATE TABLE IF NOT EXISTS route_place_searches (
      route_id    TEXT NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
      category    TEXT NOT NULL,
      searched_at INTEGER NOT NULL,
      PRIMARY KEY (route_id, category)
    );

    -- My Way's own community reviews of businesses (keyed by Google place ID).
    CREATE TABLE IF NOT EXISTS reviews (
      id          TEXT PRIMARY KEY,
      place_id    TEXT NOT NULL,
      route_id    TEXT REFERENCES routes(id) ON DELETE SET NULL,
      owner_token TEXT NOT NULL,
      author_name TEXT NOT NULL,
      rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      text        TEXT NOT NULL DEFAULT '',
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS reviews_place ON reviews(place_id, created_at DESC);
  `);
  return db;
}
