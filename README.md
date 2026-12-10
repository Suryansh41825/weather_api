# Aeris — Live Weather Dashboard

Aeris turns live weather into a 3D scene with a responsive dashboard for current conditions, a scrollable 24-hour forecast, a seven-day outlook, and an interactive precipitation map. Search for a city, use your current location, or switch between °C and °F. The last selected city and units are stored locally in your browser.

## Run locally

Requires Python 3.10 or later and internet access. There are no runtime packages or frontend build steps.

```sh
python server.py
```

Open <http://127.0.0.1:8000>. The optional `HOST` and `PORT` environment variables override the address. Geolocation requires browser permission and a secure context (HTTPS or localhost).

### Enable your OpenWeather API key

Without a key, the app still retrieves live conditions and forecasts from Open-Meteo. To use the OpenWeather Current Weather API for temperature, feels-like, wind, humidity, and other available current measurements:

1. Create an API key at [OpenWeather](https://home.openweathermap.org/api_keys).
2. Copy `.env.example` to `.env` beside `server.py`.
3. Set `OPENWEATHER_API_KEY` in `.env` and restart the server. A process environment variable of the same name also works.

The key is used only by the server. `.env` is ignored by Git and isn't served to browsers. Hourly and daily forecasts, city search, and WMO condition codes still come from Open-Meteo; if OpenWeather is temporarily unavailable, current conditions fall back to Open-Meteo.

## API

| Endpoint | Response |
| --- | --- |
| `GET /api/search?q=London` | Matching cities with country, region, and coordinates |
| `GET /api/weather?lat=51.5074&lon=-0.1278` | Current conditions and hourly/daily forecasts in the location's timezone |
| `GET /api/health` | Server health |

Run the backend tests with `python -m unittest discover -s tests -v`.

## Artwork and data

The condition-based WebP backgrounds were rendered from a procedural 3D distance-field scene and use pointer-driven parallax. The renderer is optional; regenerate the artwork with `python tools/render_scene.py public/assets` after installing Pillow and NumPy.

- Weather and city search: [Open-Meteo](https://open-meteo.com/) and optional [OpenWeather](https://openweathermap.org/).
- Observed precipitation: [RainViewer](https://www.rainviewer.com/). The map shows the latest available frame, not a future forecast; coverage depends on local radar stations.
- Basemap: [Esri](https://www.esri.com/en-us/legal/terms/data-attributions), HERE, Garmin, [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), and the GIS user community.
- DM Sans and Space Grotesk are bundled under their respective SIL Open Font Licenses in `public/assets/`.
