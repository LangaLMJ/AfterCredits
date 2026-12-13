"""Tests for the v1 recommendation engine, on fake data. Run from backend/: pytest"""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone

import pytest

from app import engine
from app.engine import Candidate, Entry, TitleInfo

NOW = datetime(2026, 12, 13, tzinfo=timezone.utc)


def days_ago(n: float) -> datetime:
    return NOW - timedelta(days=n)


def title(tid: str, genres: list[str], year: int = 2004, kind: str = "movie", **kw) -> TitleInfo:
    return TitleInfo(title_id=tid, name=kw.pop("name", tid), kind=kind, year=year, genres=genres, **kw)


def entry(tid: str, age_days: float = 0, **kw) -> Entry:
    return Entry(title_id=tid, created_at=days_ago(age_days), **kw)


def weight_of(profile: engine.Profile, feature: str) -> float:
    return profile.weights.get(feature, 0.0)


# --- Opinion weights ----------------------------------------------------------
@pytest.mark.parametrize(
    "opinion, expected", [("loved", 1.5), ("liked", 1.0), ("neutral", 0.0), ("disliked", -1.0)]
)
def test_opinion_weights(opinion, expected):
    titles = {"a": title("a", ["Horror"])}
    profile = engine.build_profile([entry("a", opinion=opinion, source="onboarding")], titles, NOW)
    assert weight_of(profile, "genre:horror") == pytest.approx(expected)


def test_loved_adds_weight_to_cast_director_and_companies_only():
    t = title("a", ["Comedy"], cast=["Simon Pegg"], directors=["Edgar Wright"], companies=["Working Title"])
    loved = engine.build_profile([entry("a", opinion="loved")], {"a": t}, NOW)
    bonus = engine.LOVED_SPECIFIC_BONUS
    assert weight_of(loved, "genre:comedy") == pytest.approx(1.5)
    assert weight_of(loved, "cast:Simon Pegg") == pytest.approx(1.5 + bonus)
    assert weight_of(loved, "director:Edgar Wright") == pytest.approx(1.5 + bonus)
    assert weight_of(loved, "company:Working Title") == pytest.approx(1.5 + bonus)

    liked = engine.build_profile([entry("a", opinion="liked")], {"a": t}, NOW)
    assert weight_of(liked, "cast:Simon Pegg") == pytest.approx(weight_of(liked, "genre:comedy"))


def test_onboarding_entries_count_by_opinion_only():
    titles = {"a": title("a", ["Drama"])}
    profile = engine.build_profile([entry("a", opinion="liked", status=None, source="onboarding")], titles, NOW)
    assert weight_of(profile, "genre:drama") == pytest.approx(1.0)


def test_latest_entry_wins_but_history_keeps_rewatch():
    titles = {"a": title("a", ["Drama"])}
    entries = [
        entry("a", age_days=0, id=2, opinion="liked", status="finished"),
        entry("a", age_days=0, id=1, opinion="disliked", status="finished", is_rewatch=True),
    ]
    profile = engine.build_profile(entries, titles, NOW)
    # liked (1.0) + finished (0.3) + rewatch from history (0.5)
    assert weight_of(profile, "genre:drama") == pytest.approx(1.8)


# --- Status / progress weights -----------------------------------------------
def test_finished_movie_and_long_series():
    titles = {
        "m": title("m", ["Drama"]),
        "short": title("short", ["Crime"], kind="series", number_of_episodes=10),
        "long": title("long", ["Mystery"], kind="series", number_of_episodes=62),
    }
    entries = [entry(t, status="finished") for t in titles]
    profile = engine.build_profile(entries, titles, NOW)
    assert weight_of(profile, "genre:drama") == pytest.approx(0.3)
    assert weight_of(profile, "genre:crime") == pytest.approx(0.3)
    assert weight_of(profile, "genre:mystery") == pytest.approx(0.45)


@pytest.mark.parametrize(
    "bucket, expected",
    [("just_started", 0.1), ("partway", 0.3), ("nearly_done", 0.5), ("caught_up", 0.8)],
)
def test_watching_progress_weights(bucket, expected):
    titles = {"s": title("s", ["Crime"], kind="series")}
    profile = engine.build_profile([entry("s", status="watching", progress_bucket=bucket)], titles, NOW)
    assert weight_of(profile, "genre:crime") == pytest.approx(expected)


