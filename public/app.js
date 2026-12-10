import { createRadar } from './radar.js';

const $ = (id) => document.getElementById(id);
const icon = (name) => `<svg aria-hidden="true"><use href="/assets/icons.svg#${name}"/></svg>`;
const defaultCity = { name: 'San Francisco', region: 'California', countryCode: 'US', latitude: 37.7749, longitude: -122.4194 };
const state = { city: defaultCity, weather: null, unit: 'C', chart: 'temperature' };
const conditions = {
  0: ['Clear sky', 'sun'], 1: ['Mostly clear', 'partly'], 2: ['Partly cloudy', 'partly'], 3: ['Overcast', 'cloud'],
  45: ['Fog', 'fog'], 48: ['Freezing fog', 'fog'], 51: ['Light drizzle', 'rain'], 53: ['Drizzle', 'rain'],
  55: ['Heavy drizzle', 'rain'], 56: ['Light freezing drizzle', 'rain'], 57: ['Freezing drizzle', 'rain'],
  61: ['Light rain', 'rain'], 63: ['Rain', 'rain'], 65: ['Heavy rain', 'rain'], 66: ['Light freezing rain', 'rain'],
  67: ['Freezing rain', 'rain'], 71: ['Light snow', 'snow'], 73: ['Snow', 'snow'], 75: ['Heavy snow', 'snow'],
  77: ['Snow grains', 'snow'], 80: ['Light showers', 'rain'], 81: ['Rain showers', 'rain'], 82: ['Heavy showers', 'rain'],
  85: ['Snow showers', 'snow'], 86: ['Heavy snow showers', 'snow'], 95: ['Thunderstorms', 'storm'],
  96: ['Thunderstorms with hail', 'storm'], 99: ['Heavy storms with hail', 'storm'],
};
const types = (code, day = true) => {
  const [label, glyph] = conditions[code] || ['Unknown conditions', 'cloud'];
  return [label, !day && (code === 0 || code === 1) ? 'moon' : glyph];
};
const cityTitle = (city) => [city.name, city.countryCode].filter(Boolean).join(', ');
const text = (id, value) => { $(id).textContent = value; };
const number = (value, precision = 0) => Number.isFinite(value) ? Number(value.toFixed(precision)).toLocaleString('en-US') : '—';
const tempValue = (value) => Number.isFinite(value) ? (state.unit === 'F' ? value * 1.8 + 32 : value) : null;
const degree = (value) => Number.isFinite(value) ? `${Number(value.toFixed(0))}°` : '—';
const temp = (value) => degree(tempValue(value));
const dates = (iso, opts) => new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' }).format(new Date(iso.slice(0, 10) + 'T12:00:00Z'));
const localHour = (iso) => {
  const hour = Number(iso.slice(11, 13));
  return `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`;
};
const directions = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

try {
  if (localStorage.getItem('aeris-unit') === 'F') state.unit = 'F';
  const saved = JSON.parse(localStorage.getItem('aeris-city'));
  if (typeof saved?.name === 'string' && Math.abs(saved.latitude) <= 90 && Math.abs(saved.longitude) <= 180 &&
      Number.isFinite(saved.latitude) && Number.isFinite(saved.longitude)) state.city = saved;
} catch { /* storage can be unavailable */ }
const save = (key, value) => { try { localStorage.setItem(key, value); } catch { /* storage is optional */ } };

