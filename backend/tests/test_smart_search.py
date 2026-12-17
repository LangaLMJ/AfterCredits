"""Smart search on a fake TMDB. Run from backend/: pytest"""

import pytest
from fastapi import HTTPException

from app import main, smart_search, tmdb
from app.smart_search import parse

ALL = ["movie", "series", "anime"]
MOVIE_GENRES = {28: "Action", 35: "Comedy", 27: "Horror", 18: "Drama", 16: "Animation", 878: "Science Fiction"}
TV_GENRES = {10759: "Action & Adventure", 35: "Comedy", 18: "Drama", 16: "Animation", 10765: "Sci-Fi & Fantasy"}


def movie(id_, name, genres=(18,), year=2010, votes=1000, **extra):
    return {"id": id_, "title": name, "genre_ids": list(genres), "release_date": f"{year}-05-01", "vote_count": votes,
            "original_language": "en", **extra}


def tv(id_, name, genres=(18,), year=2010, votes=1000, **extra):
    return {"id": id_, "name": name, "genre_ids": list(genres), "first_air_date": f"{year}-05-01", "vote_count": votes,
            "original_language": "en", **extra}


class FakeTmdb:
    """Answers from the lists below; anything else is empty. Keeps every call."""

    def __init__(self):
        self.calls = []
        self.search = {}  # (kind, query) → results
        self.discover = {"movie": [], "tv": []}  # or a function of the parameters
        self.paths = {}

    def get(self, path, params=None):
        params = {k: v for k, v in (params or {}).items() if v is not None}
        self.calls.append((path, params))
        if path.startswith("/genre/"):
            names = MOVIE_GENRES if "movie" in path else TV_GENRES
            return {"genres": [{"id": i, "name": n} for i, n in names.items()]}
        if path.startswith("/search/"):
            return {"results": self.search.get((path.split("/")[-1], params["query"].lower()), [])}
        if path.startswith("/discover/"):
            results = self.discover[path.split("/")[-1]]
            results = results(params) if callable(results) else results
            return {"results": results if params.get("page", 1) == 1 else [], "total_results": len(results)}
        if path in self.paths:
            return self.paths[path]
        raise tmdb.TitleNotFound("Title not found.")

    def discovered(self, media):
        """Parameters of the calls that fetched titles (the others only compare or count)."""
        return [p for path, p in self.calls if path == f"/discover/{media}" and "page" in p]


@pytest.fixture
def fake(monkeypatch):
    fake = FakeTmdb()
    monkeypatch.setattr(tmdb, "_get", fake.get)
    return fake


def names(result):
    return [t["name"] for t in result["titles"]]


def labels(result):
    return [c["label"] for c in result["interpretation"]]


BRAD = {"id": 287, "name": "Brad Pitt", "media_type": "person", "popularity": 10.0, "known_for_department": "Acting",
        "profile_path": "/b.jpg", "known_for": [{"title": "Fight Club"}]}


# ---------------------------------------------------------------------------
# Reading the query
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "query, expected",
    [
        ("scary movies", {"genres": ["Horror"], "formats": ["movie"]}),
        ("80s action comedies", {"genres": ["Action", "Comedy"], "decade": 1980}),
        ("1980s films", {"formats": ["movie"], "decade": 1980}),
        ("20s series", {"formats": ["series"], "decade": 2020}),
        ("2000s TV shows", {"formats": ["series"], "decade": 2000}),
        ("rom-coms", {"genres": ["Romance", "Comedy"]}),
        ("Romantic comedies", {"genres": ["Romance", "Comedy"]}),
        ("best sci-fi anime", {"genres": ["Science Fiction"], "formats": ["anime"]}),
        ("superhero movies", {"themes": ["superhero"], "formats": ["movie"]}),
        ("movies with Brad Pitt and George Clooney", {"people": ["brad pitt", "george clooney"], "formats": ["movie"]}),
        ("movies with Brad Pitt from the 90s", {"people": ["brad pitt"], "formats": ["movie"], "decade": 1990}),
        ("series with romance", {"genres": ["Romance"], "formats": ["series"]}),
        ("movies with a sequel", {"franchise": True, "formats": ["movie"]}),
        ("John Wick franchise", {"franchise": True, "subject": "john wick"}),
        ("cliffhanger series", {"subject": "cliffhanger", "formats": ["series"]}),
        ("movies about time travel", {"subject": "time travel", "formats": ["movie"]}),
        ("death note", {"subject": "death note"}),
        ("1917", {"subject": "1917"}),
    ],
)
def test_parse(query, expected):
    parsed = parse(query)
    parsed.loose = False
    assert parsed == smart_search.Parsed(**expected)