def test_rewatch_bonus():
    titles = {"a": title("a", ["Action"])}
    profile = engine.build_profile([entry("a", status="finished", is_rewatch=True)], titles, NOW)
    assert weight_of(profile, "genre:action") == pytest.approx(0.8)


# --- Drop generalisation ------------------------------------------------------
def test_single_drop_does_not_generalise():
    titles = {"a": title("a", ["Horror"])}
    profile = engine.build_profile([entry("a", status="dropped", drop_point="early")], titles, NOW)
    assert weight_of(profile, "genre:horror") == 0.0


def test_drop_generalises_to_features_shared_by_two_drops():
    titles = {
        "a": title("a", ["Horror", "Comedy"], year=1985),
        "b": title("b", ["Horror", "Drama"], year=2015),
    }
    entries = [
        entry("a", status="dropped", drop_point="early"),
        entry("b", status="dropped", drop_point="late"),
    ]
    profile = engine.build_profile(entries, titles, NOW)
    # Shared by both drops: early (-0.5) + late (-0.1)
    assert weight_of(profile, "genre:horror") == pytest.approx(-0.6)
    # Only one dropped title has these: no penalty
    assert weight_of(profile, "genre:comedy") == 0.0
    assert weight_of(profile, "genre:drama") == 0.0


def test_drop_still_adds_opinion():
    titles = {"a": title("a", ["Horror"])}
    profile = engine.build_profile([entry("a", status="dropped", drop_point="partway", opinion="disliked")], titles, NOW)
    assert weight_of(profile, "genre:horror") == pytest.approx(-1.0)


# --- Time decay ---------------------------------------------------------------
def test_half_life_from_created_at():
    assert engine.decay(entry("a", age_days=0), NOW) == pytest.approx(1.0)
    assert engine.decay(entry("a", age_days=180), NOW) == pytest.approx(0.5)
    assert engine.decay(entry("a", age_days=360), NOW) == pytest.approx(0.25)


@pytest.mark.parametrize("when, expected", [("recent", 1.0), ("this_year", 0.5), ("years_ago", 0.5 ** (730 / 180))])
def test_watched_when_overrides_created_at(when, expected):
    # Logged today, but watched_when says when they actually watched it.
    assert engine.decay(entry("a", age_days=0, watched_when=when), NOW) == pytest.approx(expected)
    assert engine.decay(entry("a", age_days=900, watched_when=when), NOW) == pytest.approx(expected)


def test_decay_applies_to_profile():
    titles = {"a": title("a", ["Western"])}
    profile = engine.build_profile([entry("a", age_days=180, opinion="liked")], titles, NOW)
    assert weight_of(profile, "genre:western") == pytest.approx(0.5)


# --- Feedback -----------------------------------------------------------------
def test_feedback_more_and_less_like_this():
    titles = {"a": title("a", ["Horror"]), "b": title("b", ["Romance"])}
    entries = [
        entry("a", source="feedback", feedback="more_like_this"),
        entry("b", source="feedback", feedback="less_like_this"),
    ]
    profile = engine.build_profile(entries, titles, NOW)
    assert weight_of(profile, "genre:horror") == pytest.approx(1.5)
    assert weight_of(profile, "genre:romance") == pytest.approx(-1.5)
    # Feedback alone doesn't make a title "logged".
    assert profile.logged == set()


def test_feedback_does_not_replace_latest_log_entry():
    titles = {"a": title("a", ["Drama"])}
    entries = [
        entry("a", age_days=1, id=1, opinion="loved", status="finished"),
        entry("a", age_days=0, id=2, source="feedback", feedback="more_like_this"),
    ]
    latest = engine.latest_entries(entries)
    assert latest["a"].opinion == "loved"


