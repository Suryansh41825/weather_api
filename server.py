"""Serve the weather dashboard and its same-origin API using only the stdlib."""

import json
import math
import os
import sys
import time
from collections import OrderedDict
from http import HTTPStatus
from http.client import HTTPException
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode
from urllib.request import Request, urlopen


PROJECT_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = PROJECT_DIR / "public"
GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
OPENWEATHER_URL = "https://api.openweathermap.org/data/2.5/weather"
CURRENT_FIELDS = (
    "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,"
    "precipitation,weather_code,cloud_cover,surface_pressure,wind_speed_10m,"
    "wind_direction_10m"
)
HOURLY_FIELDS = (
    "temperature_2m,weather_code,precipitation_probability,visibility,uv_index,is_day"
)
DAILY_FIELDS = (
    "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,"
    "uv_index_max,precipitation_probability_max,wind_speed_10m_max"
)
MAX_UPSTREAM_BYTES = 1024 * 1024


class UpstreamError(Exception):
    """An upstream failure without URL, credentials, or response body."""

    def __init__(self, status=None):
        super().__init__("Weather provider request failed")
        self.status = status


class APIError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def request_json(url, params):
    request = Request(
        f"{url}?{urlencode(params)}",
        headers={"Accept": "application/json", "User-Agent": "WeatherDashboard/1.0"},
    )
    try:
        with urlopen(request, timeout=8) as response:
            body = response.read(MAX_UPSTREAM_BYTES + 1)
        if len(body) > MAX_UPSTREAM_BYTES:
            raise UpstreamError()
        data = json.loads(body)
    except HTTPError as error:
        error.close()
        raise UpstreamError(error.code) from None
    except (URLError, OSError, HTTPException, ValueError, RecursionError):
        raise UpstreamError() from None
    if not isinstance(data, dict) or data.get("error"):
        raise UpstreamError()
    return data


class TTLCache:
    def __init__(self, max_entries=128):
        self.max_entries = max_entries
        self.entries = OrderedDict()
        self.lock = Lock()

    def get(self, key):
        with self.lock:
            if key not in self.entries:
                return None
            expiry, value = self.entries[key]
            if expiry <= time.monotonic():
                del self.entries[key]
                return None
            self.entries.move_to_end(key)
            return value

    def put(self, key, value, ttl):
        with self.lock:
            self.entries[key] = (time.monotonic() + ttl, value)
            self.entries.move_to_end(key)
            if len(self.entries) > self.max_entries:
                self.entries.popitem(last=False)


def is_number(value):
    return type(value) is int or (type(value) is float and math.isfinite(value))


def overlay_current(forecast, observation):
    """Blend comparable measurements without changing forecast times or WMO codes."""
    main = observation.get("main")
    if not isinstance(main, dict) or not is_number(main.get("temp")):
        raise UpstreamError()
    wind = observation.get("wind")
    if not isinstance(wind, dict):
        wind = {}
    clouds = observation.get("clouds")
    if not isinstance(clouds, dict):
        clouds = {}

    current = forecast["current"]
    wind_speed = wind.get("speed")
    updates = {
        "temperature_2m": main["temp"],
        "relative_humidity_2m": main.get("humidity"),
        "apparent_temperature": main.get("feels_like"),
        "cloud_cover": clouds.get("all"),
        # OpenWeather's main.pressure is sea-level pressure, not surface pressure.
        "surface_pressure": main.get("grnd_level"),
        "wind_speed_10m": round(wind_speed * 3.6, 2) if is_number(wind_speed) else None,
        "wind_direction_10m": wind.get("deg"),
        "visibility": observation.get("visibility"),
    }
    current.update({field: value for field, value in updates.items() if is_number(value)})
    if is_number(updates["visibility"]):
        forecast.setdefault("current_units", {})["visibility"] = "m"
    # Keep Open-Meteo's is_day, precipitation interval, WMO code and local time.


