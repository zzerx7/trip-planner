{
'use strict';

const $ = s => document.querySelector(s);
// Side-by-side layout (panel beside the map): laptops, and phones held sideways.
const wide = () => window.matchMedia('(min-width: 900px), (orientation: landscape) and (max-height: 520px)').matches;
const DAY_COLOURS = ['#c8102e', '#0f62fe', '#00875a', '#8a3ffc', '#d97706', '#0e7490', '#be185d'];
const HOTEL_COLOUR = '#14202b';
// ?trip=london-sample opens examples/london-sample.json instead of trip.json,
// with its own ticks and spending so they don't mix with the real trip.
const EXAMPLE = (/^[a-z0-9-]+$/.exec(new URLSearchParams(location.search).get('trip') || '') || [])[0];
const TRIP_FILE = EXAMPLE ? `examples/${EXAMPLE}.json` : 'trip.json';
const STORE = EXAMPLE ? `trip-planner:v1:${EXAMPLE}` : 'trip-planner:v1';
const PHOTO_STORE = 'trip-planner:photos:v1';
const ROUTE_STORE = 'trip-planner:routes:v1';

const ICONS = {
  mosque: 'M14.5 3a9 9 0 1 0 6.3 15.4A7.5 7.5 0 1 1 14.5 3z',
  sight: 'M3 21h18M5 21V10M9 21V10M15 21V10M19 21V10M2 10l10-6 10 6',
  museum: 'M3 21h18M5 21V10M9 21V10M15 21V10M19 21V10M2 10l10-6 10 6',
  food: 'M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 0-3 2-3 5s1 4 3 4v9',
  shop: 'M5 8h14l-1 13H6L5 8zM9 8V6a3 3 0 0 1 6 0v2',
  view: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  transport: 'M2 16l20-6-2-2-7 2-5-6-2 1 3 6-5 1-2-2-1 1 2 4z',
  hotel: 'M3 18V7M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5M7 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  park: 'M12 22v-6M12 2l6 9h-4l4 5H6l4-5H6z'
};
const icon = cat => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[cat] || ICONS.sight}"/></svg>`;

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function readStore(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; }
}
function writeStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

let T = null;                       // trip data
let S = readStore(STORE, { visited: {}, spent: {}, other: {}, refs: {} });
S.routeMode = S.routeMode || 'full';
S.booked = S.booked || {};
for (const k of ['visited', 'spent', 'other', 'refs', 'extra']) S[k] = S[k] || {};
S.include = S.include || {};
S.plan = S.plan || {};             // day index -> chosen alternative plan id
delete S.poi;
let P = readStore(PHOTO_STORE, {});  // wiki title -> photo info, or null if none
let R = readStore(ROUTE_STORE, {});  // cached routes from the routing service
let map, layer, lineLayer, highlight;
let legIdx = 0, lastView = null;
const markers = {};
// Keep popups clear of the route buttons at the top of the map.
const POP = { maxWidth: 260, minWidth: 240, autoPanPaddingTopLeft: [10, 64], autoPanPaddingBottomRight: [10, 20] };
const legLines = {};

/* ---------- money & dates ---------- */
// Each day has a currency (e.g. GBP, EUR); a stop, leg or extra can override it with "cur".
const sym = c => ((T.trip.currencies[c] || {}).symbol || '');
const rateOf = c => ((T.trip.currencies[c] || {}).rate || 1);
const local = (n, c) => {
  const v = Number(n) || 0;
  return sym(c) + (Number.isInteger(v) ? v : v.toFixed(2));
};
const rm = n => `${T.trip.homeSymbol} ${Math.round(Number(n) || 0).toLocaleString('en')}`;
const home = (n, c) => rm((Number(n) || 0) * rateOf(c));
const money = (n, c) => (Number(n) ? `${local(n, c)} · ${home(n, c)}` : 'Free');
const conv = (n, from, to) => (Number(n) || 0) * rateOf(from) / rateOf(to);
const dayCur = i => T.days[i].cur || T.trip.cur;
const curOf = (x, i) => (x && x.cur) || dayCur(i);

