"""Works out which in-app notifications a user should get, from the cached episode data.

`build` is pure (no network), so it can be tested on fake data. `generate` reads what it
needs and saves the result with the signed-in user's own token (RLS applies).

A season has two events. They share the type new_season and are told apart by
episode_number: None = "starts {date}", PREMIERE (1) = "is out".

now_on_service: a watchlist title has just come to one of the user's streaming services
(provider_id says which).
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import date, datetime, timedelta, timezone
from typing import Any

from . import availability, series, supabase_rest, tmdb

log = logging.getLogger(__name__)

TYPES = ("new_episode", "new_season", "watchlist_release", "now_on_service")
SEASON_NOTICE = timedelta(days=7)
# Older events are skipped. The app deletes read notifications after 30 days; without this
# limit, the same event would then be notified again.
MAX_EVENT_AGE = timedelta(days=30)
PREMIERE = 1
TITLE_COLUMNS = (
    "title_id,seasons,last_aired_season,last_aired_episode,last_aired_date,"
    "next_episode_season,next_episode_number,next_episode_date,release_date,release_date_precision,release_dates"
)
CONFLICT_COLUMNS = "user_id,type,title_id,season_number,episode_number,provider_id"

Row = dict[str, Any]
Episode = tuple[int, int]
# (title_id, season) → {episode number: air date}
SeasonEpisodes = Callable[[str, int], dict[int, date]]


def _date(value: str | None) -> date | None:
    return date.fromisoformat(value[:10]) if value else None


def _day(timestamp: str) -> date:
    """The UTC day of a timestamp."""
    return series.parse_time(timestamp).astimezone(timezone.utc).date()


def _position(entry: Row) -> Episode | None:
    """Their exact episode, or where "caught up" was when they said so."""
    for s, e in (("season_number", "episode_number"), ("caught_up_season", "caught_up_episode")):
        if entry.get(s) is not None and entry.get(e) is not None:
            return entry[s], entry[e]
    return None


def _happened(event: date | None, today: date) -> bool:
    """It's out, and recently enough to tell them about."""
    return event is not None and event <= today and today - event < MAX_EVENT_AGE


def _row(
    type_: str,
    title_id: str,
    event: date,
    season: int | None = None,
    episode: int | None = None,
    count: int = 1,
    provider: int | None = None,
) -> Row:
    return {
        "provider_id": provider,
        "type": type_,
        "title_id": title_id,
        "season_number": season,
        "episode_number": episode,
        "episode_count": count,
        "event_date": event.isoformat(),
    }


def _since_entry(aired: date, entry: Row, position: Episode | None) -> bool:
    """Whether something aired after the entry was saved. TMDB only has dates, so the same
    day counts when we know it's past their position, but not when that's a guess."""
    logged = _day(entry["created_at"])
    return aired > logged or (position is not None and aired == logged)


def _new_seasons(entry: Row, title: Row, today: date) -> list[Row]:
    position = _position(entry)
    premieres = {s["season_number"]: _date(s.get("air_date")) for s in title.get("seasons") or []}
    if title.get("next_episode_number") == PREMIERE and title.get("next_episode_season"):
        premieres[title["next_episode_season"]] = _date(title.get("next_episode_date"))
    rows = []
    for season, premiere in sorted(premieres.items()):
        if premiere is None:
            continue
        # No known position: only a season that premiered after they logged it is surely new.
        if season <= position[0] if position else not _since_entry(premiere, entry, None):
            continue
        if today < premiere <= today + SEASON_NOTICE:
            rows.append(_row("new_season", title["title_id"], premiere, season))
        elif _happened(premiere, today):
            rows.append(_row("new_season", title["title_id"], premiere, season, PREMIERE))
    return rows


def _new_episodes(
    entry: Row, title: Row, existing: list[Row], today: date, season_episodes: SeasonEpisodes
) -> Row | None:
    """One notification for everything new. `existing` is what this show already has,
    including a season that's being announced right now."""
    title_id = title["title_id"]
    last_date = _date(title.get("last_aired_date"))
    if title.get("last_aired_season") is None or title.get("last_aired_episode") is None or not _happened(last_date, today):
        return None
    assert last_date is not None
    last: Episode = (title["last_aired_season"], title["last_aired_episode"])
    position = _position(entry)
    told = [(n["season_number"], n["episode_number"]) for n in existing if n["type"] == "new_episode"]
    seen = max([*told, *([position] if position else [])], default=(0, 0))
    if last <= seen or not _since_entry(last_date, entry, position):
        return None

    season_out = [n for n in existing if n["type"] == "new_season" and n["episode_number"] == PREMIERE]
    # At most one a day per show. Anything held back is picked up the next day.
    if any(
        "created_at" not in n or _day(n["created_at"]) == today
        for n in [*season_out, *(n for n in existing if n["type"] == "new_episode")]
    ):
        return None
    # "Season 3 is out" already covers every episode released with the premiere.
    covered = {n["season_number"]: _date(n["event_date"]) for n in season_out}

    def is_new(episode: Episode, aired: date) -> bool:
        premiere = covered.get(episode[0])
        return (
            seen < episode <= last
            and aired <= today
            and _since_entry(aired, entry, position)
            and not (premiere and aired <= premiere)
        )

    if not is_new(last, last_date):
        return None
    count = 0
    for season in range(last[0], max(seen[0], 1) - 1, -1):
        episodes = season_episodes(title_id, season)
        if season == last[0]:
            episodes = {**episodes, last[1]: last_date}
        out = {number: aired for number, aired in episodes.items() if (season, number) <= last}
        new = sum(is_new((season, number), aired) for number, aired in out.items())
        count += new
        if not new or new < len(out):
            break  # reached episodes they've seen or that aired before; earlier seasons are older still
    return _row("new_episode", title_id, last_date, last[0], last[1], count)


