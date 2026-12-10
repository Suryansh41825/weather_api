import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from http import HTTPStatus
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import urlopen

try:
    from weather_api import server
except ModuleNotFoundError:
    import server


def forecast():
    return {
        "timezone": "Europe/London",
        "current": {
            "time": "2026-12-10T12:00",
            "temperature_2m": 9.3,
            "weather_code": 2,
            "precipitation": 0,
            "surface_pressure": 1010,
        },
        "current_units": {"temperature_2m": "°C", "wind_speed_10m": "km/h"},
        "hourly": {"visibility": [15000]},
        "daily": {"time": ["2026-12-10"]},
    }


class WeatherServiceTests(unittest.TestCase):
    @patch.object(server, "request_json")
    def test_search_maps_places_and_caches_queries(self, request_json):
        request_json.return_value = {"results": [{
            "id": 2643743, "name": "London", "admin1": "England", "country": "United Kingdom",
            "country_code": "GB", "latitude": 51.50853, "longitude": -0.12574,
        }]}
        service = server.WeatherService()
        self.assertEqual(service.search("London"), {"results": [{
            "id": 2643743, "name": "London", "region": "England", "country": "United Kingdom",
            "countryCode": "GB", "latitude": 51.50853, "longitude": -0.12574,
        }]})
        service.search("london")
        request_json.assert_called_once()

    @patch.object(server, "request_json")
    def test_current_visibility_retry_keeps_hourly_visibility(self, request_json):
        request_json.side_effect = [server.UpstreamError(HTTPStatus.BAD_REQUEST), forecast()]
        result = server.WeatherService().weather(51.5, -0.12)
        self.assertEqual(result, {**forecast(), "source": "Open-Meteo"})
        first, retry = (call.args[1] for call in request_json.call_args_list)
        self.assertIn("visibility", first["current"].split(","))
        self.assertNotIn("visibility", retry["current"].split(","))
        self.assertIn("visibility", retry["hourly"].split(","))
        self.assertEqual(retry["timezone"], "auto")
        self.assertEqual(retry["forecast_days"], 7)

    @patch.object(server, "request_json")
    def test_optional_current_observation_leaves_forecast_in_its_original_units(self, request_json):
        request_json.side_effect = [forecast(), {
            "main": {"temp": 8, "feels_like": 6, "humidity": 87, "pressure": 1020},
            "clouds": {"all": 70}, "wind": {"speed": 5, "deg": 270},
            "visibility": 10000, "dt": 0,
        }]
        service = server.WeatherService("example-key")
        result = service.weather(51.5, -0.12)
        self.assertEqual(result["source"], "OpenWeather + Open-Meteo")
        self.assertEqual(result["timezone"], "Europe/London")
        self.assertEqual(result["daily"], forecast()["daily"])
        self.assertEqual(result["hourly"], forecast()["hourly"])
        self.assertEqual(result["current"], {
            **forecast()["current"], "temperature_2m": 8, "apparent_temperature": 6,
            "relative_humidity_2m": 87, "cloud_cover": 70, "wind_speed_10m": 18.0,
            "wind_direction_10m": 270, "visibility": 10000,
        })
        self.assertEqual(result["current_units"]["visibility"], "m")
        called_url, params = request_json.call_args.args
        self.assertEqual(called_url, server.OPENWEATHER_URL)
        self.assertEqual(params["units"], "metric")
        self.assertEqual(params["appid"], "example-key")
        self.assertNotIn("example-key", json.dumps(result))
        self.assertEqual(service.weather(51.5, -0.12), result)
        self.assertEqual(request_json.call_count, 2)

    @patch.object(server, "request_json")
    def test_openweather_failure_returns_meteo_with_warning(self, request_json):
        data = forecast()
        request_json.side_effect = [data, server.UpstreamError(HTTPStatus.UNAUTHORIZED)]
        result = server.WeatherService("example-key").weather(0, 0)
        self.assertEqual(result["source"], "Open-Meteo")
        self.assertEqual(result["current"], forecast()["current"])
        self.assertIn("OpenWeather", result["warning"])
        self.assertNotIn("example-key", json.dumps(result))

    @patch.object(server, "urlopen")
    def test_upstream_exception_does_not_expose_request_url(self, urlopen_mock):
        urlopen_mock.side_effect = HTTPError("https://example.com?appid=secret", 401, "secret", {}, None)
        with self.assertRaises(server.UpstreamError) as raised:
            server.request_json(server.OPENWEATHER_URL, {"appid": "secret"})
        self.assertEqual(raised.exception.status, 401)
        self.assertNotIn("secret", str(raised.exception))


class WeatherHTTPTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp_dir = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp_dir.cleanup)
        project = Path(temp_dir.name)
        public = project / "public"
        public.mkdir()
        (public / "index.html").write_text("Dashboard", encoding="utf-8")
        (public / "assets").mkdir()
        (project / ".env").write_text("OPENWEATHER_API_KEY=not-public", encoding="utf-8")
        for mock in (patch.object(server, "PUBLIC_DIR", public), patch.object(server.WeatherHandler, "log_message")):
            mock.start()
            cls.addClassCleanup(mock.stop)
        cls.httpd = server.WeatherServer(("127.0.0.1", 0))
        cls.addClassCleanup(cls.httpd.server_close)
        executor = ThreadPoolExecutor(max_workers=1)
        cls.addClassCleanup(executor.shutdown)
        executor.submit(cls.httpd.serve_forever)
        cls.addClassCleanup(cls.httpd.shutdown)
        cls.base_url = f"http://127.0.0.1:{cls.httpd.server_port}"

    def fetch(self, path):
        try:
            response = urlopen(self.base_url + path, timeout=3)
        except HTTPError as error:
            response = error
        with response:
            return response.code, response.headers.get_content_type(), response.read()

    def test_static_files_stay_under_public_without_directory_listings(self):
        self.assertEqual(self.fetch("/"), (200, "text/html", b"Dashboard"))
        for path in ("/.env", "/%2e%2e/.env", "/assets/"):
            with self.subTest(path=path):
                self.assertEqual(self.fetch(path)[0], 404)

    def test_bad_queries_return_json_errors_without_calling_providers(self):
        with patch.object(server, "request_json") as request_json:
            for path in (
                "/api/search", "/api/search?q=%20", "/api/search?q=Paris&q=London",
                "/api/weather?lat=0", "/api/weather?lat=91&lon=0",
                "/api/weather?lat=0&lon=NaN", "/api/weather?lat=0&lon=181",
            ):
                with self.subTest(path=path):
                    code, content_type, body = self.fetch(path)
                    self.assertEqual((code, content_type), (400, "application/json"))
                    self.assertIn("error", json.loads(body))
            request_json.assert_not_called()

    @patch.object(server, "request_json", side_effect=server.UpstreamError())
    def test_forecast_failure_returns_json_502(self, request_json):
        code, content_type, body = self.fetch("/api/weather?lat=0&lon=0")
        self.assertEqual((code, content_type), (502, "application/json"))
        self.assertIn("error", json.loads(body))
        request_json.assert_called_once()


if __name__ == "__main__":
    unittest.main()
