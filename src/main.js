import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';
import data from '../spots.json';
import scheduleData from '../schedule.json';
import placeData from '../places.json';
import operatorData from '../operators.json';
import { createSchedule } from './schedule.js';

const PIN_ZOOM = 10; // これ以上拡大するとスポットのピンを出す（未満は都市の目印）
const STORE_KEY = 'italy-map:want';

const descOf = (s) => s.description || s.desc || '';
const hasPos = (p) => Number.isFinite(p.lat) && Number.isFinite(p.lon);
const cities = (data.cities ?? []).filter(hasPos);
const spots = (data.spots ?? []).filter((s) => {
  if (hasPos(s)) return true;
  console.warn('座標がないため表示しません:', s.id ?? s.name);
  return false;
});
const cityById = new Map(cities.map((c) => [c.id, c]));

const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

// ---- 「行きたい」の保存（切り替えた分だけ保存し、それ以外は spots.json の want） ----
let saved = {};
try {
  saved = JSON.parse(localStorage.getItem(STORE_KEY)) || {};
} catch {
  saved = {};
}
// ---- 人（people）。この端末の持ち主の「行きたい」は端末に保存し、ほかの人の分は wantBy（spots.json）から ----
const people = (data.people ?? []).filter((p) => p?.id && p?.name);
const PEOPLE_COLORS = ['#1a73e8', '#188038', '#a142f4', '#e37400'];
const colorOfPerson = (p) => p.color ?? PEOPLE_COLORS[people.indexOf(p) % PEOPLE_COLORS.length];
const ME_KEY = 'italy-map:me';
let myId = people[0]?.id ?? null;
try {
  const stored = localStorage.getItem(ME_KEY);
  if (people.some((p) => p.id === stored)) myId = stored;
} catch {
  // 保存できなくても、先頭の人として使う
}
const isFirstPerson = !people.length || myId === people[0].id;
// 初期値は spots.json から（want は先頭の人の分、wantBy はその人の分）。押して切り替えた分は端末の保存が優先
const isWant = (s) => saved[s.id] ?? ((isFirstPerson && Boolean(s.want)) || Boolean(myId && s.wantBy?.includes(myId)));
const wantersOf = (s) =>
  people.filter((p) => (p.id === myId ? isWant(s) : Boolean(s.wantBy?.includes(p.id)) || (p === people[0] && Boolean(s.want))));
const anyWant = (s) => (people.length ? wantersOf(s).length > 0 : isWant(s));
function setWant(s, value) {
  saved[s.id] = value;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(saved));
  } catch {
    toast('この端末では「行きたい」を保存できません');
  }
}

// ---- 種類（tag）。色は spots.json の tags から ----
const tags = data.tags ?? [];
const tagColor = new Map(tags.map((t) => [t.id, t.color]));
const WANT_COLOR = '#1a73e8'; // 「行きたい」は種類の色より優先して青
const tagColorOf = (s) => tagColor.get(s.tag) ?? '#ea4335';
const colorOf = (s) => (isWant(s) ? WANT_COLOR : tagColorOf(s));
// 行きたい場所の目印：青いピンの中の丸を、種類の色にする（一覧では丸の外に青い輪）
const styleDot = (dot, s) => {
  dot.style.background = tagColorOf(s);
  if (isWant(s)) dot.style.boxShadow = `0 0 0 2px #fff, 0 0 0 4px ${WANT_COLOR}`;
};
const activeTags = new Set(); // 空ならすべて表示
let onlyWant = false; // 「行きたい」だけ表示
const nameOf = (s) => (s.tag === 'ごはん' ? `🍴${s.name}` : s.name); // ごはんの店は名前の横に🍴
const JOJO_TAG = 'ジョジョ聖地'; // 種類が観光や駅でも、jojo が付いていればこの絞り込みに出す
const isShown = (s) =>
  (!onlyWant || isWant(s)) && (activeTags.size === 0 || activeTags.has(s.tag) || (s.jojo && activeTags.has(JOJO_TAG)));

// ---- 地図 ----
const map = L.map('map', { zoomControl: false, attributionControl: false, zoomSnap: 0.25 });
L.control.attribution({ position: 'bottomleft', prefix: '<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>' }).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
}).addTo(map);