function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
const fmtDay = s => parseDate(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

/* ---------- trip helpers ---------- */
// Where you sleep: each day names its night's stay; a stop with "stay" is at that hotel.
const stayById = id => T.stays.find(x => x.id === id);
function stayPoint(id) {
  const h = stayById(id);
  return h ? { name: h.name, lat: h.lat, lng: h.lng, address: h.address, stay: h.id } : null;
}
// The day starts at its "start" stay, or else where you slept the night before.
const startStay = i => T.days[i].start || (i > 0 && T.days[i - 1].stay) || T.days[i].stay;
// A stop with no position (e.g. a meal on the plane) is listed but gets no pin or number.
const mapped = s => !!s.stay || s.lat != null;
const point = s => (s.stay ? { ...stayPoint(s.stay), ...s, lat: stayById(s.stay).lat, lng: stayById(s.stay).lng } : s);

// The place you set off from to reach stop j of day i: the previous stop, or the hotel for a
// day that starts there. null means "from wherever you are" (e.g. landing at the airport).
function prevOf(i, j) {
  const day = T.days[i];
  for (let k = j - 1; k >= 0; k--) {
    const s = day.stops[k];
    if (inPlan(s) && mapped(s)) return s.stay ? stayPoint(s.stay) : point(s);
  }
  return day.from ? stayPoint(startStay(i)) : null;
}
// Optional stops are only part of the plan once switched on with "Include".
const inPlan = s => !s.optional || !!S.include[s.id];
// Stop numbers in visiting order; optional stops that are left out get none.
function numbers(day) {
  const out = {};
  let n = 0;
  day.stops.forEach(s => { if (inPlan(s) && mapped(s) && !s.stay) out[s.id] = ++n; }); // hotel visits show "H"
  return out;
}
const fromLine = from => `<span class="from">${from ? `Directions from <b>${esc(from.name)}</b>` : 'Directions from where you are'}</span>`;
function navButtons(to, from, mode) {
  const g = `<a class="btn" href="${esc(gmaps(to, from, mode))}" target="_blank" rel="noopener">Google Maps</a>`;
  if (mode === 'Car') return `${g}<a class="btn" href="${esc(waze(to))}" target="_blank" rel="noopener">Waze</a>`;
  return `<a class="btn cm" href="${esc(citymapper(to, from))}" target="_blank" rel="noopener">Citymapper</a>${g}`;
}

// A day's estimate in that day's currency: stops in the plan, fares (with the daily cap
// where the day has one) and extras such as groceries, fuel and parking.
function estimate(day) {
  const i = T.days.indexOf(day), c = dayCur(i);
  const cost = x => conv(x.cost, curOf(x, i), c);
  const stops = day.stops.filter(inPlan).reduce((a, s) => a + cost(s), 0);
  const opt = day.stops.filter(s => !inPlan(s)).reduce((a, s) => a + cost(s), 0);
  const extras = (day.extras || []).reduce((a, x) => a + cost(x), 0);
  let capped = 0, other = 0;
  legPairs(i).forEach(({ leg: l }) => (l.capped && day.fareCap ? (capped += cost(l)) : (other += cost(l))));
  const fares = Math.min(capped, T.trip.fareCap || Infinity) + other;
  const total = stops + fares + extras;
  return { stops, fares, extras, opt, total, cur: c, rm: total * rateOf(c) };
}
// What you logged for day i, in that day's currency.
function actual(day, i) {
  const c = dayCur(i);
  return day.stops.reduce((a, s) => a + conv(S.spent[s.id], curOf(s, i), c), 0) + (Number(S.other[i]) || 0) + extraSum(i);
}
// Your own expense rows for day i (label + amount, in that day's currency), saved on this device.
const extraRows = i => (Array.isArray(S.extra[i]) ? S.extra[i] : []);
const extraSum = i => extraRows(i).reduce((a, x) => a + (Number(x.amt) || 0), 0);

/* ---------- links ---------- */
function citymapper(to, from) {
  const p = new URLSearchParams({ endcoord: `${to.lat},${to.lng}`, endname: to.name });
  if (from) { p.set('startcoord', `${from.lat},${from.lng}`); p.set('startname', from.name); }
  return `https://citymapper.com/directions?${p}`;
}
const GMODE = { Walk: 'walking', Taxi: 'driving', Car: 'driving' };
const waze = to => `https://waze.com/ul?ll=${to.lat},${to.lng}&navigate=yes`;
function gmaps(to, from, mode) {
  const p = new URLSearchParams({ api: '1', destination: `${to.lat},${to.lng}`, travelmode: GMODE[mode] || 'transit' });
  if (from) p.set('origin', `${from.lat},${from.lng}`);
  return `https://www.google.com/maps/dir/?${p}`;
}

/* ---------- photos (Wikipedia / Wikimedia Commons) ---------- */
const textOf = html => {
  const d = new DOMParser().parseFromString(String(html || ''), 'text/html');
  return (d.body.textContent || '').replace(/\s+/g, ' ').trim();
};

async function wikiQuery(params) {
  const p = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', ...params });
  const r = await fetch(`https://en.wikipedia.org/w/api.php?${p}`);
  if (!r.ok) throw new Error(`Wikipedia ${r.status}`);
  return r.json();
}

async function loadPhotos() {
  const titles = [...new Set(T.days.flatMap(d => d.stops).map(s => s.wiki).filter(t => t && !(t in P)))];
  if (!titles.length || navigator.onLine === false) return false;
  let changed = false;
  for (let i = 0; i < titles.length; i += 40) {
    const batch = titles.slice(i, i + 40);
    try {
      const q = (await wikiQuery({ redirects: '1', prop: 'pageimages', piprop: 'thumbnail|name', pithumbsize: '800', titles: batch.join('|') })).query || {};
      const step = {};
      (q.normalized || []).forEach(n => (step[n.from] = n.to));
      (q.redirects || []).forEach(n => (step[n.from] = n.to));
      const pages = {};
      (q.pages || []).forEach(pg => (pages[pg.title] = pg));
      const files = {};
      batch.forEach(t => {
        let cur = t, guard = 0;
        while (step[cur] && guard++ < 5) cur = step[cur];
        const pg = pages[cur];
        if (pg && pg.thumbnail && pg.pageimage) {
          P[t] = { src: pg.thumbnail.source, file: pg.pageimage, page: pg.title };
          files['File:' + pg.pageimage] = t;
        } else {
          P[t] = null;
        }
        changed = true;
      });
      const fileTitles = Object.keys(files);
      if (fileTitles.length) {
        const m = (await wikiQuery({ prop: 'imageinfo', iiprop: 'extmetadata', iiextmetadatafilter: 'Artist|LicenseShortName', titles: fileTitles.join('|') })).query || {};
        const fnorm = {};
        (m.normalized || []).forEach(n => (fnorm[n.to] = n.from));
        (m.pages || []).forEach(pg => {
          const t = files[pg.title] || files[fnorm[pg.title]];
          const meta = pg.imageinfo && pg.imageinfo[0] && pg.imageinfo[0].extmetadata;
          if (t && P[t] && meta) {
            P[t].artist = textOf(meta.Artist && meta.Artist.value) || 'Unknown author';
            P[t].license = textOf(meta.LicenseShortName && meta.LicenseShortName.value);
          }
        });
      }
    } catch (e) {
      // offline or blocked: leave these titles unset so they're tried again next time
      batch.forEach(t => { if (P[t] === undefined) delete P[t]; });
    }
  }
  if (changed) writeStore(PHOTO_STORE, P);
  return changed;
}

function picture(s, colour, n) {
  const ph = s.wiki && P[s.wiki];
  const num = n == null ? '' : `<span class="num" style="background:${colour}">${esc(n)}</span>`;
  if (!ph) return `<div class="pic">${icon(s.cat)}${num}</div>`;
  const fileUrl = `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(ph.file.replace(/ /g, '_'))}`;
  const credit = [ph.artist, ph.license].filter(Boolean).join(' · ') || 'Wikimedia Commons';
  return `<div class="pic"><img src="${esc(ph.src)}" alt="${esc(s.name)}" loading="lazy" referrerpolicy="no-referrer">${num}<span class="credit">Photo: <a href="${esc(fileUrl)}" target="_blank" rel="noopener">${esc(credit)}</a></span></div>`;
}

/* ---------- routes (OpenStreetMap routing by FOSSGIS / OSRM) ---------- */
const PROFILES = { foot: 'routed-foot', car: 'routed-car' };
const PROFILE_OF_MODE = { Walk: 'foot', Taxi: 'car', Car: 'car' };   // public transport isn't covered
const ROUTE_ATTRIBUTION = 'Routes: <a href="https://routing.openstreetmap.de/about.html">FOSSGIS OSRM</a>';

// Every leg of a day with where it starts and ends.
// When an optional stop is left out, the leg around it comes from its "skip" entry.
function legPairs(i) {
  const d = T.days[i], out = [];
  const start = stayPoint(startStay(i)), night = d.stay ? stayPoint(d.stay) : null;
  const pt = s => (s.stay ? stayPoint(s.stay) : mapped(s) ? point(s) : null);
  // "off" legs touch a stop with no position: listed in the plan, not drawn on the map.
  const add = (leg, from, to, fromId, toId) => out.push({ key: `${i}-${out.length}`, leg, from, to, fromId, toId, off: !from || !to });
  const st = d.stops;
  const act = st.map((s, j) => [s, j]).filter(([s]) => inPlan(s));
  if (!act.length) return out;
  if (d.from && start) add(d.from, start, pt(act[0][0]), 'start', act[0][0].id);
  act.forEach(([s, j], k) => {
    // A stop on the map leads to the next stop on the map (stops with no position in between,
    // like a picnic in the car, are passed by); a stop with no position leads to the very next stop.
    const rest = act.slice(k + 1);
    const nx = mapped(s) ? (rest.find(([x]) => mapped(x)) || rest[0]) : rest[0];
    const skipped = st[j + 1] && !inPlan(st[j + 1]) ? st[j + 1] : null;
    if (nx) {
      const leg = skipped ? (skipped.skip || s.next) : s.next;
      if (leg) add(leg, pt(s), pt(nx[0]), s.id, nx[0].id);
    } else {
      const last = st[st.length - 1];
      const leg = skipped ? (skipped.skip && last.next && last.next.to === 'hotel' ? { ...skipped.skip, to: 'hotel' } : null)
        : (s.next && s.next.to === 'hotel' ? s.next : null);
      if (leg && night) add(leg, pt(s), night, s.id, null);
    }
  });
  return out;
}

async function getRoute(prof, a, b) {
  const k = `${prof}:${a.lat.toFixed(5)},${a.lng.toFixed(5)};${b.lat.toFixed(5)},${b.lng.toFixed(5)}`;
  if (R[k]) return R[k];
  const url = `https://routing.openstreetmap.de/${PROFILES[prof]}/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`routing ${r.status}`);
  const j = await r.json();
  const rt = j.code === 'Ok' && j.routes && j.routes[0];
  if (!rt) throw new Error('no route');
  const v = { d: Math.round(rt.distance), t: Math.round(rt.duration), c: rt.geometry.coordinates.map(([x, y]) => [+y.toFixed(5), +x.toFixed(5)]) };
  R[k] = v;
  writeStore(ROUTE_STORE, R);
  return v;
}

const dist = m => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
const mins = sec => `${Math.max(1, Math.round(sec / 60))} min`;
const routeText = (prof, v) => prof === 'foot'
  ? `Walking: <b>${mins(v.t)}</b> · ${dist(v.d)}`
  : `Driving: <b>${mins(v.t)}</b> · ${dist(v.d)} <span class="muted">(without traffic)</span>`;

function setRouteNote(key, html) {
  const el = document.getElementById('rt-' + key);
  if (el) el.innerHTML = html;
}

// All legs shown in a view: one day, or every day in the overview.
const viewPairs = view => (view === 'overview' ? T.days.flatMap((d, i) => legPairs(i)) : legPairs(view)).filter(p => !p.off);

// Swap straight lines for real walking or driving routes, and fill in each leg's route note.
async function routeView(view) {
  let added = false;
  for (const p of viewPairs(view)) {
    const prof = PROFILE_OF_MODE[p.leg.mode];
    if (!prof) {
      setRouteNote(p.key, `<span class="muted">The map shows a straight line here: OpenStreetMap routing doesn't cover public transport. Use Citymapper for the live route.</span>`);
      continue;
    }
    try {
      const v = await getRoute(prof, p.from, p.to);
      if (currentView() !== view) return;
      const line = legLines[p.key];
      if (line) line.setLatLngs(v.c).setStyle({ dashArray: null, weight: 4, opacity: .85 });
      p.route = v;
      setRouteNote(p.key, routeText(prof, v));
      if (!added) { map.attributionControl.addAttribution(ROUTE_ATTRIBUTION); added = true; }
      if (S.routeMode === 'leg') updateLegBar(view);
    } catch (e) {
      setRouteNote(p.key, `<span class="muted">Route unavailable right now (offline?). The map shows a straight line.</span>`);
    }
  }
}

