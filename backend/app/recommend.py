"""Builds a user's recommendations: loads their data from Supabase (as them), makes
sure every title has features, gathers candidates from TMDB and ranks them with the
engine. Results are cached per user for 10 minutes and recomputed as soon as their
log, feedback, watchlist or taste settings change.
"""

from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any

from . import availability, engine, supabase_rest, timing, tmdb

log = logging.getLogger(__name__)

CACHE_TTL_SECONDS = 10 * 60
FEATURES_MAX_AGE = timedelta(days=30)
# Only the most recent logged titles feed the profile (older ones barely count after decay).
MAX_PROFILE_TITLES = 300
# Cheap first pass on list data, then full features for the best of each format.
COARSE_KEEP_PER_FORMAT = 25
SEEDS_PER_FORMAT = 6
# TMDB's similar lists include very obscure titles; skip anything with fewer votes.
# Anime has fewer votes on TMDB overall.
MIN_VOTE_COUNT = {"movie": 150, "series": 150, "anime": 50}
IMPRESSIONS_TO_READ = 300
# "Show me different picks": a title refreshed away untouched this many times is left out
# for a while. Untouched = no click, log, watchlist or trailer (those set an outcome).
SKIPS_TO_HIDE = 2
SKIP_HIDE_DAYS = 7
SKIPS_TO_READ = 500
# "Watch tonight": where-to-watch is looked up for each format's best candidates, a batch
# at a time, until there are enough on the user's services (or this many were checked).
AVAILABILITY_CHECKS_PER_FORMAT = 100
WORKERS = 8
TITLE_ID_CHUNK = 80

LOG_COLUMNS = "id,title_id,status,opinion,source,progress_bucket,drop_point,is_rewatch,watched_when,feedback,created_at"
TITLE_COLUMNS = (
    "title_id,name,media_type,kind,year,poster_url,genres,original_language,origin_country,keywords,"
    "cast_names,directors,creators,companies,number_of_episodes,features_refreshed_at"
)

_cache: dict[str, tuple[float, str, dict[str, Any]]] = {}
_cache_lock = threading.Lock()


def _parse_time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _tmdb_parts(title_id: str) -> tuple[tmdb.MediaType, int] | None:
    media, _, num = title_id.partition("-")
    if media in ("movie", "tv") and num.isdigit():
        return media, int(num)  # type: ignore[return-value]
    return None  # mock titles from early development have plain numeric ids


def _info_from_row(row: dict[str, Any]) -> engine.TitleInfo:
    return engine.TitleInfo(
        title_id=row["title_id"],
        name=row.get("name") or "Untitled",
        kind=row.get("kind") or "movie",
        year=row.get("year"),
        genres=row.get("genres") or [],
        original_language=row.get("original_language") or "",
        keywords=row.get("keywords") or [],
        cast=row.get("cast_names") or [],
        directors=row.get("directors") or [],
        creators=row.get("creators") or [],
        companies=row.get("companies") or [],
        number_of_episodes=row.get("number_of_episodes"),
    )


def _info_from_list_item(t: dict[str, Any]) -> engine.TitleInfo:
    """Coarse features from a TMDB list result (no keywords or credits yet)."""
    return engine.TitleInfo(
        title_id=f"{t['media_type']}-{t['tmdb_id']}",
        name=t["name"],
        kind=t["type"],
        year=t["year"],
        genres=t["genres"],
        original_language=t["original_language"],
    )


def _display_from_row(row: dict[str, Any]) -> dict[str, Any]:
    media, num = _tmdb_parts(row["title_id"])  # type: ignore[misc]
    return {
        "tmdb_id": num,
        "media_type": media,
        "type": row.get("kind") or ("movie" if media == "movie" else "series"),
        "name": row.get("name") or "Untitled",
        "year": row.get("year"),
        "poster_url": row.get("poster_url"),
        "genres": row.get("genres") or [],
        "original_language": row.get("original_language") or "",
        "origin_country": row.get("origin_country") or [],
    }


