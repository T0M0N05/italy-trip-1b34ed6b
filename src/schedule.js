// 「日程」タブ：日ごとの予定と移動を表示し、選んだ日のルートを地図に線で出す
import L from 'leaflet';

const MODE = { train: '🚆', bus: '🚌', flight: '✈️', ship: '🚢', walk: '🚶' };

// 時刻つきの予定（days[].items）の札
const ITEM_STATUS = { booked: '予約済み', fixed: '確定', optional: '時間がなければ省く', undecided: '未定' };

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

// 同じ区間が続くものは、候補をまとめた1つの移動として扱う
function groupLegs(legs = []) {
  const moves = [];
  for (const leg of legs) {
    const last = moves.at(-1);
    if (last && last.from === leg.from && last.to === leg.to) last.options.push(leg);
    else moves.push({ from: leg.from, to: leg.to, options: [leg] });
  }
  return moves;
}

export function createSchedule({ map, data, places, operators = [], spots, cities, hotelRoute = () => null, padding, onHeight, onRoute, onSpot }) {
  const panel = document.getElementById('schedule');
  const list = document.getElementById('days');
  const days = data.days ?? [];
  const route = L.layerGroup();
  let current = null;
  let small = false;

  // 地名の位置：places.json → spots.json の名前 → 名前に含まれる都市
  function locate(name = '') {
    const hit =
      places.find((p) => p.names?.includes(name)) ??
      spots.find((s) => s.name === name) ??
      cities.filter((c) => name.includes(c.name)).sort((a, b) => b.name.length - a.name.length)[0];
    return hit ? [hit.lat, hit.lon] : null;
  }

  // 地名に対応するスポット（places.json の spot、または同じ名前のスポット）
  const spotFor = (name) => spots.find((s) => s.id === places.find((p) => p.names?.includes(name))?.spot) ?? spots.find((s) => s.name === name);

  // 進行方向の左側にふくらむ曲線（行きと帰りが重ならない）
  function curve([aLat, aLon], [bLat, bLon]) {
    const cLat = (aLat + bLat) / 2 + (bLon - aLon) * 0.22;
    const cLon = (aLon + bLon) / 2 - (bLat - aLat) * 0.22;
    return Array.from({ length: 25 }, (_, i) => {
      const t = i / 24;
      const u = 1 - t;
      return [u * u * aLat + 2 * u * t * cLat + t * t * bLat, u * u * aLon + 2 * u * t * cLon + t * t * bLon];
    });
  }

  function drawRoute(day) {
    route.clearLayers();
    const points = new Map();
    const lines = [];
    groupLegs(day.legs).forEach((move, i) => {
      const a = locate(move.from);
      const b = locate(move.to);
      if (!a || !b) return;
      points.set(move.from, a);
      points.set(move.to, b);
      const path = curve(a, b);
      lines.push({ path, number: i + 1, booked: move.options.some((o) => o.status === 'booked') });
    });
    if (!lines.length) return null;

    const bounds = L.latLngBounds(lines.flatMap((l) => l.path));
    const many = lines.length > 1;
    for (const { path, number, booked } of lines) {
      L.polyline(path, { color: '#1a73e8', weight: 4, opacity: 0.9, dashArray: booked ? null : '8 8', interactive: false }).addTo(route);
      if (many) {
        const icon = L.divIcon({ className: 'step', html: String(number), iconSize: [20, 20] });
        L.marker(path[12], { icon, interactive: false }).addTo(route);
      }
    }
    const midLon = bounds.getCenter().lng;
    for (const [name, [lat, lon]] of points) {
      // 近くに別の地点があるときは、名前を上下に逃がす
      const near = [...points.values()].find(([a, o]) => (a !== lat || o !== lon) && Math.abs(a - lat) < 0.6 && Math.abs(o - lon) < 1);
      const side = near ? (near[0] > lat ? 'below' : 'above') : lon > midLon ? 'left' : 'right';
      const icon = L.divIcon({ className: 'stop', html: el('span', `stop-label ${side}`, name), iconSize: [16, 16] });
      L.marker([lat, lon], { icon, interactive: false }).addTo(route);
    }
    return bounds;
  }

  // 時刻つきの予定のうち、地図に位置があるもの（移動は着く側）。番号は一覧と地図で共通
  const spotById = (id) => spots.find((s) => s.id === id);
  const stopsOf = (day) =>
    (day.items ?? [])
      .filter((item) => item.status !== 'undecided')
      .map((item) => ({ item, spot: spotById(item.spots?.at(-1)) }))
      .filter(({ spot }) => spot);

  // 予定の場所を番号で出す。遠出先（ポンペイなど）に合わせると街の中が読めないので、泊まる街の近くに合わせる
  function drawStops(day) {
    route.clearLayers();
    const stops = stopsOf(day).map(({ spot }) => [spot.lat, spot.lon]);
    if (!stops.length) return null;
    L.polyline(stops, { color: '#1a73e8', weight: 3, opacity: 0.6, dashArray: '6 7', interactive: false }).addTo(route);
    stops.forEach((point, i) => {
      const icon = L.divIcon({ className: 'step', html: String(i + 1), iconSize: [22, 22] });
      L.marker(point, { icon, interactive: false }).addTo(route);
    });
    const city = cities.find((c) => day.stay?.startsWith(c.name));
    const near = city ? stops.filter((p) => map.distance(p, [city.lat, city.lon]) < 8000) : [];
    return L.latLngBounds(near.length ? near : stops);
  }

  // 選んだ日を地図に反映する。移動がない日は、泊まる街を表示する
  function showOnMap() {
    if (!current) return;
    const bounds = current.items?.length ? drawStops(current) : drawRoute(current);
    onRoute(Boolean(bounds));
    if (bounds) {
      route.addTo(map);
      map.fitBounds(bounds, { ...padding(), maxZoom: 14 });
      return;
    }
    const city = cities.find((c) => current.stay?.startsWith(c.name));
    if (!city) return;
    const { paddingTopLeft: top, paddingBottomRight: bottom } = padding();
    const z = 13;
    const center = map.project([city.lat, city.lon], z).add([0, (bottom[1] - top[1]) / 2]);
    map.setView(map.unproject(center, z), z);
  }

  function select(day, card) {
    current = day;
    list.querySelector('.selected')?.classList.remove('selected');
    card.classList.add('selected');
    card.querySelector('.day-head').setAttribute('aria-current', 'date');
    showOnMap();
  }

  const safeUrl = (value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
    } catch {
      return null;
    }
  };
  const anchor = (href, text) => {
    const a = el('a', 'link', text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.addEventListener('click', (event) => event.stopPropagation());
    return a;
  };

  const linkLine = (node) => {
    const p = el('p', 'leg-link');
    p.append(node);
    return p;
  };

  function legRow(leg) {
    const booked = leg.status === 'booked';
    const row = el('div', `leg ${booked ? 'booked' : 'candidate'}`);
    const top = el('div', 'leg-top');
    const time = leg.dep || leg.arr ? `${leg.dep ?? '?'} → ${leg.arr ?? '?'}` : '時刻未定';
    top.append(
      el('span', null, MODE[leg.mode] ?? '➡️'),
      el('span', 'time', time),
      el('span', null, leg.train ?? ''),
      el('span', 'badge', booked ? '予約済み' : '候補'),
    );
    row.append(top);
    if (leg.note) row.append(el('p', null, leg.note));
    // 予約・時刻確認のリンク：区間の url、なければ事業者（operators.json）
    const operator = operators.find((o) => leg.train?.includes(o.match));
    const href = safeUrl(leg.url ?? '') ?? safeUrl(operator?.url ?? '');
    if (href) row.append(linkLine(anchor(href, leg.url ? 'リンクを開く' : (operator?.label ?? '公式サイトを開く'))));
    return row;
  }

  // 場所がスポットにあれば、押すと詳細パネルを開く
  function endpoint(name) {
    const spot = spotFor(name);
    return spot ? spotButton(spot, name) : name;
  }
  function spotButton(spot, text) {
    const button = el('button', 'link', text);
    button.type = 'button';
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      onSpot(spot);
    });
    return button;
  }

  // 時刻つきの予定の1行。名前を押すと詳細パネルを開く
  function itemRow(item, number) {
    const row = el('li', `item ${item.status ?? ''}`);
    const body = el('div', 'item-body');
    const title = el('div', 'item-name');
    if (number) title.append(el('span', 'num', String(number)));
    const linked = (item.spots ?? []).map(spotById).filter(Boolean);
    if (linked.length === 1) title.append(spotButton(linked[0], item.name));
    else title.append(item.name);
    if (ITEM_STATUS[item.status]) title.append(el('span', 'badge', ITEM_STATUS[item.status]));
    body.append(title);
    if (item.note) body.append(el('p', null, item.note));
    if (linked.length > 1) {
      const p = el('p', 'leg-link');
      linked.forEach((spot, i) => p.append(i ? '　' : '', spotButton(spot, `📍${spot.name}`)));
      body.append(p);
    }
    row.append(el('span', 'time', item.time ?? ''), body);
    return row;
  }

  const cards = days.map((day) => {
    const card = el('li', 'day');
    const head = el('button', 'day-head');
    head.type = 'button';
    head.append(el('strong', null, day.label ?? day.date), el('span', 'stay', day.stay ? `泊：${day.stay}` : ''));
    const hotel = el('div'); // ホテルを登録すると、開いたときに経路のリンクが入る
    card.append(head, el('p', 'plan', day.plan ?? ''), hotel);
    if (day.items?.length) {
      const items = el('ul', 'items');
      const numbered = stopsOf(day).map(({ item }) => item);
      items.append(...day.items.map((item) => itemRow(item, numbered.indexOf(item) + 1)));
      card.append(items);
    }
    if (day.memo) card.append(el('p', 'day-memo', day.memo));
    const moves = groupLegs(day.legs);
    moves.forEach((move, i) => {
      const block = el('div', 'move');
      const title = el('h3');
      if (moves.length > 1) title.append(el('span', 'num', String(i + 1)));
      title.append(endpoint(move.from), ' → ', endpoint(move.to));
      if (move.options.length > 1) title.append(el('small', null, `${move.options.length}本から選ぶ`));
      block.append(title, ...move.options.map(legRow));
      const [a, b] = [locate(move.from), locate(move.to)];
      if (a && b) {
        const route = `https://www.google.com/maps/dir/?api=1&origin=${a.join(',')}&destination=${b.join(',')}&travelmode=transit`;
        block.append(linkLine(anchor(route, '経路（Googleマップ）')));
      }
      // 飛行機は地図の外の空港に行くので、位置がなくてよい
      const flight = move.options.every((o) => o.mode === 'flight');
      const unknown = flight ? [] : [move.from, move.to].filter((name) => !locate(name));
      if (unknown.length) block.append(el('p', 'missing', `地図に位置がありません：${unknown.join('、')}`));
      card.append(block);
    });
    card.addEventListener('click', () => select(day, card));
    list.append(card);
    return { day, card, hotel };
  });
  document.getElementById('schedule-note').textContent = (data.note ?? '').split('status:')[0]; // status の説明は画面では不要

  function resize() {
    panel.style.height = `${Math.round(window.innerHeight * (small ? 0.28 : 0.55))}px`;
    onHeight(panel.offsetHeight);
  }
  document.getElementById('resize').addEventListener('click', () => {
    small = !small;
    resize();
    showOnMap();
  });

  // 旅行中は今日、それ以外は最初に移動がある日を開く
  function initial() {
    const now = new Date();
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    return cards.find((c) => c.day.date === today) ?? cards.find((c) => c.day.legs?.length) ?? cards[0];
  }

  return {
    resize,
    open() {
      panel.hidden = false;
      resize();
      cards.forEach(({ day, hotel }) => {
        const href = hotelRoute(day.stay);
        hotel.replaceChildren(...(href ? [linkLine(anchor(href, '🏨 ホテルへの経路'))] : []));
      });
      const target = current ? cards.find((c) => c.day === current) : initial();
      if (!target) return;
      select(target.day, target.card);
      list.scrollTop += target.card.getBoundingClientRect().top - list.getBoundingClientRect().top;
    },
    close() {
      panel.hidden = true;
      map.removeLayer(route);
      onRoute(false);
      onHeight(0);
    },
  };
}
