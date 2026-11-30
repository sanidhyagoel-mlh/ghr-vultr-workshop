"""Aqueduct: the workshop site and its admin dashboard.

The app exposes exactly two API routes:
  /api/login   POST checks the admin password and sets a session cookie
               (DELETE on the same route logs out)
  /api/stats   GET live numbers for the dashboard (needs that cookie)

Everything else is pages. Request flooding is stopped earlier, in nginx (see
nginx/nginx.conf); this file adds the 5-wrong-passwords lockout on top.

Run with ONE gunicorn worker (many threads): the lockout counters and the
stats cache live in this process's memory, and a second worker would keep its
own separate counters.
"""

import hmac
import logging
import os
import threading
import time
from datetime import timedelta

from flask import Flask, jsonify, render_template, request, session
from werkzeug.middleware.proxy_fix import ProxyFix

from umami_client import UmamiClient

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
log = logging.getLogger("aqueduct")


def env(name, default=None, required=False):
    value = os.environ.get(name, default)
    if required and not value:
        raise SystemExit(f"Missing required environment variable {name} (see .env.example)")
    return value


ADMIN_PASSWORD = env("ADMIN_PASSWORD", required=True)
MAX_ATTEMPTS = 5
LOCKOUT_SECONDS = 15 * 60
STATS_CACHE_SECONDS = 3
STATS_WINDOW_HOURS = int(env("STATS_WINDOW_HOURS", "12"))

app = Flask(__name__)
app.config.update(
    SECRET_KEY=env("SECRET_KEY", required=True),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Strict",
    SESSION_COOKIE_SECURE=env("COOKIE_SECURE", "false").lower() == "true",
    PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
    MAX_CONTENT_LENGTH=4 * 1024,
)
# nginx sits in front and sets X-Forwarded-For to the real client address.
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

umami = UmamiClient(
    base_url=env("UMAMI_URL", "http://umami:3000"),
    username=env("UMAMI_ADMIN_USER", "admin"),
    password=env("UMAMI_ADMIN_PASSWORD", required=True),
    site_name=env("SITE_NAME", "Aqueduct"),
    site_domain=env("SITE_DOMAIN", "localhost"),
)
threading.Thread(target=umami.bootstrap_forever, daemon=True).start()


# ---------------------------------------------------------------------------
# Pages
# ---------------------------------------------------------------------------

# Appended to css/js URLs so a redeploy is never hidden by browser caches.
ASSET_VERSION = str(int(time.time()))


@app.context_processor
def asset_version():
    return {"v": ASSET_VERSION}


@app.get("/")
def index():
    return render_template(
        "index.html",
        website_id=umami.website_id,
        repo_url=env("GITHUB_REPO_URL", ""),
    )


@app.get("/admin")
def admin():
    return render_template("admin.html")


@app.get("/healthz")
def healthz():
    return {"ok": True, "umami": bool(umami.website_id)}


# ---------------------------------------------------------------------------
# API 1: login, with a per-IP lockout after 5 wrong passwords
# ---------------------------------------------------------------------------

_failures = {}  # ip -> {"count": int, "locked_until": float, "last": float}
_failures_lock = threading.Lock()


def _lock_state(ip, now):
    entry = _failures.get(ip)
    if entry and entry["locked_until"] <= now and entry["count"] >= MAX_ATTEMPTS:
        _failures.pop(ip, None)  # lockout served: start fresh
        return None
    return entry


def _prune(now):
    if len(_failures) < 10_000:
        return
    for ip in [ip for ip, e in _failures.items() if now - e["last"] > LOCKOUT_SECONDS]:
        _failures.pop(ip, None)


