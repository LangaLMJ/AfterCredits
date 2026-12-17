"""'Show me different picks': the exclude list and the 7-day rule for skipped titles."""

from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from app import main, recommend
from tests.test_taste_reset import fake_tmdb, user  # noqa: F401  (fixture)

NOW = datetime.now(timezone.utc)
LOVED = ("movie-1", "loved", NOW - timedelta(days=3))


def skip(title_id: str, days_ago: float) -> dict:
    return {"title_id": title_id, "skipped_at": (NOW - timedelta(days=days_ago)).isoformat()}


def ids(result: dict) -> list[str]:
    return [f"{i['title']['media_type']}-{i['title']['tmdb_id']}" for i in result["items"]]


def test_excluded_titles_make_room_for_the_next_ones(fake_tmdb):  # noqa: F811
    first = ids(recommend._compute("t", user(None, LOVED), 12, "movie"))
    second = ids(recommend._compute("t", user(None, LOVED), 12, "movie", set(first)))
    assert len(first) == len(second) == 12
    assert not set(first) & set(second)
    # Only what's excluded changes: the rest keep their order.
    third = ids(recommend._compute("t", user(None, LOVED), 12, "movie", set(first[:3])))
    assert third[:9] == first[3:]


def test_titles_skipped_twice_are_hidden_for_7_days():
    skips = [
        skip("movie-2", 1), skip("movie-2", 2),  # twice, recently: hidden
        skip("movie-3", 1),  # once: still shown
        skip("movie-4", 8), skip("movie-4", 9),  # twice, but over a week ago
        skip("movie-5", 6.9), skip("movie-5", 30),  # second skip 6.9 days ago
    ]
    assert recommend.skipped_titles(skips, NOW) == {"movie-2", "movie-5"}


def test_skips_from_before_a_taste_reset_do_not_count():
    skips = [skip("movie-2", 1), skip("movie-2", 3)]
    assert recommend.skipped_titles(skips, NOW, reset_at=NOW - timedelta(days=2)) == set()


def test_skipped_titles_are_left_out_of_recommendations(fake_tmdb, monkeypatch):  # noqa: F811
    recommend._cache.clear()
    data = user(None, LOVED)
    monkeypatch.setattr(recommend.supabase_rest, "verify_token", lambda _t: "u1")
    monkeypatch.setattr(recommend, "_load_user", lambda _t, _u: data)
    before = ids(recommend.recommendations("t", 12, "movie"))
    data["skips"] = [skip(before[0], 1), skip(before[0], 2), skip(before[1], 1)]
    after = ids(recommend.recommendations("t", 12, "movie"))  # not the cached result
    assert before[0] not in after and before[1] in after
    excluded = ids(recommend.recommendations("t", 12, "movie", set(after)))
    assert not set(excluded) & set(after)


def test_endpoint_reads_the_exclude_list(monkeypatch):
    calls = []
    monkeypatch.setattr(main.recommend, "recommendations", lambda *a: calls.append(a) or {"engine_version": "v", "items": []})
    main.get_recommendations("Bearer t", 12, None, " movie-1, tv-2 ,,", False)
    assert calls[0][3] == {"movie-1", "tv-2"}
    with pytest.raises(HTTPException) as err:
        main.get_recommendations("Bearer t", 12, None, ",".join(f"movie-{n}" for n in range(121)), False)
    assert err.value.status_code == 422