# ---------------------------------------------------------------------------
# Searches
# ---------------------------------------------------------------------------
def test_scary_movies(fake):
    fake.discover["movie"] = [movie(1, "The Conjuring", [27])]
    result = smart_search.search("scary movies", ALL, set())
    assert labels(result) == ["Horror", "Movies"]
    assert names(result) == ["The Conjuring"]
    assert {p["with_genres"] for p in fake.discovered("movie")} == {"27"}
    assert not fake.discovered("tv")


def test_movies_with_brad_pitt(fake):
    fake.search[("multi", "brad pitt")] = [BRAD]
    # TMDB also finds Plan B Entertainment, his company, which isn't what was asked.
    fake.search[("company", "brad pitt")] = [{"id": 81, "name": "Plan B Entertainment", "logo_path": "/p.png"}]
    fake.discover["movie"] = [movie(1, "Se7en", votes=20), movie(2, "Fight Club", votes=30)]
    result = smart_search.search("movies with Brad Pitt", ALL, set())
    assert labels(result) == ["Movies", "Brad Pitt"]
    assert names(result) == ["Fight Club", "Se7en"]  # best known first
    assert [(p["name"], p["detail"]) for p in result["people"]] == [("Brad Pitt", "Fight Club")]
    assert result["companies"] == []
    assert all(p["with_cast"] == "287" for p in fake.discovered("movie"))


def test_series_with_a_person_use_their_credits(fake):
    fake.search[("multi", "brad pitt")] = [BRAD]
    fake.paths["/person/287/combined_credits"] = {
        "cast": [
            tv(1, "Friends", votes=9000, media_type="tv", episode_count=1),
            tv(2, "Glory Days", votes=10, media_type="tv", episode_count=6),
            tv(3, "Late Night", [10767], media_type="tv", episode_count=9),
            tv(4, "The Oscars", media_type="tv", episode_count=5, character="Self - Nominee"),
            movie(5, "Se7en", media_type="movie"),
        ]
    }
    result = smart_search.search("series with Brad Pitt", ALL, set())
    assert names(result) == ["Glory Days", "Friends"]  # guest spots last, no talk shows
    assert not fake.discovered("tv")


def test_marvel_movies_pick_the_studio_with_the_best_known_titles(fake):
    fake.search[("company", "marvel")] = [
        {"id": 5, "name": "Marvel Films", "logo_path": "/f.png"},
        {"id": 420, "name": "Marvel Studios", "logo_path": "/m.png"},
    ]
    fake.search[("collection", "marvel")] = [{"id": 9, "name": "Captain Marvel Collection", "poster_path": "/c.jpg"}]
    avengers, small = movie(1, "The Avengers", votes=40000), movie(2, "Tiny", votes=3)
    fake.discover["movie"] = lambda p: [avengers] if p["with_companies"] == 420 else [small]
    result = smart_search.search("Marvel movies", ALL, set())
    assert labels(result) == ["Marvel Studios", "Movies"]
    assert names(result) == ["The Avengers"]
    assert result["companies"][0]["name"] == "Marvel Studios"
    assert [c["name"] for c in result["collections"]] == ["Captain Marvel Collection"]


def test_80s_action_comedies(fake):
    fake.discover["movie"] = [movie(1, "Beverly Hills Cop", [28, 35], 1984)]
    fake.discover["tv"] = lambda p: [] if "with_original_language" in p else [tv(2, "The A-Team", [10759, 35], 1983)]
    result = smart_search.search("80s action comedies", ["movie", "series"], set())
    assert labels(result) == ["Action", "Comedy", "1980s"]
    assert names(result) == ["Beverly Hills Cop", "The A-Team"]
    film, show = fake.discovered("movie")[0], fake.discovered("tv")[0]
    assert (film["with_genres"], show["with_genres"]) == ("28,35", "10759,35")
    assert (film["primary_release_date.gte"], film["primary_release_date.lte"]) == ("1980-01-01", "1989-12-31")
    assert (show["first_air_date.gte"], show["first_air_date.lte"]) == ("1980-01-01", "1989-12-31")


