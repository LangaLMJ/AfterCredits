"""Where to watch: the region filter, "Watch tonight" (available_only) and now_on_service.
Run from backend/: pytest"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from app import availability, main, recommend, supabase_rest, tmdb
from tests.test_notifications import TODAY, build, day, stamp
from tests.test_taste_reset import fake_tmdb, user  # noqa: F401  (fixture)

NETFLIX, PRIME, APPLE = 8, 119, 2


def offer(provider: int, priority: int = 1) -> dict:
    return {"provider_id": provider, "provider_name": f"P{provider}", "display_priority": priority}


# --- Region filter -----------------------------------------------------------------------
def test_only_the_users_region_is_kept():
    raw = {
        "id": 1,
        "results": {
            "US": {"link": "https://www.themoviedb.org/movie/1/watch?locale=US", "flatrate": [offer(PRIME)]},
            "ZA": {
                "link": "https://www.themoviedb.org/movie/1/watch?locale=ZA",
                "flatrate": [offer(PRIME, 5), offer(NETFLIX, 1)],
                "rent": [offer(APPLE)],
                "buy": [offer(APPLE)],
            },
        },
    }
    row = availability.parse(raw, "ZA")
    assert row == {
        "region": "ZA",
        "flatrate": [NETFLIX, PRIME],  # TMDB's display order
        "free": [],
        "ads": [],
        "rent": [APPLE],
        "buy": [APPLE],
        "tmdb_watch_link": "https://www.themoviedb.org/movie/1/watch?locale=ZA",
    }
    assert availability.parse(raw, "GB") == {
        "region": "GB", "flatrate": [], "free": [], "ads": [], "rent": [], "buy": [], "tmdb_watch_link": None
    }


def test_providers_merge_movies_and_tv_for_the_region(monkeypatch):
    calls = []

    def get(path, params=None):
        calls.append((path, params))
        tv = path.endswith("/tv")
        return {
            "results": [
                {"provider_id": NETFLIX, "provider_name": "Netflix", "logo_path": "/n.jpg", "display_priority": 9,
                 "display_priorities": {"ZA": 0 if tv else 3}},
                {"provider_id": APPLE if tv else PRIME, "provider_name": "Apple TV" if tv else "Prime Video",
                 "logo_path": None, "display_priority": 4, "display_priorities": {}},
            ]
        }

    monkeypatch.setattr(availability, "_providers", tmdb.TTLCache(60))
    monkeypatch.setattr(tmdb, "_get", get)
    listed = availability.providers("ZA")
    assert [(p["id"], p["display_priority"]) for p in listed] == [(NETFLIX, 0), (APPLE, 4), (PRIME, 4)]
    assert listed[0]["logo_url"] == "https://image.tmdb.org/t/p/w92/n.jpg"
    assert {params["watch_region"] for _, params in calls} == {"ZA"}
    availability.providers("ZA")
    assert len(calls) == 2  # cached for a day


def test_only_subscription_free_and_ads_count_as_on_a_service():
    row = {"flatrate": [NETFLIX], "free": [], "ads": [PRIME], "rent": [APPLE], "buy": [APPLE]}
    assert availability.available_on(row, {NETFLIX, PRIME, APPLE}) == [NETFLIX, PRIME]
    assert availability.available_on(row, {APPLE}) == []
    assert availability.available_on(None, {NETFLIX}) == []


def test_when_a_service_first_had_the_title():
    old = {"flatrate": [NETFLIX], "offer_since": {"8": "2026-11-01"}}
    new = {"flatrate": [NETFLIX], "ads": [PRIME]}
    assert availability.since(old, new, TODAY) == {"8": "2026-11-01", "119": str(TODAY)}
    # The first check can't tell what's new.
    assert availability.since(None, new, TODAY) == {"8": None, "119": None}


class FakeCache:
    def __init__(self, rows=()):
        self.rows = {(r["title_id"], r["region"]): r for r in rows}

    def select(self, _token, table, params):
        assert table == "title_availability"
        region = params["region"].removeprefix("eq.")
        wanted = params["title_id"].removeprefix("in.(").removesuffix(")").split(",")
        return [r for (tid, reg), r in self.rows.items() if reg == region and tid in wanted]

    def upsert(self, _token, table, rows, on_conflict):
        assert (table, on_conflict) == ("title_availability", "title_id,region")
        for r in rows:
            self.rows[(r["title_id"], r["region"])] = r


def test_refresh_saves_only_the_region_and_waits_a_day(monkeypatch):
    now = datetime.now(timezone.utc)
    cache = FakeCache([
        {"title_id": "movie-1", "region": "ZA", "flatrate": [PRIME], "checked_at": (now - timedelta(hours=2)).isoformat()},
        {"title_id": "tv-2", "region": "ZA", "flatrate": [PRIME], "offer_since": {"119": None},
         "checked_at": (now - timedelta(hours=30)).isoformat()},
    ])
    fetched = []

    def get(path, params=None):
        fetched.append(path)
        return {"results": {"ZA": {"flatrate": [offer(NETFLIX)]}, "US": {"flatrate": [offer(APPLE)]}}}

    monkeypatch.setattr(supabase_rest, "select", cache.select)
    monkeypatch.setattr(supabase_rest, "upsert", cache.upsert)
    monkeypatch.setattr(tmdb, "_get", get)
    rows = availability.refresh("t", ["movie-1", "tv-2", "movie-3", "bad-id"], "ZA")
    assert sorted(fetched) == ["/movie/3/watch/providers", "/tv/2/watch/providers"]  # movie-1 is fresh
    assert rows["movie-1"]["flatrate"] == [PRIME]
    assert rows["tv-2"]["flatrate"] == [NETFLIX]
    assert {k[1] for k in cache.rows} == {"ZA"}
    assert cache.rows[("tv-2", "ZA")]["offer_since"] == {"8": datetime.now(timezone.utc).date().isoformat()}
    assert cache.rows[("movie-3", "ZA")]["offer_since"] == {"8": None}  # first look


# --- now_on_service ------------------------------------------------------------------------
def on_service(offer_since, flatrate=(NETFLIX,), added=-10, services=(NETFLIX,), prefs=None, rent=()):
    row = {"title_id": "movie-1", "flatrate": list(flatrate), "rent": list(rent), "offer_since": offer_since}
    rows = build(
        watchlist=[{"title_id": "movie-1", "created_at": stamp(added)}],
        prefs=prefs,
        where={"movie-1": row},
        services=set(services),
    )
    return [(r["type"], r["title_id"], r["provider_id"], r["event_date"]) for r in rows]


def test_watchlist_title_now_on_a_service():
    assert on_service({"8": str(day(-2))}) == [("now_on_service", "movie-1", NETFLIX, str(day(-2)))]


@pytest.mark.parametrize(
    "kwargs",
    [
        {"offer_since": {"8": None}},  # already there when we first looked
        {"offer_since": {"8": str(day(-12))}},  # there before it went on the watchlist
        {"offer_since": {"8": str(day(-40)), "x": None}, "added": -60},  # too long ago
        {"offer_since": {"8": str(day(-2))}, "services": (PRIME,)},  # not one of their services
        {"offer_since": {"2": str(day(-2))}, "flatrate": (), "rent": (APPLE,), "services": (APPLE,)},  # rent only
        {"offer_since": {"8": str(day(-2))}, "flatrate": ()},  # left the service again
        {"offer_since": {"8": str(day(-2))}, "prefs": {"now_on_service": False}},
    ],
)
def test_no_now_on_service(kwargs):
    assert on_service(**kwargs) == []


def test_each_service_is_its_own_notification():
    rows = on_service({"8": str(day(-1)), "119": str(day(-3))}, flatrate=(NETFLIX, PRIME), services=(NETFLIX, PRIME))
    assert [r[2] for r in rows] == [NETFLIX, PRIME]


def test_without_availability_data_nothing_changes():
    assert build(watchlist=[{"title_id": "movie-1", "created_at": stamp(-10)}]) == []


# --- Watch tonight: available_only --------------------------------------------------------
LOVED = ("movie-1", "loved", datetime.now(timezone.utc) - timedelta(days=3))


def ranked(result):
    return [(f"movie-{i['title']['tmdb_id']}", i["score"]) for i in result["items"]]


@pytest.fixture
def streaming(fake_tmdb, monkeypatch):  # noqa: F811
    """movie-N is on Netflix in ZA when N is even, and only to rent otherwise."""
    looked_up = []

    def refresh(_token, ids, region, **_):
        assert region == "ZA"
        looked_up.extend(ids)
        return {
            t: {"title_id": t, "flatrate": [NETFLIX] if int(t[6:]) % 2 == 0 else [], "rent": [APPLE]} for t in ids
        }

    monkeypatch.setattr(availability, "refresh", refresh)
    return looked_up


def me(services=(NETFLIX,), country="ZA"):
    data = user(None, LOVED)
    data["profile"] |= {"services": list(services), "country": country}
    return data


def test_available_only_keeps_titles_on_the_users_services_without_changing_scores(streaming):
    everything = dict(ranked(recommend._compute("t", me(), 30, "movie")))
    tonight = ranked(recommend._compute("t", me(), 12, "movie", available_only=True))
    assert len(tonight) == 12
    assert all(int(tid[6:]) % 2 == 0 for tid, _ in tonight)
    assert all(score == everything[tid] for tid, score in tonight if tid in everything)
    assert [s for _, s in tonight] == sorted((s for _, s in tonight), reverse=True)


def test_available_only_needs_services_and_a_country(streaming):
    assert recommend._compute("t", me(services=()), 12, "movie", available_only=True)["items"] == []
    assert recommend._compute("t", me(country=""), 12, "movie", available_only=True)["items"] == []
    assert streaming == []  # nothing was looked up


def test_rent_and_buy_are_not_watch_tonight(streaming):
    assert recommend._compute("t", me(services=(APPLE,)), 12, "movie", available_only=True)["items"] == []


def test_available_only_is_cached_separately(streaming):
    prints = {recommend._fingerprint(me(), 12, None, set(), flag) for flag in (False, True)}
    assert len(prints) == 2
    assert recommend._fingerprint(me(services=(PRIME,)), 12, None) != recommend._fingerprint(me(), 12, None)


def test_endpoint_passes_available_only(monkeypatch):
    calls = []
    monkeypatch.setattr(main.recommend, "recommendations", lambda *a: calls.append(a) or {"engine_version": "v", "items": []})
    main.get_recommendations("Bearer t", 12, None, "", True, False)
    assert calls[0][4] is True
