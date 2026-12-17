"""Smart search: turns "80s action comedies" or "movies with Brad Pitt" into TMDB lookups.

`parse` reads the words (no network). `search` looks up the names left over (studios, franchises,
people, themes), asks TMDB for matching titles and adds ordinary title matches. `lookup` lists the
titles of one person, studio, franchise or theme. Every TMDB response is cached for an hour by
`tmdb._get`, so repeating a search is instant.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import date
from itertools import zip_longest
from typing import Any, Literal

from . import synonyms, timing, tmdb
from .engine import expand_genres

EntityKind = Literal["person", "company", "collection", "keyword"]
Raw = dict[str, Any]

IMAGE_BASE = "https://image.tmdb.org/t/p"
RESULT_PAGES = 3  # 20 titles each, per movies / series / anime
GROUP_LIMIT = 6
# How well known a title must be for its name to win over reading the words as a search.
KNOWN_TITLE_VOTES = 50
# A studio or franchise only counts if its biggest title has this many votes: TMDB is full of
# tiny companies called things like "Heist".
COMPANY_VOTES = 100
COLLECTION_VOTES = 500
# Fewest titles a theme needs, after a hint such as "series", and when it's all that was typed.
THEME_TITLES = 3
BARE_THEME_TITLES = 10
# With fewer episodes than this, someone was a guest.
MAIN_ROLE_EPISODES = 3
# TMDB has no such genres for TV; there they're keywords.
MOVIE_ONLY_GENRES = {"Horror", "Romance", "Thriller", "History", "Music"}
TV_GENRE_NAMES = {
    "Action": "Action & Adventure",
    "Adventure": "Action & Adventure",
    "Science Fiction": "Sci-Fi & Fantasy",
    "Fantasy": "Sci-Fi & Fantasy",
    "War": "War & Politics",
}
# TMDB's departments, as what a person is known for. Others are shown as they are.
ROLES = {"Acting": "Actor", "Directing": "Director", "Writing": "Writer", "Production": "Producer", "Creator": "Creator"}
FORMAT_LABELS = {"movie": "Movies", "series": "Series", "anime": "Anime"}
# "Marvel Studios" and "John Wick Collection" are what people call "Marvel" and "John Wick".
NAME_SUFFIXES = frozenset(
    "studio studios pictures entertainment enterprises films film animation productions company collection".split()
)

_DECADE = re.compile(r"(?:(?:19|20)\d|\d)0s")
_SEQUEL = re.compile(
    r"\b(?:(?:with|that have|that has|have|has) (?:a |an |any )?(?:sequels?|franchises?)|sequels?|franchises?)\b"
)


# ---------------------------------------------------------------------------
# Reading the query
# ---------------------------------------------------------------------------
@dataclass
class Parsed:
    formats: list[str] = field(default_factory=list)
    decade: int | None = None
    genres: list[str] = field(default_factory=list)
    themes: list[str] = field(default_factory=list)  # keywords from synonyms.py
    franchise: bool = False
    people: list[str] = field(default_factory=list)  # names after "with"
    loose: bool = False  # some words weren't recognised, even if only "that"
    subject: str = ""  # whatever is left: a studio, franchise, person, theme or title

    @property
    def bare(self) -> bool:
        """Nothing but a name or title was typed."""
        return not (self.formats or self.decade or self.genres or self.themes or self.franchise or self.people)


def fold(text: str) -> str:
    """Lowercase words without accents or punctuation: "Rom-Com's" → "rom coms"."""
    text = unicodedata.normalize("NFKD", text.casefold()).replace("&", " and ")
    text = "".join(c for c in text if not unicodedata.combining(c) and c not in "'’‘")
    return " ".join("".join(c if c.isalnum() else " " for c in text).split())


def variants(phrase: str) -> list[str]:
    """The phrase, then with its last word in the singular: "comedies" → comedie, comedy."""
    out = [phrase]
    if phrase.endswith("s") and not phrase.endswith(("ss", "series")):
        out.append(phrase[:-1])
        if phrase.endswith("ies"):
            out.append(phrase[:-3] + "y")
    return out


def _match(words: list[str], i: int, table: dict[str, Any]) -> tuple[Any, int]:
    """The longest phrase in `table` starting at word i, with its length (0 = none)."""
    for size in range(min(5, len(words) - i), 0, -1):
        for key in variants(" ".join(words[i : i + size])):
            if key in table:
                return table[key], size
    return None, 0


def _decade(word: str) -> int | None:
    if not _DECADE.fullmatch(word):
        return None
    number = int(word[:-1])
    if number >= 100:
        return number
    return 1900 + number if number >= 30 else 2000 + number


def _trim(words: list[str]) -> list[str]:
    while words and words[0] in synonyms.NOISE:
        words = words[1:]
    while words and words[-1] in synonyms.NOISE:
        words = words[:-1]
    return words


def _add(items: list, new: Iterable) -> None:
    items.extend(x for x in new if x not in items)


def parse(query: str) -> Parsed:
    out = Parsed()
    text = fold(query)
    stripped = _SEQUEL.sub(" ", text)
    out.franchise = stripped != text
    words = stripped.split()

    subject: list[str] = []
    after_with: list[str] | None = None
    i = 0
    while i < len(words):
        word = words[i]
        if decade := _decade(word):
            out.decade = decade
            i += 1
            continue
        fmt, size = _match(words, i, synonyms.FORMATS)
        if size:
            _add(out.formats, [fmt])
            i += size
            continue
        if word == "with" and after_with is None:
            after_with = []
            i += 1
            continue
        if after_with is not None:  # names: "Jack Black" and "Action Bronson" stay whole
            after_with.append(word)
            i += 1
            continue
        theme, size = _match(words, i, synonyms.KEYWORDS)
        if size:
            _add(out.themes, [theme])
            i += size
            continue
        genres, size = _match(words, i, synonyms.GENRES)
        if size:
            _add(out.genres, genres)
            i += size
            continue
        subject.append(word)
        i += 1

    for part in " ".join(after_with or []).split(" and "):
        part_words = _trim(part.split())
        name = " ".join(part_words)
        genres, size = _match(part_words, 0, synonyms.GENRES)
        theme, theme_size = _match(part_words, 0, synonyms.KEYWORDS)
        if not name:
            continue
        if size == len(part_words):  # "series with romance"
            _add(out.genres, genres)
        elif theme_size == len(part_words):
            _add(out.themes, [theme])
        else:
            out.people.append(name)
    out.loose = bool(subject or after_with)
    out.subject = " ".join(_trim(subject))
    return out


# ---------------------------------------------------------------------------
# Looking names up
# ---------------------------------------------------------------------------
def _parallel(*jobs: Callable[[], Any]) -> list[Any]:
    if len(jobs) < 2:
        return [job() for job in jobs]
    with ThreadPoolExecutor(max_workers=min(len(jobs), tmdb.MAX_CONCURRENT)) as pool:
        return [f.result() for f in [pool.submit(timing.bind(job)) for job in jobs]]


def _find(kind: str, text: str) -> list[Raw]:
    if not text:
        return []
    params: Raw = {"query": text, "page": 1}
    if kind in ("multi", "collection"):
        params.update(include_adult="false", language="en-US")
    return tmdb._get(f"/search/{kind}", params).get("results", [])


def _core(name: str) -> str:
    """A name without "the", or the generic words around it: "Studio Ghibli" → "ghibli"."""
    words = [w for w in fold(name).split() if w != "the"]
    return " ".join([w for w in words if w not in NAME_SUFFIXES] or words)


def _the(name: str) -> str:
    return name.removeprefix("the ")


def _same(name: str, phrase: str) -> bool:
    return fold(name) == phrase or _core(name) == _core(phrase)


def _contains(name: str, phrase: str, prefix: bool = False) -> bool:
    """Every word of the phrase is in the name. With `prefix`, the last may be half typed."""
    words, wanted = fold(name).split(), phrase.split()
    if not wanted:
        return False
    last = any(w.startswith(wanted[-1]) for w in words) if prefix else wanted[-1] in words
    return last and all(w in words for w in wanted[:-1])


@dataclass
class Found:
    """Everything TMDB has for one phrase."""

    multi: list[Raw]
    companies: list[Raw]
    collections: list[Raw]
    keywords: list[Raw]

    @property
    def people(self) -> list[Raw]:
        people = [r for r in self.multi if r.get("media_type") == "person"]
        return sorted(people, key=lambda p: -(p.get("popularity") or 0))


def _find_keywords(phrase: str) -> list[Raw]:
    """Including the singular: "zombies" is the keyword "zombie"."""
    return _unique(k for found in _parallel(*(lambda v=v: _find("keyword", v) for v in variants(phrase))) for k in found)


def _find_all(phrase: str) -> Found:
    multi, companies, main, collections, keywords = _parallel(
        lambda: _find("multi", phrase),
        lambda: _find("company", phrase),
        lambda: _find("company", synonyms.COMPANIES.get(phrase, "")),
        lambda: _find("collection", phrase),
        lambda: _find_keywords(phrase),
    )
    return Found(multi, _unique([*main, *companies]), collections, keywords)


def _unique(items: Iterable[Raw]) -> list[Raw]:
    return list({r["id"]: r for r in items}.values())


@dataclass
class Filters:
    genres: list[str] = field(default_factory=list)
    decade: int | None = None
    people: list[Raw] = field(default_factory=list)
    company: Raw | None = None
    collection: Raw | None = None
    keywords: list[Raw] = field(default_factory=list)
    franchise: bool = False

    @property
    def named(self) -> bool:
        return bool(self.people or self.company or self.collection)

    def __bool__(self) -> bool:
        return bool(self.genres or self.decade or self.named or self.keywords or self.franchise)


def _media(formats: Iterable[str]) -> list[tmdb.MediaType]:
    formats = set(formats)
    movie: list[tmdb.MediaType] = ["movie"] if formats & {"movie", "anime"} else []
    tv: list[tmdb.MediaType] = ["tv"] if formats & {"series", "anime"} else []
    return movie + tv


def _discover_raw(media: tmdb.MediaType, **params: Any) -> Raw:
    return tmdb._get(f"/discover/{media}", {"include_adult": "false", "language": "en-US", **params})


def _top_votes(company: Raw, media: list[tmdb.MediaType]) -> int:
    pages = [_discover_raw(m, with_companies=company["id"], sort_by="vote_count.desc") for m in media]
    return max((r.get("vote_count") or 0 for p in pages for r in p.get("results", [])), default=0)


def _best_company(companies: list[Raw], media: list[tmdb.MediaType]) -> Raw | None:
    """The one with the best-known titles: there are two companies called "A24"."""
    companies = companies[:GROUP_LIMIT]
    votes = _parallel(*(lambda c=c: _top_votes(c, media) for c in companies))
    best = max(zip(votes, companies), key=lambda pair: pair[0], default=(0, None))
    return best[1] if best[0] >= COMPANY_VOTES else None


def _best_collection(collections: list[Raw]) -> Raw | None:
    def votes(collection: Raw) -> int:
        return max((p.get("vote_count") or 0 for p in _parts(collection["id"])), default=0)

    collections = collections[:3]
    scored = zip(_parallel(*(lambda c=c: votes(c) for c in collections)), collections)
    best = max(scored, key=lambda pair: pair[0], default=(0, None))
    return best[1] if best[0] >= COLLECTION_VOTES else None


def _keyword(found: Found, phrase: str) -> Raw | None:
    return next((k for name in variants(phrase) for k in found.keywords if fold(k["name"]) == name), None)


def _theme(keyword: Raw | None, media: list[tmdb.MediaType], at_least: int) -> Raw | None:
    if not keyword:
        return None
    totals = _parallel(*(lambda m=m: _discover_raw(m, with_keywords=keyword["id"])["total_results"] for m in media))
    return keyword if sum(totals) >= at_least else None


def _person(found: Found, phrase: str, exact: bool) -> Raw | None:
    for person in found.people:
        if (person.get("popularity") or 0) >= 1 and (
            fold(person["name"]) == phrase if exact else _contains(person["name"], phrase)
        ):
            return person
    return None


def _resolve(filters: Filters, parsed: Parsed, found: Found, media: list[tmdb.MediaType], known: bool) -> None:
    """Works out what the leftover words name, and adds it to the filters. Exact names come
    before themes ("heist"), and themes before names that only contain the words."""
    phrase = parsed.subject
    if not phrase:
        return
    if parsed.bare:
        # "time travel" is a theme, "death note" and "star wars" are titles. For anything else,
        # try a name.
        if known and any(_same(c["name"], phrase) for c in found.collections):
            return
        if theme := _theme(_keyword(found, phrase), media, BARE_THEME_TITLES):
            filters.keywords.append(theme)
            return
        if known:
            return

    by_name: list[Raw] = [c for c in found.companies if _same(c["name"], phrase)]
    main = synonyms.COMPANIES.get(phrase)
    if main:
        by_name = [c for c in found.companies if fold(c["name"]) == fold(main)] or by_name
    same_collections = [c for c in found.collections if _same(c["name"], phrase)]
    # "Batman" is the Batman Collection rather than The Batman Collection.
    same_collections = [c for c in same_collections if fold(c["name"]) == f"{phrase} collection"] or same_collections
    part_collections = [c for c in found.collections if _contains(c["name"], phrase)]
    if parsed.franchise:  # "the John Wick franchise"
        filters.collection = _best_collection(same_collections) or _best_collection(part_collections)
        if filters.collection:
            filters.franchise = False
            return

    company, collection = _parallel(
        lambda: _best_company(by_name, media), lambda: _best_collection(same_collections) if "movie" in media else None
    )
    if company:
        filters.company = company
    elif collection:
        filters.collection = collection
    elif person := _person(found, phrase, exact=True):
        filters.people.append(person)
    elif parsed.bare:
        return
    elif theme := _theme(_keyword(found, phrase), media, THEME_TITLES):
        filters.keywords.append(theme)
    elif company := _best_company([c for c in found.companies if _contains(c["name"], phrase)], media):
        filters.company = company
    elif "movie" in media and (collection := _best_collection(part_collections)):
        filters.collection = collection
    elif person := _person(found, phrase, exact=False):
        filters.people.append(person)
    elif not any(
        _contains(r.get("title") or r.get("name") or "", phrase) and (r.get("vote_count") or 0) >= KNOWN_TITLE_VOTES
        for r in found.multi
    ):
        filters.keywords.extend(_themes_within(phrase, media))


def _themes_within(phrase: str, media: list[tmdb.MediaType]) -> list[Raw]:
    """Themes among several leftover words: "korean zombie" → zombie."""
    words = [w for w in phrase.split() if w not in synonyms.NOISE][:5]
    pairs = [" ".join(p) for p in zip(words, words[1:])] if len(words) > 2 else []

    def theme(text: str) -> Raw | None:
        found = Found([], [], [], _find_keywords(text))
        return _theme(_keyword(found, text), media, BARE_THEME_TITLES)

    texts = [*pairs, *words]
    out: list[Raw] = []
    used: set[str] = set()
    for text, match in zip(texts, _parallel(*(lambda t=t: theme(t) for t in texts))):
        if match and not used & set(text.split()):
            used |= set(text.split())
            out.append(match)
    if len(out) > 1:
        ids = ",".join(str(k["id"]) for k in out)
        if sum(_discover_raw(m, with_keywords=ids)["total_results"] for m in media) < BARE_THEME_TITLES:
            return out[-1:]  # hardly anything has them all: the last word matters most
    return out


# ---------------------------------------------------------------------------
# Finding titles
# ---------------------------------------------------------------------------
def _named_keyword(name: str) -> Raw | None:
    return next((k for k in _find("keyword", name) if fold(k["name"]) == fold(name)), None)


def _parts(collection_id: int) -> list[Raw]:
    """The movies of a franchise, oldest first (undated ones last)."""
    parts = tmdb._get(f"/collection/{collection_id}", {"language": "en-US"}).get("parts") or []
    return sorted(parts, key=lambda p: p.get("release_date") or "9999")


def _params(filters: Filters, media: tmdb.MediaType, anime: bool, never_show: set[str]) -> Raw | None:
    """Discover parameters, or None if this media type can't match the filters."""
    ids = {name: id_ for id_, name in tmdb._genre_names(media).items()}

    def genre_id(genre: str) -> int | None:
        return ids.get(genre) or (ids.get(TV_GENRE_NAMES.get(genre, "")) if media == "tv" else None)

    genres = [tmdb.ANIMATION_GENRE_ID] if anime else []
    keywords = [k["id"] for k in filters.keywords]
    for genre in filters.genres:
        if id_ := genre_id(genre):
            _add(genres, [id_])
        elif media == "tv" and genre in MOVIE_ONLY_GENRES and (keyword := _named_keyword(genre)):
            keywords.append(keyword["id"])
        else:
            return None

    if filters.named:
        votes = 0
    elif keywords:
        votes = 10
    else:
        votes = 50 if anime else 100
    without = [str(id_) for genre in sorted(never_show) if (id_ := genre_id(genre))]
    if media == "tv":
        without.append(tmdb.EXCLUDED_TV_GENRES)
    params: Raw = {
        "sort_by": "popularity.desc",
        "vote_count.gte": votes or None,
        "with_genres": ",".join(map(str, genres)) or None,
        "with_keywords": ",".join(map(str, keywords)) or None,
        "with_companies": filters.company["id"] if filters.company else None,
        "without_genres": "|".join(without) or None,
        "with_original_language": "ja" if anime else None,
    }
    if filters.decade:
        field_name = "primary_release_date" if media == "movie" else "first_air_date"
        params[f"{field_name}.gte"] = f"{filters.decade}-01-01"
        params[f"{field_name}.lte"] = f"{filters.decade + 9}-12-31"
    for person in filters.people:
        # Actors by their roles, directors and writers by their work.
        key = "with_cast" if person.get("known_for_department") in (None, "Acting") else "with_crew"
        params[key] = f"{params[key]},{person['id']}" if key in params else str(person["id"])
    return params


