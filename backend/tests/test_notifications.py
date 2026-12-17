"""Tests for in-app notifications, on fake data. Run from backend/: pytest"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import pytest

from app import main, notifications, supabase_rest, tmdb

TODAY = date(2026, 12, 20)


def day(offset: int) -> date:
    return TODAY + timedelta(days=offset)


def stamp(offset: int) -> str:
    return f"{day(offset)}T09:00:00+00:00"


def entry(logged=-10, at=(1, 5), **extra):
    season, episode = at or (None, None)
    return {"title_id": "tv-1", "season_number": season, "episode_number": episode, "created_at": stamp(logged), **extra}


def show(last=(1, 6), aired=-1, seasons=(), **extra):
    """`seasons`: (number, premiere offset) pairs."""
    return {
        "title_id": "tv-1",
        "last_aired_season": last and last[0],
        "last_aired_episode": last and last[1],
        "last_aired_date": str(day(aired)) if last else None,
        "seasons": [{"season_number": n, "air_date": str(day(d))} for n, d in seasons],
        **extra,
    }


def saved(row, created=-1):
    """A notification that's already in the database."""
    return {**row, "created_at": stamp(created)}


def episode_row(last, aired=-1):
    return {"type": "new_episode", "title_id": "tv-1", "season_number": last[0], "episode_number": last[1], "event_date": str(day(aired))}


def build(watching=(), watchlist=(), titles=(), prefs=None, existing=(), today=TODAY, episodes=None, **extra):
    """`episodes`: {season: {episode: air date offset}}."""
    return notifications.build(
        list(watching),
        list(watchlist),
        {t["title_id"]: t for t in titles},
        prefs,
        list(existing),
        today,
        lambda _, season: {n: day(d) for n, d in (episodes or {}).get(season, {}).items()},
        **extra,
    )


def brief(rows):
    return [(r["type"], r["season_number"], r["episode_number"], r["episode_count"]) for r in rows]


# --- new_episode ----------------------------------------------------------------
def test_new_episode():
    rows = build([entry()], titles=[show()])
    assert brief(rows) == [("new_episode", 1, 6, 1)]
    assert rows[0]["event_date"] == str(day(-1))


@pytest.mark.parametrize(
    "watching, title",
    [
        (entry(at=(1, 6)), show()),  # caught up
        (entry(at=None, caught_up_season=1, caught_up_episode=6), show()),  # caught up, without an exact episode
        (entry(logged=-2), show(aired=-5)),  # aired before they logged it: they're just behind
        (entry(logged=-90), show(aired=-30)),  # too long ago
        (entry(), show(last=None)),  # nothing has aired
    ],
)
def test_no_new_episode(watching, title):
    assert build([watching], titles=[title]) == []


def test_episode_airing_the_day_they_logged():
    assert brief(build([entry(logged=-1)], titles=[show()])) == [("new_episode", 1, 6, 1)]
    assert build([entry(logged=-1, at=None)], titles=[show()]) == []  # position unknown: may have seen it


def test_several_new_episodes_are_grouped():
    """Only episodes aired since the log entry count, not older ones they haven't watched."""
    episodes = {1: {4: -40, 5: -33, 6: -26, 7: -8, 8: -8, 9: -1, 10: 6}}
    rows = build([entry(at=(1, 4))], titles=[show(last=(1, 9))], episodes=episodes)
    assert brief(rows) == [("new_episode", 1, 9, 3)]


def test_grouping_spans_seasons():
    episodes = {1: {9: -12, 10: -9}, 2: {1: -2, 2: -1, 3: 5}}
    rows = build([entry()], titles=[show(last=(2, 2))], episodes=episodes)
    assert brief(rows) == [("new_episode", 2, 2, 3)]


def test_one_notification_per_show_per_day():
    """A second episode on the same day waits, then is announced without the first."""
    title, episodes = show(last=(1, 7), aired=0), {1: {6: 0, 7: 0}}
    first = saved(episode_row((1, 6), aired=0), created=0)
    assert build([entry()], titles=[title], existing=[first], episodes=episodes) == []
    tomorrow = build([entry()], titles=[title], existing=[first], episodes=episodes, today=day(1))
    assert brief(tomorrow) == [("new_episode", 1, 7, 1)]


# --- new_season -----------------------------------------------------------------
def test_new_season_starts_then_is_out():
    title = show(last=(1, 10), aired=-60, seasons=[(1, -200), (2, 7)])
    watching = entry(at=(1, 10))
    starts = build([watching], titles=[title])
    assert brief(starts) == [("new_season", 2, None, 1)]
    assert starts[0]["event_date"] == str(day(7))
    out = build([watching], titles=[title], existing=[saved(starts[0], 0)], today=day(7))
    assert brief(out) == [("new_season", 2, notifications.PREMIERE, 1)]