def build(
    watching: list[Row],
    watchlist: list[Row],
    titles: dict[str, Row],
    prefs: dict[str, bool] | None,
    existing: list[Row],
    today: date,
    season_episodes: SeasonEpisodes,
    country: str | None = None,
    local_today: date | None = None,
    where: dict[str, Row] | None = None,
    services: set[int] | None = None,
) -> list[Row]:
    """The notifications to add. May include some the user already has: the database's
    unique constraint drops those. `today` is the UTC day; `local_today` is the user's own,
    which decides when a watchlist title is out (as on the Watchlist page). `where` is
    title_availability rows in the user's country; `services` their streaming services."""
    on = {t: (prefs or {}).get(t, True) for t in TYPES}
    rows: list[Row] = []
    for entry in watching:
        title = titles.get(entry["title_id"])
        if not title:
            continue
        mine = [n for n in existing if n["title_id"] == entry["title_id"]]
        if on["new_season"]:
            known = {(n["season_number"], n["episode_number"]) for n in mine if n["type"] == "new_season"}
            new = [r for r in _new_seasons(entry, title, today) if (r["season_number"], r["episode_number"]) not in known]
            rows += new
            mine += new
        if on["new_episode"] and (row := _new_episodes(entry, title, mine, today, season_episodes)):
            rows.append(row)
    if on["watchlist_release"]:
        for item in watchlist:
            release = series.release_day(titles.get(item["title_id"], {}), country)
            if release and _happened(release, local_today or today) and release > _day(item["created_at"]):
                rows.append(_row("watchlist_release", item["title_id"], release))
    if on["now_on_service"] and where and services:
        for item in watchlist:
            row = where.get(item["title_id"])
            first_seen = (row or {}).get("offer_since") or {}
            for provider in availability.available_on(row, services):
                arrived = _date(first_seen.get(str(provider)))
                # Only once it's on their watchlist, and only if we saw it arrive.
                if arrived and _happened(arrived, today) and arrived >= _day(item["created_at"]):
                    rows.append(_row("now_on_service", item["title_id"], arrived, provider=provider))
    return rows


def _season_episodes(title_id: str, season: int) -> dict[int, date]:
    try:
        return tmdb.season_episodes(int(title_id.removeprefix(series.TV_ID_PREFIX)), season)
    except tmdb.TmdbError as exc:
        # The newest episode is known anyway, so they still hear about that one.
        log.warning("Couldn't load %s season %d: %s", title_id, season, exc)
        return {}


def generate(
    token: str, user_id: str, watching: list[Row], watchlist: list[Row], local_today: date | None = None
) -> int:
    """Adds any new notifications for the user. Returns how many were added."""
    ids = list(dict.fromkeys(r["title_id"] for r in [*watching, *watchlist]))
    if not ids:
        return 0
    now = datetime.now(timezone.utc)
    me = f"eq.{user_id}"
    if local_today and abs(local_today - now.date()) > timedelta(days=1):
        local_today = None  # no timezone is that far off: the device's clock is wrong
    profiles = supabase_rest.select(token, "profiles", {"select": "notification_prefs,country,services", "id": me})
    profile = profiles[0] if profiles else {}
    services = set(profile.get("services") or [])
    country = profile.get("country")
    watchlist_ids = [r["title_id"] for r in watchlist]
    where = availability.read(token, watchlist_ids, country) if services and country and watchlist_ids else {}
    # Events are at most MAX_EVENT_AGE old (or a week ahead), so older rows can't matter.
    since = (now - MAX_EVENT_AGE - SEASON_NOTICE - timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    existing = supabase_rest.select(
        token,
        "notifications",
        {
            "select": "type,title_id,season_number,episode_number,provider_id,event_date,created_at",
            "user_id": me,
            "created_at": f"gte.{since}",
            "order": "created_at.desc",
        },
    )
    titles = {r["title_id"]: r for r in series.select_titles(token, ids, TITLE_COLUMNS)}
    rows = build(
        watching,
        watchlist,
        titles,
        profile.get("notification_prefs"),
        existing,
        now.date(),
        _season_episodes,
        country,
        local_today,
        where,
        services,
    )
    return supabase_rest.insert_new(
        token, "notifications", [{"user_id": user_id, **r} for r in rows], on_conflict=CONFLICT_COLUMNS
    )
