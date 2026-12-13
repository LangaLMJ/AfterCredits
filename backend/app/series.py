"""Keeps the shared `titles` cache of series/anime episode data fresh.

Writes go through Supabase with the signed-in user's own token (RLS applies);
no secret key is needed.
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any

from . import supabase_rest, timing, tmdb

log = logging.getLogger(__name__)

MAX_AGE = timedelta(hours=12)
MAX_TITLES = 100
WORKERS = 8
TV_ID_PREFIX = "tv-"


def _parse_time(value: str) -> datetime:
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
        "refreshed_at": now,
        "tmdb_refreshed_at": now,
    }


def refresh(token: str, title_ids: list[str], force: bool = False) -> list[str]:
    """Refreshes series whose TMDB data is missing or older than 12 hours (or all of
    them with force). Returns the ids that were refreshed."""
    ids = [t for t in dict.fromkeys(title_ids) if t.startswith(TV_ID_PREFIX) and t[3:].isdigit()][:MAX_TITLES]
    if not ids:
        return []

    if force:
        stale = ids
    else:
        rows = supabase_rest.select(
            token, "titles", {"select": "title_id,tmdb_refreshed_at", "title_id": f"in.({','.join(ids)})"}
        )
        fresh_at = {r["title_id"]: r.get("tmdb_refreshed_at") for r in rows}
        now_dt = datetime.now(timezone.utc)
        stale = [t for t in ids if not fresh_at.get(t) or now_dt - _parse_time(fresh_at[t]) > MAX_AGE]
    if not stale:
        return []

    def fetch(title_id: str) -> tuple[str, dict[str, Any] | None]:
        try:
            return title_id, tmdb.details("tv", int(title_id[3:]))
        except tmdb.TitleNotFound:
            return title_id, None

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        results = list(pool.map(timing.bind(fetch), stale))
    now = datetime.now(timezone.utc).isoformat()
    rows = [_row(tid, details, now) for tid, details in results if details]
    supabase_rest.upsert(token, "titles", rows, on_conflict="title_id")
    return [r["title_id"] for r in rows]


def followed_series(token: str, user_id: str) -> list[str]:
    """The user's series/anime whose latest log entry says "watching"."""
    entries = supabase_rest.select(
        token,
        "watch_log",
        {
            "select": "title_id,status,source",
            "user_id": f"eq.{user_id}",
            "title_id": "like.tv-*",
            "source": "neq.feedback",
            "order": "created_at.desc,id.desc",
        },
    )
    latest: dict[str, str | None] = {}
    for e in entries:
        latest.setdefault(e["title_id"], e["status"])
    return [tid for tid, status in latest.items() if status == "watching"]