const topHeight = () => document.querySelector('.top').getBoundingClientRect().bottom;
const navHeight = () => document.querySelector('.tabs').offsetHeight;
let panelHeight = 0; // 下に出ているシートや日程パネルの高さ
const bottomHeight = () => navHeight() + panelHeight;
const italy = L.latLngBounds([36.6, 6.6], [47.1, 18.6]);
function showOverview(animate = true) {
  const bounds = L.latLngBounds(italy.getSouthWest(), italy.getNorthEast());
  cities.forEach((c) => bounds.extend([c.lat, c.lon]));
  map.fitBounds(bounds, { paddingTopLeft: [8, topHeight()], paddingBottomRight: [8, navHeight() + 24], animate });
}

// ---- 都市をつなぐ線（spots.json の並び順） ----
// schedule.json で一度も泊まらない都市は日帰りとして、拠点の都市から点線でつなぐ
const days = scheduleData.days ?? [];
const staysIn = (c) => days.some((d) => d.stay?.startsWith(c.name));
const anyStay = cities.some(staysIn);
const isDaytrip = (c) => Boolean(c.daytrip_from) || (anyStay && !staysIn(c));
const stops = cities.filter((c) => !isDaytrip(c));
const nearest = (c, list) => [...list].sort((a, b) => map.distance([c.lat, c.lon], [a.lat, a.lon]) - map.distance([c.lat, c.lon], [b.lat, b.lon]))[0];
const lineStyle = { color: '#1a73e8', weight: 3, opacity: 0.7, interactive: false };
const baseLines = L.layerGroup([L.polyline(stops.map((c) => [c.lat, c.lon]), lineStyle)]).addTo(map);
cities.filter(isDaytrip).forEach((c) => {
  const from = cityById.get(c.daytrip_from) ?? nearest(c, stops);
  if (from) L.polyline([[from.lat, from.lon], [c.lat, c.lon]], { ...lineStyle, dashArray: '4 7' }).addTo(baseLines);
});

// ---- 都市の目印（全体表示のとき） ----
const cityLayer = L.layerGroup(
  cities.map((c) => {
    // すぐ東に別の都市があるときは、名前を左側に出して重なりを避ける
    const left = cities.some((o) => o !== c && o.lon > c.lon && o.lon - c.lon < 1.5 && Math.abs(o.lat - c.lat) < 0.8);
    const label = el('span', left ? 'city-label left' : 'city-label', c.name);
    const icon = L.divIcon({ className: 'city-marker', html: label, iconSize: [16, 16], iconAnchor: [8, 8] });
    return L.marker([c.lat, c.lon], { icon, title: c.name }).on('click', () => goCity(c));
  }),
);

// ---- スポットのピン ----
const PIN_SVG =
  '<svg viewBox="0 0 28 38" aria-hidden="true"><path class="body" d="M14 1C6.8 1 1 6.8 1 14c0 9.6 13 23 13 23s13-13.4 13-23C27 6.8 21.200 1 14 1z"/><circle cx="14" cy="14" r="5"/></svg>';
let selected = null;

// 目印：ジョジョ聖地、試合会場
const marksOf = (s) =>
  [s.jojo && ['jojo', '★', 'ジョジョ聖地'], s.match && ['match', '⚽', '試合会場']].filter(Boolean);

function pinIcon(s) {
  const cls = ['pin', isWant(s) && 'wanted', s === selected && 'selected'].filter(Boolean).join(' ');
  const body = el('div', 'pin-body');
  body.style.setProperty('--pin', colorOf(s));
  body.style.setProperty('--tag', tagColorOf(s));
  body.innerHTML = PIN_SVG;
  marksOf(s).forEach(([kind, symbol, title]) => {
    const mark = el('span', `mark ${kind}`, symbol);
    mark.title = title;
    body.append(mark);
  });
  return L.divIcon({
    className: cls,
    html: body,
    iconSize: [28, 38],
    iconAnchor: [14, 37],
  });
}
const markers = new Map(
  spots.map((s) => [s, L.marker([s.lat, s.lon], { icon: pinIcon(s), title: nameOf(s), alt: nameOf(s), riseOnHover: true }).on('click', () => select(s))]),
);
const spotLayer = L.layerGroup();
function applyFilter() {
  markers.forEach((marker, s) => (isShown(s) || s === selected ? spotLayer.addLayer(marker) : spotLayer.removeLayer(marker)));
}
applyFilter();

function refreshPin(s) {
  if (!s) return;
  const marker = markers.get(s);
  marker.setIcon(pinIcon(s));
  marker.setZIndexOffset(s === selected ? 1000 : 0);
}

