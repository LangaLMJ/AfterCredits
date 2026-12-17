"""The title page's data, on fake TMDB responses. Run from backend/: pytest"""

import pytest

from app import main, tmdb

PERSON = {"name": "A", "profile_path": "/a.jpg"}


@pytest.fixture
def calls(monkeypatch):
    """Serves `calls.responses`, and keeps every title request."""

    class Calls(list):
        responses: dict = {}

    calls = Calls()

    def get(path, params=None):
        if path.startswith("/genre/"):
            return {"genres": [{"id": 18, "name": "Drama"}]}
        calls.append((path, params))
        if path not in calls.responses:
            raise tmdb.TitleNotFound("Title not found.")
        return calls.responses[path]

    monkeypatch.setattr(tmdb, "_get", get)
    return calls


def full(media, id_, country=None):
    return main.FullTitle.model_validate(main.full_title(media, id_, country)).model_dump()


def test_movie(calls):
    movie = {
        "id": 1, "title": "Film", "genres": [{"id": 18, "name": "Drama"}], "release_date": "2026-11-06", "runtime": 136,
        "overview": "Plot.", "backdrop_path": "/b.jpg", "original_language": "en",
        "belongs_to_collection": {"id": 5, "name": "Film Collection", "poster_path": None},
        "production_companies": [{"id": 7, "name": "Studio", "logo_path": None}],
        "credits": {
            "cast": [{"id": i, "name": f"P{i}", "character": f"C{i}", "order": i, "profile_path": None} for i in range(15, 0, -1)]
            + [{"id": 1, "name": "P1", "character": "Second part", "order": 40}],
            "crew": [{"id": 9, "name": "Dir", "job": "Director"}, {"id": 8, "name": "Wri", "job": "Writer"}],
        },
        "keywords": {"keywords": [{"id": 3, "name": "heist"}]},
        "release_dates": {"results": [{"iso_3166_1": "ZA", "release_dates": [{"type": 3, "release_date": "2027-01-01T00:00:00.000Z"}]}]},
        "recommendations": {"results": [{"id": 100 + i, "title": "R", "genre_ids": [18], "media_type": "movie"} for i in range(20)]},
    }
    calls.responses = {"/movie/1": movie}
    title = full("movie", 1, "za")
    assert len(calls) == 1
    assert (title["release_date"], title["runtime"], title["overview"]) == ("2027-01-01", 136, "Plot.")
    assert [(p["name"], p["character"]) for p in title["cast"]] == [(f"P{i}", f"C{i}") for i in range(1, 11)]
    assert title["directors"] == [{"id": 9, "name": "Dir"}]
    assert title["collection"] == {"id": 5, "name": "Film Collection"}
    assert (title["companies"], title["keywords"]) == ([{"id": 7, "name": "Studio"}], [{"id": 3, "name": "heist"}])
    assert len(title["recommendations"]) == 12
    assert title["recommendations"][0]["genres"] == ["Drama"]
    assert full("movie", 1, "US")["release_date"] == "2026-11-06"  # no date there: the main one


def test_series_list_the_whole_shows_cast(calls):
    roles = [{"character": "Guest", "episode_count": 1}, {"character": "Boss", "episode_count": 90}]
    calls.responses = {
        "/tv/2": {
            "id": 2, "name": "Show", "genres": [], "first_air_date": "2005-03-24", "number_of_seasons": 9, "number_of_episodes": 186,
            "created_by": [{"id": 4, "name": "Maker"}], "aggregate_credits": {"cast": [{**PERSON, "id": 1, "order": 0, "roles": roles}]},
            "keywords": {"results": [{"id": 3, "name": "office"}]},
        }
    }
    title = full("tv", 2)
    assert "aggregate_credits" in calls[0][1]["append_to_response"]
    assert (title["number_of_seasons"], title["number_of_episodes"], title["runtime"]) == (9, 186, None)
    assert title["cast"] == [{"id": 1, "name": "A", "character": "Boss", "photo_url": f"{tmdb.PROFILE_BASE}/a.jpg"}]
    assert (title["creators"], title["directors"]) == ([{"id": 4, "name": "Maker"}], [])
    assert title["keywords"] == [{"id": 3, "name": "office"}]


def test_sparse_and_missing_titles(calls):
    calls.responses = {"/movie/3": {"id": 3, "title": "Bare", "genres": []}}
    title = full("movie", 3)
    assert (title["release_date"], title["release_date_precision"], title["overview"]) == (None, "none", None)
    assert title["cast"] == title["recommendations"] == []
    with pytest.raises(tmdb.TitleNotFound):
        full("movie", 99)


def test_rereleases_dont_replace_the_original_date(calls):
    local = {"iso_3166_1": "ZA", "release_dates": [{"type": 3, "release_date": "2021-12-08T00:00:00.000Z"}]}
    calls.responses = {"/movie/603": {"id": 603, "title": "The Matrix", "genres": [], "release_date": "1999-03-31", "release_dates": {"results": [local]}}}
    assert full("movie", 603, "ZA")["release_date"] == "1999-03-31"
