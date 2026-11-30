"""A tiny client for the parts of the Umami API this app needs.

Umami runs on the internal Docker network only. Attendees never talk to its
API: the browser tracker posts to /forum/api/send (proxied by nginx), and the
admin dashboard goes through our own /api/stats, which calls this client.
"""

import logging
import threading
import time

import requests

log = logging.getLogger("umami")

DEFAULT_UMAMI_PASSWORD = "umami"  # what a fresh Umami install ships with


class UmamiError(RuntimeError):
    pass


class UmamiClient:
    def __init__(self, base_url, username, password, site_name, site_domain):
        self.base_url = base_url.rstrip("/")
        self.username = username
        self.password = password
        self.site_name = site_name
        self.site_domain = site_domain
        self.website_id = None
        self._token = None
        self._lock = threading.Lock()
        self._http = requests.Session()

    # ---- low level -------------------------------------------------------

    def _login(self, password):
        r = self._http.post(
            f"{self.base_url}/api/auth/login",
            json={"username": self.username, "password": password},
            timeout=5,
        )
        if r.status_code != 200:
            return None
        return r.json().get("token")

    def _authenticate(self):
        token = self._login(self.password)
        if token:
            self._token = token
            return

        # First boot: Umami still has its default password. Log in with it and
        # immediately replace it with ours, so the default never stays live.
        token = self._login(DEFAULT_UMAMI_PASSWORD)
        if not token:
            raise UmamiError("Cannot log in to Umami with the configured password")
        r = self._http.post(
            f"{self.base_url}/api/me/password",
            json={"currentPassword": DEFAULT_UMAMI_PASSWORD, "newPassword": self.password},
            headers={"Authorization": f"Bearer {token}"},
            timeout=5,
        )
        if r.status_code != 200:
            raise UmamiError(f"Could not change Umami's default password ({r.status_code})")
        log.info("Replaced Umami's default admin password")
        self._token = self._login(self.password)

    def _request(self, method, path, **kwargs):
        for attempt in (1, 2):
            if not self._token:
                with self._lock:
                    if not self._token:
                        self._authenticate()
            r = self._http.request(
                method,
                f"{self.base_url}{path}",
                headers={"Authorization": f"Bearer {self._token}"},
                timeout=5,
                **kwargs,
            )
            if r.status_code == 401 and attempt == 1:
                self._token = None  # token expired: log in again once
                continue
            if r.status_code >= 400:
                raise UmamiError(f"{method} {path} -> {r.status_code}")
            return r.json()

    # ---- setup -----------------------------------------------------------

    def ensure_website(self):
        """Find our website in Umami, or create it. Returns its id."""
        if self.website_id:
            return self.website_id
        data = self._request("GET", "/api/websites", params={"pageSize": 100})
        sites = data.get("data", data) if isinstance(data, dict) else data
        for site in sites:
            if site.get("name") == self.site_name:
                self.website_id = site["id"]
                return self.website_id
        site = self._request(
            "POST", "/api/websites", json={"name": self.site_name, "domain": self.site_domain}
        )
        self.website_id = site["id"]
        log.info("Created Umami website %s (%s)", self.site_name, self.website_id)
        return self.website_id

    def bootstrap_forever(self, interval=3):
        """Keep trying until Umami is up. Runs in a background thread at boot."""
        while not self.website_id:
            try:
                self.ensure_website()
            except Exception as exc:  # Umami may still be starting
                log.info("Waiting for Umami: %s", exc)
                time.sleep(interval)

    # ---- reads -----------------------------------------------------------

    def active_visitors(self):
        data = self._request("GET", f"/api/websites/{self.website_id}/active")
        if isinstance(data, list):  # older Umami versions
            return _num(data[0].get("x")) if data else 0
        return _num(data.get("visitors", data.get("x", 0)))

    def stats(self, start_ms, end_ms):
        data = self._request(
            "GET",
            f"/api/websites/{self.website_id}/stats",
            params={"startAt": start_ms, "endAt": end_ms},
        )
        return {k: _num(data.get(k)) for k in ("pageviews", "visitors", "visits")}

    def events(self, start_ms, end_ms):
        """Custom event counts as {event_name: count}."""
        data = self._request(
            "GET",
            f"/api/websites/{self.website_id}/metrics",
            params={"startAt": start_ms, "endAt": end_ms, "type": "event", "limit": 100},
        )
        return {row["x"]: _num(row["y"]) for row in data if row.get("x")}

    def pageviews_per_minute(self, start_ms, end_ms):
        data = self._request(
            "GET",
            f"/api/websites/{self.website_id}/pageviews",
            params={"startAt": start_ms, "endAt": end_ms, "unit": "minute", "timezone": "UTC"},
        )
        return [{"t": row["x"], "n": _num(row["y"])} for row in data.get("sessions", [])]


def _num(value):
    """Umami returns either plain numbers or {"value": n} depending on version."""
    if isinstance(value, dict):
        value = value.get("value", 0)
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0
