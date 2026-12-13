"""Trailer choice, on fake TMDB video lists."""

from app.tmdb import _best_video


def video(key, type_="Trailer", lang="en", official=True, date="2020-01-01", site="YouTube"):
    return {"key": key, "type": type_, "iso_639_1": lang, "official": official, "published_at": date, "site": site, "name": key}


def test_prefers_trailer_over_teaser_and_youtube_only():
    best = _best_video([video("teaser", type_="Teaser"), video("vimeo", site="Vimeo"), video("trailer")])
    assert best["youtube_key"] == "trailer"


def test_english_then_official_then_newest():
    videos = [
        video("ja-official", lang="ja"),
        video("en-fan", official=False, date="2024-01-01"),
        video("en-old", date="2010-01-01"),
        video("en-new", date="2022-01-01"),
    ]
    assert _best_video(videos)["youtube_key"] == "en-new"


def test_falls_back_to_other_languages_and_teasers():
    assert _best_video([video("ja", lang="ja")])["youtube_key"] == "ja"
    assert _best_video([video("t", type_="Teaser", lang="ja")])["youtube_key"] == "t"
    assert _best_video([video("clip", type_="Clip")]) is None