def load_features(token: str, title_ids: list[str]) -> dict[str, dict[str, Any]]:
    """title_id → titles row with features. Reads the shared cache, fetches what's
    missing or stale from TMDB, and writes it back."""
    ids = [tid for tid in dict.fromkeys(title_ids) if _tmdb_parts(tid)]
    rows: dict[str, dict[str, Any]] = {}
    for i in range(0, len(ids), TITLE_ID_CHUNK):
        chunk = ids[i : i + TITLE_ID_CHUNK]
        for row in supabase_rest.select(
            token, "titles", {"select": TITLE_COLUMNS, "title_id": f"in.({','.join(chunk)})"}
        ):
            rows[row["title_id"]] = row

    now = datetime.now(timezone.utc)
    stale = [
        tid for tid in ids
        if tid not in rows
        or not rows[tid].get("features_refreshed_at")
        or now - _parse_time(rows[tid]["features_refreshed_at"]) > FEATURES_MAX_AGE
    ]

    def fetch(tid: str) -> dict[str, Any] | None:
        media, num = _tmdb_parts(tid)  # type: ignore[misc]
        try:
            return tmdb.title_features(media, num)
        except tmdb.TitleNotFound:
            return None

    if stale:
        with ThreadPoolExecutor(max_workers=WORKERS) as pool:
            fetched = [r for r in pool.map(timing.bind(fetch), stale) if r]
        stamp = now.isoformat()
        for r in fetched:
            r["features_refreshed_at"] = stamp
            rows[r["title_id"]] = r
        # Saved in the background: this request already has the features, so it
        # shouldn't wait for the write.
        threading.Thread(target=_save_features, args=(token, fetched), daemon=True).start()
    return rows


def _save_features(token: str, rows: list[dict[str, Any]]) -> None:
    start = time.perf_counter()
    try:
        for i in range(0, len(rows), TITLE_ID_CHUNK):
            supabase_rest.upsert(token, "titles", rows[i : i + TITLE_ID_CHUNK], on_conflict="title_id")
        log.info("Cached features for %d titles in %.2fs", len(rows), time.perf_counter() - start)
    except supabase_rest.SupabaseError as exc:
        # Not fatal: they'll be fetched from TMDB again next time.
        log.warning("Couldn't cache title features: %s", exc)


def _entry(row: dict[str, Any]) -> engine.Entry:
    return engine.Entry(
        id=row["id"],
        title_id=row["title_id"],
        created_at=_parse_time(row["created_at"]),
        source=row.get("source") or "log",
        status=row.get("status"),
        opinion=row.get("opinion"),
        progress_bucket=row.get("progress_bucket"),
        drop_point=row.get("drop_point"),
        is_rewatch=bool(row.get("is_rewatch")),
        watched_when=row.get("watched_when"),
        feedback=row.get("feedback"),
    )


def _optional_select(token: str, table: str, params: dict[str, str]) -> list[dict[str, Any]]:
    """Like select, but a missing table (migration not run yet) just means no rows."""
    try:
        return supabase_rest.select(token, table, params)
    except supabase_rest.Unauthorized:
        raise
    except supabase_rest.SupabaseError as exc:
        log.warning("Couldn't read %s: %s", table, exc)
        return []