/* ---------- route toggle: full route / one leg / off ---------- */
function applyRouteMode(view, fit) {
  lineLayer.clearLayers();
  const pairs = viewPairs(view);
  document.querySelectorAll('[data-rmode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.rmode === S.routeMode));
  if (S.routeMode === 'full') pairs.forEach(p => legLines[p.key] && lineLayer.addLayer(legLines[p.key]));
  if (S.routeMode === 'leg' && pairs.length) {
    legIdx = Math.min(Math.max(legIdx, 0), pairs.length - 1);
    const line = legLines[pairs[legIdx].key];
    if (line) {
      lineLayer.addLayer(line);
      if (fit) map.fitBounds(L.latLngBounds([pairs[legIdx].from, pairs[legIdx].to].map(x => [x.lat, x.lng])).extend(line.getBounds()), { padding: [48, 48], maxZoom: 17, animate: false });
    }
  }
  updateLegBar(view);
}

function updateLegBar(view) {
  const bar = $('#legbar');
  const pairs = viewPairs(view);
  if (S.routeMode !== 'leg' || !pairs.length) { bar.hidden = true; return; }
  const p = pairs[legIdx];
  const day = Number(p.key.split('-')[0]);
  const cached = PROFILE_OF_MODE[p.leg.mode] && R[`${PROFILE_OF_MODE[p.leg.mode]}:${p.from.lat.toFixed(5)},${p.from.lng.toFixed(5)};${p.to.lat.toFixed(5)},${p.to.lng.toFixed(5)}`];
  const time = cached ? `${mins(cached.t)} · ${dist(cached.d)} by the route` : `${p.leg.mins} min (planned)`;
  bar.innerHTML = `<button type="button" data-leg="-1" aria-label="Previous leg" ${legIdx ? '' : 'disabled'}>&#9664;</button>
    <div class="legtxt"><small>${view === 'overview' ? `Day ${day + 1} · ` : ''}Leg ${legIdx + 1} of ${pairs.length}</small>
      <b>${esc(p.from.name)} → ${esc(p.to.name)}</b>
      <span><span class="mode ${esc(p.leg.mode)}">${esc(p.leg.mode)}</span>${esc(time)}</span></div>
    <button type="button" data-leg="1" aria-label="Next leg" ${legIdx < pairs.length - 1 ? '' : 'disabled'}>&#9654;</button>`;
  bar.hidden = false;
}

/* ---------- Google Maps searches: halal food, mosques, toilets ---------- */
// Searching for a place name ("halal restaurants near British Museum, London") with the map
// position in the path makes Google search there, not around wherever the phone is.
const NEAR = [
  { id: 'halal', label: 'Halal food', term: 'halal restaurants' },
  { id: 'mosque', label: 'Mosques', term: 'mosques' },
  { id: 'toilets', label: 'Toilets', term: 'public toilets' }
];
const plus = t => encodeURIComponent(t).replace(/%20/g, '+');
const gNear = (term, place, area) => `https://www.google.com/maps/search/${plus(`${term} near ${place.name}${area ? `, ${area}` : ''}`)}/@${(+place.lat).toFixed(5)},${(+place.lng).toFixed(5)},16z`;
const gCentre = (term, c, z) => `https://www.google.com/maps/search/${plus(term)}/@${c.lat.toFixed(5)},${c.lng.toFixed(5)},${z}z`;
const glinks = (place, area) => `<div class="glinks">${NEAR.map(n => `<a href="${esc(gNear(n.term, place, area))}" target="_blank" rel="noopener">${esc(n.label)}</a>`).join('')}</div>`;

function updateCentreLinks() {
  if (!map || !map._loaded) return;   // before the first fitBounds
  const c = map.getCenter();
  document.querySelectorAll('[data-g]').forEach(a => {
    const n = NEAR.find(x => x.id === a.dataset.g);
    if (n) a.href = gCentre(n.term, c, Math.min(17, Math.max(13, Math.round(map.getZoom()))));
  });
}

// A leg's "Walking route" / "Driving route" button: draw that route on top and show its time.
async function showRoute(key, prof) {
  const i = Number(key.split('-')[0]);
  const p = legPairs(i).find(x => x.key === key);
  if (!p) return;
  setRouteNote(key, '<span class="muted">Finding the route…</span>');
  try {
    const v = await getRoute(prof, p.from, p.to);
    if (highlight) highlight.remove();
    highlight = L.polyline(v.c, { color: prof === 'foot' ? '#00754a' : '#14202b', weight: 6, opacity: .9 }).addTo(map);
    map.attributionControl.addAttribution(ROUTE_ATTRIBUTION);
    setRouteNote(key, routeText(prof, v));
    if (!wide()) setPanel(false);
    map.fitBounds(highlight.getBounds(), { padding: [48, 48], maxZoom: 17, animate: false });
  } catch (e) {
    setRouteNote(key, '<span class="muted">Couldn\'t get that route right now. Check your connection, or use Citymapper.</span>');
  }
}

/* ---------- map ---------- */
function setupMap() {
  map = L.map('map', { zoomControl: false, scrollWheelZoom: true });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  layer = L.layerGroup().addTo(map);
  lineLayer = L.layerGroup().addTo(map);
  map.on('moveend', updateCentreLinks);
  map.on('popupopen', e => {
    const id = e.popup.options.stopId;
    const card = id && document.getElementById('card-' + id);
    if (card && wide() && S.ui.open) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
}

function pinIcon(label, colour, hotel, hollow) {
  return L.divIcon({
    className: 'pin' + (hotel ? ' hotel' : '') + (hollow ? ' hollow' : ''),
    html: hollow ? `<span class="num" style="color:${colour};border-color:${colour}">${esc(label)}</span>` : `<span class="num" style="background:${colour}">${esc(label)}</span>`,
    iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14]
  });
}

function popupHtml(s, colour, n, dayIndex, j) {
  const p = point(s);
  const from = prevOf(dayIndex, j);
  const arr = legPairs(dayIndex).find(x => x.toId === s.id);
  return `<div class="pop">${picture(s, colour, null)}<div class="in">
    <span class="when">Day ${dayIndex + 1} · ${esc(s.flexible || s.time || '')}${s.flexible ? ' (flexible)' : ''}${s.optional ? (inPlan(s) ? ' · Optional, included' : ' · Optional') : ''}</span>
    <b>${n ? `${n}. ` : ''}${esc(p.name)}</b>
    <span class="muted">${esc(s.hours || '')}</span>
    <span class="cost">${esc(money(s.cost, curOf(s, dayIndex)))}</span>
    ${fromLine(from)}
    <div class="row">${navButtons(p, from, arr && arr.leg.mode)}</div>
    <div class="row"><button type="button" class="ghost" data-detail="${esc(s.id)}" data-day="${dayIndex}">Details in the plan</button></div>
  </div></div>`;
}

const stayPopup = h => `<div class="pop"><div class="in"><span class="when">${esc(h.nights || '')}</span><b>${esc(h.name)}</b><span class="muted">${esc(h.address || '')}</span>${fromLine(null)}<div class="row">${navButtons(h)}</div></div></div>`;
// The hotels shown with a day: where it starts and where you sleep (all of them for all days).
const viewStays = view => (view === 'overview' ? T.stays.map(h => h.id)
  : [...new Set([startStay(view), T.days[view].stay].filter(Boolean))]);

function drawMap(view) {
  layer.clearLayers();
  if (highlight) { highlight.remove(); highlight = null; }
  Object.keys(markers).forEach(k => delete markers[k]);
  Object.keys(legLines).forEach(k => delete legLines[k]);
  lineLayer.clearLayers();
  const bounds = [];
  const days = view === 'overview' ? T.days.map((d, i) => [d, i]) : [[T.days[view], view]];
  viewStays(view).forEach(id => {
    const h = stayById(id);
    if (!h) return;
    bounds.push([h.lat, h.lng]);
    markers['stay:' + id] = L.marker([h.lat, h.lng], { icon: pinIcon('H', HOTEL_COLOUR, true), title: h.name, zIndexOffset: -100 })
      .bindPopup(stayPopup(h), POP).addTo(layer);   // one pin per stay, shared by its hotel stops
  });
  days.forEach(([d, i]) => {
    const colour = DAY_COLOURS[i % DAY_COLOURS.length];
    const nums = numbers(d);
    d.stops.forEach((s, j) => {
      if (s.stay || !mapped(s)) return; // hotels have their own pins
      const p = point(s);
      bounds.push([p.lat, p.lng]);
      const on = inPlan(s);
      const m = L.marker([p.lat, p.lng], { icon: pinIcon(on ? nums[s.id] : '+', colour, false, s.optional), title: p.name, zIndexOffset: on ? 0 : -50 })
        .bindPopup(popupHtml(s, colour, on ? nums[s.id] : 0, i, j), { ...POP, stopId: s.id })
        .addTo(layer);
      markers[s.id] = m;
    });
    // One line per leg, straight to begin with; routeView() swaps in real routes,
    // and applyRouteMode() decides which are on the map.
    legPairs(i).filter(p => !p.off).forEach(p => {
      legLines[p.key] = L.polyline([[p.from.lat, p.from.lng], [p.to.lat, p.to.lng]], { color: colour, weight: 3, dashArray: '2 8', lineCap: 'round', opacity: .9 });
    });
  });
  if (bounds.length && S.routeMode !== 'leg') map.fitBounds(bounds, { padding: [56, 40], maxZoom: 16 });
  applyRouteMode(view, true);
}

/* ---------- bookings and checks ---------- */
// Everything that needs booking: trip bookings (flights, hotels, car, trains) from trip.json,
// plus stops marked with "book".
function bookingItems() {
  // "days" in trip.json is the day numbers a booking covers: [day] or [first, last] (a hotel's check-in to check-out day).
  const base = (T.bookings || []).map(b => ({ need: 'required', ...b, type: b.type || 'Booking', range: b.days ? [b.days[0] - 1, (b.days[1] || b.days[0]) - 1] : null }));
  const tickets = T.days.flatMap((d, i) => d.stops.filter(s => s.book && inPlan(s)).map(s => ({
    id: s.id, type: 'Ticket', title: s.name, when: `${fmtDay(d.date)}, ${s.flexible || s.time}`, detail: s.book.note,
    need: s.book.need, link: s.book.link, cost: s.cost, cur: curOf(s, i), day: i, range: [i, i]
  })));
  return base.concat(tickets);
}
const needBadge = need => need === 'required' ? '<span class="need req">Must book</span>' : '<span class="need rec">Booking recommended</span>';

function bookingHtml(b) {
  const done = !!S.booked[b.id];
  return `<div class="booking${done ? ' isbooked' : ''}">
    <div class="row"><span class="type">${esc(b.type)}</span>${done ? '<span class="need ok">Booked</span>' : needBadge(b.need)}</div>
    <b>${esc(b.title)}</b><span>${esc(b.when || '')}${b.cost ? ` · ${esc(money(b.cost, b.cur))}` : ''}</span><span class="muted">${esc(b.detail || '')}</span>
    <div class="row">
      <label class="check"><input type="checkbox" id="bk-${esc(b.id)}" data-booked="${esc(b.id)}" ${done ? 'checked' : ''}>Booked</label>
      ${b.link ? `<a class="btn" href="${esc(b.link)}" target="_blank" rel="noopener">Book online</a>` : ''}
      ${b.day != null ? `<button type="button" class="ghost" data-goday="${b.day}" data-goto="${esc(b.id)}">Day ${b.day + 1} plan</button>` : ''}
    </div>
    ${done ? `<label class="field">Reference (saved on this device only)<input id="ref-${esc(b.id)}" data-ref="${esc(b.id)}" value="${esc(S.refs[b.id] || '')}" autocomplete="off" placeholder="e.g. confirmation code"></label>` : ''}
  </div>`;
}

// Things to check or arrange before a day: ticked off like bookings, saved on the device.
const checksFor = i => (T.checks || []).filter(c => c.day === i + 1);
const checkHtml = c => `<label class="check chk${S.booked[c.id] ? ' isdone' : ''}"><input type="checkbox" id="ck-${esc(c.id)}" data-booked="${esc(c.id)}" ${S.booked[c.id] ? 'checked' : ''}><span>${esc(c.text)}</span></label>`;

/* ---------- panel sections ---------- */
const SECTIONS = ['plan', 'nearby', 'expenses', 'bookings', 'info'];
const OPEN = new Set();   // stops and legs expanded in the plan

function renderDays(view) {
  const tabs = [{ id: 'all', b: 'All days', s: `${T.days.length} days` }]
    .concat(T.days.map((d, i) => ({ id: `day-${i + 1}`, b: `Day ${i + 1}`, s: fmtDay(d.date), c: DAY_COLOURS[i % DAY_COLOURS.length] })));
  const cur = view === 'overview' ? 'all' : `day-${view + 1}`;
  $('#days').innerHTML = tabs.map(t =>
    `<a class="tab" href="#${t.id}" ${t.id === cur ? 'aria-current="page"' : ''}><b>${t.c ? `<i style="background:${t.c}"></i>` : ''}${esc(t.b)}</b><span>${esc(t.s)}</span></a>`
  ).join('');
  centreDay();
}
// Scroll the day picker so the chosen day is in the middle (again when the panel opens: a closed panel can't scroll).
function centreDay() {
  const bar = $('#days'), a = $('#days [aria-current]');
  if (a && bar.clientWidth) bar.scrollLeft = a.offsetLeft - bar.offsetLeft - (bar.clientWidth - a.offsetWidth) / 2;
}

// Totals across days in different currencies are added up in the home currency.
const tripTotals = () => {
  const est = T.days.map(estimate), act = T.days.map(actual);
  const actRm = act.map((a, i) => a * rateOf(dayCur(i)));
  const byCur = {};
  est.forEach(e => (byCur[e.cur] = (byCur[e.cur] || 0) + e.total));
  return { est, act, actRm, byCur, estTotal: est.reduce((a, e) => a + e.rm, 0), actTotal: actRm.reduce((a, b) => a + b, 0) };
};
const curList = byCur => Object.entries(byCur).map(([c, n]) => local(Math.round(n), c)).join(' + ');
const stat = (label, big, small, id) => `<div class="stat"${id ? ` id="${id}"` : ''}><small>${label}</small><b>${esc(big)}</b><em>${small}</em></div>`;
const placeStops = d => d.stops.filter(s => inPlan(s) && !s.stay && mapped(s));

// Plan, all days: the trip at a glance, one card per day.
function planAll() {
  const t = T.trip, { est, byCur, estTotal, actTotal } = tripTotals();
  const all = T.days.flatMap(placeStops);
  const visited = all.filter(s => S.visited[s.id]).length;
  const items = bookingItems();
  const nights = t.nights || T.days.filter(d => d.stay).length;
  return `${t.sample ? `<p class="sample">This is a <b>sample trip</b>. Places and opening hours are real; times, bookings and prices are illustrative estimates.</p>` : ''}
    <h2>${esc(t.city)}</h2>
    <p class="lede">${esc(fmtDay(T.days[0].date))} – ${esc(fmtDay(T.days[T.days.length - 1].date))} · ${nights} nights · costs for one adult</p>
    <div class="stats">
      ${stat('Estimated spend', rm(estTotal), esc(curList(byCur)))}
      ${stat('Spent so far', rm(actTotal), `<button type="button" class="linkbtn" data-sec-go="expenses">Expenses</button>`)}
      ${stat('Bookings made', `${items.filter(b => S.booked[b.id]).length} / ${items.length}`, `<button type="button" class="linkbtn" data-sec-go="bookings">See the list</button>`)}
      ${stat('Stops visited', `${visited} / ${all.length}`, 'tick them off as you go')}
    </div>
    <div class="daylist">${T.days.map((d, i) => `<a class="daycard" href="#day-${i + 1}"><i style="background:${DAY_COLOURS[i % DAY_COLOURS.length]}"></i>
      <b>Day ${i + 1} · ${esc(fmtDay(d.date))}</b><em>~${esc(local(est[i].total.toFixed(0), est[i].cur))}</em>
      <small><span style="color:var(--ink);font-weight:600">${esc(d.title)}</span> · ${placeStops(d).map(s => esc(s.name)).join(' · ')}</small></a>`).join('')}</div>`;
}

const dur = m => (m >= 120 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m} min`);
// "pay": "paid" (prepaid or booked), "covered" (by an earlier ticket or the fare cap) or "day" (pay on the day).
function payHtml(l, c) {
  if (l.pay === 'paid') return '<span class="pay paid">Paid</span>';
  if (l.pay === 'covered') return '<span class="pay paid">Covered</span>'; // by a ticket or fare cap you already paid
  const amt = l.cost ? esc(local(l.cost, c)) : 'free';
  return l.pay === 'day' && l.cost ? `<span>· ${amt}</span><span class="pay day">Pay on the day</span>` : `<span>· ${amt}</span>`;
}

function legHtml(pr) {
  const l = pr.leg, key = pr.key, i = Number(key.split('-')[0]), c = curOf(l, i);
  const alts = (l.alts || []).map(a => `${esc(a.mode)}${a.line ? ` (${esc(a.line)})` : ''} ${esc(a.mins)} min · ${a.cost ? esc(local(a.cost, c)) : 'free'}`).join(' · ');
  const dest = pr.to;
  const id = 'leg-' + key;
  return `<details class="leg" id="${esc(id)}" data-open-key="${esc(id)}" ${OPEN.has(id) ? 'open' : ''}><summary>
      ${pr.fromId === 'start' ? `<span class="muted">From ${esc(pr.from.name)}:</span>` : ''}
      <span class="mode ${esc(l.mode)}">${esc(l.mode)}</span><b>${esc(dur(l.mins))}</b>${payHtml(l, c)}${l.to === 'hotel' ? `<b>· to ${esc(pr.to.name)}</b>` : ''}
    </summary><div class="leg-body">
    ${l.line ? `<div class="muted">${esc(l.line)}${l.cost ? ` · ${esc(money(l.cost, c))}` : ''}</div>` : ''}
    ${alts ? `<div class="alts">Or: ${alts}</div>` : ''}
    ${pr.off ? '' : `<div class="rt" id="rt-${esc(key)}"></div>
    ${fromLine(pr.from)}
    <div class="row">${navButtons(dest, pr.from, l.mode)}</div>`}
    ${!pr.off && (PROFILE_OF_MODE[l.mode] || l.mode === 'Walk') ? `<div class="row"><button class="ghost" type="button" data-route="${esc(key)}" data-prof="foot">Walking route</button><button class="ghost" type="button" data-route="${esc(key)}" data-prof="car">Driving route</button></div>` : ''}
  </div></details>`;
}

function stopHtml(d, i, s, j, nums, pairs) {
  const c = DAY_COLOURS[i % DAY_COLOURS.length], cur = curOf(s, i);
  const on = inPlan(s), p = point(s), from = prevOf(i, j);
  const arr = on && pairs.find(x => x.toId === s.id);
  const label = s.stay ? 'H' : !mapped(s) ? (s.onboard ? '✈' : '•') : on ? nums[s.id] : '+';
  const numCls = s.stay ? 'num h' : on ? 'num' : 'num out';
  const prays = ((d.prayer && d.prayer.plan) || []).filter(x => x.stop === s.id);
  const numStyle = s.stay ? `background:${HOTEL_COLOUR}` : on ? `background:${c}` : '';
  const tags = (s.optional ? `<span class="tag opt">${on ? 'Optional · in' : 'Optional'}</span>` : '') + (s.flexible ? '<span class="tag flex">Flexible</span>' : '') + (s.meal ? '<span class="tag meal">Meal</span>' : '') + (prays.length ? '<span class="tag pray">Solat</span>' : '');
  const id = 'card-' + s.id;
  const stay = s.stay && stayById(s.stay);
  return `<details class="stop${S.visited[s.id] ? ' done' : ''}${on ? '' : ' optout'}" id="${esc(id)}" data-open-key="${esc(id)}" ${OPEN.has(id) ? 'open' : ''}>
    <summary><span class="${numCls}" style="${numStyle}">${esc(label)}</span>
      <span class="st"><span class="when">${esc(s.flexible || s.time || '')}${tags}</span><b>${S.visited[s.id] ? '<span class="tick" aria-label="Visited">✓</span>' : ''}${esc(s.name)}</b></span>
      <span class="chev" aria-hidden="true"></span></summary>
    <div class="more">${s.stay ? '' : picture(s, c, null)}<div class="body">
      ${s.optional ? `<label class="check incl"><input type="checkbox" id="inc-${esc(s.id)}" data-include="${esc(s.id)}" ${on ? 'checked' : ''}>Include in the plan</label>` : ''}
      <div class="facts">
        ${stay ? `<div><span>Hotel</span><span>${esc(stay.name)}${stay.address ? `, ${esc(stay.address)}` : ''}</span></div>` : ''}
        ${s.checkout && stay ? `<div><span>Check-out</span><span>${stay.checkout ? `By ${esc(stay.checkout)}` : 'Deadline not in the plan: check your booking'}${s.time ? ` · you leave ${esc(s.time)}` : ''}</span></div>` : ''}
        ${s.meal ? `<div><span>Meal</span><span>${esc(s.meal)}</span></div>` : ''}
        ${prays.map(x => `<div><span>Solat</span><span><b>${esc(x.pray)}</b> · ${esc(x.time)}${x.where ? ` · ${esc(x.where)}` : ''}</span></div>`).join('')}
        ${s.hours ? `<div><span>Hours</span><span>${esc(s.hours)}</span></div>` : ''}
        ${s.cost || (!s.stay && !s.checkout) ? `<div><span>Cost</span><span class="cost">${on ? '' : '+'}${esc(money(s.cost, cur))}${s.costNote ? ` <span class="muted">(${esc(s.costNote)})</span>` : ''}${on ? '' : ' <span class="muted">if included</span>'}</span></div>` : ''}
        ${s.tip ? `<div><span>Tip</span><span>${esc(s.tip)}</span></div>` : ''}
        ${s.book && on ? `<div><span>Booking</span><span>${S.booked[s.id] ? '<span class="need ok">Booked</span>' : needBadge(s.book.need)} ${esc(s.book.note || '')}${s.book.link && !S.booked[s.id] ? ` <a href="${esc(s.book.link)}" target="_blank" rel="noopener">Book online</a>` : ''}</span></div>` : ''}
        ${s.book && !on ? `<div><span>Booking</span><span class="muted">${esc(s.book.note || '')} It joins your bookings list if you include it.</span></div>` : ''}
      </div>
      ${mapped(s) ? `${fromLine(from)}
      <div class="row">${navButtons(p, from, arr ? arr.leg.mode : undefined)}<button class="ghost" type="button" data-show="${esc(s.stay ? 'stay:' + s.stay : s.id)}">Show on map</button></div>` : ''}
      ${on && !s.stay && mapped(s) ? `<div class="track">
        <label class="check"><input type="checkbox" id="v-${esc(s.id)}" data-visit="${esc(s.id)}" ${S.visited[s.id] ? 'checked' : ''}>Visited</label>
        ${s.book ? `<label class="check"><input type="checkbox" id="bkc-${esc(s.id)}" data-booked="${esc(s.id)}" ${S.booked[s.id] ? 'checked' : ''}>Booked</label>` : ''}
      </div>` : ''}
    </div></div></details>`;
}

/* ---------- prayer times (MWL: Fajr 18°, Isha 17°, Asr one shadow length) ---------- */
// Worked out on the device from the date and place, so it works offline. Returns UTC Dates.
function prayerTimes(date, lat, lng) {
  const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
  const fix = (a, b) => ((a % b) + b) % b;
  const [y, m, dd] = date.split('-').map(Number);
  const Y = m <= 2 ? y - 1 : y, M = m <= 2 ? m + 12 : m, A = Math.floor(Y / 100), B = 2 - A + Math.floor(A / 4);
  const jd = Math.floor(365.25 * (Y + 4716)) + Math.floor(30.6001 * (M + 1)) + dd + B - 1524.5 - lng / 360;
  const sun = t => {
    const D = jd + t - 2451545, g = rad(fix(357.529 + 0.98560028 * D, 360)), q = fix(280.459 + 0.98564736 * D, 360);
    const L = rad(fix(q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g), 360)), e = rad(23.439 - 0.00000036 * D);
    const ra = deg(Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L))) / 15;
    return { decl: Math.asin(Math.sin(e) * Math.sin(L)), eqt: q / 15 - fix(ra, 24) };
  };
  const noon = t => fix(12 - sun(t).eqt, 24);
  const angleTime = (angle, t, before) => {
    const { decl } = sun(t), la = rad(lat);
    const h = deg(Math.acos((-Math.sin(rad(angle)) - Math.sin(decl) * Math.sin(la)) / (Math.cos(decl) * Math.cos(la)))) / 15;
    return noon(t) + (before ? -h : h);
  };
  const asr = t => { const { decl } = sun(t); return angleTime(-deg(Math.atan(1 / (1 + Math.tan(Math.abs(rad(lat) - decl))))), t); };
  let h = { fajr: 5, sunrise: 6, dhuhr: 12, asr: 13, maghrib: 18, isha: 18 };
  for (let k = 0; k < 2; k++) {
    const t = x => x / 24;
    h = { fajr: angleTime(18, t(h.fajr), true), sunrise: angleTime(0.833, t(h.sunrise), true), dhuhr: noon(t(h.dhuhr)),
      asr: asr(t(h.asr)), maghrib: angleTime(0.833, t(h.maghrib)), isha: angleTime(17, t(h.isha)) };
  }
  const base = Date.UTC(y, m - 1, dd);
  const out = {};
  Object.entries(h).forEach(([k, v]) => { out[k] = isNaN(v) ? null : new Date(base + (v - lng / 15) * 3600e3 + (k === 'dhuhr' ? 60e3 : 0)); });
  return out;
}
const PRAYERS = [['fajr', 'Subuh'], ['sunrise', 'Syuruk'], ['dhuhr', 'Zohor'], ['asr', 'Asar'], ['maghrib', 'Maghrib'], ['isha', 'Isyak']];
const clock = (dt, tz) => dt ? dt.toLocaleTimeString('en-GB', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).replace(' ', '').toLowerCase() : '–';

// The day's prayer box: times for the place, then where and when to pray, linked to the stops.
function prayerHtml(d, i, nums) {
  const pr = d.prayer, start = stayById(startStay(i)) || {};
  const lat = pr.lat ?? start.lat, lng = pr.lng ?? start.lng, tz = pr.tz || d.tz || T.trip.tz || 'Europe/London';
  const t = prayerTimes(d.date, lat, lng);
  const stopName = id => { const s = d.stops.find(x => x.id === id); return s ? `${s.stay ? 'H' : !mapped(s) ? (s.onboard ? '✈' : '•') : nums[s.id] || ''} ${s.name}` : ''; };
  const fold = (key, title, body) => `<details class="daynote prayer" data-open-key="${key}-${i}" ${OPEN.has(`${key}-${i}`) ? 'open' : ''}><summary>${title}</summary>${body}</details>`;
  return fold('ptimes', `Prayer times · ${esc(pr.place || start.city || '')}`, `<div class="ptimes">${PRAYERS.map(([k, n]) => `<div${k === 'sunrise' ? ' class="sr"' : ''}><span>${n}</span><b>${esc(clock(t[k], tz))}</b></div>`).join('')}</div>
      <p class="muted">Worked out for ${esc(pr.place || 'this place')} with the MWL method (Fajr 18°, Isha 17°). Check them in your prayer app.</p>`)
    + ((pr.plan || []).length ? fold('pplan', `Where to pray (${pr.plan.length})`, `<ol class="pplan">${pr.plan.map(x => `<li><b>${esc(x.pray)}</b> <span class="muted">${esc(x.time)}</span>
      <span>${esc(x.where || '')}</span>${x.stop ? ` <button type="button" class="linkbtn" data-goday="${i}" data-goto="${esc(x.stop)}">${esc(stopName(x.stop))}</button>` : ''}</li>`).join('')}</ol>${pr.note ? `<p class="muted">${esc(pr.note)}</p>` : ''}`) : '');
}

function planDay(i) {
  const d = T.days[i];
  const c = DAY_COLOURS[i % DAY_COLOURS.length];
  const e = estimate(d), cur = e.cur;
  const pairs = legPairs(i), nums = numbers(d);
  const night = d.stay && stayById(d.stay);
  const checks = checksFor(i), left = checks.filter(x => !S.booked[x.id]).length;
  let html = `<p class="when" style="color:${c}">Day ${i + 1} · ${esc(fmtDay(d.date))}</p>
    <h2>${esc(d.title)}</h2><p class="lede">${esc(d.summary)}</p>
    ${night ? `<p class="note" style="margin:0 0 6px">Tonight: <b>${esc(night.name)}</b></p>` : ''}
    <p class="note" style="margin:0 0 12px">About <b>${esc(local(e.total.toFixed(0), cur))}</b> (${esc(home(e.total, cur))}) today${hotelPays(d).map(s => `, including ${esc(local(s.cost, curOf(s, i)))} for ${esc(stayById(s.stay).name)}`).join('')}${e.opt ? `, +${esc(local(e.opt.toFixed(0), cur))} for optional extras` : ''}. Spent so far: <b>${esc(local(actual(d, i).toFixed(0), cur))}</b>. <button type="button" class="linkbtn" data-sec-go="expenses">Log spending</button></p>
    ${d.prayer ? prayerHtml(d, i, nums) : ''}
    ${d.solat && !d.prayer ? `<details class="daynote" data-open-key="solat-${i}" ${OPEN.has('solat-' + i) ? 'open' : ''}><summary>Solat times</summary><p>${esc(d.solat)}</p></details>` : ''}
    ${checks.length ? `<details class="daynote" data-open-key="checks-${i}" ${OPEN.has('checks-' + i) ? 'open' : ''}><summary>Before the day: ${left ? `${left} of ${checks.length} to check` : 'all checked'}</summary><div class="checks">${checks.map(checkHtml).join('')}</div></details>` : ''}
    <div class="timeline">`;
  if (d.plans && d.plans.after === 'start') html += plansHtml(d, i);
  pairs.filter(x => x.fromId === 'start').forEach(x => (html += legHtml(x)));
  d.stops.forEach((s, j) => {
    html += stopHtml(d, i, s, j, nums, pairs);
    pairs.filter(x => x.fromId === s.id).forEach(x => (html += legHtml(x)));
    if (d.plans && s.id === d.plans.after) html += plansHtml(d, i);
  });
  return html + `</div>${d.end ? `<p class="note">${esc(d.end)}</p>` : ''}<p class="note">Tap a stop or a journey for details, directions and routes.</p>`;
}

function nearbyHtml(view) {
  const row = (place, label, area) => `<div class="nearrow"><b>${label}</b>${glinks(place, area)}</div>`;
  const stayRow = id => { const h = stayById(id); return h ? row(h, `<span class="num h" style="background:${HOTEL_COLOUR}">H</span>${esc(h.name)}`, h.city) : ''; };
  const dayRows = i => {
    const d = T.days[i], nums = numbers(d), c = DAY_COLOURS[i % DAY_COLOURS.length];
    return placeStops(d).map(s => row(point(s), `<span class="num" style="background:${c}">${nums[s.id]}</span>${esc(s.name)}`, s.area || d.city)).join('');
  };
  return `<h2>Nearby</h2>
    <p class="lede">Halal food, mosques and toilets around each stop, searched on Google Maps.</p>
    <div class="near">
      <div class="nearrow centre"><b>Around the middle of the map</b><span class="muted" style="font-size:13px">Move the map first, then search.</span>
        <div class="glinks">${NEAR.map(n => `<a data-g="${n.id}" href="https://www.google.com/maps" target="_blank" rel="noopener">${esc(n.label)}</a>`).join('')}</div></div>
      ${view === 'overview'
        ? T.days.map((d, i) => `<h4 class="sub">Day ${i + 1} · ${esc(d.title)}</h4>${dayRows(i)}`).join('')
        : viewStays(view).map(stayRow).join('') + dayRows(view)}
    </div>
    <p class="note">Results open in Google Maps. Check halal status with the restaurant, and opening times before you go.</p>`;
}

// Hotel payments counted in a day's estimate (e.g. a room paid at the hotel), so a big total makes sense.
const hotelPays = d => d.stops.filter(s => s.stay && Number(s.cost) && inPlan(s) && /pay at the hotel/i.test(s.costNote || ''));
const hotelNote = (d, i) => hotelPays(d).map(s => `<small class="incl">incl. ${esc(local(s.cost, curOf(s, i)))} for ${esc(stayById(s.stay).name)}, paid at the hotel</small>`).join('');

function expensesHtml(view) {
  const { est, act, actRm, byCur, estTotal, actTotal } = tripTotals();
  // Each day's bar is its own estimate (full width); it fills as you log spending and turns red past the estimate.
  const bars = `<div class="bars">${T.days.map((d, i) => {
    const c = DAY_COLOURS[i % DAY_COLOURS.length], cur = est[i].cur, e = est[i].total, a = act[i];
    const over = a > e + 0.005, pct = over ? 100 : e > 0 ? a / e * 100 : 0;
    const label = (over ? `<b class="overby">${esc(local((a - e).toFixed(0), cur))} over</b> · ${esc(local(a.toFixed(0), cur))} of ~${esc(local(e.toFixed(0), cur))}`
      : `${esc(local(a.toFixed(0), cur))} of ~${esc(local(e.toFixed(0), cur))}`);
    return `<div class="bar-row${over ? ' over' : ''}"><div class="bar-label"><a href="#day-${i + 1}">Day ${i + 1} · ${esc(d.title)}</a><span>${label}</span></div>
      <div class="bar" role="img" aria-label="Day ${i + 1}: ${esc(local(a.toFixed(0), cur))} spent of about ${esc(local(e.toFixed(0), cur))}${over ? ', over the estimate' : ''}"><i class="est" style="width:100%;background:${c}"></i><i class="fill" style="width:${pct.toFixed(1)}%;${over ? '' : `background:${c}`}"></i></div>${hotelNote(d, i)}</div>`;
  }).join('')}</div><div class="legend"><span class="e">Estimate (full bar)</span><span>Spent</span><span class="o">Over the estimate</span></div>`;
  const notes = `<p class="note">Costs are for one adult and exclude prepaid hotels, flights, trains and tickets. ${esc(T.trip.fareCapNote || '')}</p>
    <p class="note">${esc(T.trip.rateNote)} ${esc(T.trip.costNote)}</p>`;
  if (view === 'overview') {
    return `<h2>Expenses</h2><p class="lede">Whole trip. Pick a day above to log spending.</p>
      <div class="stats">${stat('Estimated', rm(estTotal), esc(curList(byCur)))}${stat('Spent', rm(actTotal), '')}${stat('Left of estimate', rm(Math.max(0, estTotal - actTotal)), '')}</div>
      <h3>By day</h3>${bars}${notes}`;
  }
  const d = T.days[view], e = est[view], nums = numbers(d), cur = e.cur;
  const c = DAY_COLOURS[view % DAY_COLOURS.length];
  const rows = d.stops.filter(s => inPlan(s) && mapped(s) && (!s.stay || Number(s.cost))).map(s => `<div class="spendrow">
      <b><span class="num" style="background:${s.stay ? HOTEL_COLOUR : c};width:22px;height:22px;font-size:11px;box-shadow:none;margin-right:6px;vertical-align:-4px">${s.stay ? 'H' : nums[s.id]}</span>${esc(s.name)}${s.stay && s.costNote ? ` <span class="muted">(${esc(s.costNote)})</span>` : ''}</b>
      <small>Estimate ${esc(money(s.cost, curOf(s, view)))}</small>
      <label class="spent">${esc(sym(curOf(s, view)))}<input id="s-${esc(s.id)}" data-spent="${esc(s.id)}" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(S.spent[s.id] ?? '')}" placeholder="0" aria-label="Spent at ${esc(s.name)}"></label>
    </div>`).join('');
  const extras = (d.extras || []).map(x => `${esc(x.label)} ~${esc(local(x.cost, curOf(x, view)))}`).join(' · ');
  return `<p class="when" style="color:${c}">Day ${view + 1} · ${esc(fmtDay(d.date))}</p><h2>Expenses</h2>
    <div class="stats">${stat('Estimated today', local(e.total.toFixed(0), cur), esc(home(e.total, cur)) + hotelNote(d, view))}${stat('Spent today', local(act[view].toFixed(0), cur), esc(home(act[view], cur)), 'sum-day')}</div>
    <h3>What you spent</h3>
    <div class="spendlist">${rows}
      <div class="spendrow total"><b>Transport &amp; other</b><small>Fares ~${esc(local(e.fares.toFixed(2), cur))}${d.fareCap ? ' after the daily cap' : ''}${extras ? `. Also estimated: ${extras}` : ''}</small>
        <label class="spent">${esc(sym(cur))}<input id="other-${view}" data-other="${view}" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(S.other[view] ?? '')}" placeholder="0" aria-label="Transport and other spending"></label></div>
    </div>
    <h4 class="sub">Other expenses</h4>
    <div class="spendlist">${extraRows(view).map((x, k) => `<div class="spendrow mine">
        <input class="what" id="xl-${view}-${k}" data-xlabel="${view}:${k}" type="text" maxlength="60" value="${esc(x.label || '')}" placeholder="What was it? e.g. Souvenirs" aria-label="Other expense ${k + 1}: what it was">
        <label class="spent">${esc(sym(cur))}<input id="xa-${view}-${k}" data-xamt="${view}:${k}" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(x.amt ?? '')}" placeholder="0" aria-label="Other expense ${k + 1}: amount"></label>
        <button type="button" class="xdel" data-xdel="${view}:${k}" aria-label="Remove other expense ${k + 1}${x.label ? ': ' + esc(x.label) : ''}">×</button>
      </div>`).join('')}
      <div class="spendrow addrow"><button type="button" class="btn" data-xadd="${view}">+ Add an expense</button>${extraRows(view).length ? `<small>${esc(local(extraSum(view).toFixed(2), cur))} in ${extraRows(view).length} ${extraRows(view).length === 1 ? 'row' : 'rows'}, counted in Spent today</small>` : '<small>Snacks, souvenirs, tips, anything not listed above</small>'}</div>
    </div>
    <p class="note" id="sum-trip">Whole trip: ${esc(rm(actTotal))} spent of ~${esc(rm(estTotal))}.</p>
    <h3>All days</h3>${bars}${notes}`;
}

// With a day picked above, only the bookings that cover that day; with All days, everything. Both in day order.
const startOf = b => (b.range ? b.range[0] : 99);
function bookingsHtml(view) {
  const all = bookingItems(), one = view !== 'overview';
  const items = (one ? all.filter(b => b.range && b.range[0] <= view && view <= b.range[1]) : all)
    .sort((a, b) => startOf(a) - startOf(b));
  const todo = items.filter(b => !S.booked[b.id]).sort((a, b) => startOf(a) - startOf(b) || (a.need === 'required' ? 0 : 1) - (b.need === 'required' ? 0 : 1));
  const done = items.filter(b => S.booked[b.id]);
  const scope = one ? `<p class="when" style="color:${DAY_COLOURS[view % DAY_COLOURS.length]}">Day ${view + 1} · ${esc(fmtDay(T.days[view].date))}</p>` : '';
  const lede = one ? `<p class="lede">Bookings for this day, including hotels you check in to or out of. Pick <b>All days</b> above to see every booking.</p>`
    : `<p class="lede">Every booking for the trip, in day order. Pick a day above to see just that day's.</p>`;
  const checks = T.checks || [], checksLeft = checks.filter(c => !S.booked[c.id]).length;
  return `${scope}<h2 id="bookings">Bookings</h2>${lede}
    <div class="bar-row" style="margin-top:10px"><div class="bar-label"><span><b>${done.length} of ${items.length}</b> booked</span><span>${todo.filter(b => b.need === 'required').length} must-book left</span></div>
      <div class="bar"><i style="width:${(done.length / Math.max(1, items.length) * 100).toFixed(1)}%;background:var(--ok)"></i></div></div>
    <h4 class="sub">Still to book (${todo.length})</h4>
    <div class="list">${todo.map(bookingHtml).join('') || `<p class="muted">${items.length ? 'Everything is booked.' : 'Nothing to book for this day.'}</p>`}</div>
    ${done.length ? `<h4 class="sub">Booked (${done.length})</h4><div class="list">${done.map(bookingHtml).join('')}</div>` : ''}
    ${checks.length ? `<h4 class="sub">Checks before each day (${checksLeft} left)</h4>
      ${T.days.map((d, i) => checksFor(i).length ? `<details class="daynote" data-open-key="bchecks-${i}" ${OPEN.has('bchecks-' + i) ? 'open' : ''}><summary>Day ${i + 1} · ${esc(fmtDay(d.date))}: ${checksFor(i).filter(c => !S.booked[c.id]).length} of ${checksFor(i).length} left</summary><div class="checks">${checksFor(i).map(checkHtml).join('')}</div></details>` : '').join('')}` : ''}
    <p class="note">Ticks and references are saved on this device only.</p>`;
}

