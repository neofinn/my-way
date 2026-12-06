# My Way

Record the route you take, share it with anyone, and let them follow it — in My Way's own turn-by-turn navigation, or in **Google Maps**, **Apple Maps** or Waze. Find businesses along any route, with details from Google and reviews from people who travelled it.

My Way is an installable web app (PWA): open it on a phone and use **Add to Home Screen**. You don't need an app store or an account.

## Features

**Record**
- Live GPS tracking on the map, with distance, time, current speed and average speed
- Pause and resume. The recording survives page reloads and switching screens
- GPS clean-up: drops inaccurate fixes, jitter while standing still, and impossible jumps
- Keeps the screen awake while recording (Wake Lock)
- Guesses the travel mode (drive, cycle or walk) from your speed when you save

**Share**
- **One tap opens it in their own maps app**, like a WhatsApp location. The `/m/<id>` link opens Apple Maps on iPhone and Mac, and Google Maps on Android and computers. On Android, Google Maps links can also be opened by other map apps set up to handle them. The recipient doesn't need My Way installed
- Each route also gets a short, unguessable page link (`/r/AbC123xYz_-`). Messaging apps show a link preview with the name and distance
- Visibility options:
  - 🌍 **Public**: listed in Explore
  - 🔗 **Link only**: anyone with the link can view
  - 🔒 **Private**: only you can view
- Share through the system share sheet, WhatsApp, SMS or email, or copy the link
- **Open in Google Maps / Apple Maps** with the route's key turns sent as waypoints, so the other app follows the same path, not just the fastest route. Google allows up to 9 waypoints. Apple uses its unified multi-stop URLs on iOS 18.4+, and there is a start → end fallback for older devices
- Waze, which only accepts a destination
- **GPX** and **KML** export for the exact path. GPX works with Garmin, Komoot, OsmAnd and Strava. KML works with Google My Maps and Google Earth

**Navigate** (in My Way)
- Turn-by-turn directions that follow the recorded route:
  - From somewhere else, it first takes you to the start
  - From partway along the route, it joins the route there
- Maneuver banner with the distance to the next turn and a list of upcoming steps
- Voice guidance, announced earlier for driving and closer to the turn for walking. You can mute it
- Off-route detection with automatic rerouting back onto the recorded route
- Remaining distance, time and ETA, a "travelled" overlay, follow-me or overview map, and the screen kept awake
- **Offline fallback**: if the routing server can't be reached, it guides you along the recorded track and works out the turns from the track's shape

**Businesses along the route** (optional, needs a Google Places API key)
- Search along the route by category: food, coffee, fuel, EV charging, groceries, shopping, hotels, sights or pharmacy
- Results are ordered by how far along the route each place is, and show how far off the route it is
- Business details from Google: photos, rating, price level, open now, hours, phone, website, summary, amenities and Google reviews
- **My Way community reviews**: rate a place (1–5 ★) and write a review. Reviews are linked to the route you visited it on. Each person has one review per place, which they can edit or delete

## Running it

Requires **Node 22.18+**. TypeScript runs natively; there is no build step for the server.

```bash
npm install
cp .env.example .env        # then add your Google key (see below)
npm run dev                 # API on :8787, app on http://localhost:5173
```

Production:

```bash
npm run build               # builds the client into client/dist
npm start                   # serves the API and the app on $PORT (default 8787)
```

Geolocation only works over **HTTPS** (or on localhost), so deploy behind TLS.

### Google business data

1. In Google Cloud Console, enable **Places API (New)** and create an API key.
2. Restrict the key to the Places API. It is used only by the server and is never sent to browsers.
3. Put it in `.env` as `GOOGLE_MAPS_API_KEY`.

**This is optional.** Recording uses only the phone's own GPS, and sharing and navigation don't need Google. Without a key, the businesses section is simply hidden.

To comply with the Google Maps Platform terms:
- Only Google **place IDs** are stored in the database.
- Business details are cached in memory for at most 1 hour.
- Photos go through a redirect, so the key isn't exposed.
- Google attribution is shown wherever Google data appears.

### Routing (turn-by-turn)

`OSRM_URL` points at any OSRM-compatible server. `{profile}` in the URL is replaced with `car`, `foot` or `bike`. The default is the free FOSSGIS server at `routing.openstreetmap.de`, which is fine for testing but has a fair-use policy. For production, self-host OSRM or use a commercial provider.

## Project layout

```
shared/geo.ts        distance, simplification, waypoint picking, polyline codec,
                     Google/Apple/Waze URL builders, GPX/KML
server/src/
  app.ts             REST API (routes, sharing, exports, places, reviews, directions)
  google.ts          Places API (New) client: search-along-route, details, photos
  db.ts              SQLite schema (node:sqlite, built-in)
client/src/
  lib/recorder.ts    GPS recorder (persists across reloads)
  lib/navigation.ts  turn-by-turn engine: plan, progress, instructions, voice cues
  pages/             Record, My routes, Explore, Route, Navigate, Settings
  components/        map, business list and details sheet, pickers
```

Identity is anonymous and per device. A random token in `localStorage` owns the routes and reviews created on that device, so you don't need to sign up. If someone clears their browser data, they can no longer edit what they created, but their shared links keep working. Adding real accounts later is a drop-in change: swap the `X-Owner-Token` check for a session.

## Tests

```bash
npm test         # geo maths, navigation engine, and the full API (Google and OSRM mocked)
npm run typecheck
```

## Known limitations

- **Background recording:** a web app can't record GPS while the phone is locked, especially on iOS. My Way keeps the screen awake while recording or navigating. True background tracking would need a native wrapper such as Capacitor; the code is structured so the recorder could be swapped out.
- The map is north-up. The direction you're facing is shown by the arrow on your location dot.
