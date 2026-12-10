const TILE = 256;
const START_ZOOM = 8;
const MIN_ZOOM = 3;
const MAX_ZOOM = 12;
const MAX_RADAR_ZOOM = 7;
const $ = (id) => document.getElementById(id);
const wrap = (x, size) => ((x % size) + size) % size;
const clamp = (x, min, max) => Math.min(max, Math.max(x, min));

function project(lat, lon, zoom) {
  const size = TILE * 2 ** zoom;
  const angle = clamp(lat, -85.0511, 85.0511) * Math.PI / 180;
  return { x: (lon + 180) / 360 * size, y: (1 - Math.asinh(Math.tan(angle)) / Math.PI) / 2 * size };
}

export function createRadar(initialCity) {
  const map = $('radar-map');
  const pin = $('map-pin');
  const base = $('base-layer');
  const overlay = $('precip-layer');
  const play = $('radar-play');
  let city = initialCity;
  let zoom = START_ZOOM;
  let focus = project(city.latitude, city.longitude, zoom);
  let frames = [];
  let index = 0;
  let loop = null;
  let drag = null;
  let frameRequest = 0;

  function fill(layer, z, f, urls, className = '') {
    const scale = 2 ** (zoom - z);
    const width = map.clientWidth, height = map.clientHeight;
    const tileSize = TILE * scale;
    const size = 2 ** z;
    const left = focus.x - width / 2;
    const top = focus.y - height / 2;
    const tiles = new Map([...layer.children].map((img) => [img.dataset.key, img]));
    for (let ty = Math.max(0, Math.floor(top / tileSize)); ty <= Math.min(size - 1, Math.floor((top + height) / tileSize)); ty++) {
      for (let tx = Math.floor(left / tileSize); tx <= Math.floor((left + width) / tileSize); tx++) {
        const txWrapped = wrap(tx, size);
        urls(z, txWrapped, ty, f).forEach((url, n) => {
          const key = `${n}:${z}/${tx}/${ty}`;
          let img = tiles.get(key);
          if (img) tiles.delete(key);
          else {
            img = document.createElement('img');
            img.dataset.key = key;
            img.alt = '';
            img.draggable = false;
            if (n) img.className = 'map-label-tile';
            else if (className) img.className = className;
            layer.append(img);
          }
          if (img.getAttribute('src') !== url) img.src = url;
          img.style.width = img.style.height = `${tileSize}px`;
          img.style.transform = `translate(${Math.floor(tx * tileSize - left)}px, ${Math.floor(ty * tileSize - top)}px)`;
        });
      }
    }
    for (const tile of tiles.values()) tile.remove();
  }

  function radarTiles() {
    const frame = frames[index];
    if (!frame) return;
    fill(overlay, Math.min(zoom, MAX_RADAR_ZOOM), frame.path, (z, x, y, path) => [
      `https://tilecache.rainviewer.com${path}/256/${z}/${x}/${y}/2/1_1.png`,
    ]);
  }

  function draw() {
    frameRequest = 0;
    fill(base, zoom, null, (z, x, y) => [
      `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
      `https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/${z}/${y}/${x}`,
    ]);
    radarTiles();
    const point = project(city.latitude, city.longitude, zoom);
    const span = TILE * 2 ** zoom;
    const dx = wrap(point.x - focus.x + span / 2, span) - span / 2;
    const x = map.clientWidth / 2 + dx;
    const y = map.clientHeight / 2 + point.y - focus.y;
    pin.hidden = x < 0 || y < 0 || x >= map.clientWidth || y >= map.clientHeight;
    pin.style.left = `${x}px`;
    pin.style.top = `${y}px`;
    $('map-in').disabled = zoom >= MAX_ZOOM;
    $('map-out').disabled = zoom <= MIN_ZOOM;
  }
  function queueDraw() { if (!frameRequest) frameRequest = requestAnimationFrame(draw); }
  function pan(x, y) {
    const size = TILE * 2 ** zoom;
    focus.x = wrap(focus.x + x, size);
    focus.y = clamp(focus.y + y, 0, size);
    queueDraw();
  }
  function changeZoom(delta) {
    const next = clamp(zoom + delta, MIN_ZOOM, MAX_ZOOM);
    if (next === zoom) return;
    const scale = 2 ** (next - zoom);
    focus = { x: focus.x * scale, y: focus.y * scale };
    zoom = next;
    queueDraw();
  }
  function center(nextCity) {
    city = nextCity;
    zoom = START_ZOOM;
    focus = project(city.latitude, city.longitude, zoom);
    $('map-label').textContent = city.name;
    queueDraw();
  }
  $('map-in').onclick = () => changeZoom(1);
  $('map-out').onclick = () => changeZoom(-1);
  $('map-reset').onclick = () => center(city);
  map.addEventListener('keydown', (event) => {
    if (event.target !== map) return;
    const actions = { ArrowLeft: () => pan(-55, 0), ArrowRight: () => pan(55, 0), ArrowUp: () => pan(0, -55), ArrowDown: () => pan(0, 55), '+': () => changeZoom(1), '=': () => changeZoom(1), '-': () => changeZoom(-1) };
    if (Object.hasOwn(actions, event.key)) { event.preventDefault(); actions[event.key](); }
  });
  map.addEventListener('dblclick', (event) => { if (!event.target.closest('button,a')) changeZoom(1); });
  map.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button,a') || event.button !== 0 || !event.isPrimary) return;
    drag = { x: event.clientX, y: event.clientY, id: event.pointerId };
    map.setPointerCapture(event.pointerId);
  });
  map.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    pan(drag.x - event.clientX, drag.y - event.clientY);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    map.addEventListener(event, ({ pointerId }) => { if (drag?.id === pointerId) drag = null; });
  }
  new ResizeObserver(queueDraw).observe(map);

  function showFrame() {
    const frame = frames[index];
    if (!frame) return;
    radarTiles();
    const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(frame.time * 1000));
    $('radar-status').textContent = `${index === frames.length - 1 ? 'Latest · ' : ''}${time} UTC`;
  }
  function stop() {
    clearInterval(loop);
    loop = null;
    play.setAttribute('aria-pressed', 'false');
    play.setAttribute('aria-label', 'Play radar history');
    play.querySelector('use').setAttribute('href', '/assets/icons.svg#play');
    $('radar-status').setAttribute('aria-live', 'polite');
  }
  play.onclick = () => {
    if (loop) { stop(); return; }
    $('radar-status').setAttribute('aria-live', 'off');
    play.setAttribute('aria-pressed', 'true');
    play.setAttribute('aria-label', 'Pause radar history');
    play.querySelector('use').setAttribute('href', '/assets/icons.svg#pause');
    index = (index + 1) % frames.length;
    showFrame();
    loop = setInterval(() => { index = (index + 1) % frames.length; showFrame(); }, 1050);
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  async function loadRadar() {
    try {
      const response = await fetch('https://api.rainviewer.com/public/weather-maps.json', { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('Radar is unavailable');
      const data = await response.json();
      const next = (data.radar?.past || []).filter(({ path, time }) => /^\/v2\/radar\/[\w-]+$/.test(path) && Number.isFinite(time)).slice(-8);
      if (!next.length) throw new Error('No radar frames');
      if (!loop || !frames.length) index = next.length - 1;
      else index = Math.min(index, next.length - 1);
      frames = next;
      play.disabled = frames.length < 2;
      const badge = $('radar-badge');
      const fresh = Date.now() / 1000 - frames.at(-1).time < 1800;
      badge.dataset.state = fresh ? 'online' : 'offline';
      badge.lastElementChild.textContent = fresh ? 'LIVE' : 'ARCHIVE';
      showFrame();
    } catch {
      $('radar-badge').dataset.state = 'offline';
      $('radar-badge').lastElementChild.textContent = frames.length ? 'ARCHIVE' : 'BASE MAP';
      if (!frames.length) $('radar-status').textContent = 'Radar unavailable';
    }
  }
  center(initialCity);
  loadRadar();
  setInterval(() => { if (!document.hidden) loadRadar(); }, 600000);
  return { center };
}