function sosHtml() {
  const e = T.emergency;
  return e.numbers.map(n => `<div class="call"><a href="tel:${esc(n.number)}">${esc(n.number)}</a><b>${esc(n.label)}</b><small>${esc(n.note || '')}</small></div>`).join('')
    + e.places.map(p => `<div class="place"><b>${esc(p.label)}</b><span>${esc(p.address)}</span>${p.note ? `<span class="muted">${esc(p.note)}</span>` : ''}
      ${fromLine(null)}<div class="row">${navButtons({ lat: p.lat, lng: p.lng, name: p.label })}</div></div>`).join('')
    + (e.tips || []).map(t => `<p class="muted">${esc(t)}</p>`).join('');
}

function infoHtml() {
  const t = T.trip;
  return `${t.sample ? `<p class="sample">This is a <b>sample trip</b>. Places and opening hours are real; times, bookings and prices are illustrative estimates.</p>` : ''}
    <h2>Info</h2>
    ${t.travellers ? `<p class="lede">${esc(t.travellers)}</p>` : ''}
    <h3>Where you're staying</h3>
    <div class="list">${T.stays.map(h => `<div class="booking"><span class="type">${esc(h.nights || '')}</span><b>${esc(h.name)}</b><span class="muted">${esc(h.address || '')}</span>
      ${h.note ? `<span class="muted">${esc(h.note)}</span>` : ''}${fromLine(null)}<div class="row">${navButtons(stayPoint(h.id))}</div></div>`).join('')}</div>
    <h3>Emergency</h3>
    <div class="sosbox">${sosHtml()}</div>
    <h3>Money</h3>
    <p class="note">${esc(t.rateNote)}</p>
    ${t.fareCapNote ? `<p class="note">${esc(t.fareCapNote)}</p>` : ''}
    <p class="note">${esc(t.costNote)}</p>
    ${(t.notes || []).length ? `<h3>Good to know</h3>${t.notes.map(n => `<p class="note">${esc(n)}</p>`).join('')}` : ''}
    <h3>Your data</h3>
    <p class="note">Visited ticks, spending, bookings, checks and references are saved in this browser on this device only. They aren't sent anywhere.</p>`;
}