# --- Exclusions ---------------------------------------------------------------
def test_exclusion_rules():
    titles = {"logged": title("logged", ["Drama"])}
    entries = [
        entry("logged", opinion="liked"),
        entry("nope", source="feedback", feedback="not_interested"),
    ]
    profile = engine.build_profile(entries, titles, NOW)
    kwargs = dict(watchlist={"saved"}, formats={"movie", "series"}, never_show={"Horror"})

    def excluded(t: TitleInfo) -> bool:
        return engine.is_excluded(t, profile, **kwargs)

    assert excluded(title("logged", ["Drama"]))
    assert excluded(title("saved", ["Drama"]))
    assert excluded(title("nope", ["Drama"]))  # not interested
    assert excluded(title("anime", ["Animation"], kind="anime"))  # outside formats
    assert excluded(title("scary", ["Horror", "Comedy"]))  # never show
    assert not excluded(title("fine", ["Drama"]))


def test_never_show_matches_merged_tv_genres():
    profile = engine.build_profile([], {}, NOW)
    t = title("tv", ["Sci-Fi & Fantasy"], kind="series")
    assert engine.is_excluded(t, profile, set(), {"series"}, {"Science Fiction"})


def test_not_interested_only_excludes_that_title():
    titles = {"nope": title("nope", ["Thriller"])}
    profile = engine.build_profile([entry("nope", source="feedback", feedback="not_interested")], titles, NOW)
    assert "nope" in profile.dismissed
    assert weight_of(profile, "genre:thriller") == 0.0


def test_rank_drops_excluded_candidates():
    titles = {"seed": title("seed", ["Drama"])}
    profile = engine.build_profile([entry("seed", opinion="loved")], titles, NOW)
    candidates = [Candidate(title("seed", ["Drama"])), Candidate(title("w", ["Drama"])), Candidate(title("ok", ["Drama"]))]
    ranked = engine.rank(candidates, profile, watchlist={"w"})
    assert [r.title.title_id for r in ranked] == ["ok"]


# --- Scoring and reasons ------------------------------------------------------
def test_disliked_features_are_penalised():
    titles = {"good": title("good", ["Comedy"]), "bad": title("bad", ["Romance"])}
    entries = [entry("good", opinion="loved"), entry("bad", opinion="disliked")]
    profile = engine.build_profile(entries, titles, NOW)
    comedy, _ = engine.score(title("c", ["Comedy"]), profile)
    romcom, _ = engine.score(title("rc", ["Comedy", "Romance"]), profile)
    assert comedy > romcom


def test_reasons_mention_seed_and_readable_feature():
    seed = title("shaun", ["Horror", "Comedy"], name="Shaun of the Dead")
    profile = engine.build_profile([entry("shaun", opinion="loved")], {"shaun": seed}, NOW)
    cand = Candidate(title("x", ["Horror", "Comedy"], year=2009), seeds=["shaun"])
    [rec] = engine.rank([cand], profile, names={"shaun": "Shaun of the Dead"})
    assert rec.reasons[0] == "Because you loved Shaun of the Dead"
    assert rec.reasons[1] == "Comedy-horror"
    assert len(rec.reasons) == 2


def test_feature_text():
    assert engine.feature_text("decgenre:1980s:action") == "1980s action"
    assert engine.feature_text("pair:comedy+horror") == "Comedy-horror"
    assert engine.feature_text("director:Edgar Wright") == "Directed by Edgar Wright"


# --- Diversity re-rank --------------------------------------------------------
def test_diversity_caps_shared_top_feature_in_top_10():
    def rec(tid: str, score: float, feat: str) -> engine.Recommendation:
        return engine.Recommendation(title(tid, []), score, [], top_feature=feat)

    # Horror dominates the raw scores...
    recs = [rec(f"h{i}", 1 - i / 100, "genre:horror") for i in range(6)]
    recs += [rec(f"o{i}", 0.5 - i / 100, f"genre:other{i}") for i in range(8)]
    out = engine.diversify(recs)
    top10 = out[:10]
    # ...but only 2 horror titles make the top 10.
    assert sum(r.top_feature == "genre:horror" for r in top10) == 2
    assert [r.title.title_id for r in top10[:3]] == ["h0", "h1", "o0"]
    # Nothing is lost: the other horror titles follow.
    assert len(out) == len(recs)
    assert [r.title.title_id for r in out[10:]] == ["h2", "h3", "h4", "h5"]


