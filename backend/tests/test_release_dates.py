"""Release dates from TMDB, on fake data. Run from backend/: pytest"""

import pytest

from app import supabase_rest, series, tmdb


@pytest.mark.parametrize(
    "value, expected",
    [
        ("2026-12-18", ("2026-12-18", "day")),
        ("2027", ("2027-12-31", "year")),
        ("2027-00-00", ("2027-12-31", "year")),
        ("", (None, "none")),
        (None, (None, "none")),
    ],
)
def test_precision(value, expected):
    assert tmdb.parse_release_date(value) == expected


def country(code, *releases):
    return {"iso_3166_1": code, "release_dates": [{"type": t, "release_date": f"{d}T00:00:00.000Z"} for t, d in releases]}


def test_country_dates_prefer_theatrical_or_digital():
    assert tmdb.country_release_dates(
        [
            country("US", (1, "2026-09-04"), (2, "2026-11-06"), (3, "2027-01-08"), (4, "2027-02-01"), (5, "2027-03-01")),
            country("GB", (4, "2026-12-01"), (3, "2026-12-20")),
            country("DE", (5, "2027-04-01"), (6, "2027-03-01")),
            country("IT", (1, "2026-09-01")),  # only a festival: the main date is used
        ]
    ) == {"US": "2027-01-08", "GB": "2026-12-01", "DE": "2027-03-01"}


def test_details(monkeypatch):
    raw = {"id": 1, "genres": [], "release_date": "2026-11-06", "release_dates": {"results": [country("ZA", (3, "2027-01-01"))]}}
    monkeypatch.setattr(tmdb, "_get", lambda path, params: raw if path.startswith("/movie") else {"id": 2, "genres": [], "first_air_date": "2027-02-03"})
    film, show = tmdb.details("movie", 1), tmdb.details("tv", 2)
    assert (film["release_date"], film["release_dates"]) == ("2026-11-06", {"ZA": "2027-01-01"})
    assert (show["release_date"], show["release_date_precision"]) == ("2027-02-03", "day")


def test_titles_saved_before_release_dates_are_refreshed_early(monkeypatch):
    now = series.datetime.now(series.timezone.utc).isoformat()
    rows = [
        {"title_id": "movie-1", "tmdb_refreshed_at": now, "release_date_precision": None},
        {"title_id": "movie-2", "tmdb_refreshed_at": now, "release_date_precision": "none"},
    ]
    monkeypatch.setattr(supabase_rest, "select", lambda *_: rows)
    monkeypatch.setattr(supabase_rest, "upsert", lambda *_, **__: None)
    monkeypatch.setattr(tmdb, "details", lambda *_: {"release_date": None, "release_date_precision": "none"})
    assert series.refresh("t", ["movie-1", "movie-2"]) == ["movie-1"]
