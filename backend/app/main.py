"""AfterCredits API. Run from backend/: uvicorn app.main:app --reload --port 8000"""

from __future__ import annotations

import logging
import os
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

from . import recommend, series, supabase_rest, timing, tmdb  # noqa: E402  (needs the env loaded first)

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
    # Specific series to refresh (e.g. the watchlist, or the title open in the log panel).
    # Leave out to refresh the user's followed series (status watching).
    title_ids: list[str] | None = None
    # Refresh even if the data is less than 12 hours old.
    force: bool = False


class RefreshResult(BaseModel):
    checked: int
    refreshed: list[str]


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


class Recommendation(BaseModel):
    title: Title
    score: float
    reasons: list[str]
    is_exploration: bool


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
    """Refreshes TMDB episode data (older than 12 hours) for the signed-in user's
    series/anime they're watching, or for the given title_ids."""
    token = bearer_token(authorization)
    with timing.track() as t:
        try:
            user_id = supabase_rest.verify_token(token)
            body = body or RefreshRequest()
            ids = body.title_ids if body.title_ids is not None else series.followed_series(token, user_id)
            return {"checked": len(ids), "refreshed": series.refresh(token, ids, force=body.force)}
        finally:
            log.info("refresh-followed timing: %s", t.summary())


@app.get("/recommendations", response_model=Recommendations)
def get_recommendations(
    authorization: str | None = Header(None),
    limit: int = Query(12, ge=1, le=30),
    format: tmdb.TitleType | None = Query(None, description="Only this format (default: a balanced mix)."),
    debug: bool = False,
):
    """The signed-in user's recommendations. Needs their Supabase access token."""
    result = recommend.recommendations(bearer_token(authorization), limit, format)
    return result if debug else {**result, "debug": None}