function panelHtml(sec, view) {
  if (sec === 'nearby') return nearbyHtml(view);
  if (sec === 'expenses') return expensesHtml(view);
  if (sec === 'bookings') return bookingsHtml(view);
  if (sec === 'info') return infoHtml();
  return view === 'overview' ? planAll() : planDay(view);
}

function currentView() {
  const m = /^#day-(\d+)$/.exec(location.hash);
  if (m && T.days[m[1] - 1]) return Number(m[1]) - 1;
  return 'overview';
}

// Redraw the panel, keeping its scroll position and the focused field.
function renderPanel(keep) {
  const panel = $('#panel');
  const y = panel.scrollTop, focus = document.activeElement && panel.contains(document.activeElement) ? document.activeElement.id : null;
  panel.innerHTML = panelHtml(S.ui.sec, currentView());
  if (keep) panel.scrollTop = y;
  if (focus && document.getElementById(focus)) document.getElementById(focus).focus({ preventScroll: true });
  updateCentreLinks();
  if (S.ui.sec === 'plan') viewPairs(currentView()).forEach(p => {
    const prof = PROFILE_OF_MODE[p.leg.mode];
    const v = prof && R[`${prof}:${p.from.lat.toFixed(5)},${p.from.lng.toFixed(5)};${p.to.lat.toFixed(5)},${p.to.lng.toFixed(5)}`];
    if (v) setRouteNote(p.key, routeText(prof, v));
    else if (!prof) setRouteNote(p.key, '<span class="muted">The map shows a straight line here: OpenStreetMap routing doesn\'t cover public transport. Use Citymapper for the live route.</span>');
  });
}