async function request(path, signal) {
  const response = await fetch(path, { signal, headers: { Accept: 'application/json' } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not connect to the weather service.');
  return data;
}

let retry = null;
function notice(message, next = null) {
  text('notice-text', message || '');
  $('notice').hidden = !message;
  $('notice-retry').hidden = !next;
  retry = next;
}
$('notice-dismiss').onclick = () => notice();
$('notice-retry').onclick = () => retry?.();

function currentHour(data) {
  const now = data.current.time;
  return Math.max(0, data.hourly.time.findIndex((time) => time.slice(0, 13) === now.slice(0, 13)));
}

function renderWeather() {
  document.querySelectorAll('[data-unit]').forEach((button) => button.setAttribute('aria-pressed', button.dataset.unit === state.unit));
  text('current-degree', `°${state.unit}`);
  const data = state.weather;
  if (!data) return;
  const { current: now, daily, hourly } = data;
  const today = Math.max(0, daily.time.indexOf(now.time.slice(0, 10)));
  const [condition, glyph] = types(now.weather_code, now.is_day === 1);
  text('date-label', dates(now.time, { weekday: 'short', month: 'short', day: 'numeric' }));
  text('city-name', cityTitle(state.city));
  text('current-temp', number(tempValue(now.temperature_2m)));
  text('current-condition', condition);
  text('feels-like', temp(now.apparent_temperature));
  text('high-temp', temp(daily.temperature_2m_max[today]));
  text('low-temp', temp(daily.temperature_2m_min[today]));
  const { latitude: lat, longitude: lon } = state.city;
  text('coordinates', `${Math.abs(lat).toFixed(2)}° ${lat < 0 ? 'S' : 'N'}  ·  ${Math.abs(lon).toFixed(2)}° ${lon < 0 ? 'W' : 'E'}`);
  $('scene').dataset.scene = ['rain', 'storm'].includes(glyph) ? 'rain' : now.is_day === 0 ? 'night' : glyph === 'sun' ? 'clear' : 'cloud';
  const imperial = state.unit === 'F';
  text('wind', number(Number.isFinite(now.wind_speed_10m) ? now.wind_speed_10m * (imperial ? .621371 : 1) : null));
  text('wind-unit', imperial ? 'mph' : 'km/h');
  text('wind-description', Number.isFinite(now.wind_direction_10m) ? `From ${directions[Math.round(now.wind_direction_10m / 22.5) % 16]}` : 'Direction unavailable');
  text('humidity', number(now.relative_humidity_2m));
  text('humidity-description', !Number.isFinite(now.relative_humidity_2m) ? 'Unavailable' : now.relative_humidity_2m >= 70 ? 'High humidity' : now.relative_humidity_2m < 35 ? 'Dry air' : 'Moderate humidity');
  const visibility = now.visibility ?? hourly.visibility?.[currentHour(data)];
  text('visibility', number(Number.isFinite(visibility) ? visibility / (imperial ? 1609.344 : 1000) : null, 1));
  text('visibility-unit', imperial ? 'mi' : 'km');
  text('visibility-description', !Number.isFinite(visibility) ? 'Unavailable' : visibility >= 10000 ? 'Good visibility' : visibility < 4000 ? 'Reduced visibility' : 'Moderate visibility');
  text('pressure', number(now.surface_pressure));
  text('pressure-description', 'Surface pressure');
  text('source-label', `Weather data: ${data.source || 'Open-Meteo'}`);
  renderChart();
  renderWeek(daily, today);
}

function renderWeek(daily, start) {
  const list = $('weekly-list');
  list.replaceChildren();
  const days = daily.time.slice(start, start + 7);
  const format = (date) => dates(date, { month: 'short', day: 'numeric' });
  text('week-range', days.length ? `${format(days[0])} – ${format(days.at(-1))}` : '');
  days.forEach((date, offset) => {
    const index = start + offset;
    const [label, glyph] = types(daily.weather_code[index]);
    const card = document.createElement('article');
    card.className = `day${offset === 0 ? ' today' : ''}`;
    const chance = daily.precipitation_probability_max?.[index];
    card.innerHTML = `<h3>${offset === 0 ? 'Today' : dates(date, { weekday: 'short' })}</h3>
      <svg class="weather-icon ${glyph}" aria-hidden="true"><use href="/assets/icons.svg#${glyph}"/></svg>
      <p>${label}</p><div class="day-temp" aria-label="High ${temp(daily.temperature_2m_max[index])}, low ${temp(daily.temperature_2m_min[index])}">${temp(daily.temperature_2m_max[index])}<span>${temp(daily.temperature_2m_min[index])}</span></div>
      <div class="day-rain" aria-label="Precipitation chance: ${Number.isFinite(chance) ? `${chance}%` : 'unavailable'}">${icon('drop')}${Number.isFinite(chance) ? `${chance}%` : '—'}</div>`;
    list.append(card);
  });
}

const chartScroll = $('chart-scroll');
let spacing = 78;
function chartArrows() {
  const end = chartScroll.scrollWidth - chartScroll.clientWidth;
  $('hours-prev').disabled = chartScroll.scrollLeft <= 1;
  $('hours-next').disabled = chartScroll.scrollLeft >= end - 1;
}
function renderChart() {
  if (!state.weather) return;
  const scrollLeft = chartScroll.scrollLeft;
  const { hourly } = state.weather;
  const rain = state.chart === 'rain';
  const start = currentHour(state.weather);
  const times = hourly.time.slice(start, start + 24);
  spacing = Math.max(53, (chartScroll.clientWidth - 32) / (chartScroll.clientWidth > 520 ? 8 : 6));
  const width = 32 + times.length * spacing;
  const chart = $('chart');
  chart.style.width = `${width}px`;
  const samples = times.map((t, j) => {
    const index = start + j;
    const value = rain ? hourly.precipitation_probability?.[index] : tempValue(hourly.temperature_2m[index]);
    return { hour: j ? localHour(t) : 'Now', value, x: 16 + (j + .5) * spacing, glyph: types(hourly.weather_code[index], hourly.is_day?.[index] !== 0)[1] };
  });
  const actual = samples.map(({ value }) => value).filter(Number.isFinite);
  const min = rain ? 0 : actual.length ? Math.min(...actual) - 1 : 0;
  const max = rain ? 100 : actual.length ? Math.max(min + 5, Math.max(...actual) + 1) : 1;
  for (const point of samples) point.y = Number.isFinite(point.value) ? 129 - (point.value - min) / (max - min) * 71 : null;
  const plotted = samples.filter((point) => point.y !== null);
  const curve = plotted.map((point, i) => {
    if (i === 0) return `M${point.x},${point.y}`;
    const before = plotted[i - 1];
    const middle = (before.x + point.x) / 2;
    return `C${middle},${before.y} ${middle},${point.y} ${point.x},${point.y}`;
  }).join(' ');
  const label = rain ? 'Precipitation chance' : `Temperature (°${state.unit})`;
  text('chart-caption', label);
  chart.innerHTML = `<svg viewBox="0 0 ${width} 209" role="group" aria-label="Hourly ${label.toLowerCase()}">
    <defs><linearGradient id="temperature-fill" x1="0" x2="0" y1="0" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#82edab" stop-opacity=".28"/><stop offset="1" stop-color="#82edab" stop-opacity=".01"/></linearGradient></defs>
    ${[57, 91, 125, 159].map((y) => `<path class="grid-line" d="M0 ${y}H${width}"/>`).join('')}
    ${plotted.length ? `<path d="${curve} L${plotted.at(-1).x},159 L${plotted[0].x},159 Z" fill="url(#temperature-fill)"/><path d="${curve}" class="chart-stroke"/>` : ''}
    ${samples.map(({ hour, value, x, y, glyph }, index) => {
      const display = rain ? (Number.isFinite(value) ? `${Math.round(value)}%` : '—') : degree(value);
      return `<g><text class="axis-label ${index === 0 ? 'chart-now' : ''}" x="${x}" y="19" text-anchor="middle">${hour}</text>
      <use class="weather-icon ${glyph}" href="/assets/icons.svg#${glyph}" x="${x - 10}" y="170" width="20" height="20"/>
      ${y !== null ? `<circle class="plot-dot ${index === 0 ? 'now' : ''}" cx="${x}" cy="${y}" r="${index === 0 ? 4.5 : 3.6}"/>` : ''}
      <text class="chart-value" x="${x}" y="${(y ?? 122) - 11}" text-anchor="middle">${display}</text>
      <rect tabindex="0" aria-label="${hour}: ${display}, ${glyph === 'partly' ? 'partly cloudy' : glyph}" class="data-box" fill="transparent" x="${x - spacing / 2 + 2}" y="2" width="${spacing - 4}" height="199" rx="6"><title>${hour}: ${display}</title></rect></g>`;
    }).join('')}
  </svg>`;
  chartScroll.scrollLeft = scrollLeft;
  chartArrows();
}
chartScroll.addEventListener('scroll', chartArrows, { passive: true });
$('hours-prev').onclick = () => chartScroll.scrollBy({ left: -spacing * 4 });
$('hours-next').onclick = () => chartScroll.scrollBy({ left: spacing * 4 });
document.querySelectorAll('[data-chart]').forEach((button) => button.onclick = () => {
  state.chart = button.dataset.chart;
  document.querySelectorAll('[data-chart]').forEach((item) => item.setAttribute('aria-pressed', item === button));
  renderChart();
});
let measuredChart = 0;
new ResizeObserver(() => {
  if (chartScroll.clientWidth !== measuredChart) {
    measuredChart = chartScroll.clientWidth;
    renderChart();
  }
}).observe(chartScroll);
document.querySelectorAll('[data-unit]').forEach((button) => button.onclick = () => {
  state.unit = button.dataset.unit;
  save('aeris-unit', state.unit);
  renderWeather();
});

const radar = createRadar(state.city);
let weatherRequest;
async function loadWeather(city, { quiet = false } = {}) {
  weatherRequest?.abort();
  const controller = new AbortController();
  weatherRequest = controller;
  if (!quiet) notice();
  const current = $('current');
  current.setAttribute('aria-busy', 'true');
  $('refresh-weather').disabled = true;
  if (!state.weather) {
    text('city-name', cityTitle(city));
    text('current-condition', 'Getting current conditions…');
  }
  try {
    const data = await request(`/api/weather?${new URLSearchParams({ lat: city.latitude, lon: city.longitude })}`, controller.signal);
    if (controller.signal.aborted) return;
    const moved = state.city.latitude !== city.latitude || state.city.longitude !== city.longitude;
    state.city = city;
    state.weather = data;
    save('aeris-city', JSON.stringify(city));
    if (moved) {
      chartScroll.scrollLeft = 0;
      radar.center(city);
    }
    renderWeather();
    if (data.warning) notice(data.warning);
  } catch (error) {
    if (controller.signal.aborted) return;
    if (!state.weather) text('current-condition', 'Current weather unavailable');
    if (!quiet || !state.weather) notice(`${error.message}${state.weather ? ' The last forecast is still displayed.' : ''}`, () => loadWeather(city));
  } finally {
    if (!controller.signal.aborted) {
      current.setAttribute('aria-busy', 'false');
      $('refresh-weather').disabled = false;
    }
  }
}
$('refresh-weather').onclick = () => loadWeather(state.city);
$('locate').onclick = () => {
  if (!navigator.geolocation) { notice('Location is unavailable here. Try searching for a city.'); return; }
  const button = $('locate');
  button.disabled = true;
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    button.disabled = false;
    loadWeather({ name: 'My location', latitude: coords.latitude, longitude: coords.longitude });
  }, (error) => {
    button.disabled = false;
    notice(error.code === 1 ? 'Location access was denied. You can search for a city instead.' : 'Could not find your location. Try searching for a city.');
  }, { timeout: 9000, maximumAge: 300000 });
};