const hotelLayer = L.layerGroup();
let routeShown = false; // 日程のルートを出している間は、ピンと旅程の線を隠す
function syncLayers() {
  if (routeShown) {
    [cityLayer, spotLayer, baseLines, hotelLayer].forEach((layer) => map.removeLayer(layer));
    return;
  }
  if (!map.hasLayer(baseLines)) map.addLayer(baseLines);
  const near = map.getZoom() >= PIN_ZOOM;
  const [show, hide] = near ? [spotLayer, cityLayer] : [cityLayer, spotLayer];
  if (map.hasLayer(hide)) map.removeLayer(hide);
  if (!map.hasLayer(show)) map.addLayer(show);
  if (near) map.addLayer(hotelLayer);
  else map.removeLayer(hotelLayer);
}

// ---- 都市チップ ----
const chips = new Map(
  cities.map((c) => {
    const button = el('button', 'chip', c.name);
    button.type = 'button';
    button.addEventListener('click', () => goCity(c));
    $('chips').append(button);
    return [c, button];
  }),
);

let activeCity = null;
function syncChips() {
  let next = null;
  if (map.getZoom() >= PIN_ZOOM) {
    const center = map.getCenter();
    let best = 40000; // 中心から 40km 以内の都市だけ選択状態にする
    cities.forEach((c) => {
      const d = center.distanceTo([c.lat, c.lon]);
      if (d < best) [best, next] = [d, c];
    });
  }
  if (next === activeCity) return;
  chips.get(activeCity)?.classList.remove('active');
  chips.get(next)?.classList.add('active');
  chips.get(next)?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  activeCity = next;
}

function goCity(city) {
  showTab('map');
  closeSheet();
  // 空港のように街から 20km 以上離れた場所は、表示範囲の計算から外す
  const points = spots
    .filter((s) => s.city === city.id && isShown(s) && map.distance([s.lat, s.lon], [city.lat, city.lon]) < 20000)
    .map((s) => [s.lat, s.lon]);
  points.push([city.lat, city.lon]);
  if (onlyWant && !spots.some((s) => s.city === city.id && isShown(s))) {
    toast(`${city.name}には表示できる「行きたい」がありません`);
  }
  const bounds = L.latLngBounds(points);
  const bottom = bottomHeight() + 40;
  const pad = { paddingTopLeft: [30, topHeight() + 30], paddingBottomRight: [30, bottom] };
  const fit = map.getBoundsZoom(bounds, false, L.point(60, topHeight() + 30 + bottom));
  if (points.length > 2) {
    map.flyToBounds(bounds, { ...pad, maxZoom: 15, duration: 0.8 });
  } else {
    map.flyTo(bounds.getCenter(), Math.max(PIN_ZOOM, Math.min(13, fit)), { duration: 0.8 });
  }
}

// ---- 下からのシート ----
const sheet = $('sheet');
let mode = 'closed'; // closed | detail | list

function sheetHeight(height) {
  panelHeight = height;
  document.documentElement.style.setProperty('--sheet-h', `${height}px`);
}
const listHeight = () => Math.round(window.innerHeight * 0.72);

function setMode(next) {
  mode = next;
  sheet.hidden = next === 'closed';
  sheet.dataset.mode = next;
  sheet.style.height = next === 'list' ? `${listHeight()}px` : '';
  if (document.body.dataset.tab !== 'schedule') sheetHeight(next === 'closed' ? 0 : sheet.offsetHeight);
}

function closeSheet() {
  const previous = selected;
  selected = null;
  refreshPin(previous);
  applyFilter();
  setMode('closed');
}

const searchUrl = (s) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.q || `${s.lat},${s.lon}`)}`;
const routeUrl = (s) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(s.q || `${s.lat},${s.lon}`)}`;