function render(keep) {
  const view = currentView();
  renderDays(view);
  renderPanel(keep);
  if (view !== lastView) { legIdx = 0; lastView = view; }
  drawMap(view);
  routeView(view);
}

/* ---------- the panel: open, close, switch section ---------- */
function applyPanel() {
  const app = $('#app');
  app.dataset.open = S.ui.open;
  app.dataset.section = S.ui.sec;
  document.querySelectorAll('.rail [data-sec]').forEach(b => {
    const on = S.ui.open && b.dataset.sec === S.ui.sec;
    b.setAttribute('aria-current', on);
    b.setAttribute('aria-expanded', on);
  });
  if (S.ui.open) requestAnimationFrame(centreDay);
  // On a laptop the map changes width when the panel opens or closes.
  if (map) requestAnimationFrame(() => map.invalidateSize({ pan: false }));
}

function setPanel(open, sec) {
  const changed = sec && sec !== S.ui.sec;
  S.ui.open = open;
  if (sec) S.ui.sec = sec;
  writeStore(STORE, S);
  applyPanel();
  if (changed) { renderPanel(); $('#panel').scrollTop = 0; }
}

// Open a stop's details in the plan for its day.
function goToStop(id, day) {
  const key = 'card-' + id;
  OPEN.add(key);
  const scroll = () => { const el = document.getElementById(key); if (el) el.scrollIntoView({ block: 'start' }); };
  setPanel(true, 'plan');
  if (currentView() !== day) {
    location.hash = `#day-${day + 1}`;   // hashchange re-renders; scroll after it
    window.addEventListener('hashchange', () => setTimeout(scroll, 0), { once: true });
  } else {
    renderPanel(true);
    scroll();
  }
}

