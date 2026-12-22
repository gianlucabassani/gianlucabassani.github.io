'use strict';

const $ = id => document.getElementById(id);
const COLORS = {none:'#a878f0', low:'#ff5468', mid:'#ffc857', high:'#96f0fa'};
const tone = seen => !seen || !seen[2] ? COLORS.none : seen[2] <= 30 ? COLORS.low : seen[2] <= 60 ? COLORS.mid : COLORS.high;
const SVG = 'http://www.w3.org/2000/svg';

function pixels(svg, rows, colors, unit) {
  svg.replaceChildren();
  svg.setAttribute('viewBox', `0 0 ${Math.max(...rows.map(r => r.length)) * unit} ${rows.length * unit}`);
  rows.forEach((row, y) => [...row].forEach((cell, x) => {
    if (!colors[cell]) return;
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', x * unit); r.setAttribute('y', y * unit); r.setAttribute('width', unit); r.setAttribute('height', unit);
    r.setAttribute('fill', colors[cell]); r.setAttribute('shape-rendering', 'crispEdges'); svg.append(r);
  }));
}
const LETTERS = {F:['11111','11000','11110','11000','11000'],L:['11000','11000','11000','11000','11111'],E:['11111','11000','11110','11000','11111'],T:['111111','001100','001100','001100','001100'],M:['1100011','1110111','1101011','1100011','1100011'],A:['01110','11011','11111','11011','11011'],P:['11110','11011','11110','11000','11000'],' ':['00','00','00','00','00']};
const word = [0,1,2,3,4].map(y => [...'FLEET MAP'].map(c => LETTERS[c][y]).join('0'));
const shaded = word.map((row, y) => row.replace(/1/g, 'abcde'[y])).concat(word[4].replace(/1/g, 's'));
pixels($('wordmark'), shaded, {a:'#ffc48f',b:'#ff963e',c:'#f98c33',d:'#ef8029',e:'#e2741f',s:'#6b3310'}, 6);
const BIKE = ['...........HHH...','...SSS.......F...','....F........F...','....FFFFFFFFFF...','..WWFW..F..WWFW..','.W..F.W.F.W..F.W.','.W..FFFFF.W..F.W.','.W....W...W....W.','..WWWW.....WWWW..'];
const herd = n => {
  const count = Math.min(n, 6), across = count === 1 ? 1 : count === 2 || count === 4 ? 2 : 3, rows = [];
  for (let i = 0; i < count; i += across) {
    if (i) rows.push('.', '.');
    BIKE.forEach(line => rows.push(Array(Math.min(across, count - i)).fill(line).join('..')));
  }
  return rows;
};

const Square = L.CircleMarker.extend({
  _updatePath() {
    const r = this._renderer, c = r._ctx;
    if (!r._drawing || this._empty()) return;
    const p = this._point, s = Math.round(this._radius), x = Math.round(p.x) - s, y = Math.round(p.y) - s;
    c.globalAlpha = 1; c.fillStyle = '#0b0912'; c.fillRect(x - 1, y - 1, s * 2 + 2, s * 2 + 2);
    c.fillStyle = this.options.fillColor; c.fillRect(x, y, s * 2, s * 2);
    c.globalAlpha = .45; c.fillStyle = '#fff'; c.fillRect(x, y, s * 2, Math.max(1, s >> 1)); c.globalAlpha = 1;
  }
});

const map = L.map('map', {preferCanvas:true, zoomControl:true}).setView([55.681, 12.56], 13);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map);
const canvas = L.canvas({padding:.3});
const trail = L.polyline([], {color:'#fff', weight:3, dashArray:'2 7', renderer:L.svg(), interactive:false}).addTo(map);
const ring = L.marker([0,0], {interactive:false, icon:L.divIcon({className:'', iconSize:[34,34], html:'<svg width="34" height="34" viewBox="0 0 34 34"><path d="M2 11V2h9M23 2h9v9M32 23v9h-9M11 32H2v-9" fill="none" stroke="#fff" stroke-width="4"/></svg>'})});