def test_season_from_the_next_episode():
    title = show(last=(1, 10), aired=-60, next_episode_season=2, next_episode_number=1, next_episode_date=str(day(3)))
    assert brief(build([entry(at=(1, 10))], titles=[title])) == [("new_season", 2, None, 1)]


@pytest.mark.parametrize(
    "at, seasons",
    [
        ((1, 10), [(2, 8)]),  # more than 7 days away
        ((2, 1), [(2, -1)]),  # already watching it
        ((1, 10), [(2, -30)]),  # an old season they haven't reached
        (None, [(2, -15)]),  # premiered before they logged the show, position unknown
    ],
)
def test_no_new_season(at, seasons):
    assert build([entry(at=at)], titles=[show(last=None, seasons=seasons)]) == []


def test_a_season_released_at_once_is_one_notification():
    title = show(last=(2, 8), aired=-1, seasons=[(1, -300), (2, -1)])
    episodes = {2: {n: -1 for n in range(1, 9)}}
    rows = build([entry(at=(1, 10))], titles=[title], episodes=episodes)
    assert brief(rows) == [("new_season", 2, 1, 1)]
    # Still true the next day, and a later episode is announced on its own.
    existing = [saved(rows[0], 0)]
    assert build([entry(at=(1, 10))], titles=[title], existing=existing, episodes=episodes, today=day(1)) == []
    weekly = show(last=(2, 9), aired=6, seasons=[(2, -1)])
    episodes[2][9] = 6
    later = build([entry(at=(1, 10))], titles=[weekly], existing=existing, episodes=episodes, today=day(6))
    assert brief(later) == [("new_episode", 2, 9, 1)]


# --- watchlist_release ----------------------------------------------------------
@pytest.mark.parametrize("title_id", ["movie-1", "tv-1"])
@pytest.mark.parametrize(
    "added, released, expected",
    [
        (-10, 0, True),
        (-10, -3, True),
        (-10, 1, False),  # not out yet
        (-2, -3, False),  # already out when added
        (-90, -30, False),  # too long ago
        (-10, None, False),  # no date
    ],
)
def test_watchlist_release(title_id, added, released, expected):
    title = {"title_id": title_id, "release_date": None if released is None else str(day(released)), "release_date_precision": "day"}
    rows = build(watchlist=[{"title_id": title_id, "created_at": stamp(added)}], titles=[title])
    assert brief(rows) == ([("watchlist_release", None, None, 1)] if expected else [])


def movie(main, precision="day", **countries):
    return {
        "title_id": "movie-1",
        "release_date": str(day(main)),
        "release_date_precision": precision,
        "release_dates": {country: str(day(offset)) for country, offset in countries.items()},
    }


def released(title, **extra):
    return [r["event_date"] for r in build(watchlist=[{"title_id": "movie-1", "created_at": stamp(-10)}], titles=[title], **extra)]


def test_watchlist_release_uses_the_users_country():
    title = movie(-3, ZA=5, US=-1)
    assert released(title, country="ZA") == []  # out elsewhere, not here yet
    assert released(title, country="ZA", today=day(5)) == [str(day(5))]
    assert released(title, country="US") == [str(day(-1))]
    assert released(title, country="FR") == [str(day(-3))]  # no date for France: the main one
    assert released(title) == [str(day(-3))]


def test_watchlist_release_on_the_users_own_day():
    assert released(movie(1)) == []
    assert released(movie(1), local_today=day(1)) == [str(day(1))]  # already tomorrow where they are
    assert released(movie(0), local_today=day(-1)) == []


def test_a_year_is_not_a_release_day():
    assert released(movie(0, precision="year")) == []


# --- Preferences ----------------------------------------------------------------
@pytest.mark.parametrize("off", [None, *notifications.TYPES])
def test_preferences(off):
    prefs = {t: t != off for t in notifications.TYPES}
    rows = build(
        [entry()],
        [{"title_id": "movie-1", "created_at": stamp(-10)}],
        [show(seasons=[(2, 5)]), {"title_id": "movie-1", "release_date": str(day(-1)), "release_date_precision": "day"}],
        prefs,
        where={"movie-1": {"flatrate": [8], "offer_since": {"8": str(day(-1))}}},
        services={8},
    )
    assert {r["type"] for r in rows} == set(notifications.TYPES) - {off}