def _load_user(token: str, user_id: str) -> dict[str, Any]:
    me = f"eq.{user_id}"
    select = timing.bind(supabase_rest.select)
    optional_select = timing.bind(_optional_select)
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = {
            "profile": pool.submit(select, token, "profiles", {"select": "formats,never_show,taste_reset_at,country,services", "id": me}),
            "log": pool.submit(
                select,
                token,
                "watch_log",
                {"select": LOG_COLUMNS, "user_id": me, "order": "created_at.desc,id.desc"},
            ),
            "watchlist": pool.submit(select, token, "watchlist", {"select": "title_id", "user_id": me}),
            "impressions": pool.submit(
                optional_select,
                token,
                "impressions",
                {
                    "select": "title_kind,outcome,shown_at",
                    "user_id": me,
                    "title_kind": "not.is.null",
                    "order": "shown_at.desc",
                    "limit": str(IMPRESSIONS_TO_READ),
                },
            ),
            "skips": pool.submit(
                optional_select,
                token,
                "impressions",
                {
                    "select": "title_id,skipped_at",
                    "user_id": me,
                    "skipped_at": "not.is.null",
                    "outcome": "is.null",
                    "order": "skipped_at.desc",
                    "limit": str(SKIPS_TO_READ),
                },
            ),
            "trailers": pool.submit(
                optional_select,
                token,
                "trailer_views",
                {"select": "title_id,watched_seconds,created_at", "user_id": me, "watched_seconds": "gte.10"},
            ),
        }
        data = {k: f.result() for k, f in futures.items()}
    data["profile"] = data["profile"][0] if data["profile"] else {}
    data["watchlist"] = [r["title_id"] for r in data["watchlist"]]
    return data


def skipped_titles(skips: list[dict[str, Any]], now: datetime, reset_at: datetime | None = None) -> set[str]:
    """Titles refreshed away untouched SKIPS_TO_HIDE times, the last time in the past
    SKIP_HIDE_DAYS days. Skips from before a taste reset don't count."""
    times: dict[str, list[datetime]] = {}
    for row in skips:
        at = _parse_time(row["skipped_at"])
        if reset_at is None or at >= reset_at:
            times.setdefault(row["title_id"], []).append(at)
    cutoff = now - timedelta(days=SKIP_HIDE_DAYS)
    return {tid for tid, ats in times.items() if len(ats) >= SKIPS_TO_HIDE and max(ats) > cutoff}


def _hidden(user: dict[str, Any], exclude: set[str], now: datetime) -> set[str]:
    """Titles to leave out of this request: the ones the page already showed, and skipped ones."""
    reset = user["profile"].get("taste_reset_at")
    return exclude | skipped_titles(user.get("skips", []), now, _parse_time(reset) if reset else None)


def _fingerprint(
    user: dict[str, Any],
    limit: int,
    format_filter: str | None,
    hidden: set[str] = frozenset(),  # type: ignore[assignment]
    available_only: bool = False,
) -> str:
    # Impressions are left out on purpose: every page view adds some, and they only
    # nudge the format mix, so they can wait for the 10-minute expiry.
    profile = user["profile"]
    state = {
        "log": [(r["id"], r["created_at"]) for r in user["log"]],
        "watchlist": sorted(user["watchlist"]),
        "trailers": sorted((r["title_id"], r["created_at"]) for r in user["trailers"]),
        "formats": sorted(profile.get("formats") or []),
        "never_show": sorted(profile.get("never_show") or []),
        "taste_reset_at": profile.get("taste_reset_at"),
        "limit": limit,
        "format": format_filter,
        "hidden": sorted(hidden),
        "available_only": available_only,
        "country": profile.get("country"),
        "services": sorted(profile.get("services") or []),
    }
    return hashlib.sha256(json.dumps(state, sort_keys=True).encode()).hexdigest()


