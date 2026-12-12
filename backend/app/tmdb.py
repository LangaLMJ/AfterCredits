"""Thin TMDB client: fetches, caches and normalises titles.

The read token stays on the server; the frontend only ever talks to our API.
"""

from __future__ import annotations

import math
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from itertools import zip_longest
from typing import Any, Literal
from urllib.parse import urlencode

import requests

TMDB_API = "https://api.themoviedb.org/3"
POSTER_BASE = "https://image.tmdb.org/t/p/w342"
CACHE_TTL_SECONDS = 60 * 60
REQUEST_TIMEOUT_SECONDS = 10

ANIMATION_GENRE_ID = 16
# Talk, news, reality and soap shows aren't what people mean by "series" here.
EXCLUDED_TV_GENRES = "10763|10764|10766|10767"
MONETIZATION_TYPES = "flatrate|free|ads|rent|buy"

TitleType = Literal["movie", "series", "anime"]
MediaType = Literal["movie", "tv"]
ALL_TYPES: tuple[TitleType, ...] = ("movie", "series", "anime")


class TmdbError(Exception):
    """TMDB couldn't be reached or returned an error."""


class TmdbNotConfigured(TmdbError):
    """TMDB_READ_TOKEN is missing."""


class TitleNotFound(TmdbError):
    """TMDB has no title with that id."""


