#!/usr/bin/env python3
"""Local server for the Voi fleet map.

Serves the page and a tiny pass-through proxy for the two read-only Voi API
calls the live mode needs. The session token is never stored here: the browser
sends it per request in the X-Session-Token header and this script forwards it
to api.voiapp.io as X-Access-Token.

    python3 fleet_map.py
    -> http://127.0.0.1:8799
"""
import json
import os
import re
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8799"))
API = "https://api.voiapp.io"
ALLOWED = re.compile(r"^/api/(v2/rides/vehicles|v1/rides/zones/[0-9]+/areas)(\?.*)?$")
STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "application/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/fleet.json": ("fleet.json", "application/json"),
    "/zones.json": ("zones.json", "application/json"),
    "/fleet_map.py": ("fleet_map.py", "text/plain; charset=utf-8"),
    "/README.md": ("README.md", "text/plain; charset=utf-8"),
    "/vendor/leaflet.js": ("vendor/leaflet.js", "application/javascript; charset=utf-8"),
    "/vendor/leaflet.css": ("vendor/leaflet.css", "text/css; charset=utf-8"),
    "/vendor/images/layers.png": ("vendor/images/layers.png", "image/png"),
    "/vendor/images/layers-2x.png": ("vendor/images/layers-2x.png", "image/png"),
    "/vendor/images/marker-icon.png": ("vendor/images/marker-icon.png", "image/png"),
    "/vendor/images/marker-icon-2x.png": ("vendor/images/marker-icon-2x.png", "image/png"),
    "/vendor/images/marker-shadow.png": ("vendor/images/marker-shadow.png", "image/png"),
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "X-Session-Token, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Max-Age", "600")

    def reply(self, status, body=b"", kind="text/plain; charset=utf-8", cors=False):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if cors:
            self.cors()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_OPTIONS(self):
        self.reply(204, cors=True)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = self.path
        if ALLOWED.match(path):
            return self.proxy(path)
        file = STATIC.get(path.split("?")[0])
        if not file:
            return self.reply(404)
        name, kind = file
        try:
            body = (ROOT / name).read_bytes()
        except OSError:
            return self.reply(404)
        self.reply(200, body, kind)

    def proxy(self, path):
        token = self.headers.get("X-Session-Token", "").strip()
        if not token:
            return self.reply(401, b'{"error":"missing X-Session-Token"}', "application/json", cors=True)
        url = API + path[4:]  # strip the /api prefix
        headers = {
            "X-Access-Token": token,
            "Accept": "application/json",
            "User-Agent": "okhttp/5.1.0",
            "X-App-Version": "3.369.0",
            "X-Os": "Android",
            "X-Os-Version": "36",
            "Model": "SM-S931B",
            "Brand": "samsung",
            "Manufacturer": "samsung",
            "X-App-Name": "Rider",
            "X-Locale": "it",
            "X-Locale-Country": "IT",
            "X-Timezone": "Europe/Rome",
        }
        if os.environ.get("VOI_INTIGRITI") == "1":
            headers["X-Intigriti"] = "sonicboom"
        request = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                body = response.read()
                status = response.status
        except urllib.error.HTTPError as error:
            body = error.read()
            status = error.code
        except OSError:
            return self.reply(502, b'{"error":"upstream unreachable"}', "application/json", cors=True)
        self.reply(status, body, "application/json", cors=True)


if __name__ == "__main__":
    print(f"http://{HOST}:{PORT}", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
