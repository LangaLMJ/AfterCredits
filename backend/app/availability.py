"""Where to watch: TMDB's streaming data (from JustWatch), one region at a time.

Kept in the shared `title_availability` cache for 24 hours. Writes go through Supabase with
the signed-in user's own token, like the `titles` cache. Availability is never a taste
signal: the engine doesn't see it, it only filters "Watch tonight".
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from typing import Any

from . import series, supabase_rest, timing, tmdb

log = logging.getLogger(__name__)

OFFER_TYPES = ("flatrate", "free", "ads", "rent", "buy")
# Watching these costs nothing more than the service: what "on your services" means.
STREAM_TYPES = ("flatrate", "free", "ads")
MAX_AGE = timedelta(hours=24)
PROVIDERS_CACHE_SECONDS = 24 * 60 * 60
LOGO_BASE = "https://image.tmdb.org/t/p/w92"
WORKERS = 8
ID_CHUNK = 100
# Most titles fetched from TMDB in one refresh; the rest follow next time.
MAX_REFRESH = 120
COLUMNS = "title_id,region,flatrate,free,ads,rent,buy,tmdb_watch_link,offer_since,checked_at"

_providers = tmdb.TTLCache(PROVIDERS_CACHE_SECONDS)

Row = dict[str, Any]


def _media(title_id: str) -> tuple[tmdb.MediaType, int] | None:
    media, _, number = title_id.partition("-")
    if media in ("movie", "tv") and number.isdigit():
        return media, int(number)  # type: ignore[return-value]
    return None


def providers(region: str) -> list[dict[str, Any]]:
    """Every streaming, rental and purchase service TMDB knows in a region, movies and TV
    together, in TMDB's display order for that region."""
    cached = _providers.get(region)
    if cached is not None:
        return cached
    merged: dict[int, dict[str, Any]] = {}
    for media in ("movie", "tv"):
        for p in tmdb._get(f"/watch/providers/{media}", {"watch_region": region}).get("results", []):
            priority = (p.get("display_priorities") or {}).get(region, p.get("display_priority", 999))
            known = merged.get(p["provider_id"])
            if known is None or priority < known["display_priority"]:
                merged[p["provider_id"]] = {
                    "id": p["provider_id"],
                    "name": p.get("provider_name") or "Unknown",
                    "logo_url": f"{LOGO_BASE}{p['logo_path']}" if p.get("logo_path") else None,
                    "display_priority": priority,
                }
    result = sorted(merged.values(), key=lambda p: (p["display_priority"], p["name"].lower()))
    _providers.set(region, result)
    return result


def parse(raw: dict[str, Any], region: str) -> Row:
    """The offers in one region, from TMDB's answer for every region. Each type's providers
    are in TMDB's display order."""
    offers = (raw.get("results") or {}).get(region) or {}

    def ids(kind: str) -> list[int]:
        listed = sorted(offers.get(kind) or [], key=lambda p: p.get("display_priority", 999))
        return list(dict.fromkeys(p["provider_id"] for p in listed))

    return {"region": region, **{kind: ids(kind) for kind in OFFER_TYPES}, "tmdb_watch_link": offers.get("link")}


def streaming(row: Row | None) -> list[int]:
    """Services it's on at no extra cost (subscription, free or with ads)."""
    return list(dict.fromkeys(p for kind in STREAM_TYPES for p in (row or {}).get(kind) or []))


def available_on(row: Row | None, services: set[int]) -> list[int]:
    """The user's services it's on at no extra cost."""
    return [p for p in streaming(row) if p in services]


def since(old: Row | None, new: Row, today: date) -> dict[str, str | None]:
    """When each streaming service first had the title: today for a new one. The first
    check of a title can't tell how long they've been there: those are None (never "new")."""
    before = (old or {}).get("offer_since") or {}
    had = set(streaming(old))
    return {
        str(p): (before.get(str(p)) if p in had else today.isoformat()) if old else None for p in streaming(new)
    }


def read(token: str, title_ids: list[str], region: str) -> dict[str, Row]:
    rows: dict[str, Row] = {}
    for i in range(0, len(title_ids), ID_CHUNK):
        chunk = ",".join(title_ids[i : i + ID_CHUNK])
        for r in supabase_rest.select(
            token, "title_availability", {"select": COLUMNS, "region": f"eq.{region}", "title_id": f"in.({chunk})"}
        ):
            rows[r["title_id"]] = r
    return rows


def refresh(token: str, title_ids: list[str], region: str, *, force: bool = False) -> dict[str, Row]:
    """Availability in a region for these titles, fetched from TMDB when missing or older
    than 24 hours, and saved to the cache."""
    ids = [t for t in dict.fromkeys(title_ids) if _media(t)]
    if not ids or len(region) != 2:
        return {}
    rows = read(token, ids, region)
    now = datetime.now(timezone.utc)
    stale = [
        t for t in ids if force or t not in rows or now - series.parse_time(rows[t]["checked_at"]) > MAX_AGE
    ]
    stale.sort(key=lambda t: rows[t]["checked_at"] if t in rows else "")  # never checked first
    stale = stale[:MAX_REFRESH]
    if not stale:
        return rows

    def fetch(title_id: str) -> tuple[str, dict[str, Any] | None]:
        media, number = _media(title_id)  # type: ignore[misc]
        try:
            return title_id, tmdb._get(f"/{media}/{number}/watch/providers")
        except tmdb.TmdbNotConfigured:
            raise
        except tmdb.TmdbError as exc:
            log.warning("Couldn't load where to watch %s: %s", title_id, exc)  # the others go ahead
            return title_id, None

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        fetched = [(tid, raw) for tid, raw in pool.map(timing.bind(fetch), stale) if raw is not None]
    stamp = now.isoformat()
    saved = []
    for tid, raw in fetched:
        row = {"title_id": tid, **parse(raw, region), "checked_at": stamp}
        row["offer_since"] = since(rows.get(tid), row, now.date())
        rows[tid] = row
        saved.append(row)
    _save(token, saved)
    return rows


def _save(token: str, rows: list[Row]) -> None:
    try:
        for i in range(0, len(rows), ID_CHUNK):
            supabase_rest.upsert(token, "title_availability", rows[i : i + ID_CHUNK], on_conflict="title_id,region")
    except supabase_rest.SupabaseError as exc:
        # Not fatal: it's fetched from TMDB again next time.
        log.warning("Couldn't cache availability: %s", exc)


def recently_recommended(token: str, user_id: str, since_hours: int = 24, limit: int = 60) -> list[str]:
    """Titles recommended to the user lately (their impressions)."""
    after = (datetime.now(timezone.utc) - timedelta(hours=since_hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        rows = supabase_rest.select(
            token,
            "impressions",
            {
                "select": "title_id",
                "user_id": f"eq.{user_id}",
                "shown_at": f"gte.{after}",
                "order": "shown_at.desc",
                "limit": str(limit * 3),
            },
        )
    except supabase_rest.Unauthorized:
        raise
    except supabase_rest.SupabaseError as exc:
        log.warning("Couldn't read impressions: %s", exc)
        return []
    return list(dict.fromkeys(r["title_id"] for r in rows))[:limit]