// 詳細パネルの項目。値が空の項目は出さない。項目を増やすときはここに1行足す
const DETAIL_FIELDS = [
  { key: 'wanters', label: '行きたい人', kind: 'people' },
  { key: 'scene', label: '聖地のシーン', kind: 'scene' },
  { key: 'description', label: '特徴・アピール', get: descOf },
  { key: 'hours', label: '営業時間' },
  { key: 'reservation', label: '予約', kind: 'reservation' },
  { key: 'notes', label: 'メモ' },
  { key: 'officialUrl', label: '公式サイト', kind: 'link' },
];
const safeUrl = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
};
const linkTo = (href, text) => {
  const a = el('a', 'link', text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
};
const RESERVATION = { 要: 'need', 推奨: 'rec', 不要: 'none', 不可: 'ng', 不明: 'ng' };

// 一覧に出す小さい写真（Wikimedia は 120px 版の URL を使える）。読み込めないときは消す
const thumbOf = (s) => {
  const url = safeUrl(s.photo ?? '');
  if (!url) return null;
  const img = el('img', 'thumb');
  img.loading = 'lazy';
  img.alt = '';
  img.addEventListener('error', () => img.remove());
  img.src = url.replace('/500px-', '/120px-');
  return img;
};

// 詳細パネルの写真と、撮影者・ライセンス
function photoOf(s) {
  const url = safeUrl(s.photo ?? '');
  if (!url) return null;
  const figure = el('figure', 'photo');
  const img = el('img');
  img.alt = s.name;
  img.addEventListener('error', () => figure.remove());
  img.src = url;
  const caption = el('figcaption');
  const page = safeUrl(s.photoPage ?? '');
  const credit = `写真：${s.photoCredit || '出典'}`;
  caption.append(page ? linkTo(page, credit) : credit);
  figure.append(img, caption);
  return figure;
}

function renderFields(s) {
  const nodes = [];
  const photo = photoOf(s);
  if (photo) nodes.push(photo);
  for (const field of DETAIL_FIELDS) {
    if (field.kind === 'people') {
      const who = wantersOf(s);
      if (!who.length) continue;
      const row = el('div', 'field');
      row.append(el('h3', null, field.label));
      const body = el('div', 'value');
      who.forEach((p) => {
        const chip = el('span', 'person', p.name);
        chip.style.setProperty('--person', colorOfPerson(p));
        body.append(chip);
      });
      row.append(body);
      nodes.push(row);
      continue;
    }
    const value = String((field.get ? field.get(s) : s[field.key]) ?? '').trim();
    if (!value) continue;
    if (field.kind === 'scene') {
      const band = el('div', s.jojo ? 'scene jojo' : 'scene');
      band.append(el('strong', null, field.label), el('span', null, value));
      nodes.push(band);
      continue;
    }
    const row = el('div', 'field');
    row.append(el('h3', null, field.label));
    const body = el('div', 'value');
    if (field.kind === 'link') {
      const href = safeUrl(value);
      body.append(href ? linkTo(href, new URL(href).hostname) : value);
    } else if (field.kind === 'reservation') {
      const head = value.match(/^(不要|不可|不明|推奨|要)/)?.[1];
      if (head) body.append(el('span', `badge ${RESERVATION[head]}`, head), value.slice(head.length));
      else body.append(value);
      const href = safeUrl(s.reservationUrl ?? '');
      if (href) body.append(el('br'), linkTo(href, '予約サイトを開く'));
    } else {
      body.textContent = value;
    }
    row.append(body);
    nodes.push(row);
  }
  $('fields').replaceChildren(...nodes);
  $('fields').scrollTop = 0;
}

function renderDetail() {
  const s = selected;
  $('name').textContent = nameOf(s);
  const meta = [cityById.get(s.city)?.name, s.tag !== JOJO_TAG && s.tag, s.jojo && '★ ジョジョ聖地', s.match && '⚽ 試合会場'].filter(Boolean).join('・');
  $('meta').replaceChildren(meta, ...(isWant(s) ? [' ', el('span', 'want-chip', '行きたい')] : []));
  renderFields(s);
  $('route').href = routeUrl(s);
  $('open').href = searchUrl(s);
  const want = isWant(s);
  $('want').setAttribute('aria-pressed', String(want));
  $('want').textContent = want ? '✓ 行きたい' : '行きたい';
}

function renderList() {
  const city = cityById.get(selected.city);
  $('cityname').textContent = `${city?.name ?? 'その他'}のスポット`;
  $('citydates').textContent = city?.dates ?? '';
  const items = spots
    .filter((s) => (city ? s.city === city.id : !cityById.has(s.city)) && (isShown(s) || s === selected))
    .map((s) => {
      const button = el('button', s === selected ? 'item current' : 'item');
      button.type = 'button';
      const text = el('span', 'text');
      const marks = marksOf(s).map(([, symbol]) => symbol).join('');
      text.append(el('strong', null, marks ? `${nameOf(s)} ${marks}` : nameOf(s)), el('small', null, descOf(s)));
      const dot = el('span', 'dot');
      styleDot(dot, s);
      button.append(dot, text);
      const thumb = thumbOf(s);
      if (thumb) button.append(thumb);
      button.addEventListener('click', () => select(s, { zoom: true }));
      const li = el('li');
      li.append(button);
      return li;
    });
  $('list').replaceChildren(...items);
}

// 選んだピンがシートに隠れない位置に来るように地図を動かす
function reveal(s, zoom) {
  const z = zoom ? Math.max(map.getZoom(), 15) : map.getZoom();
  const size = map.getSize();
  const targetY = (topHeight() + (size.y - navHeight() - sheet.offsetHeight)) / 2 + 20;
  const point = map.project([s.lat, s.lon], z).add([0, size.y / 2 - targetY]);
  map.setView(map.unproject(point, z), z, { animate: true });
}

function select(s, { zoom = false } = {}) {
  showTab('map');
  const previous = selected;
  selected = s;
  refreshPin(previous);
  refreshPin(s);
  applyFilter();
  renderDetail();
  setMode('detail');
  reveal(s, zoom);
}

function openList() {
  renderList();
  setMode('list');
  $('list').querySelector('.current')?.scrollIntoView({ block: 'nearest' });
}

$('want').addEventListener('click', () => {
  setWant(selected, !isWant(selected));
  updateWantCount();
  refreshPin(selected);
  renderDetail();
});
$('close').addEventListener('click', closeSheet);
map.on('click', (event) => {
  if (placingHotel) {
    const city = placingHotel;
    placingHotel = null;
    $('toast').hidden = true;
    saveHotel(city, { lat: event.latlng.lat, lon: event.latlng.lng, exact: false });
    openHotels();
    return;
  }
  if (mode !== 'closed') closeSheet();
});

// シートを指で上下に引く
let drag = null;
let dragged = false;
sheet.addEventListener('pointerdown', (e) => {
  dragged = false;
  if (!e.target.closest('.drag') || e.button !== 0) return;
  drag = { id: e.pointerId, y: e.clientY, height: sheet.offsetHeight, moved: 0 };
});
window.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  drag.moved = drag.y - e.clientY;
  if (Math.abs(drag.moved) < 6 && !dragged) return;
  if (!dragged) {
    dragged = true;
    sheet.classList.add('dragging');
  }
  // 詳細から上に引き始めたら、その場で一覧に切り替える
  if (sheet.dataset.mode === 'detail' && drag.moved > 24) {
    renderList();
    sheet.dataset.mode = 'list';
  }
  const height = Math.max(60, Math.min(listHeight(), drag.height + drag.moved));
  sheet.style.height = `${height}px`;
  sheetHeight(height);
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const { moved } = drag;
  drag = null;
  sheet.classList.remove('dragging');
  if (!dragged) return;
  if (mode === 'detail') {
    if (moved > 40) openList();
    else if (moved < -50) closeSheet();
    else setMode('detail');
  } else if (moved < -60) {
    setMode('detail');
  } else {
    setMode('list');
  }
}
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);
$('handle').addEventListener('click', () => {
  if (dragged) return;
  if (mode === 'list') setMode('detail');
  else openList();
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeSheet();
});
window.addEventListener('resize', () => {
  if (mode !== 'closed') setMode(mode);
  else if (document.body.dataset.tab === 'schedule') schedule.resize();
});

