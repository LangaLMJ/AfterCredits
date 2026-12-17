"""AfterCredits API. Run from backend/: uvicorn app.main:app --reload --port 8000"""

from __future__ import annotations

import logging
import os
from datetime import date
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

load_dotenv(Path(__file__).resolve().parent.parent / ".env")
# Shows the engine's per-format debug line in the uvicorn terminal.
logging.basicConfig(level=logging.INFO, format="%(levelname)s:     %(name)s - %(message)s")
log = logging.getLogger("app.main")

from . import availability, notifications, recommend, series, smart_search, supabase_rest, timing, tmdb  # noqa: E402  (needs the env loaded first)

app = FastAPI(title="AfterCredits API")

app.add_middleware(
    CORSMiddleware,
    # Any localhost port, so the Vite dev server works whichever port it picks.
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_origins=[o.strip() for o in os.getenv("CORS_ORIGINS", "").split(",") if o.strip()],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


class Season(BaseModel):
    season_number: int
    episode_count: int


class RefreshRequest(BaseModel):
    # Specific titles to refresh (e.g. the one open in the log panel). Leave out to refresh
    # the series the user is watching plus their watchlist, and create notifications.
    title_ids: list[str] | None = None
    # Refresh even if the data is less than 12 hours old.
    force: bool = False
    # The user's own date, so a release is notified on the day it moves to "Ready to watch".
    today: date | None = None


class RefreshResult(BaseModel):
    checked: int
    refreshed: list[str]
    # How many new notifications were created.
    notifications: int = 0


class Title(BaseModel):
    tmdb_id: int
    media_type: Literal["movie", "tv"]
    type: Literal["movie", "series", "anime"]
    name: str
    year: int | None
    poster_url: str | None
    genres: list[str]
    original_language: str
    origin_country: list[str]
    # A movie's release, or a series' first episode.
    release_date: str | None = None
    # TMDB's rating out of 10, to sort by.
    vote_average: float | None = None
    vote_count: int | None = None
    # Only filled in by the details endpoint for TV (series and anime shows).
    is_airing: bool | None = None
    series_status: str | None = None
    number_of_seasons: int | None = None
    number_of_episodes: int | None = None
    next_episode_air_date: str | None = None
    next_episode_season: int | None = None
    next_episode_number: int | None = None
    last_aired_season: int | None = None
    last_aired_episode: int | None = None
    last_aired_date: str | None = None
    seasons: list[Season] | None = None


class Named(BaseModel):
    """A person, studio, franchise or keyword; the id works with /search/smart."""

    id: int
    name: str


class CastMember(Named):
    character: str | None
    photo_url: str | None


class FullTitle(Title):
    overview: str | None
    backdrop_url: str | None
    release_date_precision: Literal["day", "year", "none"]
    # Minutes; movies only.
    runtime: int | None
    cast: list[CastMember]
    directors: list[Named]
    creators: list[Named]
    companies: list[Named]
    collection: Named | None
    keywords: list[Named]
    recommendations: list[Title]


class SearchChip(BaseModel):
    # Send the key back in `without` to search without this part.
    key: str
    label: str


class SearchEntity(BaseModel):
    id: int
    name: str
    image_url: str | None
    # A person's best-known titles (in a lookup: "Actor", "Director"...), or a company's country.
    detail: str | None


class SmartSearch(BaseModel):
    interpretation: list[SearchChip]
    titles: list[Title]
    people: list[SearchEntity]
    companies: list[SearchEntity]
    collections: list[SearchEntity]
    keywords: list[SearchEntity]
    # Lookups only: who or what it is, and whether there are more titles than these.
    entity: SearchEntity | None = None
    capped: bool = False


class Recommendation(BaseModel):
    title: Title
    score: float
    reasons: list[str]
    is_exploration: bool


class Provider(BaseModel):
    # TMDB's watch provider id (what profiles.services holds).
    id: int
    name: str
    logo_url: str | None
    # TMDB's order for the region: lower first.
    display_priority: int


class Availability(BaseModel):
    """Where a title is offered in one region, as provider ids in TMDB's display order."""

    title_id: str
    region: str
    flatrate: list[int] = []
    free: list[int] = []
    ads: list[int] = []
    rent: list[int] = []
    buy: list[int] = []
    tmdb_watch_link: str | None = None
    # None = not looked up (TMDB couldn't be reached).
    checked_at: str | None = None


class Recommendations(BaseModel):
    engine_version: str
    items: list[Recommendation]
    # Candidate count and slots per format; only with ?debug=true.
    debug: dict | None = None


class Trailer(BaseModel):
    youtube_key: str
    name: str
    language: str | None


@app.exception_handler(supabase_rest.SupabaseError)
def handle_supabase_error(_: Request, exc: supabase_rest.SupabaseError) -> JSONResponse:
    if isinstance(exc, supabase_rest.Unauthorized):
        status = 401
    elif isinstance(exc, supabase_rest.SupabaseNotConfigured):
        status = 503
    else:
        status = 502
    return JSONResponse(status_code=status, content={"detail": str(exc)})


@app.exception_handler(tmdb.TmdbError)
def handle_tmdb_error(_: Request, exc: tmdb.TmdbError) -> JSONResponse:
    if isinstance(exc, tmdb.TitleNotFound):
        status = 404
    elif isinstance(exc, tmdb.TmdbNotConfigured):
        status = 503
    else:
        status = 502
    return JSONResponse(status_code=status, content={"detail": str(exc)})


def parse_formats(formats: str) -> list[tmdb.TitleType]:
    """'movie,anime' → ['movie', 'anime'] in a stable order; rejects unknown values."""
    requested = {f.strip() for f in formats.split(",") if f.strip()}
    unknown = requested - set(tmdb.ALL_TYPES)
    if unknown or not requested:
        raise HTTPException(422, f"formats must be a comma-separated list of: {', '.join(tmdb.ALL_TYPES)}")
    return [f for f in tmdb.ALL_TYPES if f in requested]


@app.get("/")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/titles/search", response_model=list[Title])
def search_titles(
    q: str = Query(min_length=1, max_length=100),
    formats: str = "movie,series,anime",
):
    return tmdb.search(q.strip(), set(parse_formats(formats)))


def split_list(value: str) -> set[str]:
    return {v.strip() for v in value.split(",") if v.strip()}


@app.get("/search/smart", response_model=SmartSearch)
def smart(
    q: str = Query("", max_length=100),
    formats: str = "movie,series,anime",
    never_show: str = Query("", description="Comma-separated genres to leave out."),
    without: str = Query("", description="Comma-separated interpretation keys to ignore, e.g. genre:Horror."),
    person: int | None = None,
    company: int | None = None,
    collection: int | None = None,
    keyword: int | None = None,
):
    """Search in plain words, or list the titles of one person, studio, franchise or theme."""
    chosen, hidden = parse_formats(formats), split_list(never_show)
    lookups = {"person": person, "company": company, "collection": collection, "keyword": keyword}
    with timing.track() as t:
        try:
            for kind, id_ in lookups.items():
                if id_ is not None:
                    return smart_search.lookup(kind, id_, chosen, hidden)
            if not q.strip():
                raise HTTPException(422, "Give a search (q), or a person, company, collection or keyword id.")
            return smart_search.search(q, chosen, hidden, split_list(without))
        finally:
            log.info("smart search timing: %s", t.summary())


@app.get("/titles/onboarding", response_model=list[Title])
def onboarding_titles(
    formats: str = "movie,series,anime",
    region: str | None = Query(None, pattern=r"^[A-Za-z]{2}$"),
    limit: int = Query(30, ge=1, le=60),
):
    return tmdb.onboarding(parse_formats(formats), region.upper() if region else None, limit)


@app.get("/titles/{media_type}/{tmdb_id}/trailer", response_model=Trailer | None)
def title_trailer(
    media_type: Literal["movie", "tv"],
    tmdb_id: int,
    season: int | None = Query(None, ge=1, description="For series: try this season's trailer first."),
):
    """The best YouTube trailer for a title, or null if TMDB has none."""
    return tmdb.trailer(media_type, tmdb_id, season)


@app.get("/titles/{media_type}/{tmdb_id}/full", response_model=FullTitle)
def full_title(
    media_type: Literal["movie", "tv"],
    tmdb_id: int,
    country: str | None = Query(None, pattern=r"^[A-Za-z]{2}$", description="Release date in this country, if known."),
):
    """Everything on a title's page: overview, cast, makers, studios, themes and similar titles."""
    return tmdb.full_details(media_type, tmdb_id, country.upper() if country else None)


@app.get("/titles/{media_type}/{tmdb_id}", response_model=Title)
def title_details(media_type: Literal["movie", "tv"], tmdb_id: int):
    return tmdb.details(media_type, tmdb_id)


def bearer_token(authorization: str | None) -> str:
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(401, "Sign in first.")
    return token.strip()


@app.post("/titles/refresh-followed", response_model=RefreshResult)
def refresh_followed(body: RefreshRequest | None = None, authorization: str | None = Header(None)):
    """Refreshes TMDB data (older than 12 hours) for the series/anime the signed-in user is
    watching and their watchlist, then creates any new notifications. With title_ids, only
    refreshes those."""
    token = bearer_token(authorization)
    with timing.track() as t:
        try:
            user_id = supabase_rest.verify_token(token)
            body = body or RefreshRequest()
            if body.title_ids is not None:
                ids = body.title_ids
                return {"checked": len(ids), "refreshed": series.refresh(token, ids, force=body.force)}
            watching = series.watching_entries(token, user_id)
            watchlist = series.watchlist(token, user_id)
            ids = list(dict.fromkeys(r["title_id"] for r in [*watching, *watchlist]))
            refreshed = series.refresh(token, ids, force=body.force)
            _refresh_availability(token, user_id, watchlist)
            # Checked every time, not only for refreshed titles: a release date can pass
            # (or come within a week) while the cached data is still fresh.
            created = notifications.generate(token, user_id, watching, watchlist, body.today)
            return {"checked": len(ids), "refreshed": refreshed, "notifications": created}
        finally:
            log.info("refresh-followed timing: %s", t.summary())


def _refresh_availability(token: str, user_id: str, watchlist: list[dict]) -> None:
    """Where to watch, once a day, for the watchlist and what was recommended lately, in the
    user's country. Never fails the refresh: notifications about episodes still go ahead."""
    try:
        profiles = supabase_rest.select(token, "profiles", {"select": "country", "id": f"eq.{user_id}"})
        country = (profiles[0].get("country") if profiles else None) or ""
        if not country:
            return
        ids = [r["title_id"] for r in watchlist] + availability.recently_recommended(token, user_id)
        availability.refresh(token, ids, country.upper())
    except (supabase_rest.Unauthorized, tmdb.TmdbNotConfigured):
        raise
    except (supabase_rest.SupabaseError, tmdb.TmdbError) as exc:
        log.warning("Couldn't refresh where to watch: %s", exc)


REGION = r"^[A-Za-z]{2}$"


@app.get("/providers", response_model=list[Provider])
def watch_providers(region: str = Query(..., pattern=REGION)):
    """Streaming, rental and purchase services in a country (movies and TV), for "My services"."""
    return availability.providers(region.upper())


@app.get("/titles/{media_type}/{tmdb_id}/availability", response_model=Availability)
def title_availability(
    media_type: Literal["movie", "tv"],
    tmdb_id: int,
    region: str = Query(..., pattern=REGION),
    authorization: str | None = Header(None),
):
    """Where to watch a title in a country. Looked up again when the saved data is over 24 hours old."""
    token = bearer_token(authorization)
    supabase_rest.verify_token(token)
    title_id = f"{media_type}-{tmdb_id}"
    row = availability.refresh(token, [title_id], region.upper()).get(title_id)
    return row or {"title_id": title_id, "region": region.upper()}


# Four sets of 30 at most.
MAX_EXCLUDE = 120


@app.get("/recommendations", response_model=Recommendations)
def get_recommendations(
    authorization: str | None = Header(None),
    limit: int = Query(12, ge=1, le=30),
    format: tmdb.TitleType | None = Query(None, description="Only this format (default: a balanced mix)."),
    exclude: str = Query("", description="Comma-separated title ids to leave out, e.g. picks already shown."),
    available_only: bool = Query(False, description="Only titles streaming on the user's services (Watch tonight)."),
    debug: bool = False,
):
    """The signed-in user's recommendations. Needs their Supabase access token."""
    excluded = split_list(exclude)
    if len(excluded) > MAX_EXCLUDE:
        raise HTTPException(status_code=422, detail=f"exclude can list at most {MAX_EXCLUDE} titles")
    result = recommend.recommendations(bearer_token(authorization), limit, format, excluded, available_only)
    return result if debug else {**result, "debug": None}