/* ---------- events ---------- */
function bind() {
  window.addEventListener('hashchange', () => { render(); $('#panel').scrollTop = 0; });
  document.querySelectorAll('.rail [data-sec]').forEach(b => b.addEventListener('click', () => {
    const sec = b.dataset.sec;
    setPanel(!(S.ui.open && S.ui.sec === sec), sec);
  }));
  $('#collapse').addEventListener('click', () => setPanel(false));
  $('#scrim').addEventListener('click', () => setPanel(false));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && S.ui.open && !wide() && !$('#sos').open) setPanel(false);
  });

  const panel = $('#panel');
  panel.addEventListener('toggle', e => {
    const k = e.target.dataset && e.target.dataset.openKey;
    if (k) { if (e.target.open) OPEN.add(k); else OPEN.delete(k); }
  }, true);
  panel.addEventListener('change', e => {
    const el = e.target;
    let redrawMap = false;
    if (el.dataset.visit) {
      if (el.checked) S.visited[el.dataset.visit] = true; else delete S.visited[el.dataset.visit];
    } else if (el.dataset.spent) {
      const v = parseFloat(el.value);
      if (v >= 0) S.spent[el.dataset.spent] = v; else delete S.spent[el.dataset.spent];
    } else if (el.dataset.other) {
      const v = parseFloat(el.value);
      if (v >= 0) S.other[el.dataset.other] = v; else delete S.other[el.dataset.other];
    } else if (el.dataset.xlabel || el.dataset.xamt) {
      const [d, k] = (el.dataset.xlabel || el.dataset.xamt).split(':').map(Number), row = extraRows(d)[k];
      if (!row) return;
      if (el.dataset.xlabel) { row.label = el.value.trim(); writeStore(STORE, S); return; }   // totals unchanged
      const v = parseFloat(el.value);
      row.amt = v >= 0 ? v : '';
    } else if (el.dataset.include) {
      if (el.checked) S.include[el.dataset.include] = true; else delete S.include[el.dataset.include];
      redrawMap = true;   // route, numbers, budget and bookings all change
    } else if (el.dataset.booked) {
      S.booked[el.dataset.booked] = el.checked; // false (not deleted) so an untick beats "booked": true in trip.json
    } else if (el.dataset.ref) {
      S.refs[el.dataset.ref] = el.value.trim();
      writeStore(STORE, S);
      return;
    } else return;
    writeStore(STORE, S);
    // Wait for focus to move (e.g. Tab to the next box), so it can be kept after the redraw.
    setTimeout(() => (redrawMap ? render(true) : renderPanel(true)), 0);
  });
  panel.addEventListener('click', e => {
    const r = e.target.closest('[data-route]');
    if (r) { showRoute(r.dataset.route, r.dataset.prof); return; }
    const go = e.target.closest('[data-sec-go]');
    if (go) { setPanel(true, go.dataset.secGo); return; }
    const xa = e.target.closest('[data-xadd]');
    if (xa) {
      const d = Number(xa.dataset.xadd);
      S.extra[d] = [...extraRows(d), { label: '', amt: '' }];
      writeStore(STORE, S); renderPanel(true);
      const box = document.getElementById(`xl-${d}-${S.extra[d].length - 1}`);
      if (box) box.focus();
      return;
    }
    const xd = e.target.closest('[data-xdel]');
    if (xd) {
      const [d, k] = xd.dataset.xdel.split(':').map(Number);
      S.extra[d] = extraRows(d).filter((_, j) => j !== k);
      if (!S.extra[d].length) delete S.extra[d];
      writeStore(STORE, S); renderPanel(true);
      return;
    }
    const pb = e.target.closest('[data-plan]');
    if (pb) { S.plan[pb.dataset.planDay] = pb.dataset.plan; writeStore(STORE, S); applyPlans(); legIdx = 0; render(true); return; }
    const gd = e.target.closest('[data-goday]');
    if (gd) { goToStop(gd.dataset.goto, Number(gd.dataset.goday)); return; }
    const b = e.target.closest('[data-show]');
    if (!b) return;
    const m = markers[b.dataset.show];
    if (!m) return;
    if (!wide()) setPanel(false);
    map.setView(m.getLatLng(), Math.max(map.getZoom(), 15), { animate: false });
    m.openPopup();
  });
  $('#map').addEventListener('click', e => {
    const b = e.target.closest('[data-detail]');
    if (b) { map.closePopup(); goToStop(b.dataset.detail, Number(b.dataset.day)); }
  });
  document.querySelectorAll('[data-rmode]').forEach(b => b.addEventListener('click', () => {
    S.routeMode = b.dataset.rmode; writeStore(STORE, S);
    if (highlight) { highlight.remove(); highlight = null; }
    if (S.routeMode === 'leg') map.closePopup();
    applyRouteMode(currentView(), S.routeMode === 'leg');
  }));
  $('#legbar').addEventListener('click', e => {
    const b = e.target.closest('[data-leg]');
    if (!b || b.disabled) return;
    legIdx += Number(b.dataset.leg);
    applyRouteMode(currentView(), true);
  });
  const dlg = $('#sos');
  $('#sos-open').addEventListener('click', () => { $('#sos-body').innerHTML = sosHtml(); dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', ''); });
  $('#sos-close').addEventListener('click', () => dlg.close ? dlg.close() : dlg.removeAttribute('open'));
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
}

/* ---------- start ---------- */
// Older trip files (like the London sample) have one hotel and one currency: convert them.
function normalize(t) {
  if (!t.stays) {
    t.stays = t.hotel ? [{ id: 'hotel', ...t.hotel }] : [];
    t.days.forEach(d => {
      if (t.hotel && d.stay === undefined) d.stay = 'hotel';
      d.stops.forEach(s => { if (s.hotel) { s.stay = 'hotel'; delete s.hotel; } });
      if (d.fareCap === undefined) d.fareCap = true;
    });
  }
  if (!t.trip.currencies) {
    t.trip.cur = t.trip.cur || 'LOCAL';
    t.trip.currencies = { [t.trip.cur]: { symbol: t.trip.symbol, rate: t.trip.rate } };
  }
  t.days.forEach(d => (d.city = d.city || t.trip.city));
}

/* ---------- alternative plans (e.g. Plan A / Plan B after a stop) ---------- */
// A day's "plans" holds options; the chosen one's stops go in after plans.after,
// any "end" stops close the day after the shared ones, and its prayer entries join the day's own. The choice is saved on the device.
const planChoice = i => { const pl = T.days[i].plans, o = pl.options; return o.find(x => x.id === S.plan[i]) || o[0]; };
function applyPlans() {
  T.days.forEach((d, i) => {
    if (!d.plans) return;
    if (!d._base) { d._base = d.stops; d._basePray = (d.prayer && d.prayer.plan) || []; d._baseStart = d.start; }
    const o = planChoice(i), k = d.plans.after === 'start' ? 0 : d._base.findIndex(x => x.id === d.plans.after) + 1;
    d.start = o.start || d._baseStart;   // an option can begin the day at another stay
    const at = k ? [{ ...d._base[k - 1], ...(o.next ? { next: o.next } : {}) }] : [];   // the leg on from the shared stop can differ per plan
    d.stops = k ? [...d._base.slice(0, k - 1), ...at, ...(o.stops || []), ...d._base.slice(k), ...(o.end || [])]
      : d.plans.after === 'start' ? [...(o.stops || []), ...d._base, ...(o.end || [])] : [...d._base, ...(o.stops || []), ...(o.end || [])];
    if (d.prayer) d.prayer.plan = [...d._basePray, ...(o.prayer || [])];
  });
}
function plansHtml(d, i) {
  const pl = d.plans, o = planChoice(i);
  return `<div class="plans"><p class="when">${esc(pl.label || 'Choose a plan')}</p>
    <div class="plansw" role="group" aria-label="${esc(pl.label || 'Choose a plan')}">${pl.options.map(x => `<button type="button" data-plan-day="${i}" data-plan="${esc(x.id)}" aria-pressed="${x.id === o.id}">${esc(x.name)}</button>`).join('')}</div>
    ${o.summary ? `<p class="muted">${esc(o.summary)}</p>` : ''}</div>`;
}

async function start() {
  try { localStorage.removeItem('trip-planner:poi:v1'); } catch { /* old nearby-search cache */ }
  if (!S.ui || !SECTIONS.includes(S.ui.sec)) S.ui = { open: wide(), sec: 'plan' };
  applyPanel();
  try {
    const r = await fetch(TRIP_FILE, { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    T = await r.json();
  } catch (e) {
    $('#subtitle').textContent = `Could not load ${TRIP_FILE}. Open this page through a web server, not as a file.`;
    return;
  }
  normalize(T);
  applyPlans();
  // Things trip.json marks as already booked start ticked, until you untick them here.
  [...(T.bookings || []), ...T.days.flatMap(d => [...d.stops, ...(d.plans ? d.plans.options.flatMap(o => [...(o.stops || []), ...(o.end || [])]) : [])].filter(s => s.book).map(s => ({ id: s.id, booked: s.book.booked })))]
    .forEach(b => { if (b.booked && !(b.id in S.booked)) S.booked[b.id] = true; });
  document.title = T.trip.title;
  $('#title').innerHTML = `${esc(T.trip.title)}${T.trip.sample ? '<span class="badge">Sample</span>' : ''}`;
  $('#subtitle').textContent = `${fmtDay(T.days[0].date)} – ${fmtDay(T.days[T.days.length - 1].date)} · ${T.trip.city}`;
  setupMap();
  bind();
  render();
  if (await loadPhotos()) renderPanel(true), drawMap(currentView()), routeView(currentView());
  window.addEventListener('online', async () => { if (await loadPhotos()) render(true); });
}

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
start();
}