@app.post("/api/login")
def login():
    ip = request.remote_addr or "unknown"
    now = time.time()

    with _failures_lock:
        entry = _lock_state(ip, now)
        if entry and entry["locked_until"] > now:
            retry = int(entry["locked_until"] - now) + 1
            resp = jsonify(error="locked", retryAfter=retry)
            resp.headers["Retry-After"] = str(retry)
            return resp, 429

    data = request.get_json(silent=True) or {}
    password = data.get("password")
    if not isinstance(password, str) or len(password) > 256:
        return jsonify(error="bad_request"), 400

    if hmac.compare_digest(password.encode(), ADMIN_PASSWORD.encode()):
        with _failures_lock:
            _failures.pop(ip, None)
        session.clear()
        session.permanent = True
        session["admin"] = True
        log.info("Admin login from %s", ip)
        return jsonify(ok=True)

    with _failures_lock:
        _prune(now)
        entry = _failures.setdefault(ip, {"count": 0, "locked_until": 0, "last": now})
        entry["count"] += 1
        entry["last"] = now
        left = MAX_ATTEMPTS - entry["count"]
        if left <= 0:
            entry["locked_until"] = now + LOCKOUT_SECONDS
            log.warning("Locked admin login for %s after %d failures", ip, MAX_ATTEMPTS)
            resp = jsonify(error="locked", retryAfter=LOCKOUT_SECONDS)
            resp.headers["Retry-After"] = str(LOCKOUT_SECONDS)
            return resp, 429
    log.warning("Wrong admin password from %s (%d left)", ip, left)
    return jsonify(error="wrong_password", attemptsLeft=left), 401


@app.delete("/api/login")
def logout():
    # Same route, other verb: logging out just clears this browser's cookie.
    session.clear()
    return jsonify(ok=True)


# ---------------------------------------------------------------------------
# API 2: stats for the dashboard
# ---------------------------------------------------------------------------

PROVINCES = {
    "na": "North America",
    "latam": "Latin America",
    "europe": "Europe",
    "africa": "Africa",
    "mena": "Middle East",
    "south-asia": "South Asia",
    "east-asia": "East & SE Asia",
    "oceania": "Oceania",
}

_cache = {"at": 0.0, "body": None}
_cache_lock = threading.Lock()


def _collect_stats():
    now_ms = int(time.time() * 1000)
    window_start = now_ms - STATS_WINDOW_HOURS * 3600 * 1000
    hour_start = now_ms - 60 * 60 * 1000

    totals = umami.stats(window_start, now_ms)
    events = umami.events(window_start, now_ms)
    return {
        "active": umami.active_visitors(),
        "visitors": totals["visitors"],
        "pageviews": totals["pageviews"],
        "salutes": events.get("ave", 0),
        "thumbs": {"up": events.get("thumb-up", 0), "down": events.get("thumb-down", 0)},
        "provinces": [
            {"key": key, "name": name, "count": events.get(f"from-{key}", 0)}
            for key, name in PROVINCES.items()
        ],
        "arrivals": umami.pageviews_per_minute(hour_start, now_ms),
        "windowHours": STATS_WINDOW_HOURS,
        "generatedAt": now_ms,
    }


@app.get("/api/stats")
def stats():
    if not session.get("admin"):
        return jsonify(error="unauthorized"), 401
    if not umami.website_id:
        return jsonify(error="analytics_starting"), 503

    # Many polls within 3 seconds share one round of Umami queries.
    with _cache_lock:
        if time.time() - _cache["at"] > STATS_CACHE_SECONDS:
            try:
                _cache["body"] = _collect_stats()
                _cache["at"] = time.time()
            except Exception:
                log.exception("Could not read stats from Umami")
                if _cache["body"] is None:
                    return jsonify(error="analytics_unavailable"), 502
        body = _cache["body"]

    resp = jsonify(body)
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.errorhandler(404)
def not_found(_):
    return jsonify(error="not_found"), 404


@app.errorhandler(405)
def not_allowed(_):
    return jsonify(error="method_not_allowed"), 405


@app.errorhandler(413)
def too_large(_):
    return jsonify(error="too_large"), 413


if __name__ == "__main__":
    app.run(debug=False, port=8000)
