"""Talks to Supabase as the signed-in user.

Every request carries the user's own access token, so Postgres Row Level Security
decides what they can read and write, exactly as it does for the browser. The
backend only needs the public anon key: no service/secret key is used.
"""

from __future__ import annotations

import hashlib
import logging
import os
import time
from typing import Any

import requests
from requests.adapters import HTTPAdapter

from . import timing
from .tmdb import TTLCache

# (connect, read) seconds. One retry with backoff on a timeout or dropped connection.
REQUEST_TIMEOUT = (5, 20)
RETRY_BACKOFF_SECONDS = 0.75

# One pooled HTTP session for every Supabase call, sized for the thread pools that use it.
_session = requests.Session()
_session.mount("https://", HTTPAdapter(pool_connections=4, pool_maxsize=32))
_session.mount("http://", HTTPAdapter(pool_connections=4, pool_maxsize=32))
# Verified tokens → user id, for a minute, so each request doesn't re-check the token.
_verified = TTLCache(60)
log = logging.getLogger(__name__)


class SupabaseError(Exception):
    """Supabase couldn't be reached or returned an error."""


class SupabaseNotConfigured(SupabaseError):
    """SUPABASE_URL / SUPABASE_ANON_KEY are missing."""


class Unauthorized(SupabaseError):
    """Missing, invalid or expired access token."""


def _config() -> tuple[str, str]:
    url = os.getenv("SUPABASE_URL", "").rstrip("/")
    key = os.getenv("SUPABASE_ANON_KEY", "")
    if not url or not key:
        raise SupabaseNotConfigured("SUPABASE_URL and SUPABASE_ANON_KEY are not set. Add them to backend/.env.")
    return url, key


def _headers(token: str) -> dict[str, str]:
    _, key = _config()
    return {"apikey": key, "Authorization": f"Bearer {token}", "Accept": "application/json"}


def _send(method: str, path: str, label: str, **kwargs: Any) -> requests.Response:
    """One Supabase request: timed, with one retry (after a short pause) when it times
    out or the connection drops. Raises SupabaseError with a clear message if both fail."""
    url, _ = _config()
    last_exc: requests.RequestException | None = None
    for attempt in range(2):
        start = time.perf_counter()
        try:
            resp = _session.request(method, f"{url}{path}", timeout=REQUEST_TIMEOUT, **kwargs)
            timing.record("supabase", label, time.perf_counter() - start)
            return resp
        except (requests.Timeout, requests.ConnectionError) as exc:
            timing.record("supabase", f"{label} (failed)", time.perf_counter() - start)
            last_exc = exc
            log.warning("Supabase %s %s attempt %d failed: %s", method, label, attempt + 1, exc)
            if attempt == 0:
                time.sleep(RETRY_BACKOFF_SECONDS)
        except requests.RequestException as exc:
            raise SupabaseError(f"Couldn't reach Supabase: {exc}") from exc
    if isinstance(last_exc, requests.Timeout):
        raise SupabaseError(
            f"Supabase didn't answer in time ({label}, tried twice). Try again in a minute."
        ) from last_exc
    raise SupabaseError(f"Couldn't reach Supabase ({label}, tried twice): {last_exc}") from last_exc


def verify_token(token: str) -> str:
    """Asks Supabase Auth who this token belongs to. Returns the user id."""
    cache_key = hashlib.sha256(token.encode()).hexdigest()
    cached = _verified.get(cache_key)
    if cached is not None:
        return cached
    resp = _send("GET", "/auth/v1/user", "auth/user", headers=_headers(token))
    if resp.status_code in (401, 403):
        raise Unauthorized("Your session has expired. Sign in again.")
    if not resp.ok:
        raise SupabaseError(f"Supabase Auth returned HTTP {resp.status_code}.")
    user_id = resp.json().get("id")
    if not user_id:
        raise Unauthorized("Your session has expired. Sign in again.")
    _verified.set(cache_key, user_id)
    return user_id


def select(token: str, table: str, params: dict[str, str]) -> list[dict[str, Any]]:
    resp = _send("GET", f"/rest/v1/{table}", f"select {table}", params=params, headers=_headers(token))
    if resp.status_code in (401, 403):
        raise Unauthorized("Your session has expired. Sign in again.")
    if not resp.ok:
        raise SupabaseError(_error_text(resp))
    return resp.json()


def upsert(token: str, table: str, rows: list[dict[str, Any]], on_conflict: str) -> None:
    """Insert-or-update. Only the columns given are written (others keep their values)."""
    if not rows:
        return
    headers = {**_headers(token), "Prefer": "resolution=merge-duplicates,return=minimal"}
    # Upserts are idempotent, so retrying one is safe.
    resp = _send(
        "POST",
        f"/rest/v1/{table}",
        f"upsert {table} ({len(rows)} rows)",
        params={"on_conflict": on_conflict},
        json=rows,
        headers=headers,
    )
    if not resp.ok:
        raise SupabaseError(_error_text(resp))


def insert_new(token: str, table: str, rows: list[dict[str, Any]], on_conflict: str) -> int:
    """Inserts rows, skipping any that already exist ("on conflict do nothing").
    Returns how many were added."""
    if not rows:
        return 0
    headers = {**_headers(token), "Prefer": "resolution=ignore-duplicates,return=representation"}
    resp = _send(
        "POST",
        f"/rest/v1/{table}",
        f"insert {table} ({len(rows)} rows)",
        params={"on_conflict": on_conflict, "select": "id"},
        json=rows,
        headers=headers,
    )
    if not resp.ok:
        raise SupabaseError(_error_text(resp))
    return len(resp.json())


def _error_text(resp: requests.Response) -> str:
    try:
        body = resp.json()
        message = body.get("message") or body.get("msg") or f"Supabase returned HTTP {resp.status_code}."
    except ValueError:
        return f"Supabase returned HTTP {resp.status_code}."
    if "does not exist" in message or "Could not find" in message:
        message += " Run the latest SQL migration in supabase/migrations/ (SQL Editor)."
    return message