const state = {
  mode:'recorded', times:[], items:[], step:0, filter:'all', chosen:null, timer:null,
  recordedData:null, liveIndex:new Map(),
  zones:null, zoneIdx:null, zonesLoaded:false, zonePromise:null, zoneLayers:null, zc:new Map(),
  live:{token:'', zone:'12', connected:false, busy:false, autoTimer:null}
};

const meters = (a, b) => map.distance([a[0], a[1]], [b[0], b[1]]);
const lastSeen = (item, before) => { for (let s = before - 1; s >= 0; s--) if (item.seen[s]) return item.seen[s]; return null; };
const movedAt = (item, step) => { const now = item.seen[step], old = lastSeen(item, step); return now && old ? meters(old, now) : 0; };
const moved = item => movedAt(item, state.step);
const present = () => state.items.filter(item => item.seen[state.step]);
const nowIso = () => new Date().toISOString();
const time = iso => new Date(iso).toLocaleTimeString('en-GB', {timeZone:'Europe/Copenhagen', hour:'2-digit', minute:'2-digit', second:'2-digit'});
const day = iso => new Date(iso).toLocaleDateString('en-GB', {timeZone:'Europe/Copenhagen', day:'numeric', month:'short', year:'numeric'});
const size = () => map.getZoom() >= 16 ? 8 : map.getZoom() >= 14 ? 6 : map.getZoom() >= 13 ? 4 : 3;
const batteryBin = battery => !battery ? 0 : Math.min(10, Math.max(1, Math.ceil(battery / 10)));
const nf = n => Number(n).toLocaleString('en-GB');

/* ---------- zone geometry ---------- */

