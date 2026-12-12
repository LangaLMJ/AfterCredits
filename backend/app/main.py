"""AfterCredits API. Run from backend/: uvicorn app.main:app --reload --port 8000"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

from . import tmdb  # noqa: E402  (needs the env loaded first)

app = FastAPI(title="AfterCredits API")

app.add_middleware(
    CORSMiddleware,
    # Any localhost port, so the Vite dev server works whichever port it picks.
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_origins=[o.strip() for o in os.getenv("CORS_ORIGINS", "").split(",") if o.strip()],
    allow_methods=["GET"],
    allow_headers=["*"],
)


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


@app.get("/titles/{media_type}/{tmdb_id}", response_model=Title)
def title_details(media_type: Literal["movie", "tv"], tmdb_id: int):
    return tmdb.details(media_type, tmdb_id)