class WeatherService:
    def __init__(self, openweather_key=""):
        self.openweather_key = openweather_key
        self.cache = TTLCache()

    def search(self, query):
        key = ("search", query.casefold())
        cached = self.cache.get(key)
        if cached is not None:
            return cached
        try:
            data = request_json(GEOCODING_URL, {
                "name": query, "count": 10, "language": "en", "format": "json",
            })
            places = data.get("results", [])
            if not isinstance(places, list):
                raise UpstreamError()
        except UpstreamError:
            raise APIError(HTTPStatus.BAD_GATEWAY, "Location search is temporarily unavailable.") from None

        results = []
        for place in places:
            if not isinstance(place, dict) or not place.get("name"):
                continue
            lat, lon = place.get("latitude"), place.get("longitude")
            if not (is_number(lat) and -90 <= lat <= 90 and is_number(lon) and -180 <= lon <= 180):
                continue
            results.append({
                "id": place.get("id"),
                "name": place["name"],
                "region": place.get("admin1") or "",
                "country": place.get("country") or "",
                "countryCode": place.get("country_code") or "",
                "latitude": lat,
                "longitude": lon,
            })
        payload = {"results": results}
        self.cache.put(key, payload, ttl=300)
        return payload

    def weather(self, lat, lon):
        key = ("weather", lat, lon)
        cached = self.cache.get(key)
        if cached is not None:
            return cached
        params = {
            "latitude": lat,
            "longitude": lon,
            "current": CURRENT_FIELDS + ",visibility",
            "hourly": HOURLY_FIELDS,
            "daily": DAILY_FIELDS,
            "timezone": "auto",
            "forecast_days": 7,
            "temperature_unit": "celsius",
            "wind_speed_unit": "kmh",
            "precipitation_unit": "mm",
        }
        try:
            try:
                data = request_json(FORECAST_URL, params)
            except UpstreamError as error:
                if error.status != HTTPStatus.BAD_REQUEST:
                    raise
                # Some Open-Meteo deployments accept visibility only in hourly.
                data = request_json(FORECAST_URL, {**params, "current": CURRENT_FIELDS})
            if not all(isinstance(data.get(field), dict) for field in ("current", "hourly", "daily")):
                raise UpstreamError()
        except UpstreamError:
            raise APIError(HTTPStatus.BAD_GATEWAY, "Weather forecast is temporarily unavailable.") from None

        data["source"] = "Open-Meteo"
        ttl = 120
        if self.openweather_key:
            try:
                observation = request_json(OPENWEATHER_URL, {
                    "lat": lat, "lon": lon, "units": "metric", "appid": self.openweather_key,
                })
                overlay_current(data, observation)
            except UpstreamError:
                data["warning"] = "OpenWeather current conditions are unavailable; showing Open-Meteo data."
                ttl = 30
            else:
                data["source"] = "OpenWeather + Open-Meteo"
        self.cache.put(key, data, ttl)
        return data


def read_query_value(params, name):
    values = params.get(name, [])
    if len(values) != 1 or not values[0].strip():
        raise APIError(HTTPStatus.BAD_REQUEST, f"Provide exactly one non-empty '{name}' parameter.")
    return values[0].strip()


def read_coordinate(params, name, limit):
    value = read_query_value(params, name)
    try:
        coordinate = float(value)
    except ValueError:
        coordinate = math.nan
    if not -limit <= coordinate <= limit:
        raise APIError(HTTPStatus.BAD_REQUEST, f"'{name}' must be a number between {-limit} and {limit}.")
    return coordinate


class WeatherHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC_DIR), **kwargs)

    def send_head(self):
        # SimpleHTTPRequestHandler calls this for both GET and HEAD.
        route, _, query = self.path.partition("?")
        if route == "/api" or route.startswith("/api/"):
            self.serve_api(route, query)
            return None

        # Do not list directories or serve symlinks that leave the public tree.
        try:
            target = Path(self.translate_path(self.path)).resolve()
            if target.is_relative_to(PUBLIC_DIR) and target.is_dir():
                for name in ("index.html", "index.htm"):
                    index = target / name
                    if index.is_file():
                        target = index.resolve()
                        break
            allowed = target.is_relative_to(PUBLIC_DIR) and target.is_file()
        except (OSError, RuntimeError, ValueError):
            allowed = False
        if not allowed:
            self.send_error(HTTPStatus.NOT_FOUND)
            return None
        return super().send_head()

    def serve_api(self, route, query):
        status = HTTPStatus.OK
        try:
            if route == "/api/health":
                payload = {"status": "ok"}
            elif route in ("/api/search", "/api/weather"):
                try:
                    params = parse_qs(query, keep_blank_values=True, errors="strict", max_num_fields=32)
                except ValueError:
                    raise APIError(HTTPStatus.BAD_REQUEST, "Invalid query string.") from None
                if route == "/api/search":
                    term = read_query_value(params, "q")
                    if not 2 <= len(term) <= 100 or not term.isprintable():
                        raise APIError(HTTPStatus.BAD_REQUEST, "'q' must contain 2–100 printable characters.")
                    payload = self.server.service.search(term)
                else:
                    lat = read_coordinate(params, "lat", 90)
                    lon = read_coordinate(params, "lon", 180)
                    payload = self.server.service.weather(lat, lon)
            else:
                raise APIError(HTTPStatus.NOT_FOUND, "Unknown API endpoint.")
        except APIError as error:
            status, payload = error.status, {"error": str(error)}

        try:
            body = json.dumps(payload, ensure_ascii=True, allow_nan=False).encode("utf-8")
        except (ValueError, RecursionError):
            status = HTTPStatus.BAD_GATEWAY
            body = b'{"error":"Invalid response from weather provider."}'
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)


class WeatherServer(ThreadingHTTPServer):
    def __init__(self, address, openweather_key=""):
        self.service = WeatherService(openweather_key)
        super().__init__(address, WeatherHandler)


def read_dotenv(path):
    """Read simple KEY=value settings without importing or expanding shell code."""
    settings = {}
    try:
        lines = path.read_text(encoding="utf-8-sig").splitlines()
    except FileNotFoundError:
        return settings
    for line in lines:
        line = line.strip().removeprefix("export ")
        name, separator, value = line.partition("=")
        name = name.strip()
        if not separator or name not in {"HOST", "PORT", "PASEO_PORT", "OPENWEATHER_API_KEY"}:
            continue
        value = value.strip()
        if value[:1] in ("'", '"'):
            value, _, _ = value[1:].partition(value[0])
        elif value.startswith("#"):
            value = ""
        else:
            value = value.split(" #", 1)[0].strip()
        settings[name] = value
    return settings


def main():
    try:
        local = read_dotenv(PROJECT_DIR / ".env")
    except (OSError, UnicodeError):
        print("Could not read weather_api/.env as UTF-8.", file=sys.stderr)
        return 1

    host = os.environ.get("HOST") or local.get("HOST") or "127.0.0.1"
    raw_port = (
        os.environ.get("PORT") or os.environ.get("PASEO_PORT")
        or local.get("PORT") or local.get("PASEO_PORT") or "8000"
    )
    openweather_key = os.environ.get("OPENWEATHER_API_KEY", local.get("OPENWEATHER_API_KEY", "")).strip()
    try:
        port = int(raw_port)
        if not 0 <= port <= 65535:
            raise ValueError
    except ValueError:
        print("PORT/PASEO_PORT must be an integer between 0 and 65535.", file=sys.stderr)
        return 1

    try:
        with WeatherServer((host, port), openweather_key) as server:
            print(f"Weather dashboard: http://{host}:{server.server_port}/", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    except OSError as error:
        print(f"Could not run the weather server: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
