{
'use strict';

const $ = s => document.querySelector(s);
const wide = () => window.matchMedia('(min-width: 960px)').matches;
const DAY_COLOURS = ['#c8102e', '#0f62fe', '#00875a', '#8a3ffc', '#d97706', '#0e7490', '#be185d'];
const HOTEL_COLOUR = '#14202b';
const STORE = 'trip-planner:v1';
const PHOTO_STORE = 'trip-planner:photos:v1';
const ROUTE_STORE = 'trip-planner:routes:v1';

const ICONS = {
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
S.poi = S.poi || [];
S.booked = S.booked || {};
S.include = S.include || {};
let P = readStore(PHOTO_STORE, {});  // wiki title -> photo info, or null if none
let R = readStore(ROUTE_STORE, {});  // cached routes from the routing service
let map, layer, lineLayer, poiLayer, meMarker, highlight;
let legIdx = 0, lastView = null;
const markers = {};
const legLines = {};

/* ---------- money & dates ---------- */
const local = n => {
  const v = Number(n) || 0;
  return T.trip.symbol + (Number.isInteger(v) ? v : v.toFixed(2));
};
const home = n => `${T.trip.homeSymbol} ${Math.round((Number(n) || 0) * T.trip.rate).toLocaleString('en')}`;
const money = n => (Number(n) ? `${local(n)} · ${home(n)}` : 'Free');

function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
const fmtDay = s => parseDate(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

/* ---------- trip helpers ---------- */
const hotelPoint = () => ({ name: T.hotel.name, lat: T.hotel.lat, lng: T.hotel.lng });
const point = s => (s.hotel ? { ...hotelPoint(), ...s, lat: T.hotel.lat, lng: T.hotel.lng } : s);

// The place you set off from to reach stop j: the previous stop, or the hotel for a
// day that starts there. null means "from wherever you are" (e.g. landing at the airport).
function prevOf(day, j) {
  for (let k = j - 1; k >= 0; k--) {
    const s = day.stops[k];
    if (inPlan(s)) return s.hotel ? hotelPoint() : point(s);
  }
  return day.from ? hotelPoint() : null;
}
// Optional stops are only part of the plan once switched on with "Include".
const inPlan = s => !s.optional || !!S.include[s.id];
// Stop numbers in visiting order; optional stops that are left out get none.
function numbers(day) {
  const out = {};
  let n = 0;
  day.stops.forEach(s => { if (inPlan(s)) out[s.id] = ++n; });
  return out;
}
const fromLine = from => `<span class="from">${from ? `Directions from <b>${esc(from.name)}</b>` : 'Directions from where you are'}</span>`;
function navButtons(to, from, mode) {
  return `<a class="btn cm" href="${esc(citymapper(to, from))}" target="_blank" rel="noopener">Citymapper</a><a class="btn" href="${esc(gmaps(to, from, mode))}" target="_blank" rel="noopener">Google Maps</a>`;
}

function estimate(day) {
  const stops = day.stops.filter(inPlan).reduce((a, s) => a + (Number(s.cost) || 0), 0);
  const extras = day.stops.filter(s => !inPlan(s)).reduce((a, s) => a + (Number(s.cost) || 0), 0);
  let capped = 0, other = 0;
  legPairs(T.days.indexOf(day)).forEach(({ leg: l }) => (l.capped ? (capped += Number(l.cost) || 0) : (other += Number(l.cost) || 0)));
  const fares = Math.min(capped, T.trip.fareCap || Infinity) + other;
  return { stops, fares, extras, total: stops + fares };
}
function actual(day, i) {
  const stops = day.stops.reduce((a, s) => a + (Number(S.spent[s.id]) || 0), 0);
  return stops + (Number(S.other[i]) || 0);
}

/* ---------- links ---------- */
function citymapper(to, from) {
  const p = new URLSearchParams({ endcoord: `${to.lat},${to.lng}`, endname: to.name });
  if (from) { p.set('startcoord', `${from.lat},${from.lng}`); p.set('startname', from.name); }
  return `https://citymapper.com/directions?${p}`;
}
const GMODE = { Walk: 'walking', Taxi: 'driving' };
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
const PROFILE_OF_MODE = { Walk: 'foot', Taxi: 'car' };   // public transport isn't covered
const ROUTE_ATTRIBUTION = 'Routes: <a href="https://routing.openstreetmap.de/about.html">FOSSGIS OSRM</a>';

// Every leg of a day with where it starts and ends.
// When an optional stop is left out, the leg around it comes from its "skip" entry.
function legPairs(i) {
  const d = T.days[i], h = hotelPoint(), out = [];
  const pt = s => (s.hotel ? h : point(s));
  const add = (leg, from, to, fromId, toId) => out.push({ key: `${i}-${out.length}`, leg, from, to, fromId, toId });
  const act = d.stops.map((s, j) => [s, j]).filter(([s]) => inPlan(s));
  if (!act.length) return out;
  if (d.from) add(d.from, h, pt(act[0][0]), 'start', act[0][0].id);
  act.forEach(([s, j], k) => {
    const nx = act[k + 1];
    if (nx) {
      const leg = nx[1] === j + 1 ? s.next : (d.stops[j + 1].skip || s.next);
      if (leg) add(leg, pt(s), pt(nx[0]), s.id, nx[0].id);
    } else {
      const skipped = d.stops[j + 1];
      const last = d.stops[d.stops.length - 1];
      const leg = skipped ? (skipped.skip && last.next && last.next.to === 'hotel' ? { ...skipped.skip, to: 'hotel' } : null)
        : (s.next && s.next.to === 'hotel' ? s.next : null);
      if (leg) add(leg, pt(s), h, s.id, null);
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
const viewPairs = view => (view === 'overview' ? T.days.flatMap((d, i) => legPairs(i)) : legPairs(view));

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

/* ---------- nearby: mosques, toilets, halal food (OpenStreetMap via Overpass) ---------- */
const POI_STORE = 'trip-planner:poi:v1';
const POI_RADIUS = 1000;
const CRESCENT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M14.5 3a9 9 0 1 0 6.3 15.4A7.5 7.5 0 1 1 14.5 3z"/></svg>';
const POI = {
  mosque: { one: 'mosque', many: 'mosques', colour: '#0e7490', glyph: CRESCENT,
    q: a => `nwr["amenity"="place_of_worship"]["religion"="muslim"](${a});` },
  toilets: { one: 'toilet', many: 'toilets', colour: '#475569', glyph: 'WC',
    q: a => `nwr["amenity"="toilets"](${a});` },
  halal: { one: 'halal place', many: 'halal places', colour: '#b45309', glyph: icon('food'),
    q: a => `nwr["diet:halal"~"^(yes|only)$"]["amenity"~"^(restaurant|fast_food|cafe|food_court)$"](${a});` }
};
const catOf = t => (t.amenity === 'toilets' ? 'toilets' : t.religion === 'muslim' ? 'mosque' : 'halal');
let poiCache = readStore(POI_STORE, {});
let poiLast = null;   // { center, cats, els, saved }

// The main Overpass server first, then a public mirror if it's busy or refuses.
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
async function overpass(data) {
  let last;
  for (const url of OVERPASS) {
    try {
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
      const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data }), signal: ctl.signal });
      clearTimeout(timer);
      if (r.ok) return await r.json();
      last = new Error(`overpass ${r.status}`);
    } catch (e) { last = e; }
  }
  throw last;
}

// Google Maps searches near the middle of the map: Google's listings are far more complete.
const GSEARCH = { mosque: 'mosques', toilets: 'public toilets', halal: 'halal restaurants' };
function updateGoogleLinks() {
  const c = map.getCenter();
  document.querySelectorAll('[data-g]').forEach(a => {
    a.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${GSEARCH[a.dataset.g]} near ${c.lat.toFixed(5)},${c.lng.toFixed(5)}`)}`;
  });
}

function haversine(a, b) {
  const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2), y = Math.sin((b.lng - a.lng) * r / 2);
  return 12742000 * Math.asin(Math.sqrt(x * x + Math.cos(a.lat * r) * Math.cos(b.lat * r) * y * y));
}

function poiStatus(html) { const el = $('#poi-status'); el.innerHTML = html || ''; el.hidden = !html; }

function syncPoiButtons() {
  document.querySelectorAll('[data-poi]').forEach(b => b.setAttribute('aria-pressed', S.poi.includes(b.dataset.poi)));
}

async function searchPoi(center, where) {
  const cats = [...S.poi].sort();
  if (!cats.length) { poiLayer.clearLayers(); poiStatus(''); poiLast = null; return; }
  const area = `around:${POI_RADIUS},${center.lat.toFixed(5)},${center.lng.toFixed(5)}`;
  const key = `${cats.join(',')}@${center.lat.toFixed(3)},${center.lng.toFixed(3)}`;
  poiStatus('Searching OpenStreetMap…');
  $('#search-area').hidden = true;
  let els, saved = false;
  try {
    const data = `[out:json][timeout:25];(${cats.map(c => POI[c].q(area)).join('')});out center tags 300;`;
    els = ((await overpass(data)).elements || []).map(e => ({ lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon, tags: e.tags || {} })).filter(e => e.lat != null);
    poiCache[key] = { t: Date.now(), els };
    const keys = Object.keys(poiCache).sort((a, b) => poiCache[a].t - poiCache[b].t);
    keys.slice(0, Math.max(0, keys.length - 25)).forEach(k => delete poiCache[k]);
    writeStore(POI_STORE, poiCache);
  } catch (e) {
    if (!poiCache[key]) { poiStatus(`OpenStreetMap's search servers aren't responding right now (${esc(e.message || 'no connection')}). Use the Google Maps links below instead.`); return; }
    els = poiCache[key].els; saved = true;
  }
  poiLast = { center, cats, els, saved, where };
  drawPoi();
}

function poiPopup(e, cat) {
  const t = e.tags, c = POI[cat];
  const name = t.name || t['name:en'] || (cat === 'mosque' ? 'Mosque or prayer room' : cat === 'toilets' ? 'Public toilet' : 'Halal food');
  const facts = [];
  if (cat === 'halal') facts.push(`<b>${t['diet:halal'] === 'only' ? 'Halal (listed)' : 'Halal options'}</b>`);
  if (cat === 'halal' && t.cuisine) facts.push(esc(t.cuisine.replace(/_/g, ' ').replace(/;/g, ', ')));
  if (cat === 'toilets') {
    if (t.fee === 'no') facts.push('Free');
    else if (t.fee && t.fee !== 'no') facts.push(`Fee${t.charge ? `: ${esc(t.charge)}` : ''}`);
    if (t.wheelchair === 'yes') facts.push('Wheelchair accessible');
    if (t.changing_table === 'yes') facts.push('Baby changing');
    if (t.access === 'customers') facts.push('Customers only');
  }
  if (t.opening_hours) facts.push(`Hours: ${esc(t.opening_hours)}`);
  const addr = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
  const to = { lat: e.lat, lng: e.lng, name };
  return `<div class="pop"><div class="in">
    <span class="when" style="color:${c.colour}">${esc(c.one[0].toUpperCase() + c.one.slice(1))} · ${esc(dist(haversine(poiLast.center, e)))} away</span>
    <b>${esc(name)}</b>
    ${addr ? `<span class="muted">${esc(addr)}</span>` : ''}
    ${facts.length ? `<span>${facts.join(' · ')}</span>` : ''}
    ${cat === 'halal' ? '<span class="muted">From OpenStreetMap and not verified: check with the restaurant.</span>' : ''}
    ${fromLine(null)}
    <div class="row">${navButtons(to, null, 'Walk')}</div>
  </div></div>`;
}

function drawPoi() {
  poiLayer.clearLayers();
  if (!poiLast) return;
  const shown = poiLast.els.filter(e => S.poi.includes(catOf(e.tags)));
  L.circle([poiLast.center.lat, poiLast.center.lng], { radius: POI_RADIUS, color: '#14202b', weight: 1, dashArray: '4 6', fill: false, interactive: false }).addTo(poiLayer);
  shown.forEach(e => {
    const cat = catOf(e.tags), c = POI[cat];
    L.marker([e.lat, e.lng], {
      icon: L.divIcon({ className: 'poi', html: `<span class="dot" style="background:${c.colour}">${c.glyph}</span>`, iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -13] }),
      title: e.tags.name || c.one, zIndexOffset: -200
    }).bindPopup(() => poiPopup(e, cat), { maxWidth: 260, minWidth: 220 }).addTo(poiLayer);
  });
  const counts = S.poi.map(cat => { const n = shown.filter(e => catOf(e.tags) === cat).length; return `${n} ${n === 1 ? POI[cat].one : POI[cat].many}`; });
  const missing = S.poi.filter(c => !poiLast.cats.includes(c));
  poiStatus(`Within 1 km of ${esc(poiLast.where)}: ${counts.join(' · ')}${poiLast.saved ? ' (saved results, offline)' : ''}.`
    + (S.poi.includes('halal') ? ' Halal listings are from OpenStreetMap, are not verified and miss many places.' : '')
    + (missing.length ? ' Tap "Search this area" to add the new type.' : ''));
  if (missing.length) $('#search-area').hidden = false;
}

function nearMe() {
  if (!navigator.geolocation) { poiStatus('This browser can\'t share your location.'); return; }
  if (!S.poi.length) { S.poi = Object.keys(POI); syncPoiButtons(); writeStore(STORE, S); }
  poiStatus('Finding your location…');
  navigator.geolocation.getCurrentPosition(pos => {
    const me = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    if (meMarker) meMarker.remove();
    meMarker = L.circleMarker([me.lat, me.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#0f62fe', fillOpacity: 1 }).addTo(map).bindPopup('You are here');
    if (!wide()) window.scrollTo({ top: 0 });
    map.setView([me.lat, me.lng], 15, { animate: false });
    searchPoi(me, 'you');
  }, err => poiStatus(err.code === 1 ? 'Location is turned off for this site. Allow it in your browser settings, or use "Search this area".' : 'Couldn\'t get your location. Try again, or use "Search this area".'), { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
}

function nearStop(id) {
  const s = T.days.flatMap(d => d.stops).find(x => x.id === id);
  if (!s) return;
  const p = s.hotel ? hotelPoint() : point(s);
  if (!S.poi.length) { S.poi = Object.keys(POI); syncPoiButtons(); writeStore(STORE, S); }
  if (!wide()) window.scrollTo({ top: 0 });
  map.setView([p.lat, p.lng], 15, { animate: false });
  searchPoi(p, p.name);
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
    if (!wide()) window.scrollTo({ top: 0 });
    map.fitBounds(highlight.getBounds(), { padding: [36, 36], maxZoom: 17, animate: false });
    setRouteNote(key, routeText(prof, v));
  } catch (e) {
    setRouteNote(key, '<span class="muted">Couldn\'t get that route right now. Check your connection, or use Citymapper.</span>');
  }
}

/* ---------- map ---------- */
function setupMap() {
  map = L.map('map', { zoomControl: true, scrollWheelZoom: true });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  layer = L.layerGroup().addTo(map);
  lineLayer = L.layerGroup().addTo(map);
  poiLayer = L.layerGroup().addTo(map);
  map.on('moveend', () => {
    updateGoogleLinks();
    if (!S.poi.length || !poiLast) return;
    const c = map.getCenter();
    if (haversine(poiLast.center, { lat: c.lat, lng: c.lng }) > 400) $('#search-area').hidden = false;
  });
  map.on('popupopen', e => {
    const id = e.popup.options.stopId;
    const card = id && document.getElementById('card-' + id);
    if (card && wide()) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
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
  const from = prevOf(T.days[dayIndex], j);
  const arr = legPairs(dayIndex).find(x => x.toId === s.id);
  return `<div class="pop">${picture(s, colour, null)}<div class="in">
    <span class="when">Day ${dayIndex + 1} · ${esc(s.flexible || s.time || '')}${s.flexible ? ' (flexible)' : ''}${s.optional ? (inPlan(s) ? ' · Optional, included' : ' · Optional') : ''}</span>
    <b>${n ? `${n}. ` : ''}${esc(p.name)}</b>
    <span class="muted">${esc(s.hours || '')}</span>
    <span class="cost">${esc(money(s.cost))}</span>
    ${fromLine(from)}
    <div class="row">${navButtons(p, from, arr && arr.leg.mode)}</div>
  </div></div>`;
}

function drawMap(view) {
  layer.clearLayers();
  if (highlight) { highlight.remove(); highlight = null; }
  Object.keys(markers).forEach(k => delete markers[k]);
  Object.keys(legLines).forEach(k => delete legLines[k]);
  lineLayer.clearLayers();
  const bounds = [];
  const days = view === 'overview' ? T.days.map((d, i) => [d, i]) : [[T.days[view], view]];
  const h = hotelPoint();
  L.marker([h.lat, h.lng], { icon: pinIcon('H', HOTEL_COLOUR, true), title: h.name, zIndexOffset: -100 })
    .bindPopup(`<div class="pop"><div class="in"><b>${esc(h.name)}</b><span class="muted">${esc(T.hotel.address)}</span>${fromLine(null)}<div class="row">${navButtons(h)}</div></div></div>`)
    .addTo(layer);
  days.forEach(([d, i]) => {
    const colour = DAY_COLOURS[i % DAY_COLOURS.length];
    const nums = numbers(d);
    d.stops.forEach((s, j) => {
      const p = point(s);
      if (s.hotel) return; // the hotel has its own pin
      bounds.push([p.lat, p.lng]);
      const on = inPlan(s);
      const m = L.marker([p.lat, p.lng], { icon: pinIcon(on ? nums[s.id] : '+', colour, false, s.optional), title: p.name, zIndexOffset: on ? 0 : -50 })
        .bindPopup(popupHtml(s, colour, on ? nums[s.id] : 0, i, j), { stopId: s.id, maxWidth: 260, minWidth: 240 })
        .addTo(layer);
      markers[s.id] = m;
    });
    // One line per leg, straight to begin with; routeView() swaps in real routes,
    // and applyRouteMode() decides which are on the map.
    legPairs(i).forEach(p => {
      legLines[p.key] = L.polyline([[p.from.lat, p.from.lng], [p.to.lat, p.to.lng]], { color: colour, weight: 3, dashArray: '2 8', lineCap: 'round', opacity: .9 });
    });
  });
  // In the overview, leave the airport out of the framing so central London fills the map.
  const central = view === 'overview' ? bounds.filter(([la, ln]) => ln > -0.3) : bounds;
  const fit = central.length ? central : bounds;
  if (view !== 'overview' || fit.length) fit.push([h.lat, h.lng]);
  if (fit.length && S.routeMode !== 'leg') map.fitBounds(fit, { padding: [28, 28], maxZoom: 16 });
  applyRouteMode(view, true);
}

/* ---------- bookings ---------- */
// Everything that needs booking: flights and hotel, plus attractions marked with "book".
function bookingItems() {
  const base = T.bookings.map(b => ({ id: b.id, type: b.type, title: b.title, when: b.when, detail: b.detail, need: 'required', link: b.link }));
  const tickets = T.days.flatMap((d, i) => d.stops.filter(s => s.book && inPlan(s)).map(s => ({
    id: s.id, type: 'Ticket', title: s.name, when: `${fmtDay(d.date)}, ${s.time}`, detail: s.book.note,
    need: s.book.need, link: s.book.link, cost: s.cost, day: i
  })));
  return base.concat(tickets);
}
const needBadge = need => need === 'required' ? '<span class="need req">Must book</span>' : '<span class="need rec">Booking recommended</span>';

function bookingHtml(b) {
  const done = !!S.booked[b.id];
  return `<div class="booking${done ? ' isbooked' : ''}">
    <div class="row"><span class="type">${esc(b.type)}</span>${done ? '<span class="need ok">Booked</span>' : needBadge(b.need)}</div>
    <b>${esc(b.title)}</b><span>${esc(b.when)}${b.cost ? ` · ${esc(money(b.cost))}` : ''}</span><span class="muted">${esc(b.detail || '')}</span>
    <div class="row">
      <label class="check"><input type="checkbox" id="bk-${esc(b.id)}" data-booked="${esc(b.id)}" ${done ? 'checked' : ''}>Booked</label>
      ${b.link ? `<a class="btn" href="${esc(b.link)}" target="_blank" rel="noopener">Book online</a>` : ''}
      ${b.day != null ? `<a class="btn" href="#day-${b.day + 1}">Day ${b.day + 1}</a>` : ''}
    </div>
    ${done ? `<label class="field">Reference (saved on this phone only)<input id="ref-${esc(b.id)}" data-ref="${esc(b.id)}" value="${esc(S.refs[b.id] || '')}" autocomplete="off" placeholder="e.g. confirmation code"></label>` : ''}
  </div>`;
}

/* ---------- views ---------- */
function renderTabs(view) {
  const tabs = [{ id: 'overview', b: 'Overview', s: `${T.days.length} days` }]
    .concat(T.days.map((d, i) => ({ id: `day-${i + 1}`, b: `Day ${i + 1}`, s: fmtDay(d.date), c: DAY_COLOURS[i % DAY_COLOURS.length] })));
  const cur = view === 'overview' ? 'overview' : `day-${view + 1}`;
  $('#tabs').innerHTML = tabs.map(t =>
    `<a class="tab" href="#${t.id}" ${t.id === cur ? 'aria-current="page"' : ''}><b>${t.c ? `<i style="background:${t.c}"></i>` : ''}${esc(t.b)}</b><span>${esc(t.s)}</span></a>`
  ).join('');
  const active = $('#tabs [aria-current]');
  if (active) active.scrollIntoView({ block: 'nearest', inline: 'center' });
}

function overview() {
  const t = T.trip;
  const est = T.days.map(estimate);
  const act = T.days.map(actual);
  const estTotal = est.reduce((a, e) => a + e.total, 0);
  const actTotal = act.reduce((a, b) => a + b, 0);
  const max = Math.max(1, ...est.map(e => e.total), ...act);
  const visited = T.days.flatMap(d => d.stops).filter(s => S.visited[s.id]).length;
  const total = T.days.flatMap(d => d.stops).length;
  return `
    ${t.sample ? `<p class="sample">This is a <b>sample trip</b>. Places and opening hours are real; times, bookings and prices are illustrative estimates.</p>` : ''}
    <h2>${esc(t.city)}</h2>
    <p class="lede">${esc(fmtDay(T.days[0].date))} – ${esc(fmtDay(T.days[T.days.length - 1].date))} · ${t.nights} nights · costs for one adult</p>
    <div class="stats">
      <div class="stat"><small>Estimated spend</small><b>${esc(local(estTotal.toFixed(0)))}</b><em>${esc(home(estTotal))}</em></div>
      <div class="stat"><small>Spent so far</small><b>${esc(local(actTotal.toFixed(0)))}</b><em>${esc(home(actTotal))}</em></div>
      <div class="stat"><small>Bookings made</small><b>${bookingItems().filter(b => S.booked[b.id]).length} / ${bookingItems().length}</b><em><a href="#overview" data-jump="bookings">see the list</a></em></div>
      <div class="stat"><small>Stops visited</small><b>${visited} / ${total}</b><em>tick them off as you go</em></div>
    </div>
    <h3>Budget by day</h3>
    <div class="bars">${T.days.map((d, i) => {
      const c = DAY_COLOURS[i % DAY_COLOURS.length];
      return `<div class="bar-row"><div class="bar-label"><a href="#day-${i + 1}">Day ${i + 1} · ${esc(d.title)}</a><span>${esc(local(act[i].toFixed(0)))} of ~${esc(local(est[i].total.toFixed(0)))}</span></div>
        <div class="bar"><i class="est" style="width:${(est[i].total / max * 100).toFixed(1)}%;background:${c}"></i><i style="width:${(act[i] / max * 100).toFixed(1)}%;background:${c}"></i></div></div>`;
    }).join('')}</div>
    <div class="legend"><span class="e">Estimated</span><span>Spent</span></div>
    <p class="note">Estimates exclude the hotel and flights. ${esc(t.fareCapNote || '')}</p>
    <p class="note">${esc(t.rateNote)} ${esc(t.costNote)}</p>

    <h3 id="bookings">Bookings</h3>
    ${(() => {
      const items = bookingItems();
      const todo = items.filter(b => !S.booked[b.id]).sort((a, b) => (a.need === 'required' ? 0 : 1) - (b.need === 'required' ? 0 : 1));
      const done = items.filter(b => S.booked[b.id]);
      return `<div class="bar-row"><div class="bar-label"><span><b>${done.length} of ${items.length}</b> booked</span><span>${todo.filter(b => b.need === 'required').length} must-book left</span></div>
        <div class="bar"><i style="width:${(done.length / Math.max(1, items.length) * 100).toFixed(1)}%;background:var(--ok)"></i></div></div>
        <h4 class="sub">Still to book (${todo.length})</h4>
        <div class="list">${todo.map(bookingHtml).join('') || '<p class="muted">Everything is booked.</p>'}</div>
        ${done.length ? `<h4 class="sub">Booked (${done.length})</h4><div class="list">${done.map(bookingHtml).join('')}</div>` : ''}`;
    })()}
    <h3>Where you're staying</h3>
    <div class="booking"><b>${esc(T.hotel.name)}</b><span class="muted">${esc(T.hotel.address)}</span>
      ${fromLine(null)}<div class="row">${navButtons(hotelPoint())}</div></div>`;
}

function legHtml(l, from, to, key) {
  const alts = (l.alts || []).map(a => `${esc(a.mode)}${a.line ? ` (${esc(a.line)})` : ''} ${esc(a.mins)} min · ${a.cost ? esc(local(a.cost)) : 'free'}`).join(' · ');
  const dest = l.to === 'hotel' ? hotelPoint() : to;
  return `<div class="leg"><div class="leg-line"></div><div class="leg-body">
    <div><span class="mode ${esc(l.mode)}">${esc(l.mode)}</span><b>${esc(l.mins)} min</b> · ${l.cost ? esc(money(l.cost)) : 'free'}${l.line ? ` · <span class="muted">${esc(l.line)}</span>` : ''}${l.to === 'hotel' ? ' · <b>back to the hotel</b>' : ''}</div>
    ${alts ? `<div class="alts">Or: ${alts}</div>` : ''}
    <div class="rt" id="rt-${esc(key)}"></div>
    ${dest ? `<div class="row">${navButtons(dest, from, l.mode)}</div>
    <div class="row"><button class="ghost" type="button" data-route="${esc(key)}" data-prof="foot">Walking route</button><button class="ghost" type="button" data-route="${esc(key)}" data-prof="car">Driving route</button></div>` : ''}
  </div></div>`;
}

function dayView(i) {
  const d = T.days[i];
  const c = DAY_COLOURS[i % DAY_COLOURS.length];
  const e = estimate(d);
  const h = hotelPoint();
  let html = `<p class="when" style="color:${c}">Day ${i + 1} · ${esc(fmtDay(d.date))}</p>
    <h2>${esc(d.title)}</h2><p class="lede">${esc(d.summary)}</p>
    <div class="stats">
      <div class="stat"><small>Estimated today</small><b>${esc(local(e.total.toFixed(0)))}</b><em>${esc(home(e.total))}</em></div>
      <div class="stat"><small>Spent today</small><b>${esc(local(actual(d, i).toFixed(0)))}</b><em>${esc(home(actual(d, i)))}</em></div>
      ${e.extras ? `<div class="stat"><small>Optional extras</small><b>+${esc(local(e.extras.toFixed(0)))}</b><em>not in the estimate unless included</em></div>` : ''}
    </div>
    <div class="timeline">`;
  const pairs = legPairs(i), nums = numbers(d);
  const legBlock = pr => {
    const html = legHtml(pr.leg, pr.from, pr.to, pr.key);
    return pr.fromId === 'start' ? html.replace('<div class="leg-body">', '<div class="leg-body"><span class="muted">From the hotel</span>') : html;
  };
  d.stops.forEach((s, j) => {
    const on = inPlan(s);
    const p = point(s);
    const arr = on && pairs.find(x => x.toId === s.id);
    if (arr) html += legBlock(arr);
    const tags = (s.optional ? `<span class="tag opt">${on ? 'Optional · included' : 'Optional'}</span>` : '') + (s.flexible ? '<span class="tag flex">Flexible time</span>' : '');
    html += `<article class="card${S.visited[s.id] ? ' done' : ''}${on ? '' : ' optout'}" id="card-${esc(s.id)}">
      ${picture(s, c, s.hotel ? 'H' : on ? nums[s.id] : '+')}
      <div class="body">
        <div class="row"><span class="when">${esc(s.flexible || s.time || '')}</span>${tags}</div>
        <h4>${esc(s.name)}</h4>
        ${s.optional ? `<label class="check incl"><input type="checkbox" id="inc-${esc(s.id)}" data-include="${esc(s.id)}" ${on ? 'checked' : ''}>Include in the plan</label>` : ''}
        <div class="facts">
          ${s.hours ? `<div><span>Hours</span><span>${esc(s.hours)}</span></div>` : ''}
          <div><span>Cost</span><span class="cost">${on ? '' : '+'}${esc(money(s.cost))}${s.costNote ? ` <span class="muted">(${esc(s.costNote)})</span>` : ''}${on ? '' : ' <span class="muted">if included</span>'}</span></div>
          ${s.tip ? `<div><span>Tip</span><span>${esc(s.tip)}</span></div>` : ''}
          ${s.book && on ? `<div><span>Booking</span><span>${S.booked[s.id] ? '<span class="need ok">Booked</span>' : needBadge(s.book.need)} ${esc(s.book.note || '')}${s.book.link && !S.booked[s.id] ? ` <a href="${esc(s.book.link)}" target="_blank" rel="noopener">Book online</a>` : ''}</span></div>` : ''}
          ${s.book && !on ? `<div><span>Booking</span><span class="muted">${esc(s.book.note || '')} It joins your bookings list if you include it.</span></div>` : ''}
        </div>
        <div class="row">
          ${s.hotel ? '' : `<button class="ghost" type="button" data-show="${esc(s.id)}">Show on map</button>`}
          <button class="ghost" type="button" data-near="${esc(s.id)}">What's nearby</button>
          ${navButtons(p, prevOf(d, j), arr ? arr.leg.mode : undefined)}
        </div>
        ${fromLine(prevOf(d, j))}
        ${on ? `<div class="track">
          ${s.book ? `<label class="check"><input type="checkbox" id="bkc-${esc(s.id)}" data-booked="${esc(s.id)}" ${S.booked[s.id] ? 'checked' : ''}>Booked</label>` : ''}
          <label class="check"><input type="checkbox" id="v-${esc(s.id)}" data-visit="${esc(s.id)}" ${S.visited[s.id] ? 'checked' : ''}>Visited</label>
          <label class="spent">Spent ${esc(T.trip.symbol)}<input id="s-${esc(s.id)}" data-spent="${esc(s.id)}" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(S.spent[s.id] ?? '')}" placeholder="0"></label>
        </div>` : ''}
      </div></article>`;
  });
  const backLeg = pairs.find(x => x.toId === null);
  if (backLeg) html += legBlock(backLeg);
  html += `</div>
    <label class="field" style="margin-top:16px">Transport &amp; other spending today (${esc(T.trip.symbol)})<input id="other-${i}" data-other="${i}" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(S.other[i] ?? '')}" placeholder="0"></label>
    <p class="note">Estimated fares today: ${esc(local(e.fares.toFixed(2)))} after the daily cap. ${esc(T.trip.costNote)}</p>`;
  return html;
}

function currentView() {
  const m = /^#day-(\d+)$/.exec(location.hash);
  if (m && T.days[m[1] - 1]) return Number(m[1]) - 1;
  return 'overview';
}

function render() {
  const view = currentView();
  renderTabs(view);
  $('#panel').innerHTML = view === 'overview' ? overview() : dayView(view);
  if (view !== lastView) { legIdx = 0; lastView = view; }
  drawMap(view);
  routeView(view);
}

function sosHtml() {
  const e = T.emergency;
  return e.numbers.map(n => `<div class="call"><a href="tel:${esc(n.number)}">${esc(n.number)}</a><b>${esc(n.label)}</b><small>${esc(n.note || '')}</small></div>`).join('')
    + e.places.map(p => `<div class="place"><b>${esc(p.label)}</b><span>${esc(p.address)}</span>${p.note ? `<span class="muted">${esc(p.note)}</span>` : ''}
      ${fromLine(null)}<div class="row">${navButtons({ lat: p.lat, lng: p.lng, name: p.label })}</div></div>`).join('')
    + (e.tips || []).map(t => `<p class="muted">${esc(t)}</p>`).join('');
}

/* ---------- events ---------- */
function bind() {
  window.addEventListener('hashchange', () => {
    render();
    if (wide()) $('.side').scrollTop = 0; else window.scrollTo({ top: 0 });
  });
  $('#panel').addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.visit) {
      if (el.checked) S.visited[el.dataset.visit] = true; else delete S.visited[el.dataset.visit];
      el.closest('.card').classList.toggle('done', el.checked);
    } else if (el.dataset.spent) {
      const v = parseFloat(el.value);
      if (v >= 0) S.spent[el.dataset.spent] = v; else delete S.spent[el.dataset.spent];
      refreshStats();
    } else if (el.dataset.other) {
      const v = parseFloat(el.value);
      if (v >= 0) S.other[el.dataset.other] = v; else delete S.other[el.dataset.other];
      refreshStats();
    } else if (el.dataset.include) {
      if (el.checked) S.include[el.dataset.include] = true; else delete S.include[el.dataset.include];
      writeStore(STORE, S);
      const y = $('.side').scrollTop, wy = window.scrollY;
      render();   // route, numbers, budget and bookings all change
      $('.side').scrollTop = y; window.scrollTo({ top: wy });
      return;
    } else if (el.dataset.booked) {
      if (el.checked) S.booked[el.dataset.booked] = true; else delete S.booked[el.dataset.booked];
      writeStore(STORE, S);
      const y = $('.side').scrollTop, wy = window.scrollY;
      render();   // move it between "Still to book" and "Booked", update badges
      $('.side').scrollTop = y; window.scrollTo({ top: wy });
      return;
    } else if (el.dataset.ref) {
      S.refs[el.dataset.ref] = el.value.trim();
    }
    writeStore(STORE, S);
  });
  $('#panel').addEventListener('click', e => {
    const r = e.target.closest('[data-route]');
    if (r) { showRoute(r.dataset.route, r.dataset.prof); return; }
    const j = e.target.closest('[data-jump]');
    if (j) { e.preventDefault(); const t = document.getElementById(j.dataset.jump); if (t) t.scrollIntoView({ behavior: 'smooth' }); return; }
    const n = e.target.closest('[data-near]');
    if (n) { nearStop(n.dataset.near); return; }
    const b = e.target.closest('[data-show]');
    if (!b) return;
    const m = markers[b.dataset.show];
    if (!m) return;
    if (!wide()) window.scrollTo({ top: 0 });
    map.setView(m.getLatLng(), Math.max(map.getZoom(), 15), { animate: false });
    m.openPopup();
  });
  document.querySelectorAll('[data-rmode]').forEach(b => b.addEventListener('click', () => {
    S.routeMode = b.dataset.rmode; writeStore(STORE, S);
    if (highlight) { highlight.remove(); highlight = null; }
    applyRouteMode(currentView(), S.routeMode === 'leg');
  }));
  $('#legbar').addEventListener('click', e => {
    const b = e.target.closest('[data-leg]');
    if (!b || b.disabled) return;
    legIdx += Number(b.dataset.leg);
    applyRouteMode(currentView(), true);
  });
  document.querySelectorAll('[data-poi]').forEach(b => b.addEventListener('click', () => {
    const c = b.dataset.poi;
    S.poi = S.poi.includes(c) ? S.poi.filter(x => x !== c) : S.poi.concat(c);
    writeStore(STORE, S); syncPoiButtons();
    if (!S.poi.length) { poiLayer.clearLayers(); poiStatus(''); $('#search-area').hidden = true; return; }
    if (poiLast && S.poi.every(x => poiLast.cats.includes(x))) { drawPoi(); return; }
    const m = map.getCenter();
    searchPoi(poiLast ? poiLast.center : { lat: m.lat, lng: m.lng }, poiLast ? poiLast.where : 'the map centre');
  }));
  $('#search-area').addEventListener('click', () => { const m = map.getCenter(); searchPoi({ lat: m.lat, lng: m.lng }, 'the map centre'); });
  $('#near-me').addEventListener('click', nearMe);
  syncPoiButtons();
  const dlg = $('#sos');
  $('#sos-open').addEventListener('click', () => { $('#sos-body').innerHTML = sosHtml(); dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', ''); });
  $('#sos-close').addEventListener('click', () => dlg.close ? dlg.close() : dlg.removeAttribute('open'));
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
}

// Update just the totals on the current day without rebuilding (keeps focus in inputs).
function refreshStats() {
  const view = currentView();
  if (view === 'overview') return;
  const d = T.days[view];
  const stats = document.querySelectorAll('#panel .stat');
  if (stats[1]) stats[1].innerHTML = `<small>Spent today</small><b>${esc(local(actual(d, view).toFixed(0)))}</b><em>${esc(home(actual(d, view)))}</em>`;
}

/* ---------- start ---------- */
async function start() {
  try {
    const r = await fetch('trip.json', { cache: 'no-cache' });
    T = await r.json();
  } catch (e) {
    $('#subtitle').textContent = 'Could not load trip.json. Open this page through a web server, not as a file.';
    return;
  }
  document.title = T.trip.title;
  $('#title').innerHTML = `${esc(T.trip.title)}${T.trip.sample ? '<span class="badge">Sample</span>' : ''}`;
  $('#subtitle').textContent = `${fmtDay(T.days[0].date)} – ${fmtDay(T.days[T.days.length - 1].date)} · ${T.trip.city}`;
  setupMap();
  bind();
  render();
  if (await loadPhotos()) render();
  window.addEventListener('online', async () => { if (await loadPhotos()) render(); });
}

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
start();
}