function prepZones(fc) {
  const out = [];
  for (const f of fc.features || []) {
    const p = f.properties || {};
    const type = p.area_type || p.type;
    if (!type || type === 'parking-spot' || !f.geometry) continue;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
    let [minx, miny, maxx, maxy] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const poly of polys) for (const ring of poly) for (const [x, y] of ring) {
      if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
    }
    if (minx !== Infinity) out.push({type, name:p.name || '', props:p, polys, bbox:[minx, miny, maxx, maxy]});
  }
  return out;
}
function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function inPoly(x, y, rings) {
  if (!inRing(x, y, rings[0])) return false;
  for (let i = 1; i < rings.length; i++) if (inRing(x, y, rings[i])) return false;
  return true;
}
function inFeature(x, y, f) {
  if (x < f.bbox[0] || x > f.bbox[2] || y < f.bbox[1] || y > f.bbox[3]) return false;
  for (const poly of f.polys) if (inPoly(x, y, poly)) return true;
  return false;
}
function zoneStatus(lat, lng) {
  const status = {ops:false, ssz:false, nrz:false, np:[]};
  if (!state.zoneIdx) return status;
  const key = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  if (state.zc.has(key)) return state.zc.get(key);
  for (const f of state.zoneIdx) {
    if (!inFeature(lng, lat, f)) continue;
    if (f.type === 'operations') status.ops = true;
    else if (f.type === 'slow-zone') status.ssz = true;
    else if (f.type === 'no-riding') status.nrz = true;
    else if (f.type === 'no-parking') status.np.push(f.name || 'no-parking');
  }
  state.zc.set(key, status);
  return status;
}
function zoneLabel(lat, lng) {
  if (!state.zonesLoaded) return 'Zone rules not loaded';
  const z = zoneStatus(lat, lng);
  if (z.nrz) return 'Outside Ops Zone (no-ride)';
  const parts = [];
  if (z.ops) parts.push('Ops Zone');
  if (z.ssz) parts.push('slow zone · 15 km/h');
  if (z.np.length) parts.push('no-parking: ' + z.np.join(', '));
  return parts.length ? parts.join(' · ') : 'Outside the loaded zones';
}
function clearZoneLayers() {
  for (const layer of Object.values(state.zoneLayers || {})) if (layer && map.hasLayer(layer)) map.removeLayer(layer);
  state.zoneLayers = null;
}
function syncZoneLayers() {
  if (!state.zoneLayers) return;
  const want = {nrz:$('layerZones').checked, ops:$('layerZones').checked, ssz:$('layerZones').checked, np:$('layerNoParking').checked};
  const order = ['nrz','ops','ssz','np'];
  for (const key of order) {
    const layer = state.zoneLayers[key];
    if (want[key] && !map.hasLayer(layer)) layer.addTo(map);
    if (!want[key] && map.hasLayer(layer)) map.removeLayer(layer);
  }
}
function applyZones(fc) {
  clearZoneLayers();
  state.zoneIdx = prepZones(fc);
  state.zones = fc;
  state.zonesLoaded = true;
  state.zc.clear();
  const groups = {'operations':[], 'slow-zone':[], 'no-riding':[], 'no-parking':[]};
  for (const f of fc.features || []) { const t = (f.properties || {}).area_type; if (groups[t]) groups[t].push(f); }
  const mk = (list, style) => L.geoJSON({type:'FeatureCollection', features:list}, {style, interactive:false});
  state.zoneLayers = {
    nrz: mk(groups['no-riding'], {color:'#ff5468', weight:1.8, opacity:.9, fillColor:'#ff5468', fillOpacity:.065}),
    ops: mk(groups['operations'], {color:'#96f0fa', weight:1.8, opacity:.9, fillColor:'#96f0fa', fillOpacity:.035}),
    ssz: mk(groups['slow-zone'], {color:'#ffc857', weight:1.8, opacity:.95, fillColor:'#ffc857', fillOpacity:.10}),
    np: mk(groups['no-parking'], {color:'#a878f0', weight:1.4, opacity:.9, fillColor:'#a878f0', fillOpacity:.15})
  };
  syncZoneLayers();
  buildFilters();
  overview(); draw();
  if (state.chosen) details();
  if (state.mode === 'live' && state.live.connected) setStatus(`Live · ${nf(state.items.length)} vehicles · ${time(nowIso())} · zone ${state.live.zone}`);
}
function ensureZones() {
  if (state.zonesLoaded) return Promise.resolve();
  if (state.zonePromise) return state.zonePromise;
  state.zonePromise = (async () => {
    let fc;
    if (state.mode === 'live') {
      if ($('layerZones').checked || $('layerNoParking').checked) setStatus('Loading zone rules…');
      fc = await voiGet(`/v1/rides/zones/${encodeURIComponent(state.live.zone)}/areas`, state.live.token);
      if (!state.live.connected) return;
    } else {
      const r = await fetch('zones.json');
      if (!r.ok) throw new Error('zones.json HTTP ' + r.status);
      fc = await r.json();
    }
    applyZones(fc);
  })().catch(err => { setStatus('Zone rules: ' + err.message, true); throw err; }).finally(() => { state.zonePromise = null; });
  return state.zonePromise;
}

/* ---------- filters ---------- */

function filterDefs() {
  const defs = {
    all: ['Everything', () => true],
    low: ['Battery 30% or less', (item, s) => s[2] > 0 && s[2] <= 30],
    moved: ['Just moved', (item, s) => movedAt(item, state.step) >= 15]
  };
  if (state.mode === 'recorded') {
    defs.bikes = ['Single bikes', (item, s) => s[3] === 1];
    defs.groups = ['Groups', (item, s) => s[3] > 1];
  }
  if (state.zonesLoaded) defs.nrz = ['No-ride zone', (item, s) => zoneStatus(s[0], s[1]).nrz];
  return defs;
}
function buildFilters() {
  const defs = filterDefs();
  if (!defs[state.filter]) state.filter = 'all';
  const bar = $('filters');
  bar.replaceChildren();
  for (const key of Object.keys(defs)) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.key = key;
    b.onclick = () => { state.filter = key; draw(); labels(); };
    bar.append(b);
  }
  labels();
}
function labels() {
  const defs = filterDefs();
  const here = present();
  for (const b of $('filters').children) {
    const entry = defs[b.dataset.key];
    if (!entry) continue;
    b.textContent = `${entry[0]} ${here.filter(item => entry[1](item, item.seen[state.step])).length}`;
    b.setAttribute('aria-pressed', b.dataset.key === state.filter);
  }
}