def test_diversity_falls_back_when_there_is_not_enough_variety():
    recs = [engine.Recommendation(title(f"h{i}", []), 1 - i / 100, [], top_feature="genre:horror") for i in range(5)]
    out = engine.diversify(recs)
    assert [r.title.title_id for r in out] == ["h0", "h1", "h2", "h3", "h4"]


# --- Exploration slot ---------------------------------------------------------
def _exploration_setup():
    logged = {f"l{i}": title(f"l{i}", ["Comedy", "Drama"], year=2004) for i in range(3)}
    entries = [entry(tid, opinion="loved") for tid in logged]
    profile = engine.build_profile(entries, logged, NOW)
    candidates = [Candidate(title(f"c{i}", ["Comedy", "Drama"], year=2004)) for i in range(12)]
    # Shares the decade/format with the user's taste, but Western is new to them.
    candidates.append(Candidate(title("western", ["Western", "Drama"], year=2004)))
    return profile, candidates


def test_exploration_takes_one_of_ten_slots():
    profile, candidates = _exploration_setup()
    ranked = engine.rank(candidates, profile, limit=12)
    explorers = [r for r in ranked if r.is_exploration]
    assert len(explorers) == 1
    assert ranked[9].is_exploration
    assert ranked[9].title.title_id == "western"
    assert ranked[9].reasons[0] == "Something different"
    assert "Western" in ranked[9].reasons[1]


def test_exploration_skips_genres_the_user_already_loves():
    seed = title("shaun", ["Horror", "Comedy"])
    profile = engine.build_profile([entry("shaun", opinion="loved")], {"shaun": seed}, NOW)
    # Logged only once, but loved: that's evidence, not "something different".
    assert engine._novel_feature(title("x", ["Horror", "Comedy"]), profile) is None


def test_no_exploration_without_a_novel_feature():
    profile, candidates = _exploration_setup()
    ranked = engine.rank(candidates[:-1], profile, limit=12)
    assert not any(r.is_exploration for r in ranked)


def test_exploration_needs_a_decent_score():
    profile, candidates = _exploration_setup()
    # Nothing in common with the user's taste: not a "decent" score.
    candidates[-1] = Candidate(title("western", ["Western"], year=1950, kind="series"))
    ranked = engine.rank(candidates, profile, limit=12)
    assert not any(r.is_exploration for r in ranked)


# --- Format balance -----------------------------------------------------------
def _pool(kind: str, n: int, genres: list[str]) -> list[Candidate]:
    return [Candidate(title(f"{kind}{i}", genres, kind=kind)) for i in range(n)]


def _movie_heavy_profile():
    logged = {f"m{i}": title(f"m{i}", ["Action", "Thriller"]) for i in range(10)}
    entries = [entry(tid, opinion="loved", status="finished") for tid in logged]
    return entries, logged, engine.build_profile(entries, logged, NOW)


def _kinds(recs) -> Counter:
    return Counter(r.title.kind for r in recs)


def test_movie_heavy_user_still_gets_two_series_and_two_anime():
    entries, logged, profile = _movie_heavy_profile()
    # Movies match their taste far better than anything else.
    candidates = _pool("movie", 20, ["Action", "Thriller"]) + _pool("series", 10, ["Drama"]) + _pool("anime", 10, ["Animation"])
    engagement = engine.format_engagement(entries, logged, [], NOW)
    debug: dict = {}
    ranked = engine.rank(candidates, profile, engagement=engagement, limit=12, debug=debug)
    kinds = _kinds(ranked)
    assert len(ranked) == 12
    assert kinds["series"] == 2
    assert kinds["anime"] == 2
    assert kinds["movie"] == 8
    assert debug["movie"] == {"candidates": 20, "slots": 8, "minimum": 2, "engagement": 1.0}
    assert debug["anime"]["slots"] == 2


