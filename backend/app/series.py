"""Keeps the shared `titles` cache of episode data and release dates fresh.

Writes go through Supabase with the signed-in user's own token (RLS applies);
no secret key is needed.
"""

from __future__ import annotations

import logging
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from typing import Any

from . import supabase_rest, timing, tmdb

log = logging.getLogger(__name__)

MAX_AGE = timedelta(hours=12)
MAX_IDS = 1000
# Most titles fetched from TMDB in one go; the rest follow next time.
MAX_REFRESH = 100
ID_CHUNK = 100
WORKERS = 8
TV_ID_PREFIX = "tv-"
TITLE_ID = re.compile(r"(movie|tv)-[0-9]+")


def parse_time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _row(title_id: str, details: dict[str, Any], now: str) -> dict[str, Any]:
    return {
        "title_id": title_id,
        "is_airing": details.get("is_airing"),
        "series_status": details.get("series_status"),
        "number_of_seasons": details.get("number_of_seasons"),
        "number_of_episodes": details.get("number_of_episodes"),
        "next_episode_air_date": details.get("next_episode_air_date"),
        "next_episode_date": details.get("next_episode_air_date"),
        "next_episode_season": details.get("next_episode_season"),
        "next_episode_number": details.get("next_episode_number"),
        "last_aired_season": details.get("last_aired_season"),
        "last_aired_episode": details.get("last_aired_episode"),
        "last_aired_date": details.get("last_aired_date"),
        "seasons": details.get("seasons") or [],
        "release_date": details.get("release_date"),
        "release_date_precision": details.get("release_date_precision"),
        "refreshed_at": now,
        "tmdb_refreshed_at": now,
    }


def _movie_row(title_id: str, details: dict[str, Any], now: str) -> dict[str, Any]:
    return {
        "title_id": title_id,
        "release_date": details.get("release_date"),
        "release_date_precision": details.get("release_date_precision"),
        "release_dates": details.get("release_dates") or {},
        "refreshed_at": now,
        "tmdb_refreshed_at": now,
    }


def release_day(title: dict[str, Any], country: str | None) -> date | None:
    """The exact day a title comes out in the user's country (same rule as releaseFor in
    releases.ts). None if only the year is known, or nothing."""
    local = (title.get("release_dates") or {}).get(country)
    value = local or (title.get("release_date") if title.get("release_date_precision") == "day" else None)
    return date.fromisoformat(value) if value else None


def select_titles(token: str, ids: list[str], columns: str) -> list[dict[str, Any]]:
    """Rows of the `titles` cache, read in chunks so the URL stays short."""
    rows: list[dict[str, Any]] = []
    for i in range(0, len(ids), ID_CHUNK):
        chunk = ",".join(ids[i : i + ID_CHUNK])
        rows += supabase_rest.select(token, "titles", {"select": columns, "title_id": f"in.({chunk})"})
    return rows


def refresh(token: str, title_ids: list[str], force: bool = False) -> list[str]:
    """Refreshes titles whose TMDB data is missing or older than 12 hours (or all of
    them with force). Returns the ids that were refreshed."""
    ids = [t for t in dict.fromkeys(title_ids) if TITLE_ID.fullmatch(t)][:MAX_IDS]
    if not ids:
        return []

    if force:
        stale = ids
    else:
        rows = select_titles(token, ids, "title_id,tmdb_refreshed_at,release_date_precision")
        fresh_at = {
            r["title_id"]: parse_time(r["tmdb_refreshed_at"])
            for r in rows
            # No precision: saved before release dates were looked up.
            if r.get("tmdb_refreshed_at") and r.get("release_date_precision")
        }
        now_dt = datetime.now(timezone.utc)
        stale = [t for t in ids if t not in fresh_at or now_dt - fresh_at[t] > MAX_AGE]
        # Never fetched first, then the oldest, so a long watchlist gets through them all.
        stale.sort(key=lambda t: fresh_at.get(t, datetime.min.replace(tzinfo=timezone.utc)))
    stale = stale[:MAX_REFRESH]
    if not stale:
        return []

    def fetch(title_id: str) -> tuple[str, dict[str, Any] | None]:
        media, _, number = title_id.partition("-")
        try:
            return title_id, tmdb.details("tv" if media == "tv" else "movie", int(number))
        except tmdb.TitleNotFound:
            return title_id, None
        except tmdb.TmdbNotConfigured:
            raise
        except tmdb.TmdbError as exc:
            if force:
                raise
            log.warning("Couldn't refresh %s: %s", title_id, exc)  # the others still go ahead
            return title_id, None

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        results = [(tid, details) for tid, details in pool.map(timing.bind(fetch), stale) if details]
    now = datetime.now(timezone.utc).isoformat()
    shows = [_row(tid, details, now) for tid, details in results if tid.startswith(TV_ID_PREFIX)]
    movies = [_movie_row(tid, details, now) for tid, details in results if not tid.startswith(TV_ID_PREFIX)]
    # Saved separately: every row in one upsert must have the same columns.
    for rows in (shows, movies):
        supabase_rest.upsert(token, "titles", rows, on_conflict="title_id")
    return [tid for tid, _ in results]


def watching_entries(token: str, user_id: str) -> list[dict[str, Any]]:
    """The current log entry of each series/anime the user is watching."""
    entries = supabase_rest.select(
        token,
        "watch_log",
        {
            "select": "title_id,status,source,season_number,episode_number,caught_up_season,caught_up_episode,created_at",
            "user_id": f"eq.{user_id}",
            "title_id": "like.tv-*",
            "source": "neq.feedback",
            "order": "created_at.desc,id.desc",
        },
    )
    current: dict[str, dict[str, Any]] = {}
    for e in entries:
        known = current.get(e["title_id"])
        # Re-picking a title after a taste reset adds an onboarding row without a status.
        # It doesn't change what they're watching (same rule as currentEntry in log.ts).
        if known is None or (known["source"] == "onboarding" and not known["status"] and e["status"]):
            current[e["title_id"]] = e
    return [e for e in current.values() if e["status"] == "watching" and TITLE_ID.fullmatch(e["title_id"])]


def watchlist(token: str, user_id: str) -> list[dict[str, Any]]:
    """The user's watchlist (movies and series), with when each title was added."""
    rows = supabase_rest.select(
        token, "watchlist", {"select": "title_id,created_at", "user_id": f"eq.{user_id}", "order": "created_at.desc"}
    )
    return [r for r in rows if TITLE_ID.fullmatch(r["title_id"])]