def test_missing_preferences_count_as_on():
    assert build([entry()], titles=[show()], prefs={"new_season": False}) != []


def test_premiere_is_a_new_episode_when_season_notifications_are_off():
    title = show(last=(2, 1), seasons=[(2, -1)])
    rows = build([entry()], titles=[title], prefs={"new_season": False})
    assert brief(rows) == [("new_episode", 2, 1, 1)]


# --- Through the endpoint, against a fake Supabase -------------------------------------
class FakeSupabase:
    def __init__(self, **tables):
        self.tables = {"titles": [], "notifications": [], "watch_log": [], "watchlist": [], "profiles": [{}], **tables}

    def select(self, _token, table, _params):
        return list(self.tables[table])

    def upsert(self, _token, table, rows, on_conflict):
        for row in rows:
            old = next((r for r in self.tables[table] if r[on_conflict] == row[on_conflict]), None)
            old.update(row) if old else self.tables[table].append(dict(row))

    def insert_new(self, _token, table, rows, on_conflict):
        """Like the unique constraint (nulls not distinct) with "on conflict do nothing"."""
        def key(row):
            return tuple(row[c] for c in on_conflict.split(","))

        added = 0
        for row in rows:
            if key(row) not in {key(r) for r in self.tables[table]}:
                self.tables[table].append({**row, "created_at": datetime.now(timezone.utc).isoformat()})
                added += 1
        return added


@pytest.fixture
def api(monkeypatch):
    now = datetime.now(timezone.utc)
    ago = lambda days: (now - timedelta(days=days)).isoformat()  # noqa: E731
    log_row = {"status": "watching", "source": "log", "season_number": 1, "episode_number": 5}
    db = FakeSupabase(
        watch_log=[
            # Newest first. tv-1 was re-picked after a taste reset, tv-2 is finished.
            {"title_id": "tv-1", "status": None, "source": "onboarding", "created_at": ago(2)},
            {"title_id": "tv-1", **log_row, "created_at": ago(10)},
            {"title_id": "tv-2", **log_row, "status": "finished", "created_at": ago(10)},
        ],
        watchlist=[{"title_id": "movie-1", "created_at": ago(10)}, {"title_id": "tv-3", "created_at": ago(10)}],
    )
    fetched: list[str] = []

    def details(media, number):
        fetched.append(f"{media}-{number}")
        if fetched[-1] == "tv-3":
            raise tmdb.TmdbError("TMDB returned HTTP 500.")
        yesterday = ago(1)[:10]
        aired = {"last_aired_season": 1, "last_aired_episode": 6, "last_aired_date": yesterday} if media == "tv" else {}
        return {"release_date": yesterday, "release_date_precision": "day", **aired}

    for name in ("select", "upsert", "insert_new"):
        monkeypatch.setattr(supabase_rest, name, getattr(db, name))
    monkeypatch.setattr(supabase_rest, "verify_token", lambda _: "user-1")
    monkeypatch.setattr(tmdb, "details", details)
    monkeypatch.setattr(tmdb, "season_episodes", lambda *_: {})

    def post(**body):
        result = main.refresh_followed(main.RefreshRequest(**body), authorization="Bearer t")
        return main.RefreshResult(**result).model_dump()

    post.db, post.fetched = db, fetched
    return post


def test_refresh_covers_watching_and_watchlist_and_never_notifies_twice(api):
    first = api()
    # One title failing on TMDB doesn't stop the others.
    assert first == {"checked": 3, "refreshed": ["tv-1", "movie-1"], "notifications": 2}
    assert {(n["type"], n["title_id"]) for n in api.db.tables["notifications"]} == {
        ("new_episode", "tv-1"),
        ("watchlist_release", "movie-1"),
    }
    assert all(n["user_id"] == "user-1" for n in api.db.tables["notifications"])

    api.fetched.clear()
    again = api()
    assert again["notifications"] == 0
    assert api.fetched == ["tv-3"]  # the rest is less than 12 hours old
    assert len(api.db.tables["notifications"]) == 2


def test_refreshing_given_titles_does_not_notify(api):
    assert api(title_ids=["tv-1"], force=True) == {"checked": 1, "refreshed": ["tv-1"], "notifications": 0}
    assert api.db.tables["notifications"] == []


def test_preferences_are_read_from_the_profile(api):
    api.db.tables["profiles"] = [{"notification_prefs": {"new_episode": False}}]
    api()
    assert [n["type"] for n in api.db.tables["notifications"]] == ["watchlist_release"]
