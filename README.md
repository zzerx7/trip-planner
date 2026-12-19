# Trip planner

A phone-first, interactive trip itinerary, served as a static site (GitHub Pages).

- **Map**: OpenStreetMap via Leaflet (vendored in `vendor/leaflet`). Numbered pins in visiting order for each day, plus a whole-trip overview. No API key needed.
- **Navigation**: every stop and leg has an "Open in Citymapper" button, with Google Maps as a backup.
- **Routes**: on each day's map, walking and taxi legs are drawn along real streets with times, using FOSSGIS's free OSRM routing service for OpenStreetMap (`routing.openstreetmap.de`). Every leg also has "Walking route" and "Driving route" buttons. Driving times don't include traffic. Public transport isn't covered, so those legs stay as straight lines: use Citymapper for them. Routes are cached on the device after the first load.
- **Costs**: estimates for one adult in local currency, with the home currency (MYR) at a fixed rate set in `trip.json`.
- **Route toggle**: buttons above the map switch between the full route, one leg at a time (step through with ◀ ▶) and hiding routes. Works on each day and on the overview.
- **Nearby**: Mosques, Toilets and Halal food buttons show those places within 1 km of the map centre, your location (Near me) or a stop (What's nearby). Data comes from OpenStreetMap through the Overpass API (`overpass-api.de`, with `overpass.kumi.systems` and `overpass.private.coffee` as fallbacks). Halal listings are only places tagged `diet:halal` on OpenStreetMap: they're incomplete and not verified. Recent results are saved on the device.
- **Optional stops**: a stop with `"optional": true` gets a dashed card, a hollow "+" pin and an "Include in the plan" switch. Until it's included it's left out of the route, the stop numbers, the day's estimate (shown as "Optional extras") and the bookings list. Give it a `"skip"` leg: how to get from the previous stop to the next one when it's left out.
- **Flexible times**: a stop with `"flexible": "Afternoon"` (any wording) shows that time window and a "Flexible time" label instead of a fixed time.
- **Bookings**: the Overview lists everything to book (flights, hotel, and attractions with a `book` entry in `trip.json`: `need` is `required` or `recommended`, plus a `note` and an official `link`), split into "Still to book" and "Booked", with a progress bar. Tick Booked on the list or on the stop's card. Ticks and references are saved on that device only.
- **Google Maps search**: links above the map search Google Maps for mosques, public toilets and halal restaurants near the middle of the map, as a dependable alternative to the OpenStreetMap search.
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
