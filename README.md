# Trip planner

A phone-first, interactive trip itinerary, served as a static site (GitHub Pages).

- **Layout**: a full-screen map with a navigation bar down the left edge: Plan, Nearby, Expenses, Bookings, Info, and Emergency at the bottom. Tapping a section opens its panel beside the bar (next to the map on a laptop, over most of the map on a phone). Tap the same section, the ‹ button or the strip of map on a phone to close it. The day picker at the top of the panel (All days, Day 1, Day 2…) chooses what the map shows. The app remembers which section was open.
- **Map**: OpenStreetMap via Leaflet (vendored in `vendor/leaflet`). Numbered pins in visiting order for each day, plus a whole-trip overview. No API key needed.
- **Navigation**: every stop and leg has an "Open in Citymapper" button, with Google Maps as a backup. Driving legs (`"mode": "Car"`) open Google Maps and Waze instead.
- **Routes**: on each day's map, walking and taxi legs are drawn along real streets with times, using FOSSGIS's free OSRM routing service for OpenStreetMap (`routing.openstreetmap.de`). Every leg also has "Walking route" and "Driving route" buttons. Driving times don't include traffic. Public transport isn't covered, so those legs stay as straight lines: use Citymapper for them. Routes are cached on the device after the first load.
- **Costs**: estimates for one adult in each day's currency (`"cur": "GBP"` or `"EUR"`), with the home currency (MYR) at the fixed rates in `trip.currencies`. A day's `extras` adds costs that aren't a stop (groceries, fuel). Trip totals are added up in RM.
- **Route toggle**: buttons floating on the map switch between the full route, one leg at a time (step through with ◀ ▶) and hiding routes. Works on each day and on all days.
- **Optional stops**: a stop with `"optional": true` gets a dashed card, a hollow "+" pin and an "Include in the plan" switch. Until it's included it's left out of the route, the stop numbers, the day's estimate (shown as "Optional extras") and the bookings list. Give it a `"skip"` leg: how to get from the previous stop to the next one when it's left out.
- **Plan A / Plan B**: a day's `plans` (`after`: a stop id, `label`, `options`: each with `id`, `name`, `summary`, `next`, `stops`, `end`, `prayer`) shows a switch after that stop. The chosen option's stops follow it, the day's later stops come next, then its `end` stops, its `next` replaces that stop's leg, and its `prayer` rows join the day's. Use `"after": "start"` to put the switch at the top of the day; an option's `start` can begin the day at another stay. The choice is saved on the device.
- **Flexible times**: a stop with `"flexible": "Afternoon"` (any wording) shows that time window and a "Flexible time" label instead of a fixed time.
- **Bookings**: the Bookings section lists everything to book (the `bookings` list in `trip.json`, where `"booked": true` starts an item ticked, and attractions with a `book` entry in `trip.json`: `need` is `required` or `recommended`, plus a `note` and an official `link`), split into "Still to book" and "Booked", with a progress bar, in day order. Pick a day above to see only that day's bookings: give each item in `bookings` a `days` entry with the day numbers it covers, `[3]` or `[3, 4]` (a hotel from its check-in day to its check-out day); attraction tickets use the day they're on. Tick Booked on the list or in the stop's details. Ticks and references are saved on that device only.
- **Prayer**: a day's `prayer` (`place`, optional `lat`/`lng`, else the day's starting stay) gives two folds: prayer times worked out on the device with the MWL method (Fajr 18°, Isha 17°) for that date and place in the day's `tz`, and "Where to pray": each `plan` row (`pray`, `time`, `where`, `stop`) links to its stop, which gets a Solat tag.
- **Meals and check-out**: meals are stops with a `meal` description (hotel breakfast, cooked, restaurant, packed, on board). A stop with `"checkout": true` and a `stay` shows that stay's `checkout` deadline. A stop with no `lat`/`lng` (a meal on the plane or in the car) is listed with ✈ (`"onboard": true`) or • and gets no pin; the journey on the map passes it by.
- **Paid or not**: a leg's `pay` is `paid` (prepaid or booked), `covered` (by an earlier ticket or the fare cap) or `day` (pay on the day), shown next to its cost.
- **Plan**: each day is a short list of stops and journeys. Tap one to see its photo, hours, tip, directions, routes and the Visited tick.
- **Expenses**: estimated against spent for each day and the whole trip, in £ and RM. Log spending per stop and a "Transport & other" amount per day, and add your own rows under "Other expenses" (what it was + amount, × to remove). Everything you log is saved on this device only and counts towards the day's Spent and budget bar.
- **Nearby**: Google Maps searches for halal food, mosques and toilets near each stop (searched by the place's name and position), plus a search around the middle of the map.
- **Tracking**: tick off stops, log what you spent, and save booking references. All of this is stored in the browser on that one device only (`localStorage`) and never committed.
- **Photos**: loaded from Wikipedia / Wikimedia Commons by each stop's `wiki` page title, with the author and licence credited. Stops without a photo show an icon for the kind of place.
- **Offline**: a service worker caches the app, the trip, map tiles you've viewed and photos once they've been seen.

## Editing the trip

Everything about the trip lives in `trip.json`: trip settings, `stays` (each hotel or flat, with an `id`), bookings, emergency info and the days with their stops.

- A day's `stay` is where you sleep that night; `start` is where the day begins if that's somewhere else (a moving day). Without `start`, the day begins at the previous night's stay.
- A stop with `"cat": "hotel"` and `"stay": "<id>"` is a visit to one of the stays (check-in, a rest, a bag drop).
- Each stop's `next` describes the suggested way to reach the following stop (or tonight's stay, with `"to": "hotel"`), with `alts` for alternatives. A day's `from` is the leg from the start to its first stop. A leg's `cur` overrides the day's currency.
- `costNote` explains a cost; `area` names the town for the Nearby searches.

Booking references, names and phone numbers are kept out of this public file: type references into the Bookings section, which saves them on the device only.

The trip held now is the real UK & Paris trip (21 Dec 2026 – 5 Jan 2027). Its costs are rough per-adult estimates to be edited, and some coordinates are approximate.

## The London sample

The original sample trip is kept in `examples/london-sample.json` for reference. Open it at `?trip=london-sample` (for example https://zzerx7.github.io/trip-planner/?trip=london-sample). Its ticks, spending and bookings are saved separately from the real trip's. Any other file in `examples/` opens the same way, by its name without `.json`.

## Running locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. Opening `index.html` directly as a file won't work, because the page fetches `trip.json`.

## Credits

Map data © OpenStreetMap contributors. Leaflet is BSD-2-Clause licensed (see `vendor/leaflet/LICENSE`). Photos are credited individually in the app.