def test_movies_with_a_sequel(fake):
    first, last = movie(1, "John Wick", year=2014), movie(2, "John Wick 4", year=2023)
    waiting, alone = movie(3, "Dune"), movie(4, "Heat")
    wick = {"id": 10, "name": "John Wick Collection", "poster_path": "/w.jpg"}
    dune = {"id": 11, "name": "Dune Collection", "poster_path": "/d.jpg"}
    fake.discover["movie"] = [first, last, waiting, alone]
    fake.paths = {
        "/movie/1": {"belongs_to_collection": wick},
        "/movie/2": {"belongs_to_collection": wick},
        "/movie/3": {"belongs_to_collection": dune},
        "/movie/4": {"belongs_to_collection": None},
        "/collection/10": {"parts": [last, first]},
        "/collection/11": {"parts": [waiting, movie(5, "Dune 9", year=2999)]},  # not out yet
    }
    result = smart_search.search("movies with a sequel", ALL, set())
    assert labels(result) == ["Has a sequel", "Movies"]
    assert names(result) == ["John Wick"]
    assert [c["name"] for c in result["collections"]] == ["John Wick Collection"]


def test_cliffhanger_series(fake):
    fake.search[("keyword", "cliffhanger")] = [{"id": 175102, "name": "cliffhanger"}]
    fake.discover["tv"] = [tv(i, f"Show {i}") for i in range(1, 5)]
    result = smart_search.search("cliffhanger series", ALL, set())
    assert labels(result) == ["Cliffhanger", "Series"]
    assert len(result["titles"]) == 4
    assert all(p["with_keywords"] == "175102" for p in fake.discovered("tv"))
    assert not fake.discovered("movie")
    assert [k["name"] for k in result["keywords"]] == ["cliffhanger"]


def test_death_note_is_a_title_search(fake):
    anime = tv(1, "Death Note", [16], votes=5000, media_type="tv", original_language="ja")
    film = movie(2, "Death Note", votes=4000, media_type="movie")
    fake.search[("multi", "death note")] = [anime, film]
    fake.search[("keyword", "death note")] = [{"id": 348074, "name": "death note"}]
    fake.search[("collection", "death note")] = [{"id": 7, "name": "Death Note Collection", "poster_path": "/d.jpg"}]
    result = smart_search.search("death note", ALL, set())
    assert result["interpretation"] == []
    assert [(t["name"], t["type"]) for t in result["titles"]] == [("Death Note", "anime"), ("Death Note", "movie")]
    assert [c["name"] for c in result["collections"]] == ["Death Note Collection"]
    assert names(smart_search.search("death note", ["movie"], set())) == ["Death Note"]


def test_known_titles_beat_the_words_in_them(fake):
    fake.search[("multi", "family guy")] = [tv(1, "Family Guy", [16, 35], votes=5000, media_type="tv")]
    result = smart_search.search("Family Guy", ALL, set())
    assert (labels(result), names(result)) == ([], ["Family Guy"])


def test_words_nobody_knows_dont_list_everything(fake):
    fake.discover["tv"] = [tv(1, "Popular")]
    assert names(smart_search.search("qwertyuiop series", ALL, set())) == []


def test_genres_tv_doesnt_have_become_keywords(fake):
    fake.search[("keyword", "horror")] = [{"id": 315058, "name": "horror"}]
    fake.discover["tv"] = [tv(1, "Supernatural")]
    assert names(smart_search.search("scary series", ALL, set())) == ["Supernatural"]
    assert fake.discovered("tv")[0]["with_keywords"] == "315058"


def test_studio_movies_include_anime_films(fake):
    fake.search[("company", "ghibli")] = [{"id": 10342, "name": "Studio Ghibli", "logo_path": "/g.png"}]
    fake.discover["movie"] = [movie(1, "Spirited Away", [16], original_language="ja")]
    assert names(smart_search.search("ghibli movies", ALL, set())) == ["Spirited Away"]
    assert names(smart_search.search("ghibli movies", ["movie"], set())) == []  # no anime in their formats