def recommendations(
    token: str,
    limit: int = 12,
    format_filter: str | None = None,
    exclude: set[str] = frozenset(),  # type: ignore[assignment]
    available_only: bool = False,
) -> dict[str, Any]:
    """`exclude`: titles to leave out, e.g. the sets the page has shown before ("Show me different picks").
    `available_only`: only titles streaming on the user's services in their country (Watch tonight)."""
    with timing.track() as t:
        outcome = "failed"
        try:
            with t.step("auth"):
                user_id = supabase_rest.verify_token(token)
            with t.step("load user"):
                user = _load_user(token, user_id)

            hidden = _hidden(user, exclude, datetime.now(timezone.utc))
            fingerprint = _fingerprint(user, limit, format_filter, hidden, available_only)
            cache_key = f"{user_id}|{format_filter}|{'available' if available_only else 'all'}"
            with _cache_lock:
                cached = _cache.get(cache_key)
            if cached and cached[0] > time.monotonic() and cached[1] == fingerprint:
                outcome = "cached"
                return cached[2]

            result = _compute(token, user, limit, format_filter, hidden, available_only)
            with _cache_lock:
                _cache[cache_key] = (time.monotonic() + CACHE_TTL_SECONDS, fingerprint, result)
            outcome = f"computed, {len(user['log'])} log rows"
            return result
        finally:
            log.info("recommendations timing (%s, %s): %s", format_filter or "all", outcome, t.summary())


def _streamable(
    token: str, candidates: list[engine.Candidate], region: str, services: set[int]
) -> list[engine.Candidate]:
    """The candidates streaming on one of these services, in the same order. Only filters:
    availability never changes a score."""
    kept: list[engine.Candidate] = []
    checked = candidates[:AVAILABILITY_CHECKS_PER_FORMAT]
    for i in range(0, len(checked), COARSE_KEEP_PER_FORMAT):
        batch = checked[i : i + COARSE_KEEP_PER_FORMAT]
        with timing.step("availability"):
            # Saved before answering: the page reads it straight away for the badges.
            rows = availability.refresh(token, [c.title.title_id for c in batch], region)
        kept += [c for c in batch if availability.available_on(rows.get(c.title.title_id), services)]
        if len(kept) >= COARSE_KEEP_PER_FORMAT:
            break
    return kept