class TTLCache:
    """Tiny thread-safe in-memory cache where every entry expires after `ttl` seconds."""

    def __init__(self, ttl: float) -> None:
        self._ttl = ttl
        self._data: dict[str, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    def get(self, key: str) -> Any | None:
        with self._lock:
            item = self._data.get(key)
            if item is None:
                return None
            expires_at, value = item
            if expires_at < time.monotonic():
                del self._data[key]
                return None
            return value

    def set(self, key: str, value: Any) -> None:
        with self._lock:
            self._data[key] = (time.monotonic() + self._ttl, value)


_cache = TTLCache(CACHE_TTL_SECONDS)
_session = requests.Session()


def _get(path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    """GET a TMDB endpoint, served from the cache when possible."""
    token = os.getenv("TMDB_READ_TOKEN")
    if not token:
        raise TmdbNotConfigured("TMDB_READ_TOKEN is not set. Add it to backend/.env.")

    clean = {k: v for k, v in sorted((params or {}).items()) if v is not None}
    key = f"{path}?{urlencode(clean)}"
    cached = _cache.get(key)
    if cached is not None:
        return cached

    try:
        resp = _session.get(
            f"{TMDB_API}{path}",
            params=clean,
            headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
            timeout=REQUEST_TIMEOUT_SECONDS,
        )
    except requests.RequestException as exc:
        raise TmdbError(f"Couldn't reach TMDB: {exc}") from exc

    if resp.status_code == 404:
        raise TitleNotFound("Title not found.")
    if resp.status_code == 401:
        raise TmdbNotConfigured("TMDB rejected the token. Check TMDB_READ_TOKEN in backend/.env.")
    if not resp.ok:
        raise TmdbError(f"TMDB returned HTTP {resp.status_code}.")

    data = resp.json()
    _cache.set(key, data)
    return data


def _genre_names(media: MediaType) -> dict[int, str]:
    data = _get(f"/genre/{media}/list", {"language": "en-US"})
    return {g["id"]: g["name"] for g in data.get("genres", [])}


def normalise(raw: dict[str, Any], media: MediaType) -> dict[str, Any]:
    """Turns a TMDB movie/TV result (list item or details) into our title shape."""
    if "genres" in raw:  # details endpoint
        genre_ids = [g["id"] for g in raw["genres"]]
        genres = [g["name"] for g in raw["genres"]]
    else:  # search/discover list item
        genre_ids = raw.get("genre_ids") or []
        names = _genre_names(media)
        genres = [names[i] for i in genre_ids if i in names]

    language = raw.get("original_language") or ""
    countries = raw.get("origin_country") or [c["iso_3166_1"] for c in raw.get("production_countries") or []]

    # TMDB has no "anime" type: treat Japanese animation as anime.
    is_anime = ANIMATION_GENRE_ID in genre_ids and (language == "ja" or "JP" in countries)
    title_type: TitleType = "anime" if is_anime else ("movie" if media == "movie" else "series")

    date = raw.get("release_date") if media == "movie" else raw.get("first_air_date")
    year = int(date[:4]) if date and date[:4].isdigit() else None
    poster_path = raw.get("poster_path")

    return {
        "tmdb_id": raw["id"],
        "media_type": media,
        "type": title_type,
        "name": raw.get("title") or raw.get("name") or "Untitled",
        "year": year,
        "poster_url": f"{POSTER_BASE}{poster_path}" if poster_path else None,
        "genres": genres,
        "original_language": language,
        "origin_country": countries,
    }


def search(query: str, formats: set[TitleType]) -> list[dict[str, Any]]:
    """Searches movies and TV, keeping only the requested formats."""
    data = _get(
        "/search/multi",
        {"query": query, "include_adult": "false", "language": "en-US", "page": 1},
    )
    results = []
    for raw in data.get("results", []):
        media = raw.get("media_type")
        if media not in ("movie", "tv"):
            continue  # skip people
        title = normalise(raw, media)
        if title["type"] in formats:
            results.append(title)
    return results


def details(media: MediaType, tmdb_id: int) -> dict[str, Any]:
    return normalise(_get(f"/{media}/{tmdb_id}", {"language": "en-US"}), media)


def _discover(media: MediaType, region: str | None, **params: Any) -> list[dict[str, Any]]:
    query: dict[str, Any] = {"include_adult": "false", "language": "en-US", **params}
    if region:
        # Only titles that can be watched (stream, rent or buy) in the user's country.
        query.update(watch_region=region, with_watch_monetization_types=MONETIZATION_TYPES)
    return [normalise(r, media) for r in _get(f"/discover/{media}", query).get("results", [])]


# Each format mixes all-time favourites (most votes) with what's popular right now,
# so the grid has titles people are likely to have actually watched.
_ONBOARDING_QUERIES: dict[TitleType, list[tuple[MediaType, dict[str, Any]]]] = {
    "movie": [
        ("movie", {"sort_by": "vote_count.desc", "page": 1}),
        ("movie", {"sort_by": "popularity.desc", "vote_count.gte": 500, "page": 1}),
        ("movie", {"sort_by": "vote_count.desc", "page": 2}),
    ],
    "series": [
        ("tv", {"sort_by": "vote_count.desc", "without_genres": EXCLUDED_TV_GENRES, "page": 1}),
        ("tv", {"sort_by": "popularity.desc", "without_genres": EXCLUDED_TV_GENRES, "vote_count.gte": 200, "page": 1}),
        ("tv", {"sort_by": "vote_count.desc", "without_genres": EXCLUDED_TV_GENRES, "page": 2}),
    ],
    "anime": [
        ("tv", {"sort_by": "vote_count.desc", "with_genres": "16", "with_original_language": "ja", "page": 1}),
        ("tv", {"sort_by": "popularity.desc", "with_genres": "16", "with_original_language": "ja", "vote_count.gte": 100, "page": 1}),
        ("movie", {"sort_by": "vote_count.desc", "with_genres": "16", "with_original_language": "ja", "page": 1}),
    ],
}


def _candidates_for(title_type: TitleType, region: str | None, count: int) -> list[dict[str, Any]]:
    lists = [_discover(media, region, **params) for media, params in _ONBOARDING_QUERIES[title_type]]
    picked: list[dict[str, Any]] = []
    seen: set[tuple[str, int]] = set()
    # Interleave the lists so classics and current hits are mixed.
    for row in zip_longest(*lists):
        for title in row:
            if title is None or title["type"] != title_type or not title["poster_url"]:
                continue
            key = (title["media_type"], title["tmdb_id"])
            if key in seen:
                continue
            seen.add(key)
            picked.append(title)
    if len(picked) < count and region:
        # Not enough available in this region: top up with titles from anywhere.
        extra = [t for t in _candidates_for(title_type, None, count) if (t["media_type"], t["tmdb_id"]) not in seen]
        picked.extend(extra)
    return picked[:count]


def onboarding(formats: list[TitleType], region: str | None, limit: int = 30) -> list[dict[str, Any]]:
    """Popular, varied titles for the onboarding grid, balanced across the chosen formats."""
    per_format = math.ceil(limit / len(formats))
    with ThreadPoolExecutor(max_workers=len(formats)) as pool:
        buckets = list(pool.map(lambda f: _candidates_for(f, region, per_format), formats))
    # Round-robin so the grid alternates formats (movie, series, anime, movie, ...).
    balanced = [t for row in zip_longest(*buckets) for t in row if t is not None]
    return balanced[:limit]