def test_user_who_ignores_anime_gets_one_anime():
    entries, logged, profile = _movie_heavy_profile()
    candidates = _pool("movie", 20, ["Action", "Thriller"]) + _pool("series", 10, ["Drama"]) + _pool("anime", 10, ["Animation"])
    # Last 30 anime impressions: ignored or dismissed, never clicked.
    anime_outcomes: list[str | None] = [None] * 25 + ["dismissed"] * 5
    minimums = {
        "movie": engine.format_minimum([]),
        "series": engine.format_minimum([]),
        "anime": engine.format_minimum(anime_outcomes),
    }
    assert minimums == {"movie": 2, "series": 2, "anime": 1}
    engagement = engine.format_engagement(entries, logged, [("anime", o) for o in anime_outcomes], NOW)
    ranked = engine.rank(candidates, profile, engagement=engagement, minimums=minimums, limit=12)
    kinds = _kinds(ranked)
    assert kinds["anime"] == 1
    assert kinds["series"] == 2
    assert kinds["movie"] == 9


def test_only_movies_chosen_gets_no_series_or_anime():
    entries, logged, profile = _movie_heavy_profile()
    candidates = _pool("movie", 20, ["Action"]) + _pool("series", 10, ["Drama"]) + _pool("anime", 10, ["Animation"])
    ranked = engine.rank(candidates, profile, formats={"movie"}, limit=12)
    assert _kinds(ranked) == Counter({"movie": 12})


@pytest.mark.parametrize(
    "outcomes, expected",
    [
        ([], 2),  # no history yet
        ([None] * 4, 2),  # not enough ignores
        ([None] * 10, 1),
        (["dismissed"] * 3 + [None] * 2, 1),
        ([None] * 20 + ["clicked"], 2),  # any positive reaction keeps 2
        ([None] * 29 + ["trailer"], 2),
        ([None] * 30 + ["liked"], 1),  # older than the last 30: doesn't count
    ],
)
def test_format_minimum(outcomes, expected):
    assert engine.format_minimum(outcomes) == expected


def test_allocation_is_proportional_and_respects_capacity():
    slots = engine.allocate_slots(
        ["movie", "series", "anime"],
        available={"movie": 50, "series": 50, "anime": 3},
        engagement={"movie": 0.5, "series": 0.25, "anime": 0.25},
        minimums={"movie": 2, "series": 2, "anime": 2},
        total=12,
    )
    assert sum(slots.values()) == 12
    assert slots["anime"] == 3  # capped by candidates
    assert slots["movie"] > slots["series"] >= 2


def test_format_with_no_candidates_gives_its_slots_away():
    slots = engine.allocate_slots(
        ["movie", "anime"], {"movie": 30, "anime": 0}, {"movie": 0.5, "anime": 0.5}, {}, 12
    )
    assert slots == {"movie": 12, "anime": 0}


def test_engagement_shares():
    titles = {"m": title("m", ["Drama"]), "s": title("s", ["Drama"], kind="series")}
    entries = [entry("m", opinion="loved"), entry("s", opinion="liked")]
    shares = engine.format_engagement(entries, titles, [("anime", "clicked"), ("anime", None)], NOW)
    # loved 2.0, liked 1.5, one positive anime impression 0.5
    assert shares["movie"] == pytest.approx(2.0 / 4.0)
    assert shares["series"] == pytest.approx(1.5 / 4.0)
    assert shares["anime"] == pytest.approx(0.5 / 4.0)


# --- Trailer views ------------------------------------------------------------
def test_trailer_watched_10s_adds_weak_signal_once():
    titles = {"t": title("t", ["Western"])}
    views = [
        engine.TrailerView("t", 12, days_ago(0)),
        engine.TrailerView("t", 40, days_ago(1)),  # same title: counts once
    ]
    profile = engine.build_profile([], titles, NOW, views)
    assert weight_of(profile, "genre:western") == pytest.approx(0.2)
    # A trailer view isn't a log entry.
    assert profile.logged == set()


def test_short_trailer_view_is_ignored():
    titles = {"t": title("t", ["Western"])}
    profile = engine.build_profile([], titles, NOW, [engine.TrailerView("t", 9, days_ago(0))])
    assert weight_of(profile, "genre:western") == 0.0