// ---- 絞り込みチップ（行きたい・種類） ----
function addFilterChip(label, color, toggle) {
  const button = el('button', 'chip');
  button.type = 'button';
  button.setAttribute('aria-pressed', 'false');
  const dot = el('span', 'dot');
  dot.style.background = color;
  button.append(dot, label);
  button.addEventListener('click', () => {
    button.setAttribute('aria-pressed', String(toggle()));
    if (selected && !isShown(selected)) closeSheet();
    else {
      applyFilter();
      if (mode === 'list') renderList();
    }
  });
  $('tags').append(button);
}
addFilterChip('行きたい', WANT_COLOR, () => (onlyWant = !onlyWant));
tags.forEach((tag) =>
  addFilterChip(tag.id, tag.color, () => {
    if (activeTags.delete(tag.id)) return false;
    activeTags.add(tag.id);
    return true;
  }),
);

// ---- 地図タブと日程タブ ----
const schedule = createSchedule({
  map,
  data: scheduleData,
  places: placeData.places ?? [],
  operators: operatorData.operators ?? [],
  spots,
  cities,
  hotelRoute: (stay) => {
    const city = cities.find((c) => stay?.startsWith(c.name));
    return city ? hotelRoute(city) : null;
  },
  padding: () => ({ paddingTopLeft: [40, topHeight() + 40], paddingBottomRight: [40, bottomHeight() + 40] }),
  onHeight: sheetHeight,
  onSpot: (s) => select(s, { zoom: true }),
  onRoute(shown) {
    routeShown = shown;
    syncLayers();
  },
});