def _compute(
    token: str,
    user: dict[str, Any],
    limit: int,
    format_filter: str | None,
    hidden: set[str] = frozenset(),  # type: ignore[assignment]
    available_only: bool = False,
) -> dict[str, Any]:
    empty = {"engine_version": engine.ENGINE_VERSION, "items": [], "debug": {}}
    profile_row = user["profile"]
    services = set(profile_row.get("services") or [])
    region = (profile_row.get("country") or "").upper()
    if available_only and not (services and region):
        return empty  # nothing can be "on your services" yet
    reset_at = _parse_time(profile_row["taste_reset_at"]) if profile_row.get("taste_reset_at") else None
    entries = [_entry(r) for r in user["log"]]
    # Only what's been logged since the last taste reset teaches us anything. With nothing
    # yet, they're back to where a new user starts.
    taste_entries = engine.since_reset(entries, reset_at)
    if not any(e.source != "feedback" for e in taste_entries):
        return empty

    user_formats = set(profile_row.get("formats") or tmdb.ALL_TYPES)
    # "All" = the user's chosen formats, balanced. A chip = just that format.
    chosen = [format_filter] if format_filter else [f for f in tmdb.ALL_TYPES if f in user_formats]
    never_show = set(profile_row.get("never_show") or [])
    watchlist = set(user["watchlist"])
    now = datetime.now(timezone.utc)
    trailer_views = engine.since_reset(
        [engine.TrailerView(r["title_id"], r["watched_seconds"], _parse_time(r["created_at"])) for r in user["trailers"]],
        reset_at,
    )

    # 1. Features for everything the user has logged, given feedback on or watched a trailer of.
    profile_ids = list(dict.fromkeys([e.title_id for e in taste_entries] + [v.title_id for v in trailer_views]))
    with timing.step("profile features"):
        logged_rows = load_features(token, profile_ids[:MAX_PROFILE_TITLES])
    titles = {tid: _info_from_row(row) for tid, row in logged_rows.items()}
    profile = engine.build_profile(entries, titles, now, trailer_views, reset_at)
    names = {tid: row.get("name") or "a title you logged" for tid, row in logged_rows.items()}

    # 2. Candidate pools per format: TMDB recommendations/similar for the user's
    #    liked/loved titles in that format, plus popular titles in it.
    seeds_by_format: dict[str, list[str]] = {f: [] for f in chosen}
    for sid in engine.seed_titles(profile, limit=len(profile.title_opinion)):
        kind = titles[sid].kind if sid in titles else None
        if kind in seeds_by_format and _tmdb_parts(sid) and len(seeds_by_format[kind]) < SEEDS_PER_FORMAT:
            seeds_by_format[kind].append(sid)
    seeds = [s for f in chosen for s in seeds_by_format[f]]
    with timing.step("candidates"), ThreadPoolExecutor(max_workers=WORKERS) as pool:
        related_f = pool.map(timing.bind(lambda s: (s, tmdb.related(*_tmdb_parts(s)))), seeds)  # type: ignore[misc]
        # Formats with nothing liked yet get more popular titles instead.
        popular_f = pool.map(timing.bind(lambda f: (None, tmdb.popular(f, extended=not seeds_by_format[f]))), chosen)
        lists = list(related_f) + list(popular_f)

    display: dict[str, dict[str, Any]] = {}
    pools: dict[str, dict[str, engine.Candidate]] = {f: {} for f in chosen}
    for seed, items in lists:
        for item in items:
            kind = item["type"]
            if kind not in pools or item.get("vote_count", 0) < MIN_VOTE_COUNT[kind]:
                continue
            tid = f"{item['media_type']}-{item['tmdb_id']}"
            pool_ = pools[kind]
            if tid not in pool_:
                display[tid] = item
                pool_[tid] = engine.Candidate(_info_from_list_item(item))
            if seed and seed not in pool_[tid].seeds:
                pool_[tid].seeds.append(seed)

    # 3. Coarse pass on genres/decade/language, then full features for each format's best.
    shortlist: list[engine.Candidate] = []
    for f in chosen:
        eligible = [
            c for c in pools[f].values()
            if c.title.title_id not in hidden
            and not engine.is_excluded(c.title, profile, watchlist, set(chosen), never_show)
        ]
        eligible.sort(key=lambda c: (-engine.score(c.title, profile)[0], c.title.title_id))
        if available_only:
            eligible = _streamable(token, eligible, region, services)
        shortlist.extend(eligible[:COARSE_KEEP_PER_FORMAT])
    with timing.step("shortlist features"):
        full_rows = load_features(token, [c.title.title_id for c in shortlist])
    for c in shortlist:
        row = full_rows.get(c.title.title_id)
        if row:
            c.title = _info_from_row(row)
            display[c.title.title_id] = _display_from_row(row)

    # 4. Slots per format from engagement and recent impressions, then rank.
    impressions = [
        (r["title_kind"], r.get("outcome"))
        for r in user["impressions"]
        if reset_at is None or _parse_time(r["shown_at"]) >= reset_at
    ]
    minimums = {f: engine.format_minimum([o for k, o in impressions if k == f]) for f in chosen}
    engagement = engine.format_engagement(taste_entries, titles, impressions, now)
    debug: dict[str, Any] = {}
    ranked = engine.rank(
        shortlist,
        profile,
        watchlist=watchlist,
        formats=set(chosen),
        never_show=never_show,
        names=names,
        engagement=engagement,
        minimums=minimums,
        limit=limit,
        debug=debug,
    )
    for f, info in debug.items():
        info["seeds"] = len(seeds_by_format.get(f, []))
        info["pool"] = len(pools.get(f, {}))
    log.info(
        "recommendations (%s): %s",
        format_filter or "all",
        "; ".join(f"{f}: {d['pool']} found, {d['candidates']} eligible, {d['slots']} slots" for f, d in debug.items()),
    )
    return {
        "engine_version": engine.ENGINE_VERSION,
        "items": [
            {
                "title": display[r.title.title_id],
                "score": r.score,
                "reasons": r.reasons,
                "is_exploration": r.is_exploration,
            }
            for r in ranked
        ],
        "debug": debug,
    }
