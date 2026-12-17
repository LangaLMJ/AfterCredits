"""Thin TMDB client: fetches, caches and normalises titles.

The read token stays on the server; the frontend only ever talks to our API.
"""

from __future__ import annotations

import math
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from itertools import zip_longest
from typing import Any, Literal
from urllib.parse import urlencode

import requests
from requests.adapters import HTTPAdapter

from . import timing

TMDB_API = "https://api.themoviedb.org/3"
POSTER_BASE = "https://image.tmdb.org/t/p/w342"
BACKDROP_BASE = "https://image.tmdb.org/t/p/w1280"
PROFILE_BASE = "https://image.tmdb.org/t/p/w185"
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
# One pooled session for every TMDB call. At most MAX_CONCURRENT requests are in flight
# at once across all threads, which keeps us well inside TMDB's rate limits.
MAX_CONCURRENT = 12
_session = requests.Session()
_session.mount("https://", HTTPAdapter(pool_connections=2, pool_maxsize=MAX_CONCURRENT))
_in_flight = threading.BoundedSemaphore(MAX_CONCURRENT)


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

    start = time.perf_counter()
    try:
        with _in_flight:
            resp = _session.get(
                f"{TMDB_API}{path}",
                params=clean,
                headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
                timeout=REQUEST_TIMEOUT_SECONDS,
            )
    except requests.RequestException as exc:
        timing.record("tmdb", f"{path} (failed)", time.perf_counter() - start)
        raise TmdbError(f"Couldn't reach TMDB: {exc}") from exc
    timing.record("tmdb", path, time.perf_counter() - start)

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
        # The main date; details() and full_details() say more about it.
        "release_date": date or None,
        # For sorting by rating, and to filter out obscure candidates.
        "vote_average": raw.get("vote_average") or 0,
        "vote_count": raw.get("vote_count") or 0,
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


# TMDB's tv status → ours.
SERIES_STATUS = {
    "Returning Series": "returning",
    "Ended": "ended",
    "Canceled": "canceled",
    "In Production": "in_production",
    "Planned": "in_production",
    "Pilot": "in_production",
}


def _series_fields(raw: dict[str, Any]) -> dict[str, Any]:
    """Airing status, seasons and episode info from TMDB tv details."""
    next_ep = raw.get("next_episode_to_air") or {}
    last_ep = raw.get("last_episode_to_air") or {}
    seasons = [
        {"season_number": s["season_number"], "episode_count": s["episode_count"], "air_date": s.get("air_date") or None}
        for s in raw.get("seasons") or []
        if s.get("season_number", 0) > 0 and (s.get("episode_count") or 0) > 0  # skip specials / empty seasons
    ]
    return {
        "is_airing": bool(raw.get("in_production")) or raw.get("status") in ("Returning Series", "In Production"),
        "series_status": SERIES_STATUS.get(raw.get("status") or ""),
        "number_of_seasons": raw.get("number_of_seasons"),
        "number_of_episodes": raw.get("number_of_episodes"),
        "next_episode_air_date": next_ep.get("air_date") or None,
        "next_episode_season": next_ep.get("season_number"),
        "next_episode_number": next_ep.get("episode_number"),
        "last_aired_season": last_ep.get("season_number"),
        "last_aired_episode": last_ep.get("episode_number"),
        "last_aired_date": last_ep.get("air_date") or None,
        "seasons": seasons,
    }


def parse_release_date(value: str | None) -> tuple[str | None, str]:
    """A TMDB date as (date, precision). Only a year: 31 December of it, "year"."""
    value = value or ""
    try:
        return date.fromisoformat(value[:10]).isoformat(), "day"
    except ValueError:
        year = value[:4]
        return (f"{year}-12-31", "year") if len(year) == 4 and year.isdigit() else (None, "none")


# TMDB release types, best first. Theatrical (3) and digital (4) are when most people can watch;
# then limited theatrical (2), physical (5) and TV (6). Premieres (1) are festivals and events.
RELEASE_TYPES = ((3, 4), (2, 5, 6))


def country_release_dates(results: list[dict[str, Any]]) -> dict[str, str]:
    """Country → when a movie comes out there, from TMDB's release_dates."""
    dates: dict[str, str] = {}
    for country in results:
        releases = [(r.get("type"), r["release_date"][:10]) for r in country["release_dates"] if r.get("release_date")]
        for types in RELEASE_TYPES:
            matching = [day for type_, day in releases if type_ in types]
            if matching:
                dates[country["iso_3166_1"]] = min(matching)
                break
    return dates


