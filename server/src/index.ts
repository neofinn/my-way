import { fileURLToPath } from 'node:url';
import { openDb } from './db.ts';
import { GooglePlaces } from './google.ts';
import { createApp } from './app.ts';

const env = process.env;
const db = openDb(env.DATABASE_PATH || 'my-way.db');
const google = new GooglePlaces(env.GOOGLE_MAPS_API_KEY || undefined);
const app = createApp({
  db,
  google,
  osrmUrl: env.OSRM_URL || undefined,
  publicUrl: env.PUBLIC_URL || undefined,
  clientDist: fileURLToPath(new URL('../../client/dist', import.meta.url)),
});

const port = Number(env.PORT) || 8787;
app.listen(port, () => {
  console.log(`My Way server on http://localhost:${port}`);
  if (!google.enabled) console.log('GOOGLE_MAPS_API_KEY not set: business search/details disabled.');
});