// ---- 行きたい場所の一覧（都市ごと） ----
let personFilter = 'all'; // 'all' か people の id
const wantSpots = () => spots.filter(anyWant);
function updateWantCount() {
  $('want-tab-label').textContent = `行きたい ${wantSpots().length}`;
}
function renderPeople() {
  $('me-row').hidden = !people.length;
  if (!people.length) return;
  const chips = [{ id: 'all', name: '全員' }, ...people].map((p) => {
    const button = el('button', 'chip', p.name);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(p.id === personFilter));
    button.addEventListener('click', () => {
      personFilter = p.id;
      renderWantList();
    });
    return button;
  });
  $('want-people').replaceChildren(...chips);
  const select = $('me-select');
  select.replaceChildren(...people.map((p) => Object.assign(el('option', null, p.name), { value: p.id, selected: p.id === myId })));
}
$('me-select').addEventListener('change', (event) => {
  try {
    localStorage.setItem(ME_KEY, event.target.value);
  } catch {
    // 保存できない端末では、次回は先頭の人に戻る
  }
  location.reload(); // 「行きたい」の初期値や青いピンが人ごとに変わるので、読み込み直す
});
// この端末の持ち主の「行きたい」を文章にして送る（端末の保存はほかの人から見えないため）
const myWants = () => spots.filter(isWant);
const myName = () => people.find((p) => p.id === myId)?.name ?? '';
function wantText() {
  const wanted = myWants();
  const now = new Date();
  const lines = [...cities, { id: null, name: 'その他' }]
    .map((city) => [city.name, wanted.filter((s) => (city.id ? s.city === city.id : !cityById.has(s.city))).map((s) => s.name)])
    .filter(([, names]) => names.length)
    .map(([city, names]) => `${city}：${names.join('、')}`);
  return [`【イタリア旅行マップ】${myName()}の行きたい場所 ${wanted.length}件（${now.getMonth() + 1}/${now.getDate()}時点の全部）`, ...lines].join('\n');
}
$('want-share').addEventListener('click', async () => {
  const text = wantText();
  try {
    if (navigator.share) {
      await navigator.share({ text });
      return;
    }
    await navigator.clipboard.writeText(text);
    toast('コピーしました。チャットに貼り付けてください');
  } catch (error) {
    if (error.name !== 'AbortError') prompt('この文をコピーして送ってください', text); // 共有をやめたときは何もしない
  }
});
function renderWantList() {
  renderPeople();
  $('want-share').textContent = `${myName()}の行きたい場所を送る（${myWants().length}件）`;
  $('want-share').disabled = !myWants().length;
  const wanted = personFilter === 'all' ? wantSpots() : spots.filter((s) => wantersOf(s).some((p) => p.id === personFilter));
  const who = people.find((p) => p.id === personFilter);
  $('want-title').textContent = `${who ? `${who.name}が` : ''}行きたい場所 ${wanted.length}件`;
  const groups = [...cities, { id: null, name: 'その他' }]
    .map((city) => ({ city, items: wanted.filter((s) => (city.id ? s.city === city.id : !cityById.has(s.city))) }))
    .filter((g) => g.items.length);
  if (!groups.length) {
    $('want-body').replaceChildren(el('p', 'empty', '行きたい場所はまだありません。地図でピンを開いて「行きたい」を押すと、ここに並びます。'));
    return;
  }
  const nodes = groups.flatMap(({ city, items }) => {
    const rows = items.map((s) => {
      const button = el('button', 'item');
      button.type = 'button';
      const dot = el('span', 'dot');
      styleDot(dot, s);
      const text = el('span', 'text');
      const marks = marksOf(s).map(([, symbol]) => symbol).join('');
      text.append(el('strong', null, marks ? `${nameOf(s)} ${marks}` : nameOf(s)));
      const head = s.reservation?.match(/^(不要|不可|不明|推奨|要)/)?.[1];
      const sub = el('small');
      if (head) sub.append(el('span', `badge ${RESERVATION[head]}`, `予約${head}`), ' ');
      sub.append(s.hours ? `営業時間：${s.hours}` : descOf(s));
      text.append(sub);
      const who = wantersOf(s);
      if (who.length) {
        const line = el('span', 'persons');
        who.forEach((p) => {
          const chip = el('span', 'person', p.name);
          chip.style.setProperty('--person', colorOfPerson(p));
          line.append(chip);
        });
        text.append(line);
      }
      button.append(dot, text);
      const thumb = thumbOf(s);
      if (thumb) button.append(thumb);
      button.addEventListener('click', () => select(s, { zoom: true }));
      const li = el('li');
      li.append(button);
      return li;
    });
    const heading = el('h3', 'group', `${city.name}（${items.length}）`);
    const list = el('ul');
    list.append(...rows);
    return [heading, list];
  });
  $('want-body').replaceChildren(...nodes);
}