def details(media: MediaType, tmdb_id: int) -> dict[str, Any]:
    extra = {"append_to_response": "release_dates"} if media == "movie" else {}
    raw = _get(f"/{media}/{tmdb_id}", {"language": "en-US", **extra})
    title = normalise(raw, media)
    # When a movie is released, or a series first airs.
    title["release_date"], title["release_date_precision"] = parse_release_date(
        raw.get("release_date" if media == "movie" else "first_air_date")
    )
    if media == "tv":
        title.update(_series_fields(raw))
    else:
        title["release_dates"] = country_release_dates((raw.get("release_dates") or {}).get("results") or [])
    return title


CAST_LIMIT = 10
RECOMMENDATION_LIMIT = 12


def full_details(media: MediaType, tmdb_id: int, country: str | None) -> dict[str, Any]:
    """Everything the title page shows, from one TMDB call."""
    # For series, plain `credits` only has the latest season's cast: no Steve Carell in The Office.
    credits_key = "credits" if media == "movie" else "aggregate_credits"
    extra = f"{credits_key},keywords,recommendations" + (",release_dates" if media == "movie" else "")
    raw = _get(f"/{media}/{tmdb_id}", {"language": "en-US", "append_to_response": extra})

    day, precision = parse_release_date(raw.get("release_date" if media == "movie" else "first_air_date"))
    local = country_release_dates((raw.get("release_dates") or {}).get("results") or []).get(country or "")
    # Same rule as releaseFor in releases.ts, except that a country's only date can be a much later
    # re-release ("The Matrix", 2021): once that's past too, the original date says more.
    if local and not (day and local <= date.today().isoformat() and int(local[:4]) - int(day[:4]) > 1):
        day, precision = local, "day"

    def character(member: dict[str, Any]) -> str | None:
        roles = sorted(member.get("roles") or [], key=lambda r: -(r.get("episode_count") or 0))
        return (member.get("character") or (roles[0].get("character") if roles else None)) or None

    def named(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return list({p["id"]: {"id": p["id"], "name": p["name"]} for p in items}.values())

    credits = raw.get(credits_key) or {}
    cast: dict[int, dict[str, Any]] = {}
    for member in sorted(credits.get("cast") or [], key=lambda p: p.get("order", 999)):
        cast.setdefault(member["id"], member)  # once each, with their biggest part
    keywords = raw.get("keywords") or {}
    collection = raw.get("belongs_to_collection")
    related = [r for r in (raw.get("recommendations") or {}).get("results") or [] if r.get("media_type", media) in ("movie", "tv")]
    return {
        **normalise(raw, media),
        "overview": raw.get("overview") or None,
        "backdrop_url": f"{BACKDROP_BASE}{raw['backdrop_path']}" if raw.get("backdrop_path") else None,
        "release_date": day,
        "release_date_precision": precision,
        "runtime": raw.get("runtime") or None,
        "number_of_seasons": raw.get("number_of_seasons") or None,
        "number_of_episodes": raw.get("number_of_episodes") or None,
        "cast": [
            {
                "id": p["id"],
                "name": p["name"],
                "character": character(p),
                "photo_url": f"{PROFILE_BASE}{p['profile_path']}" if p.get("profile_path") else None,
            }
            for p in list(cast.values())[:CAST_LIMIT]
        ],
        "directors": named([c for c in credits.get("crew") or [] if c.get("job") == "Director"]) if media == "movie" else [],
        "creators": named(raw.get("created_by") or []),
        "companies": named(raw.get("production_companies") or []),
        "collection": {"id": collection["id"], "name": collection["name"]} if collection else None,
        "keywords": named(keywords.get("keywords") or keywords.get("results") or []),
        "recommendations": [normalise(r, r.get("media_type", media)) for r in related[:RECOMMENDATION_LIMIT]],
    }


def season_episodes(tmdb_id: int, season: int) -> dict[int, date]:
    """Episode number → air date for one season (episodes without a date are left out)."""
    raw = _get(f"/tv/{tmdb_id}/season/{season}", {"language": "en-US"})
    return {
        e["episode_number"]: date.fromisoformat(e["air_date"]) for e in raw.get("episodes") or [] if e.get("air_date")
    }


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


# ---------------------------------------------------------------------------
# Recommendation engine helpers
# ---------------------------------------------------------------------------
def title_features(media: MediaType, tmdb_id: int) -> dict[str, Any]:
    """Everything the engine scores on, shaped as a row of the `titles` table."""
    extra = "keywords,credits" if media == "movie" else "keywords,aggregate_credits"
    raw = _get(f"/{media}/{tmdb_id}", {"language": "en-US", "append_to_response": extra})
    base = normalise(raw, media)

    keywords_block = raw.get("keywords") or {}
    keywords = [k["name"] for k in keywords_block.get("keywords" if media == "movie" else "results") or []]
    credits = raw.get("credits" if media == "movie" else "aggregate_credits") or {}
    cast = sorted(credits.get("cast") or [], key=lambda c: c.get("order", 999))
    directors = [c["name"] for c in credits.get("crew") or [] if c.get("job") == "Director"] if media == "movie" else []
    creators = [c["name"] for c in raw.get("created_by") or []] if media == "tv" else []

    return {
        "title_id": f"{media}-{tmdb_id}",
        "name": base["name"],
        "media_type": media,
        "kind": base["type"],
        "year": base["year"],
        "poster_url": base["poster_url"],
        "genres": base["genres"],
        "original_language": base["original_language"],
        "origin_country": base["origin_country"],
        "keywords": keywords[:20],
        "cast_names": [c["name"] for c in cast[:5]],
        "directors": directors[:2],
        "creators": creators[:2],
        "companies": [c["name"] for c in raw.get("production_companies") or []][:3],
        "number_of_episodes": raw.get("number_of_episodes") if media == "tv" else None,
    }


def related(media: MediaType, tmdb_id: int) -> list[dict[str, Any]]:
    """TMDB's recommendations and similar titles for one title."""
    out: list[dict[str, Any]] = []
    for kind in ("recommendations", "similar"):
        try:
            data = _get(f"/{media}/{tmdb_id}/{kind}", {"language": "en-US", "page": 1})
        except TitleNotFound:
            continue
        out.extend(normalise(r, media) for r in data.get("results", []))
    return out


def popular(title_type: TitleType, extended: bool = False) -> list[dict[str, Any]]:
    """Popular and all-time favourite titles in one format (no region filter:
    availability is never a taste signal). Series exclude anime; anime covers both
    Japanese animated shows and films. `extended` adds another page, for formats the
    user hasn't liked anything in yet."""
    queries = _ONBOARDING_QUERIES[title_type] if extended else _ONBOARDING_QUERIES[title_type][:2]
    out: list[dict[str, Any]] = []
    for media, params in queries:
        out.extend(t for t in _discover(media, None, **params) if t["type"] == title_type)
    return out


# ---------------------------------------------------------------------------
# Trailers
# ---------------------------------------------------------------------------
TRAILER_CACHE_SECONDS = 24 * 60 * 60
# TMDB only returns videos in the languages asked for; "null" = no language set.
VIDEO_LANGUAGES = "en,ja,ko,fr,es,de,it,zh,hi,pt,null"
_trailer_cache = TTLCache(TRAILER_CACHE_SECONDS)


def _best_video(videos: list[dict[str, Any]]) -> dict[str, Any] | None:
    """YouTube trailers first (teasers as a fallback), English before other languages
    (anime trailers are often only in Japanese), official before fan/partner uploads,
    newest first. English outranks official: some shows' only "official" trailer is a
    foreign-market promo."""
    usable = [v for v in videos if v.get("site") == "YouTube" and v.get("type") in ("Trailer", "Teaser") and v.get("key")]
    if not usable:
        return None
    usable.sort(key=lambda v: v.get("published_at") or "", reverse=True)  # newest first...
    usable.sort(  # ...then the stable sort applies the stronger preferences on top
        key=lambda v: (v.get("type") != "Trailer", v.get("iso_639_1") != "en", not v.get("official"))
    )
    best = usable[0]
    return {"youtube_key": best["key"], "name": best.get("name") or "Trailer", "language": best.get("iso_639_1")}


def trailer(media: MediaType, tmdb_id: int, season: int | None = None) -> dict[str, Any] | None:
    """The best trailer for a title (or for one season of a series), cached for 24 hours."""
    cache_key = f"{media}/{tmdb_id}/{season}"
    cached = _trailer_cache.get(cache_key)
    if cached is not None:
        return cached or None  # {} = "no trailer", cached too

    params = {"language": "en-US", "include_video_language": VIDEO_LANGUAGES}
    season_best = None
    if media == "tv" and season:
        try:
            season_best = _best_video(_get(f"/tv/{tmdb_id}/season/{season}/videos", params).get("results", []))
        except TitleNotFound:
            season_best = None
    if season_best and season_best["language"] == "en":
        best = season_best
    else:
        # Season videos are often local-market promos; prefer the show's own trailer.
        try:
            show_best = _best_video(_get(f"/{media}/{tmdb_id}/videos", params).get("results", []))
        except TitleNotFound:
            show_best = None
        best = show_best or season_best
    _trailer_cache.set(cache_key, best or {})
    return best