/* ---------- drawing ---------- */

function draw() {
  const radius = size();
  const defs = filterDefs();
  const test = (defs[state.filter] || defs.all)[1];
  for (const item of state.items) {
    const seen = item.seen[state.step];
    const show = seen && test(item, seen);
    if (!show) { if (map.hasLayer(item.marker)) map.removeLayer(item.marker); continue; }
    item.marker.setLatLng([seen[0], seen[1]]);
    item.marker.options.fillColor = tone(seen);
    item.marker.setRadius(radius);
    if (!map.hasLayer(item.marker)) item.marker.addTo(map);
  }
}
function overview() {
  const here = present();
  const defs = filterDefs();
  const test = key => here.filter(item => defs[key] && defs[key][1](item, item.seen[state.step])).length;
  const isLive = state.mode === 'live';
  const vehicles = here.reduce((n, item) => n + item.seen[state.step][3], 0);
  const rows = [[vehicles, isLive ? 'vehicles in the list' : 'e-bikes, more or less'], [here.length, isLive ? 'squares drawn' : 'spots on the map'],
    [test('low'), 'at 30% or less']];
  if (isLive) rows.push([state.zonesLoaded ? test('nrz') : '—', 'outside the Ops Zone']);
  else rows.push([test('moved'), 'moved 15 m or more']);
  $('figures').replaceChildren(...rows.map(([n, text]) => {
    const d = document.createElement('div'), b = document.createElement('b'), s = document.createElement('span');
    b.textContent = typeof n === 'number' ? nf(text.startsWith('e-bikes') ? Math.round(n / 100) * 100 : n) : n;
    s.textContent = text; d.append(b, s); return d;
  }));
  const counts = Array.from({length:10}, () => 0);
  for (const item of here) { const bin = batteryBin(item.seen[state.step][2]); if (bin) counts[bin - 1]++; }
  const top = Math.max(1, ...counts);
  $('histogram').replaceChildren(...counts.map((n, i) => {
    const d = document.createElement('div'), bar = document.createElement('i');
    bar.style.height = `${n / top * 72}px`; bar.style.background = tone([0, 0, (i + 1) * 10, 1]);
    d.append(String(n), bar, `${(i + 1) * 10}`); return d;
  }));
}
function details() {
  document.body.classList.toggle('selected', !!state.chosen);
  ring.remove(); trail.setLatLngs([]);
  if (!state.chosen) return;
  const item = state.chosen, isLive = state.mode === 'live';
  const seen = item.seen[state.step];
  const known = seen || lastSeen(item, state.times.length);
  if (!known) return;
  const meta = known[4] || null;
  const group = !isLive && known[3] > 1;
  $('name').textContent = isLive ? `E-bike ${item.key}` : group ? `About ${known[3]} e-bikes` : `E-bike #${item.id}`;
  pixels($('sprite'), isLive ? herd(1) : herd(known[3]), {F:'#ff963e', H:'#f3eefc', S:'#f3eefc', W:'#8d80a8'}, 12);
  $('charge').replaceChildren(...Array.from({length:10}, (_, i) => {
    const cell = document.createElement('i'); if (i < Math.ceil(known[2] / 10)) cell.style.background = tone(known); return cell;
  }));
  $('level').textContent = known[2] ? `${known[2]}%${group ? ', one value for the whole group' : ''}` : 'Not sent';
  const steps = item.seen.map((s, i) => s ? i : null).filter(i => i !== null);
  const path = steps.map(i => item.seen[i]);
  const total = path.slice(1).reduce((sum, p, i) => sum + meters(path[i], p), 0);
  let facts;
  if (isLive) {
    facts = [
      ['Short ID', item.key],
      ['Vehicle UUID', meta && meta.uuid ? meta.uuid : '—'],
      ['Battery', known[2] ? `${known[2]}%` : '—'],
      ['Lock', meta ? `${meta.locked ? 'locked' : 'UNLOCKED'}${meta.lockType ? ` (${meta.lockType})` : ''}` : '—'],
      ['Category', meta && meta.category ? meta.category : '—'],
      ['Zone', zoneLabel(known[0], known[1])],
      ['Position', `${known[0].toFixed(5)}, ${known[1].toFixed(5)}`],
      ['Moved since last poll', seen ? `${Math.round(movedAt(item, state.step))} m` : 'Not in this snapshot'],
      ['Moved across snapshots', `${Math.round(total)} m`],
      ['Seen', `${steps.length} of ${state.times.length} snapshots`],
      ['Last seen', `${time(state.times[steps.at(-1)])} (${day(state.times[steps.at(-1)])})`]
    ];
  } else {
    facts = [
      ['Position', `${known[0].toFixed(5)}, ${known[1].toFixed(5)}`],
      ['Bikes here', known[3] > 6 ? `about ${known[3]} (6 drawn)` : group ? `about ${known[3]}` : 1],
      ['Zone', zoneLabel(known[0], known[1])],
      ['Moved since last snapshot', seen ? `${Math.round(movedAt(item, state.step))} m` : 'Not in this snapshot'],
      ['Moved in total', `${Math.round(total)} m`],
      ['Seen', `${steps.length} of ${state.times.length} snapshots`],
      ['Last seen', time(state.times[steps.at(-1)])]
    ];
  }
  $('facts').replaceChildren(...facts.map(([k, v]) => {
    const d = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = k; dd.textContent = v; d.append(dt, dd); return d;
  }));
  ring.setLatLng([known[0], known[1]]).addTo(map);
  if (total >= 15) trail.setLatLngs(path.map(p => [p[0], p[1]]));
}
function choose(item, pan) {
  state.chosen = item; $('copy').textContent = 'Copy position'; details();
  history.replaceState(null, '', item ? `#${encodeURIComponent(item.key)}` : location.pathname);
  if (item && pan) { const s = item.seen[state.step] || lastSeen(item, state.times.length); if (s) map.setView([s[0], s[1]], Math.max(16, map.getZoom())); }
}
function show(next) {
  state.step = Math.max(0, Math.min(next, state.times.length - 1));
  $('step').value = state.step;
  if (state.times.length) $('clock').textContent = `${time(state.times[state.step])} (${state.step + 1}/${state.times.length})`;
  updateBadge(); draw(); overview(); labels(); details();
}
function updateBadge() {
  if (!state.times.length) return;
  const live = state.mode === 'live';
  $('recorded').textContent = live ? `Live · ${time(state.times[state.step])} · zone ${state.live.zone}` : `Recorded ${day(state.times[0])}`;
}
function stop() { clearInterval(state.timer); state.timer = null; $('play').textContent = 'Play'; }