const input = $('city-search');
const searchPanel = $('search-panel');
const searchResults = $('search-results');
let searchRequest, timer, selected = -1, cities = [], matches = '';
function closeSearch() {
  clearTimeout(timer);
  searchRequest?.abort();
  searchPanel.hidden = true;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
  selected = -1;
}
function pick(city) {
  closeSearch();
  input.value = '';
  loadWeather(city);
}
function highlight(index) {
  selected = (index + cities.length) % cities.length;
  Array.from(searchResults.children).forEach((row, i) => row.setAttribute('aria-selected', i === selected));
  const row = searchResults.children[selected];
  input.setAttribute('aria-activedescendant', row.id);
  row.scrollIntoView({ block: 'nearest' });
}
async function search(query, chooseFirst = false) {
  searchRequest?.abort();
  const controller = new AbortController();
  searchRequest = controller;
  searchPanel.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  input.removeAttribute('aria-activedescendant');
  searchResults.replaceChildren();
  cities = [];
  selected = -1;
  text('search-status', 'Searching for cities…');
  try {
    const data = await request(`/api/search?${new URLSearchParams({ q: query })}`, controller.signal);
    if (controller.signal.aborted) return;
    cities = data.results;
    matches = query;
    if (chooseFirst && cities.length) { pick(cities[0]); return; }
    text('search-status', cities.length ? '' : 'No matching cities found.');
    cities.forEach((city, index) => {
      const row = document.createElement('div');
      row.className = 'search-result';
      row.id = `city-choice-${index}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');
      const name = document.createElement('strong');
      name.textContent = city.name;
      const region = document.createElement('span');
      region.textContent = [city.region, city.country || city.countryCode].filter(Boolean).join(', ');
      row.append(name, region);
      row.onclick = () => pick(city);
      searchResults.append(row);
    });
  } catch (error) {
    if (!controller.signal.aborted) text('search-status', error.message);
  }
}
input.addEventListener('input', () => {
  closeSearch();
  const query = input.value.trim();
  if (query.length >= 2) timer = setTimeout(() => search(query), 220);
});
input.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeSearch();
  if (event.key === 'Tab') closeSearch();
  if (cities.length && !searchPanel.hidden && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault();
    highlight(selected < 0 && event.key === 'ArrowUp' ? cities.length - 1 : selected + (event.key === 'ArrowDown' ? 1 : -1));
  }
});
$('search-form').onsubmit = (event) => {
  event.preventDefault();
  clearTimeout(timer);
  const query = input.value.trim();
  if (query.length < 2) return;
  if (!searchPanel.hidden && cities.length && query === matches) pick(cities[Math.max(0, selected)]);
  else search(query, true);
};
document.addEventListener('pointerdown', (event) => {
  if (!$('search-form').contains(event.target)) closeSearch();
});
document.addEventListener('keydown', (event) => {
  if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.target.closest('input,textarea,[contenteditable]')) {
    event.preventDefault();
    input.focus();
  }
});

const navLinks = [...document.querySelectorAll('.nav a')];
function activeNav() {
  const hash = location.hash || '#overview';
  navLinks.forEach((link) => {
    const selected = link.getAttribute('href') === hash;
    link.classList.toggle('active', selected);
    if (selected) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
}
window.addEventListener('hashchange', activeNav);
activeNav();

if (matchMedia('(pointer: fine) and (prefers-reduced-motion: no-preference)').matches) {
  const scene = $('scene');
  $('current').addEventListener('pointermove', (event) => {
    const bounds = $('current').getBoundingClientRect();
    scene.style.setProperty('--x', `${(event.clientX - bounds.left - bounds.width / 2) / bounds.width * 19}px`);
    scene.style.setProperty('--y', `${(event.clientY - bounds.top - bounds.height / 2) / bounds.height * 14}px`);
  });
  $('current').addEventListener('pointerleave', () => {
    scene.style.removeProperty('--x');
    scene.style.removeProperty('--y');
  });
}

renderWeather();
loadWeather(state.city);
setInterval(() => { if (!document.hidden && state.weather) loadWeather(state.city, { quiet: true }); }, 300000);
