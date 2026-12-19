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
let P = readStore(PHOTO_STORE, {});  // wiki title -> photo info, or null if none
let R = readStore(ROUTE_STORE, {});  // cached routes from the routing service
let map, layer, highlight;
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
  if (j > 0) return day.stops[j - 1].hotel ? hotelPoint() : point(day.stops[j - 1]);
  return day.from ? hotelPoint() : null;
}
const fromLine = from => `<span class="from">${from ? `Directions from <b>${esc(from.name)}</b>` : 'Directions from where you are'}</span>`;
function navButtons(to, from, mode) {
  return `<a class="btn cm" href="${esc(citymapper(to, from))}" target="_blank" rel="noopener">Citymapper</a><a class="btn" href="${esc(gmaps(to, from, mode))}" target="_blank" rel="noopener">Google Maps</a>`;
}

function legsOf(day) {
  const legs = [];
  if (day.from) legs.push(day.from);
  day.stops.forEach(s => s.next && legs.push(s.next));
  return legs;
}
function estimate(day) {
  const stops = day.stops.reduce((a, s) => a + (Number(s.cost) || 0), 0);
  let capped = 0, other = 0;
  legsOf(day).forEach(l => (l.capped ? (capped += Number(l.cost) || 0) : (other += Number(l.cost) || 0)));
  const fares = Math.min(capped, T.trip.fareCap || Infinity) + other;
  return { stops, fares, total: stops + fares };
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
function legPairs(i) {
  const d = T.days[i], h = hotelPoint(), out = [];
  if (d.from) out.push({ key: `${i}-0`, leg: d.from, from: h, to: d.stops[0].hotel ? h : point(d.stops[0]) });
  d.stops.forEach((s, j) => {
    if (!s.next) return;
    const from = s.hotel ? h : point(s);
    const to = s.next.to === 'hotel' ? h : d.stops[j + 1] ? (d.stops[j + 1].hotel ? h : point(d.stops[j + 1])) : null;
    if (to) out.push({ key: `${i}-${out.length}`, leg: s.next, from, to });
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

// Draw the real walking or driving route for each walk or taxi leg of the day.
async function routeDay(i) {
  let added = false;
  for (const p of legPairs(i)) {
    const prof = PROFILE_OF_MODE[p.leg.mode];
    if (!prof) {
      setRouteNote(p.key, `<span class="muted">The map shows a straight line here: OpenStreetMap routing doesn't cover public transport. Use Citymapper for the live route.</span>`);
      continue;
    }
    try {
      const v = await getRoute(prof, p.from, p.to);
      if (currentView() !== i) return;
      const line = legLines[p.key];
      if (line) line.setLatLngs(v.c).setStyle({ dashArray: null, weight: 4, opacity: .85 });
      setRouteNote(p.key, routeText(prof, v));
      if (!added) { map.attributionControl.addAttribution(ROUTE_ATTRIBUTION); added = true; }
    } catch (e) {
      setRouteNote(p.key, `<span class="muted">Route unavailable right now (offline?). The map shows a straight line.</span>`);
    }
  }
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
  map.on('popupopen', e => {
    const id = e.popup.options.stopId;
    const card = id && document.getElementById('card-' + id);
    if (card && wide()) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
}

function pinIcon(label, colour, hotel) {
  return L.divIcon({
    className: 'pin' + (hotel ? ' hotel' : ''),
    html: `<span class="num" style="background:${colour}">${esc(label)}</span>`,
    iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14]
  });
}

function popupHtml(s, colour, n, dayIndex) {
  const p = point(s);
  const from = prevOf(T.days[dayIndex], n - 1);
  return `<div class="pop">${picture(s, colour, null)}<div class="in">
    <span class="when">Day ${dayIndex + 1} · ${esc(s.time || '')}</span>
    <b>${n}. ${esc(p.name)}</b>
    <span class="muted">${esc(s.hours || '')}</span>
    <span class="cost">${esc(money(s.cost))}</span>
    ${fromLine(from)}
    <div class="row">${navButtons(p, from, (n > 1 ? T.days[dayIndex].stops[n - 2].next : T.days[dayIndex].from || {}).mode)}</div>
  </div></div>`;
}

function drawMap(view) {
  layer.clearLayers();
  if (highlight) { highlight.remove(); highlight = null; }
  Object.keys(markers).forEach(k => delete markers[k]);
  Object.keys(legLines).forEach(k => delete legLines[k]);
  const bounds = [];
  const days = view === 'overview' ? T.days.map((d, i) => [d, i]) : [[T.days[view], view]];
  const h = hotelPoint();
  L.marker([h.lat, h.lng], { icon: pinIcon('H', HOTEL_COLOUR, true), title: h.name, zIndexOffset: -100 })
    .bindPopup(`<div class="pop"><div class="in"><b>${esc(h.name)}</b><span class="muted">${esc(T.hotel.address)}</span>${fromLine(null)}<div class="row">${navButtons(h)}</div></div></div>`)
    .addTo(layer);
  days.forEach(([d, i]) => {
    const colour = DAY_COLOURS[i % DAY_COLOURS.length];
    const line = [];
    if (d.from) line.push([h.lat, h.lng]);
    d.stops.forEach((s, j) => {
      const p = point(s);
      line.push([p.lat, p.lng]);
      if (s.next && s.next.to === 'hotel') line.push([h.lat, h.lng]);
      if (s.hotel) return; // the hotel has its own pin
      bounds.push([p.lat, p.lng]);
      const m = L.marker([p.lat, p.lng], { icon: pinIcon(j + 1, colour), title: p.name })
        .bindPopup(popupHtml(s, colour, j + 1, i), { stopId: s.id, maxWidth: 260, minWidth: 240 })
        .addTo(layer);
      markers[s.id] = m;
    });
    if (view === 'overview') {
      L.polyline(line, { color: colour, weight: 3, dashArray: '2 8', lineCap: 'round', opacity: .9 }).addTo(layer);
    } else {
      // One line per leg, straight to begin with; routeDay() swaps in real routes.
      legPairs(i).forEach(p => {
        legLines[p.key] = L.polyline([[p.from.lat, p.from.lng], [p.to.lat, p.to.lng]], { color: colour, weight: 3, dashArray: '2 8', lineCap: 'round', opacity: .9 }).addTo(layer);
      });
    }
  });
  // In the overview, leave the airport out of the framing so central London fills the map.
  const central = view === 'overview' ? bounds.filter(([la, ln]) => ln > -0.3) : bounds;
  const fit = central.length ? central : bounds;
  if (view !== 'overview' || fit.length) fit.push([h.lat, h.lng]);
  if (fit.length) map.fitBounds(fit, { padding: [28, 28], maxZoom: 16 });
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

    <h3>Bookings</h3>
    <div class="list">${T.bookings.map(b => `
      <div class="booking"><span class="type">${esc(b.type)}</span><b>${esc(b.title)}</b><span>${esc(b.when)}</span><span class="muted">${esc(b.detail)}</span>
        <label class="field">Reference (saved on this phone only)<input id="ref-${esc(b.id)}" data-ref="${esc(b.id)}" value="${esc(S.refs[b.id] || '')}" autocomplete="off" placeholder="e.g. confirmation code"></label></div>`).join('')}
    </div>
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
    </div>
    <div class="timeline">`;
  const pairs = legPairs(i);
  const keyOf = l => (pairs.find(x => x.leg === l) || {}).key || '';
  if (d.from) html += legHtml(d.from, h, point(d.stops[0]), keyOf(d.from)).replace('<div class="leg-body">', '<div class="leg-body"><span class="muted">From the hotel</span>');
  d.stops.forEach((s, j) => {
    const p = point(s);
    html += `<article class="card${S.visited[s.id] ? ' done' : ''}" id="card-${esc(s.id)}">
      ${picture(s, c, s.hotel ? 'H' : j + 1)}
      <div class="body">
        <span class="when">${esc(s.time || '')}</span>
        <h4>${esc(s.name)}</h4>
        <div class="facts">
          ${s.hours ? `<div><span>Hours</span><span>${esc(s.hours)}</span></div>` : ''}
          <div><span>Cost</span><span class="cost">${esc(money(s.cost))}${s.costNote ? ` <span class="muted">(${esc(s.costNote)})</span>` : ''}</span></div>
          ${s.tip ? `<div><span>Tip</span><span>${esc(s.tip)}</span></div>` : ''}
        </div>
        <div class="row">
          ${s.hotel ? '' : `<button class="ghost" type="button" data-show="${esc(s.id)}">Show on map</button>`}
          ${navButtons(p, prevOf(d, j), (j ? d.stops[j - 1].next : d.from || {}).mode)}
        </div>
        ${fromLine(prevOf(d, j))}
        <div class="track">
          <label class="check"><input type="checkbox" id="v-${esc(s.id)}" data-visit="${esc(s.id)}" ${S.visited[s.id] ? 'checked' : ''}>Visited</label>
          <label class="spent">Spent ${esc(T.trip.symbol)}<input id="s-${esc(s.id)}" data-spent="${esc(s.id)}" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(S.spent[s.id] ?? '')}" placeholder="0"></label>
        </div>
      </div></article>`;
    if (s.next) html += legHtml(s.next, s.hotel ? h : p, d.stops[j + 1] ? (d.stops[j + 1].hotel ? h : point(d.stops[j + 1])) : null, keyOf(s.next));
  });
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
  drawMap(view);
  if (view !== 'overview') routeDay(view);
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
    } else if (el.dataset.ref) {
      S.refs[el.dataset.ref] = el.value.trim();
    }
    writeStore(STORE, S);
  });
  $('#panel').addEventListener('click', e => {
    const r = e.target.closest('[data-route]');
    if (r) { showRoute(r.dataset.route, r.dataset.prof); return; }
    const b = e.target.closest('[data-show]');
    if (!b) return;
    const m = markers[b.dataset.show];
    if (!m) return;
    if (!wide()) window.scrollTo({ top: 0 });
    map.setView(m.getLatLng(), Math.max(map.getZoom(), 15), { animate: false });
    m.openPopup();
  });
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