/* ---------- modes ---------- */

function resetItems() {
  for (const item of state.items) if (item.marker && map.hasLayer(item.marker)) map.removeLayer(item.marker);
  stop(); state.items = []; state.chosen = null; state.liveIndex = new Map();
  ring.remove(); trail.setLatLngs([]); document.body.classList.remove('selected');
}
function updateCopy() {
  const live = state.mode === 'live';
  $('search').placeholder = live ? 'Find short ID — e.g. 4e4x' : 'Find track number — e.g. 1620';
  $('lead').textContent = live
    ? 'Every square is one Voi vehicle from your own session. Click one for its short ID, exact battery, lock state and zone.'
    : 'Every square is a Voi e-bike or a group of them. Click one to see what the server says about it.';
  $('histTitle').textContent = live ? 'Battery level, by vehicle' : 'Battery level, by spot';
  $('fine').textContent = live
    ? 'Live answers from /v2/rides/vehicles and /v1/rides/zones/:id/areas, polled with your own token. The token stays in this tab.'
    : 'Group sizes are rounded by the server to 2, 5, 10 or 20. Recorded answers, replayed locally. This page never talks to Voi unless you enter a token.';
  $('pickFine').textContent = live
    ? 'Short ID and UUID come straight from /v2/rides/vehicles; battery is exact, not bucketed.'
    : 'The number is invented by this page: the server sends no ID here, so markers are linked between snapshots by distance.';
  $('zoneNote').textContent = live
    ? `Zone rules from /v1/rides/zones/${state.live.zone}/areas. No-ride = outside the Ops Zone: start allowed, ending and riding through forbidden.`
    : 'Zone rules from /v1/rides/zones/12/areas. No-ride = outside the Ops Zone: start allowed, ending and riding through forbidden.';
}
function enterRecorded(data) {
  resetItems(); clearZoneLayers();
  state.mode = 'recorded'; state.times = data.times; state.items = data.tracks.map(([id, seen]) => ({
    id, key:String(id), seen, marker:new Square([0, 0], {renderer:canvas, radius:4, interactive:false})
  }));
  state.filter = 'all'; state.zonesLoaded = false; state.zoneIdx = null; state.zonePromise = null; state.zc.clear();
  state.live.connected = false; $('disconnect').hidden = true; $('connect').textContent = 'Load';
  setStatus('Recorded replay · no token needed');
  updateCopy(); buildFilters();
  $('step').max = Math.max(0, state.times.length - 1);
  show(state.times.length - 1);
  if ($('layerZones').checked || $('layerNoParking').checked) ensureZones().catch(() => {});
  const hash = decodeURIComponent(location.hash.slice(1)); if (hash) { const hit = findByQuery(hash); if (hit) choose(hit, true); }
}
function loadRecorded() {
  setStatus('Loading recorded replay…');
  const done = data => { state.recordedData = data; enterRecorded(data); setStatus('Recorded replay · no token needed'); };
  if (state.recordedData) return done(state.recordedData);
  fetch('fleet.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(done)
    .catch(() => { $('recorded').textContent = 'No recorded snapshots found'; setStatus('fleet.json not found', true); });
}
function enterLiveMode() {
  resetItems(); clearZoneLayers();
  state.mode = 'live'; state.times = []; state.items = []; state.liveIndex = new Map(); state.step = 0; state.filter = 'all';
  state.zonesLoaded = false; state.zoneIdx = null; state.zonePromise = null; state.zc.clear();
  setStatus('Live mode · click Refresh to poll again');
  updateCopy(); buildFilters();
}

function flattenVehicles(json) {
  const out = [];
  for (const group of (json && json.data && json.data.vehicle_groups) || []) {
    for (const v of group.vehicles || []) out.push(v);
  }
  return out;
}
function appendLiveSnapshot(json) {
  const vehicles = flattenVehicles(json);
  if (!vehicles.length) throw new Error('no vehicles in response');
  const t = nowIso();
  const step = state.times.length;
  state.times.push(t);
  for (const v of vehicles) {
    if (!v.location || v.short === undefined) continue;
    const key = String(v.short);
    let item = state.liveIndex.get(key);
    if (!item) {
      item = {id:key, key, seen:[], marker:new Square([0, 0], {renderer:canvas, radius:4, interactive:false})};
      state.liveIndex.set(key, item); state.items.push(item);
    }
    item.seen[step] = [v.location.lat, v.location.lng, Number(v.battery) || 0, 1, {uuid:v.id, locked:v.locked, lockType:v.lockType || (v.lock && v.lock.type), category:v.category, helmet:v.helmetStatus, zone_id:v.zone_id}];
  }
  $('step').max = Math.max(0, state.times.length - 1);
  show(state.times.length - 1);
}

/* ---------- network (own token) ---------- */

function setStatus(text, bad) { const el = $('connStatus'); el.textContent = text; el.classList.toggle('bad', !!bad); }
function centerParam() { const c = map.getCenter(); return `${c.lat.toFixed(5)},${c.lng.toFixed(5)}`; }
function voiHosts() {
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return [{base:'/api', header:'X-Session-Token'}];
  const helpers = [
    {base:'http://localhost:8799/api', header:'X-Session-Token'},
    {base:'http://127.0.0.1:8799/api', header:'X-Session-Token'}
  ];
  const direct = {base:'https://api.voiapp.io', header:'X-Access-Token'};
  // The published site is never same-origin with the API; prefer the local helper there.
  if (/(^|\.)gianlucabassani\.com$/i.test(location.hostname)) return [...helpers, direct];
  return [direct, ...helpers];
}
async function voiGet(path, token) {
  let lastErr = null;
  for (const h of voiHosts()) {
    try {
      const res = await fetch(h.base + path, {headers:{[h.header]:token, 'Accept':'application/json'}, cache:'no-store'});
      if (!res.ok) {
        let detail = ''; try { const text = await res.text(); if (text) detail = ' — ' + text.slice(0, 200); } catch {}
        const err = new Error('HTTP ' + res.status + detail); err.http = true; throw err;
      }
      return await res.json();
    } catch (err) {
      if (err && err.http) throw err;
      lastErr = err;
    }
  }
  throw new Error((lastErr && lastErr.message) || 'network error');
}
function startAuto() {
  stopAuto();
  if ($('auto').checked && state.live.connected) state.live.autoTimer = setInterval(() => { if (!document.hidden) refreshLive(); }, 60000);
}
function stopAuto() { if (state.live.autoTimer) { clearInterval(state.live.autoTimer); state.live.autoTimer = null; } }
async function refreshLive() {
  if (state.live.busy || !state.live.connected) return;
  state.live.busy = true;
  try {
    const data = await voiGet(`/v2/rides/vehicles?zone_id=${encodeURIComponent(state.live.zone)}&include_suggestion=false&user_location=${centerParam()}`, state.live.token);
    appendLiveSnapshot(data);
    setStatus(`Live · ${nf(state.items.length)} vehicles · polled ${time(nowIso())}`);
  } catch (err) {
    setStatus('Refresh failed: ' + err.message, true);
  } finally { state.live.busy = false; }
}
async function connect() {
  const token = $('token').value.trim();
  const zone = ($('zone').value.trim() || '12').replace(/[^0-9]/g, '') || '12';
  if (!token) { setStatus('Paste your own X-Access-Token first.', true); $('token').focus(); return; }
  state.live.token = token; state.live.zone = zone;
  $('connect').disabled = true; setStatus('Loading vehicles…');
  try {
    const data = await voiGet(`/v2/rides/vehicles?zone_id=${zone}&include_suggestion=false&user_location=${centerParam()}`, token);
    if (state.mode !== 'live') enterLiveMode();
    appendLiveSnapshot(data);
    state.live.connected = true; $('disconnect').hidden = false; $('connect').textContent = 'Refresh'; $('token').value = '';
    setStatus(`Live · ${nf(state.items.length)} vehicles · ${time(nowIso())} · zone ${zone}`);
    if ($('layerZones').checked || $('layerNoParking').checked) ensureZones().catch(() => {});
    startAuto();
    const hash = decodeURIComponent(location.hash.slice(1)); if (hash) { const hit = findByQuery(hash); if (hit) choose(hit, true); }
  } catch (err) {
    const hint = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) ? '' : ' — run fleet_map.py locally and open http://localhost:8799';
    setStatus('Could not load: ' + err.message + hint, true);
    $('help').open = true;
  } finally { $('connect').disabled = false; }
}
function disconnect() {
  stopAuto(); state.live.connected = false; state.live.token = ''; state.live.busy = false;
  $('token').value = ''; $('disconnect').hidden = true; $('connect').textContent = 'Load';
  loadRecorded();
}

