# Trip planner

A phone-first, interactive trip itinerary, served as a static site (GitHub Pages).

- **Map**: OpenStreetMap via Leaflet (vendored in `vendor/leaflet`). Numbered pins in visiting order for each day, plus a whole-trip overview. No API key needed.
- **Navigation**: every stop and leg has an "Open in Citymapper" button, with Google Maps as a backup.
- **Routes**: on each day's map, walking and taxi legs are drawn along real streets with times, using FOSSGIS's free OSRM routing service for OpenStreetMap (`routing.openstreetmap.de`). Every leg also has "Walking route" and "Driving route" buttons. Driving times don't include traffic. Public transport isn't covered, so those legs stay as straight lines: use Citymapper for them. Routes are cached on the device after the first load.
- **Costs**: estimates for one adult in local currency, with the home currency (MYR) at a fixed rate set in `trip.json`.
- **Tracking**: tick off stops, log what you spent, and save booking references. All of this is stored in the browser on that one device only (`localStorage`) and never committed.
- **Photos**: loaded from Wikipedia / Wikimedia Commons by each stop's `wiki` page title, with the author and licence credited. Stops without a photo show an icon for the kind of place.
- **Offline**: a service worker caches the app, the trip, map tiles you've viewed and photos once they've been seen.

## Editing the trip

Everything about the trip lives in `trip.json`: trip settings, hotel, bookings, emergency info and the days with their stops. Each stop's `next` describes the suggested way to reach the following stop (or the hotel, with `"to": "hotel"`), with `alts` for alternatives. A day's `from` is the leg from the hotel to its first stop.

Set `"sample": false` once it holds a real trip.

## Running locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. Opening `index.html` directly as a file won't work, because the page fetches `trip.json`.

## Credits

Map data © OpenStreetMap contributors. Leaflet is BSD-2-Clause licensed (see `vendor/leaflet/LICENSE`). Photos are credited individually in the app.
