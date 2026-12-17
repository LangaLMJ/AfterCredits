"""Words people type in search → what TMDB calls them. Add a line to teach search a new word.

Keys are lowercase with spaces instead of hyphens ("sci fi", not "sci-fi"). Plurals are handled
("comedies" finds "comedy"), and longer phrases win ("romantic comedy" before "comedy").
"""

from __future__ import annotations

# Word → genres. Use TMDB's movie genre names; every genre listed has to match.
GENRES: dict[str, list[str]] = {
    "action": ["Action"],
    "adventure": ["Adventure"],
    "animated": ["Animation"],
    "animation": ["Animation"],
    "cartoon": ["Animation"],
    "comedy": ["Comedy"],
    "funny": ["Comedy"],
    "hilarious": ["Comedy"],
    "crime": ["Crime"],
    "gangster": ["Crime"],
    "documentary": ["Documentary"],
    "docuseries": ["Documentary"],
    "true crime": ["Crime", "Documentary"],
    "drama": ["Drama"],
    "family": ["Family"],
    "family friendly": ["Family"],
    "kid": ["Family"],
    "children": ["Family"],
    "fantasy": ["Fantasy"],
    "history": ["History"],
    "historical": ["History"],
    "horror": ["Horror"],
    "scary": ["Horror"],
    "creepy": ["Horror"],
    "spooky": ["Horror"],
    "musical": ["Music"],
    "mystery": ["Mystery"],
    "whodunit": ["Mystery"],
    "romance": ["Romance"],
    "romantic": ["Romance"],
    "romcom": ["Romance", "Comedy"],
    "rom com": ["Romance", "Comedy"],
    "romantic comedy": ["Romance", "Comedy"],
    "sci fi": ["Science Fiction"],
    "scifi": ["Science Fiction"],
    "science fiction": ["Science Fiction"],
    "thriller": ["Thriller"],
    "suspense": ["Thriller"],
    "suspenseful": ["Thriller"],
    "war": ["War"],
    "western": ["Western"],
}

# Word → the TMDB keyword (theme) it means. Other words are looked up as keywords as they are.
KEYWORDS: dict[str, str] = {
    "superhero": "superhero",
    "super hero": "superhero",
    "true story": "based on true story",
    "based on a true story": "based on true story",
    "xmas": "christmas",
}

# Word → format. "anime movies" means anime films.
FORMATS: dict[str, str] = {
    "movie": "movie",
    "film": "movie",
    "series": "series",
    "show": "series",
    "tv show": "series",
    "tv series": "series",
    "tv": "series",
    "anime": "anime",
}

# Short names whose main studio TMDB's company search doesn't put within reach.
COMPANIES: dict[str, str] = {
    "disney": "walt disney pictures",
    "warner": "warner bros. pictures",
    "warner bros": "warner bros. pictures",
    "universal": "universal pictures",
    "paramount": "paramount pictures",
}

# Words that say nothing about what to look for.
NOISE = frozenset(
    "a an the of from in on about and or some any good great best top new popular set that are is like to watch".split()
)

# TMDB lets adult franchises and themes through even with adult results turned off. Ones with
# these words are never suggested.
UNSUITABLE = frozenset("sex sexy porn porno erotic erotica nude nudity milf milfs titty hentai xxx orgy fetish".split())