/* ---------- controls ---------- */

function findByQuery(raw) {
  const q = String(raw).trim().replace(/^#/, '').toLowerCase();
  if (!q) return null;
  return state.items.find(item => (item.key || '').toLowerCase() === q || String(item.id).toLowerCase() === q || (item.key || '').toLowerCase().startsWith(q) || (item.seen.find(s => s && s[4] && s[4].uuid) && item.seen.find(s => s && s[4] && s[4].uuid)[4].uuid.toLowerCase().startsWith(q))) || null;
}
function exportGeoJSON() {
  const features = [];
  for (const item of present()) {
    const s = item.seen[state.step], meta = s[4] || {};
    features.push({type:'Feature', geometry:{type:'Point', coordinates:[s[1], s[0]]}, properties: state.mode === 'live'
      ? {short:item.key, uuid:meta.uuid || null, battery:s[2], locked:meta.locked, lockType:meta.lockType || null, category:meta.category || null, zone:meta.zone_id || null}
      : {track:item.id, battery:s[2], bikes:s[3]} });
  }
  const blob = new Blob([JSON.stringify({type:'FeatureCollection', features}, null, 2)], {type:'application/geo+json'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `voi-fleet-${state.mode}-s${state.step + 1}.geojson`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

$('step').oninput = e => { stop(); show(+e.target.value); };
$('play').onclick = () => {
  if (state.timer) return stop();
  if (!state.times.length) return;
  $('play').textContent = 'Stop';
  state.timer = setInterval(() => show((state.step + 1) % state.times.length), 1100);
};
$('close').onclick = () => choose(null);
$('center').onclick = () => choose(state.chosen, true);
$('nearest').onclick = () => {
  if (!state.chosen) return;
  const s = state.chosen.seen[state.step] || lastSeen(state.chosen, state.times.length);
  const defs = filterDefs(), test = (defs[state.filter] || defs.all)[1];
  let best = null, gap = Infinity;
  for (const item of present()) {
    if (item === state.chosen || !test(item, item.seen[state.step])) continue;
    const d = meters(s, item.seen[state.step]); if (d < gap) { best = item; gap = d; }
  }
  if (best) choose(best, true);
};
$('copy').onclick = async () => {
  const text = $('facts').querySelector('dd').textContent;
  try { await navigator.clipboard.writeText(text); $('copy').textContent = 'Copied'; }
  catch { const range = document.createRange(); range.selectNodeContents($('facts').querySelector('dd')); getSelection().removeAllRanges(); getSelection().addRange(range); $('copy').textContent = 'Selected, press Ctrl+C'; }
};
$('export').onclick = exportGeoJSON;
$('search').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  const hit = findByQuery(e.target.value);
  if (hit) { choose(hit, true); e.target.blur(); }
  else { setStatus('No vehicle matches "' + e.target.value.trim() + '" in this dataset.', true); }
});
$('connect').onclick = () => state.live.connected ? refreshLive() : connect();
$('disconnect').onclick = disconnect;
$('token').addEventListener('keydown', e => { if (e.key === 'Enter') connect(); });
$('auto').onchange = () => startAuto();
$('layerZones').onchange = () => { if ($('layerZones').checked && !state.zonesLoaded) ensureZones().catch(() => {}); syncZoneLayers(); };
$('layerNoParking').onchange = () => { if ($('layerNoParking').checked && !state.zonesLoaded) ensureZones().catch(() => {}); syncZoneLayers(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') choose(null); });
map.on('zoomend', draw);
map.on('click', e => {
  let best = null, gap = 26;
  for (const item of present()) {
    if (!map.hasLayer(item.marker)) continue;
    const d = e.containerPoint.distanceTo(map.latLngToContainerPoint(item.marker.getLatLng()));
    if (d < gap) { best = item; gap = d; }
  }
  choose(best);
});

if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) $('help').open = false;
loadRecorded();