def _fits(title: Raw, filters: Filters) -> bool:
    """Genre and decade, for titles that don't come from discover."""
    genres = expand_genres(title["genres"])
    in_decade = not filters.decade or (title["year"] is not None and title["year"] // 10 * 10 == filters.decade)
    return in_decade and all(g in genres for g in filters.genres)


def _series_credits(filters: Filters) -> tuple[list[Raw], list[Raw]]:
    """Series with all these people: ones they were a real part of, and guest spots. Discover can't filter TV by person, and credits can't be
    filtered by studio or theme, so a search with both leaves series out."""
    if filters.company or filters.keywords:
        return [], []
    by_person: list[dict[int, Raw]] = []
    for person in filters.people:
        raw = tmdb._get(f"/person/{person['id']}/combined_credits", {"language": "en-US"})
        acting = person.get("known_for_department") in (None, "Acting")
        credits = [c for c in raw.get("cast" if acting else "crew") or [] if c.get("media_type") == "tv"]
        # Not talk shows and award nights.
        excluded = {int(g) for g in tmdb.EXCLUDED_TV_GENRES.split("|")}
        credits = [
            c
            for c in credits
            if not excluded & set(c.get("genre_ids") or []) and not fold(c.get("character") or "").startswith("self")
        ]
        by_person.append({})
        for c in credits:  # one per character or job; keep the one with the most episodes
            kept = by_person[-1].get(c["id"])
            if not kept or (c.get("episode_count") or 0) > (kept.get("episode_count") or 0):
                by_person[-1][c["id"]] = c
    main: list[Raw] = []
    guest: list[Raw] = []
    for id_, credit in by_person[0].items():
        title = tmdb.normalise(credit, "tv")
        if all(id_ in other for other in by_person) and _fits(title, filters):
            episodes = min(other[id_].get("episode_count") or 0 for other in by_person)
            (main if episodes >= MAIN_ROLE_EPISODES else guest).append(title)
    return main, guest


def _with_sequels(filters: Filters, never_show: set[str]) -> tuple[list[Raw], list[Raw]]:
    """Movies that a later movie of the same franchise follows, and those franchises."""
    params = _params(filters, "movie", False, never_show)
    if params is None:
        return [], []
    params["sort_by"] = "vote_count.desc"  # the most popular right now are mostly too new
    pages = _parallel(*(lambda p=p: _discover_raw("movie", **params, page=p) for p in (1, 2)))
    movies = _unique(r for page in pages for r in page.get("results", []))

    def collection_of(movie: Raw) -> Raw | None:
        try:
            # The same request as tmdb.details, so the two share the cache.
            raw = tmdb._get(f"/movie/{movie['id']}", {"language": "en-US", "append_to_response": "release_dates"})
        except tmdb.TitleNotFound:
            return None
        return raw.get("belongs_to_collection")

    owners = _parallel(*(lambda m=m: collection_of(m) for m in movies))
    collections = _unique(c for c in owners if c)
    parts = dict(zip([c["id"] for c in collections], _parallel(*(lambda c=c: _parts(c["id"]) for c in collections))))
    today = date.today().isoformat()

    def has_sequel(movie: Raw, collection: Raw | None) -> bool:
        released = movie.get("release_date") or ""
        return bool(collection and released) and any(
            released < (p.get("release_date") or "") <= today for p in parts[collection["id"]]
        )

    kept = [(m, c) for m, c in zip(movies, owners) if has_sequel(m, c)]
    return [tmdb.normalise(m, "movie") for m, _ in kept], _unique(c for _, c in kept)


def _find_titles(
    filters: Filters, formats: list[str], media: list[tmdb.MediaType], never_show: set[str]
) -> tuple[list[Raw], bool]:
    """The titles, and whether TMDB has more than the pages we load."""
    if blocked(filters.genres, never_show):
        return [], False
    if filters.collection:
        titles = [tmdb.normalise(p, "movie") for p in _parts(filters.collection["id"])] if "movie" in media else []
        return [t for t in titles if _fits(t, filters)], False

    capped: list[bool] = []

    def discover(kind: tmdb.MediaType, anime: bool) -> list[Raw]:
        params = _params(filters, kind, anime, never_show)
        if params is None:
            return []
        pages = range(1, RESULT_PAGES + 1)
        results = _parallel(*(lambda p=p: _discover_raw(kind, **params, page=p) for p in pages))
        capped.append(results[0].get("total_pages", 1) > RESULT_PAGES)
        return [tmdb.normalise(r, kind) for page in results for r in page.get("results", [])]

    if filters.people:
        # Their best-known work first, guest spots last.
        movies, (main, guest) = _parallel(
            lambda: discover("movie", False) if "movie" in media else [],
            lambda: _series_credits(filters) if "tv" in media else ([], []),
        )
        parts = ([*movies, *main], guest)
        return [t for part in parts for t in sorted(part, key=lambda t: -t["vote_count"])], any(capped)

    jobs: list[Callable[[], list[Raw]]] = []
    if "movie" in formats and "movie" in media:
        jobs.append(lambda: discover("movie", False))
    if "series" in formats and "tv" in media:
        jobs.append(lambda: discover("tv", False))
    if "anime" in formats:
        jobs.extend(lambda kind=kind: discover(kind, True) for kind in media)
    # Alternate movies, series and anime, each most popular first.
    return [t for row in zip_longest(*_parallel(*jobs)) for t in row if t is not None], any(capped)


def blocked(genres: Iterable[str], never_show: set[str]) -> bool:
    hidden = {g.lower() for g in never_show}
    return any(g.lower() in hidden for g in expand_genres(genres))


def _clean(titles: Iterable[Raw], formats: set[str], never_show: set[str]) -> list[Raw]:
    """One of each, in the wanted formats, without the genres the user never wants to see."""
    seen: dict[tuple[str, int], Raw] = {}
    for t in titles:
        if t["type"] in formats and not blocked(t["genres"], never_show):
            seen.setdefault((t["media_type"], t["tmdb_id"]), t)
    return list(seen.values())


# ---------------------------------------------------------------------------
# Results
# ---------------------------------------------------------------------------
def _image(path: str | None, size: str) -> str | None:
    return f"{IMAGE_BASE}/{size}{path}" if path else None


def _entity(kind: EntityKind, raw: Raw) -> Raw:
    image = {
        "person": lambda: _image(raw.get("profile_path"), "w185"),
        "company": lambda: _image(raw.get("logo_path"), "w185"),
        "collection": lambda: _image(raw.get("poster_path"), "w185"),
        "keyword": lambda: None,
    }[kind]()
    detail = None
    if kind == "person":
        detail = ", ".join(t for k in raw.get("known_for") or [] if (t := k.get("title") or k.get("name"))) or None
    elif kind == "company":
        detail = raw.get("origin_country") or None
    return {"id": raw["id"], "name": raw["name"], "image_url": image, "detail": detail}


def _group(kind: EntityKind, first: Iterable[Raw | None], others: Iterable[Raw]) -> list[Raw]:
    """One per name: TMDB has several "Brad Pitt"s and "Netflix"es."""
    by_name: dict[str, Raw] = {}
    for raw in [*(r for r in first if r), *others]:
        by_name.setdefault(fold(raw["name"]), raw)
    return [_entity(kind, r) for r in list(by_name.values())[:GROUP_LIMIT]]


def _chip(key: str, label: str) -> Raw:
    return {"key": key, "label": label}


def _label(name: str) -> str:
    return name[:1].upper() + name[1:]


def _titles_in(found: list[Raw]) -> list[Raw]:
    return [tmdb.normalise(r, r["media_type"]) for r in found if r.get("media_type") in ("movie", "tv")]


def search(query: str, formats: list[str], never_show: set[str], without: set[str] = frozenset()) -> Raw:  # type: ignore[assignment]
    """`without` has the keys of interpretation chips the user removed."""
    parsed = parse(query)
    text = fold(query)
    everything = parsed.subject or text
    found, exact_found, *people_found = _parallel(
        lambda: _find_all(everything),
        lambda: _find("multi", query.strip()),
        *(lambda n=n: _find_all(n) for n in parsed.people),
    )

    # A well-known title whose name happens to contain such words: "Family Guy", "War of the
    # Worlds". Not for "scary movie", where every word means something.
    def starts_title(raw: Raw) -> bool:
        name, typed = _the(fold(raw.get("title") or raw.get("name") or "")), _the(text)
        return (raw.get("vote_count") or 0) >= KNOWN_TITLE_VOTES and (
            name == typed or (len(typed.split()) > 1 and name.startswith(typed))
        )

    known = any(starts_title(r) for r in exact_found)
    if known and parsed.loose and not parsed.bare:
        parsed = Parsed(subject=text)
        found, people_found = _find_all(text), []

    # "anime movies" = anime films, so "movies" only says which kind of anime.
    wanted = [f for f in parsed.formats if f"format:{f}" not in without]
    media = _media(wanted or formats)
    if "anime" in wanted and len(wanted) > 1:
        media = [m for m in media if ("movie" if m == "movie" else "series") in wanted]
        kinds = ["anime"]
    else:
        kinds = wanted or formats

    filters = Filters(list(parsed.genres), parsed.decade, franchise=parsed.franchise)
    themes = _parallel(*(lambda t=t: _named_keyword(t) for t in parsed.themes))
    filters.keywords.extend(k for k in themes if k)
    # Resolved as if nothing was removed: without "Marvel Studios", "Marvel" shouldn't become
    # the next best thing.
    all_media = _media(parsed.formats or formats)
    if not (known and parsed.bare and parsed.subject != text):  # "the office" isn't the theme "office"
        _resolve(filters, parsed, found, all_media, known)
    for name, match in zip(parsed.people, people_found):
        if person := _person(match, name, exact=True):
            filters.people.append(person)
        elif theme := _theme(_keyword(match, name), all_media, THEME_TITLES):  # "with zombies"
            filters.keywords.append(theme)
        elif person := _person(match, name, exact=False):
            filters.people.append(person)
        else:
            filters.keywords.extend(_themes_within(name, all_media))

    resolved = Filters(**vars(filters))
    # "breaking bad series": without this it would list every popular series.
    understood = resolved or not (parsed.subject or parsed.people)
    filters.genres = [g for g in filters.genres if f"genre:{g}" not in without]
    filters.keywords = [k for k in _unique(filters.keywords) if f"keyword:{k['id']}" not in without]
    filters.people = [p for p in _unique(filters.people) if f"person:{p['id']}" not in without]
    if filters.company and f"company:{filters.company['id']}" in without:
        filters.company = None
    if filters.collection and f"collection:{filters.collection['id']}" in without:
        filters.collection = None
    if f"decade:{filters.decade}" in without:
        filters.decade = None
    if "franchise" in without:
        filters.franchise = False

    # A studio's or person's "movies" include their anime films ("Ghibli movies").
    if filters.named and wanted and "anime" in formats and "anime" not in kinds:
        kinds = [*kinds, "anime"]

    matches: list[Raw] = []
    franchises: list[Raw] = []
    if filters.franchise:
        if "movie" in media and not blocked(filters.genres, never_show):
            matches, franchises = _with_sequels(filters, never_show)
    elif (filters or wanted) and understood:
        matches, _ = _find_titles(filters, kinds, media, never_show)

    # Exact title matches come first and in any of the user's formats, the rest after the filters'.
    by_title = _titles_in(_merge(exact_found, found.multi))
    exact = [t for t in by_title if fold(t["name"]) in (text, everything) and t["vote_count"] >= KNOWN_TITLE_VOTES]
    whole = [t for t in exact if fold(t["name"]) == text]
    titles = _clean(whole, set(formats), never_show)
    rest = _clean([*exact, *matches, *by_title], set(kinds), never_show)
    titles = list({(t["media_type"], t["tmdb_id"]): t for t in [*titles, *rest]}.values())

    sources = [found, *people_found]
    phrases = [everything, *parsed.people]
    # With every word understood ("scary movies"), names that happen to contain them are noise,
    # except a franchise called exactly that.
    pairs = list(zip(sources, phrases)) if parsed.loose else []
    namesakes = [] if parsed.loose else [c for c in found.collections if _same(c["name"], text)]
    return {
        "interpretation": [
            *(_chip(f"genre:{g}", g) for g in filters.genres),
            *(_chip(f"keyword:{k['id']}", _label(k["name"])) for k in filters.keywords),
            *(_chip(f"company:{c['id']}", c["name"]) for c in [filters.company] if c),
            *(_chip(f"collection:{c['id']}", c["name"]) for c in [filters.collection] if c),
            *([_chip("franchise", "Has a sequel")] if filters.franchise else []),
            *(_chip(f"format:{f}", FORMAT_LABELS[f]) for f in wanted),
            *(_chip(f"person:{p['id']}", p["name"]) for p in filters.people),
            *([_chip(f"decade:{filters.decade}", f"{filters.decade}s")] if filters.decade else []),
        ],
        "titles": titles,
        "people": _group(
            "person", resolved.people, (p for f, phrase in pairs for p in f.people if _relevant("person", p, phrase))
        ),
        "companies": _group(
            "company", [resolved.company], (c for f, phrase in pairs for c in f.companies if _relevant("company", c, phrase))
        ),
        "collections": _group(
            "collection",
            [resolved.collection, *franchises, *(c for c in namesakes if _relevant("collection", c, text))],
            (c for f, phrase in pairs for c in f.collections if _relevant("collection", c, phrase)),
        ),
        "keywords": _group(
            "keyword",
            resolved.keywords,
            (k for f, phrase in pairs for k in f.keywords if _contains(k["name"], phrase, True) and _suitable(k)),
        ),
    }


def _merge(first: list[Raw], second: list[Raw]) -> list[Raw]:
    return list({(r.get("media_type"), r["id"]): r for r in [*first, *second]}.values())


def _relevant(kind: EntityKind, raw: Raw, phrase: str) -> bool:
    """Named like the search, and with a picture: without one it's most likely an empty entry."""
    return bool(_entity(kind, raw)["image_url"]) and _contains(raw["name"], phrase, True) and _suitable(raw)


def _suitable(raw: Raw) -> bool:
    """Not adult, and not one of the essays people save as keywords."""
    return not raw.get("adult") and len(raw["name"]) <= 60 and not synonyms.UNSUITABLE & set(fold(raw["name"]).split())


def lookup(kind: EntityKind, id_: int, formats: list[str], never_show: set[str]) -> Raw:
    """All titles of one person, studio, franchise or theme (links from other pages)."""
    params = {} if kind in ("company", "keyword") else {"language": "en-US"}
    raw = tmdb._get(f"/{kind}/{id_}", params)
    filters = Filters()
    if kind == "person":
        filters.people = [raw]
    elif kind == "company":
        filters.company = raw
    elif kind == "collection":
        filters.collection = raw
    else:
        filters.keywords = [raw]
    titles, capped = _find_titles(filters, formats, _media(formats), never_show)
    if kind == "collection":  # most popular first, like the others; the page can sort by release
        titles.sort(key=lambda t: -t["vote_count"])
    entity = _entity(kind, raw)
    if kind == "person":
        department = raw.get("known_for_department")
        entity["detail"] = ROLES.get(department, department)
    name = _label(raw["name"]) if kind == "keyword" else raw["name"]
    return {
        "interpretation": [_chip(f"{kind}:{id_}", name)],
        "titles": _clean(titles, set(formats), never_show),
        "people": [],
        "companies": [],
        "collections": [],
        "keywords": [],
        "entity": {**entity, "name": name},
        "capped": capped,
    }