const TABS = ['map', 'want', 'schedule'];
function showTab(name) {
  const current = document.body.dataset.tab || 'map';
  if (name === current) return;
  document.body.dataset.tab = name;
  TABS.forEach((tab) => $(`tab-${tab}`).toggleAttribute('aria-current', tab === name));
  if (current === 'schedule') schedule.close();
  $('wantlist').hidden = name !== 'want';
  if (name === 'want') {
    closeSheet();
    renderWantList();
  } else if (name === 'schedule') {
    closeSheet();
    schedule.open();
  }
}
TABS.forEach((tab) => $(`tab-${tab}`).addEventListener('click', () => showTab(tab)));
updateWantCount();

// ---- ホテル（公開しないよう、この端末の localStorage だけに保存する） ----
const HOTEL_KEY = 'italy-map:hotels';
let hotels = {}; // 都市の id → { name, lat, lon, exact }。exact は現在地から登録した正確な位置
try {
  hotels = JSON.parse(localStorage.getItem(HOTEL_KEY)) || {};
} catch {
  hotels = {};
}
let placingHotel = null; // 地図を押して位置を決めている都市

function saveHotel(city, change) {
  const next = { ...hotels[city.id], ...change };
  if (next.name || hasPos(next)) hotels[city.id] = next;
  else delete hotels[city.id];
  try {
    localStorage.setItem(HOTEL_KEY, JSON.stringify(hotels));
  } catch {
    toast('この端末ではホテルを保存できません');
  }
  drawHotels();
}
// 行き先は、現在地で登録した位置 → 名前と住所 → 地図で押した位置 の順に使う
function hotelRoute(city) {
  const h = hotels[city.id];
  if (!h) return null;
  const to = h.name && !(h.exact && hasPos(h)) ? `${h.name} ${city.name}` : `${h.lat},${h.lon}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(to)}`;
}
function drawHotels() {
  hotelLayer.clearLayers();
  cities.forEach((city) => {
    const h = hotels[city.id];
    if (!h || !hasPos(h)) return;
    const icon = L.divIcon({ className: 'hotel-pin', html: '🏨', iconSize: [32, 32] });
    L.marker([h.lat, h.lon], { icon, title: h.name || 'ホテル', zIndexOffset: 500 }).on('click', openHotels).addTo(hotelLayer);
  });
}
function hotelRow(city) {
  const h = hotels[city.id] ?? {};
  const row = el('section', 'hotel-row');
  const label = el('label', null, city.name);
  const input = el('input');
  input.type = 'text';
  input.placeholder = 'ホテル名と住所';
  input.autocomplete = 'off';
  input.value = h.name ?? '';
  label.append(input);
  const links = el('div', 'hotel-links');
  const button = (text, run) => {
    const node = el('button', 'link', text);
    node.type = 'button';
    node.addEventListener('click', run);
    return node;
  };
  const renderLinks = () => {
    const route = hotelRoute(city);
    links.replaceChildren(
      ...(route ? [linkTo(route, '経路')] : []),
      button(hasPos(hotels[city.id] ?? {}) ? '地図の位置を直す' : '地図で位置を決める', () => {
        $('hotels').close();
        goCity(city);
        placingHotel = city;
        toast(`${city.name}のホテルの位置を、地図で押してください`, 60000);
      }),
      button('今いる場所を登録', () => {
        if (!navigator.geolocation || !window.isSecureContext) return alert('現在地は HTTPS で開いたときに使えます');
        navigator.geolocation.getCurrentPosition(
          ({ coords }) => {
            saveHotel(city, { lat: coords.latitude, lon: coords.longitude, exact: true });
            renderLinks();
          },
          () => alert('現在地を取得できませんでした'),
          { enableHighAccuracy: true, timeout: 10000 },
        );
      }),
      ...(route
        ? [
            button('消す', () => {
              if (!confirm(`${city.name}のホテルを消しますか？`)) return;
              saveHotel(city, { name: '', lat: null, lon: null, exact: false });
              input.value = '';
              renderLinks();
            }),
          ]
        : []),
    );
  };
  input.addEventListener('input', () => {
    const had = Boolean(hotelRoute(city));
    saveHotel(city, { name: input.value.trim() });
    const route = hotelRoute(city);
    if (had !== Boolean(route)) renderLinks();
    else if (route) links.querySelector('a').href = route;
  });
  renderLinks();
  row.append(label, links);
  return row;
}
function openHotels() {
  placingHotel = null;
  $('toast').hidden = true;
  $('hotel-rows').replaceChildren(...stops.map(hotelRow));
  if (!$('hotels').open) $('hotels').showModal();
}
$('hotel-open').addEventListener('click', openHotels);
$('hotels-close').addEventListener('click', () => $('hotels').close());
drawHotels();