# ---------------------------------------------------------------------------
# never_show, removed chips and lookups
# ---------------------------------------------------------------------------
def test_never_show(fake):
    fake.search[("multi", "alien")] = [movie(1, "Alien", [27, 878], media_type="movie"), movie(2, "Alien Autopsy", [35], media_type="movie")]
    assert names(smart_search.search("alien", ALL, {"Horror"})) == ["Alien Autopsy"]
    # TV's combined genres count as both.
    fake.search[("multi", "dark")] = [tv(3, "Dark", [10765], media_type="tv")]
    assert names(smart_search.search("dark", ALL, {"Science Fiction"})) == []


def test_never_show_in_filtered_searches(fake):
    fake.discover["movie"] = [movie(1, "Gremlins", [35, 27]), movie(2, "Airplane!", [35])]
    assert names(smart_search.search("funny movies", ALL, {"Horror"})) == ["Airplane!"]
    assert fake.discovered("movie")[0]["without_genres"] == "27"
    # Asking for a hidden genre finds nothing, also for series, where TMDB can't label it.
    fake.search[("keyword", "horror")] = [{"id": 315058, "name": "horror"}]
    fake.discover["tv"] = [tv(3, "Supernatural")]
    assert names(smart_search.search("scary series", ALL, {"Horror"})) == []


def test_removed_chips_widen_the_search(fake):
    fake.discover["movie"] = lambda p: [movie(1, "It", [27])] if "with_genres" in p else [movie(1, "It", [27]), movie(2, "Up")]
    result = smart_search.search("scary movies", ALL, set(), {"genre:Horror"})
    assert (labels(result), names(result)) == (["Movies"], ["It", "Up"])
    assert labels(smart_search.search("scary movies", ALL, set(), {"genre:Horror", "format:movie"})) == []


def test_lookups_and_endpoint(fake):
    fake.paths = {
        "/person/287": {k: v for k, v in BRAD.items() if k != "media_type"},
        "/person/287/combined_credits": {"cast": []},
        "/company/420": {"id": 420, "name": "Marvel Studios"},
        "/collection/10": {"id": 10, "name": "Star Wars Collection", "parts": [movie(2, "Empire", year=1980), movie(1, "Star Wars", year=1977)]},
        "/keyword/4379": {"id": 4379, "name": "time travel"},
    }
    fake.discover["movie"] = [movie(3, "A Film", [27])]

    def get(q="", formats="movie,series,anime", never_show="", **ids):
        body = main.smart(q=q, formats=formats, never_show=never_show, without="", **ids)
        return main.SmartSearch.model_validate(body).model_dump()

    for query, key, label in [
        ({"person": 287}, "person:287", "Brad Pitt"),
        ({"company": 420}, "company:420", "Marvel Studios"),
        ({"keyword": 4379}, "keyword:4379", "Time travel"),
    ]:
        body = get(**query, formats="movie")
        assert body["interpretation"] == [{"key": key, "label": label}]
        assert [(t["name"], t["type"], t["year"]) for t in body["titles"]] == [("A Film", "movie", 2010)]
        assert get(**query, never_show="Horror,Kids")["titles"] == []
    assert names(get(collection=10)) == ["Star Wars", "Empire"]
    person = get(person=287)["entity"]
    assert (person["name"], person["detail"], person["image_url"]) == ("Brad Pitt", "Actor", "https://image.tmdb.org/t/p/w185/b.jpg")
    with pytest.raises(tmdb.TitleNotFound):
        get(collection=99)
    for bad in ({}, {"q": "x", "formats": "book"}):
        with pytest.raises(HTTPException):
            get(**bad)


def test_titles_can_be_sorted_and_say_when_there_are_more(fake, monkeypatch):
    fake.paths = {"/company/1": {"id": 1, "name": "Studio"}}
    fake.discover["movie"] = [movie(1, "A", vote_average=7.5, votes=10)]
    result = smart_search.lookup("company", 1, ["movie"], set())
    title = main.SmartSearch.model_validate(result).titles[0]
    assert (title.release_date, title.vote_average, title.vote_count) == ("2010-05-01", 7.5, 10)
    assert result["capped"] is False
    monkeypatch.setattr(tmdb, "_get", lambda path, params=None: {**fake.get(path, params), "total_pages": 9})
    assert smart_search.lookup("company", 1, ["movie"], set())["capped"] is True
