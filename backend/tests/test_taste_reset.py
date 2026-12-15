"""Tests for "Reset learned taste", on fake data. Run from backend/: pytest"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from app import engine, recommend
from app.engine import Entry, TitleInfo, TrailerView

NOW = datetime.now(timezone.utc)
RESET = NOW - timedelta(days=10)
BEFORE = RESET - timedelta(days=1)
AFTER = RESET + timedelta(days=1)

TITLES = {
    "movie-1": TitleInfo("movie-1", "Old", "movie", genres=["Horror"]),
    "movie-2": TitleInfo("movie-2", "New", "movie", genres=["Comedy"]),
}


def profile_of(*entries: Entry, views=()) -> engine.Profile:
    return engine.build_profile(list(entries), TITLES, NOW, views, RESET)


# --- Engine -------------------------------------------------------------------
def test_entries_before_the_reset_do_not_affect_the_profile():
    old = Entry("movie-1", BEFORE, opinion="loved", status="finished", is_rewatch=True)
    new = Entry("movie-2", AFTER, opinion="liked")
    profile = profile_of(old, new)
    assert "genre:horror" not in profile.weights
    assert profile.evidence["genre:horror"] == 0
    assert profile.weights == profile_of(new).weights
    assert engine.seed_titles(profile) == ["movie-2"]


def test_feedback_and_trailers_before_the_reset_are_ignored():
    feedback = Entry("movie-1", BEFORE, source="feedback", feedback="more_like_this")
    assert profile_of(feedback, views=[TrailerView("movie-1", 60, BEFORE)]).weights == {}
    assert profile_of(views=[TrailerView("movie-1", 60, AFTER)]).weights["genre:horror"] > 0


def test_watched_when_counts_by_when_the_row_was_created():
    assert profile_of(Entry("movie-1", BEFORE, opinion="liked", watched_when="recent")).weights == {}
    assert profile_of(Entry("movie-1", AFTER, opinion="liked", watched_when="years_ago")).weights["genre:horror"] > 0


def test_titles_logged_or_hidden_before_the_reset_are_still_excluded():
    profile = profile_of(
        Entry("movie-1", BEFORE, opinion="loved"),
        Entry("movie-2", BEFORE, source="feedback", feedback="not_interested"),
    )
    for title in TITLES.values():
        assert engine.is_excluded(title, profile, set(), {"movie"}, set())


def test_without_a_reset_everything_counts():
    old = Entry("movie-1", BEFORE, opinion="loved")
    assert engine.build_profile([old], TITLES, NOW).weights["genre:horror"] > 0


# --- Request ------------------------------------------------------------------
def user(reset_at: datetime | None, *log: tuple[str, str, datetime], impressions=()) -> dict:
    return {
        "profile": {"formats": ["movie", "anime"], "taste_reset_at": reset_at and reset_at.isoformat()},
        "log": [
            {"id": i, "title_id": tid, "opinion": opinion, "source": "log", "created_at": at.isoformat()}
            for i, (tid, opinion, at) in enumerate(log)
        ],
        "watchlist": [],
        "impressions": list(impressions),
        "trailers": [],
    }


@pytest.fixture
def fake_tmdb(monkeypatch):
    def item(n: int, kind: str) -> dict:
        return {
            "tmdb_id": n, "media_type": "movie", "type": kind, "name": f"T{n}", "year": 2000, "poster_url": None,
            "genres": ["Drama"], "original_language": "en", "origin_country": [], "vote_count": 1000,
        }

    def rows(_token, ids):
        return {
            i: {"title_id": i, "name": i, "kind": "anime" if int(i[6:]) >= 100 else "movie", "genres": ["Drama"]}
            for i in ids
        }

    monkeypatch.setattr(recommend, "load_features", rows)
    monkeypatch.setattr(recommend.tmdb, "related", lambda *_: [])
    monkeypatch.setattr(
        recommend.tmdb, "popular",
        lambda f, extended=False: [item(n + (100 if f == "anime" else 0), f) for n in range(1, 31)],
    )


def test_old_titles_stay_out_of_fresh_recommendations(fake_tmdb):
    result = recommend._compute("t", user(RESET, ("movie-1", "loved", BEFORE), ("movie-2", "liked", AFTER)), 60, None)
    ids = {i["title"]["tmdb_id"] for i in result["items"]}
    assert ids and not ids & {1, 2}
    assert not any("movie-1" in r for i in result["items"] for r in i["reasons"])


def test_engagement_and_minimums_ignore_what_came_before_the_reset(fake_tmdb):
    def debug(reset_at):
        ignored = [{"title_kind": "anime", "outcome": None, "shown_at": BEFORE.isoformat()}] * 10
        log = [("movie-101", "loved", BEFORE), ("movie-2", "liked", AFTER)]
        return recommend._compute("t", user(reset_at, *log, impressions=ignored), 12, None)["debug"]["anime"]

    assert debug(None)["minimum"] == engine.FORMAT_MIN_SLOTS_IGNORED
    assert debug(None)["engagement"] > 0
    assert debug(RESET)["minimum"] == engine.FORMAT_MIN_SLOTS
    assert debug(RESET)["engagement"] == 0


def test_nothing_logged_since_the_reset_is_like_a_new_user(fake_tmdb):
    assert recommend._compute("t", user(RESET, ("movie-1", "loved", BEFORE)), 12, None)["items"] == []


def test_reset_changes_the_cache_fingerprint():
    prints = {recommend._fingerprint(user(at), 12, None) for at in (None, BEFORE, RESET)}
    assert len(prints) == 3