// 登録リンク（…/#hotels=コード）。# より後ろはサーバーに送られないので、宿泊先を公開せずに渡せる
// コードは { 都市の id: { name, lat, lon } } を base64url にしたもの
function readHotelCode(text) {
  const code = text.match(/hotels=([\w-]+)/)?.[1] ?? text.trim();
  try {
    const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const list = JSON.parse(new TextDecoder().decode(bytes));
    return stops
      .filter((city) => typeof list?.[city.id]?.name === 'string' && list[city.id].name.trim())
      .map((city) => {
        const { name, lat, lon } = list[city.id];
        return [city, { name: name.trim().slice(0, 200), ...(hasPos({ lat, lon }) ? { lat, lon } : { lat: null, lon: null }), exact: false }];
      });
  } catch {
    return [];
  }
}
function importHotels(text) {
  const found = readHotelCode(text);
  if (!found.length) {
    alert('ホテルの登録リンクを読み取れませんでした');
    return false;
  }
  const lines = found.map(([city, h]) => `${city.name}：${h.name}${hotels[city.id]?.name ? '（今の登録と置き換え）' : ''}`);
  if (!confirm(`このスマホにホテルを登録しますか？\n\n${lines.join('\n')}`)) return false;
  found.forEach(([city, h]) => saveHotel(city, h));
  openHotels();
  return true;
}
function importFromAddress() {
  if (!location.hash.startsWith('#hotels=')) return;
  const { hash } = location;
  history.replaceState(null, '', location.pathname + location.search); // 読み込み直しで何度も聞かない
  importHotels(hash);
}
$('hotel-import').addEventListener('submit', (event) => {
  event.preventDefault();
  if (importHotels($('hotel-code').value)) $('hotel-code').value = '';
});
window.addEventListener('hashchange', importFromAddress);

// ---- 現在地・全体表示 ----
let toastTimer;
function toast(message, ms = 3500) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), ms);
}

const here = L.layerGroup().addTo(map);
$('locate').addEventListener('click', () => {
  if (!navigator.geolocation || !window.isSecureContext) {
    toast('現在地は HTTPS で開いたときに使えます');
    return;
  }
  toast('現在地を取得しています…');
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      const at = [coords.latitude, coords.longitude];
      here.clearLayers();
      L.circle(at, { radius: coords.accuracy, weight: 0, fillColor: '#1a73e8', fillOpacity: 0.12, interactive: false }).addTo(here);
      L.circleMarker(at, { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1, interactive: false }).addTo(here);
      $('toast').hidden = true;
      closeSheet();
      map.setView(at, 15);
    },
    (error) => toast(error.code === 1 ? '位置情報の利用が許可されていません' : '現在地を取得できませんでした'),
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
  );
});
$('overview').addEventListener('click', () => {
  closeSheet();
  showOverview();
});

map.on('zoomend', syncLayers);
map.on('moveend', syncChips);
showOverview(false);
syncLayers();
setTimeout(importFromAddress); // 地図が出てから確認を出す

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
}
