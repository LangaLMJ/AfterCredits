"""Recommendation engine v1: pure scoring logic, no network or database access.

Every title is turned into a set of features ("genre:horror", "decade:1980s",
"cast:Simon Pegg", ...). The user's taste profile is, for each feature, the sum of
(signal weight × time decay) over the titles they've logged. Candidates are scored by
cosine similarity against the positive part of that profile, minus a penalty for
features the user has shown they dislike.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from itertools import combinations
from typing import Iterable, TypeVar

ENGINE_VERSION = "v1"

# --- Signal weights ---------------------------------------------------------
OPINION_WEIGHT = {"loved": 1.5, "liked": 1.0, "neutral": 0.0, "disliked": -1.0}
FINISHED_WEIGHT = 0.3
LONG_SERIES_EPISODES = 24
LONG_SERIES_MULTIPLIER = 1.5
PROGRESS_WEIGHT = {"just_started": 0.1, "partway": 0.3, "nearly_done": 0.5, "caught_up": 0.8}
# Watching with an exact episode but no bucket: treat as partway.
DEFAULT_PROGRESS_WEIGHT = PROGRESS_WEIGHT["partway"]
DROP_WEIGHT = {"early": -0.5, "partway": -0.3, "late": -0.1}
DEFAULT_DROP_WEIGHT = DROP_WEIGHT["partway"]
# A drop only counts against a feature once this many dropped titles share it.
DROP_GENERALISE_MIN = 2
REWATCH_WEIGHT = 0.5
# "Loved" also boosts the people and studios behind a title, not just its genres.
LOVED_SPECIFIC_BONUS = 0.75
FEEDBACK_WEIGHT = {"more_like_this": 1.5, "less_like_this": -1.5}

# Watching a trailer for 10+ seconds is a weak positive signal.
TRAILER_WEIGHT = 0.2
TRAILER_MIN_SECONDS = 10

# --- Format balance ---------------------------------------------------------
ALL_FORMATS = ("movie", "series", "anime")
FORMAT_MIN_SLOTS = 2
# Lowered to 1 when the last N impressions of a format got no positive reaction
# and at least this many dismissals/ignores.
FORMAT_MIN_SLOTS_IGNORED = 1
FORMAT_RECENT_IMPRESSIONS = 30
FORMAT_IGNORED_MIN = 5
POSITIVE_OUTCOMES = {"clicked", "logged", "watchlisted", "liked", "loved", "trailer"}
NEGATIVE_OUTCOMES = {"dismissed", None}  # None = shown and ignored
# How much each logged title counts towards its format's share of the extra slots.
ENGAGEMENT_OPINION = {"loved": 2.0, "liked": 1.5, "neutral": 1.0, "disliked": 0.25}
ENGAGEMENT_NO_OPINION = 1.0
ENGAGEMENT_PER_POSITIVE_IMPRESSION = 0.5

# --- Time decay -------------------------------------------------------------
HALF_LIFE_DAYS = 180.0
WATCHED_WHEN_AGE_DAYS = {"recent": 0.0, "this_year": 180.0, "years_ago": 730.0}

# --- Scoring ----------------------------------------------------------------
# How much each kind of feature counts in a title's vector.
FEATURE_TYPE_WEIGHT = {
    "genre": 1.0,
    "pair": 0.8,
    "decgenre": 0.6,
    "decade": 0.4,
    "format": 0.5,
    "lang": 0.5,
    "kw": 0.5,
    "cast": 0.6,
    "director": 0.8,
    "creator": 0.8,
    "company": 0.4,
}
SPECIFIC_TYPES = {"cast", "director", "creator", "company"}
NEGATIVE_PENALTY = 0.5
MAX_KEYWORDS = 15

# --- Ranking ----------------------------------------------------------------
DIVERSITY_TOP_N = 10
DIVERSITY_MAX_SHARED = 2
EXPLORATION_EVERY = 10  # 1 of every 10 slots
# A feature counts as "little evidence" when at most this many logged titles have it
# and its weight is still small either way.
LOW_EVIDENCE_TITLES = 1
LOW_EVIDENCE_WEIGHT = 0.5
# "Decent" score for an exploration pick: at least this share of the best score.
EXPLORATION_MIN_RELATIVE = 0.4
EXPLORATION_LABEL = "Something different"

# TV genres on TMDB are merged ("Sci-Fi & Fantasy"); split them so series and movies
# share features and match the genre names used in Settings → never show.
GENRE_ALIASES = {
    "Action & Adventure": ["Action", "Adventure"],
    "Sci-Fi & Fantasy": ["Science Fiction", "Fantasy"],
    "War & Politics": ["War"],
}

LANGUAGE_NAMES = {
    "en": "English", "ja": "Japanese", "ko": "Korean", "fr": "French", "es": "Spanish",
    "de": "German", "it": "Italian", "zh": "Chinese", "cn": "Cantonese", "hi": "Hindi",
    "pt": "Portuguese", "ru": "Russian", "sv": "Swedish", "da": "Danish", "no": "Norwegian",
    "th": "Thai", "tr": "Turkish", "pl": "Polish", "nl": "Dutch",
}
FORMAT_NAMES = {"movie": "Movies", "series": "Series", "anime": "Anime"}


# =============================================================================
# Data
# =============================================================================
@dataclass
class TitleInfo:
    title_id: str  # "movie-123" / "tv-456"
    name: str
    kind: str  # movie | series | anime
    year: int | None = None
    genres: list[str] = field(default_factory=list)
    original_language: str = ""
    keywords: list[str] = field(default_factory=list)
    cast: list[str] = field(default_factory=list)
    directors: list[str] = field(default_factory=list)
    creators: list[str] = field(default_factory=list)
    companies: list[str] = field(default_factory=list)
    number_of_episodes: int | None = None


@dataclass
class Entry:
    """One watch_log row."""

    title_id: str
    created_at: datetime
    source: str = "log"
    status: str | None = None
    opinion: str | None = None
    progress_bucket: str | None = None
    drop_point: str | None = None
    is_rewatch: bool = False
    watched_when: str | None = None
    feedback: str | None = None
    id: int = 0


@dataclass
class TrailerView:
    title_id: str
    watched_seconds: int
    created_at: datetime


# A row with a created_at, for since_reset.
Dated = TypeVar("Dated", Entry, TrailerView)


@dataclass
class Candidate:
    title: TitleInfo
    # Logged titles that TMDB says this is similar to / recommended from.
    seeds: list[str] = field(default_factory=list)


@dataclass
class Profile:
    weights: dict[str, float]
    # Number of logged titles that have each feature.
    evidence: Counter
    # title_id → signal (opinion + status, decayed) for the user's logged titles.
    title_signal: dict[str, float]
    # title_id → latest opinion, for "Because you loved X".
    title_opinion: dict[str, str | None]
    logged: set[str]
    dismissed: set[str]
    pos_norm: float = 0.0
    neg_norm: float = 0.0

    def __post_init__(self) -> None:
        self.pos_norm = math.sqrt(sum(w * w for w in self.weights.values() if w > 0))
        self.neg_norm = math.sqrt(sum(w * w for w in self.weights.values() if w < 0))


@dataclass
class Recommendation:
    title: TitleInfo
    score: float
    reasons: list[str]
    is_exploration: bool = False
    top_feature: str | None = None


# =============================================================================
# Features
# =============================================================================
def expand_genres(genres: Iterable[str]) -> list[str]:
    out: list[str] = []
    for g in genres:
        for name in GENRE_ALIASES.get(g, [g]):
            if name not in out:
                out.append(name)
    return out


def features(t: TitleInfo) -> dict[str, float]:
    """Feature → weight in this title's vector."""
    w = FEATURE_TYPE_WEIGHT
    f: dict[str, float] = {}
    genres = sorted({g.lower() for g in expand_genres(t.genres)})
    decade = f"{t.year // 10 * 10}s" if t.year else None

    for g in genres:
        f[f"genre:{g}"] = w["genre"]
        if decade:
            f[f"decgenre:{decade}:{g}"] = w["decgenre"]
    for a, b in combinations(genres, 2):
        f[f"pair:{a}+{b}"] = w["pair"]
    if decade:
        f[f"decade:{decade}"] = w["decade"]
    f[f"format:{t.kind}"] = w["format"]
    if t.original_language:
        f[f"lang:{t.original_language}"] = w["lang"]
    for k in t.keywords[:MAX_KEYWORDS]:
        f[f"kw:{k.lower()}"] = w["kw"]
    for name in t.cast[:5]:
        f[f"cast:{name}"] = w["cast"]
    for name in t.directors:
        f[f"director:{name}"] = w["director"]
    for name in t.creators:
        f[f"creator:{name}"] = w["creator"]
    for name in t.companies[:3]:
        f[f"company:{name}"] = w["company"]
    return f


def feature_type(feature: str) -> str:
    return feature.split(":", 1)[0]


def _sentence(text: str) -> str:
    return text[:1].upper() + text[1:]


def feature_text(feature: str) -> str:
    """'pair:comedy+horror' → 'Comedy-horror', 'decgenre:1980s:action' → '1980s action'."""
    kind, _, value = feature.partition(":")
    if kind == "genre":
        return _sentence(value)
    if kind == "pair":
        a, _, b = value.partition("+")
        return _sentence(f"{a}-{b}")
    if kind == "decgenre":
        decade, _, genre = value.partition(":")
        return f"{decade} {genre}"
    if kind == "decade":
        return f"From the {value}"
    if kind == "format":
        return FORMAT_NAMES.get(value, _sentence(value))
    if kind == "lang":
        return f"{LANGUAGE_NAMES.get(value, value.upper())}-language"
    if kind == "kw":
        return _sentence(value)
    if kind == "cast":
        return f"Starring {value}"
    if kind == "director":
        return f"Directed by {value}"
    if kind == "creator":
        return f"Created by {value}"
    if kind == "company":
        return f"From {value}"
    return value


# =============================================================================
# Profile
# =============================================================================
def decay(entry: Entry, now: datetime) -> float:
    """Half-life of 180 days. watched_when, when set, replaces the log date."""
    if entry.watched_when in WATCHED_WHEN_AGE_DAYS:
        age = WATCHED_WHEN_AGE_DAYS[entry.watched_when]
    else:
        age = max(0.0, (now - entry.created_at).total_seconds() / 86400)
    return 0.5 ** (age / HALF_LIFE_DAYS)


def status_weight(entry: Entry, title: TitleInfo | None) -> float:
    """Positive status weight (drops are handled separately so they can be generalised)."""
    weight = 0.0
    if entry.status == "finished":
        weight = FINISHED_WEIGHT
        episodes = title.number_of_episodes if title else None
        if title and title.kind != "movie" and episodes and episodes >= LONG_SERIES_EPISODES:
            weight *= LONG_SERIES_MULTIPLIER
    elif entry.status == "watching":
        weight = PROGRESS_WEIGHT.get(entry.progress_bucket or "", DEFAULT_PROGRESS_WEIGHT)
    return weight


def drop_weight(entry: Entry) -> float:
    if entry.status != "dropped":
        return 0.0
    return DROP_WEIGHT.get(entry.drop_point or "", DEFAULT_DROP_WEIGHT)


def latest_entries(entries: Iterable[Entry]) -> dict[str, Entry]:
    """The current (latest) log entry per title, ignoring feedback rows."""
    latest: dict[str, Entry] = {}
    for e in entries:
        if e.source == "feedback":
            continue
        cur = latest.get(e.title_id)
        if cur is None or (e.created_at, e.id) > (cur.created_at, cur.id):
            latest[e.title_id] = e
    return latest


def since_reset(rows: Iterable[Dated], taste_reset_at: datetime | None) -> list[Dated]:
    """The rows to learn from: only those created since the user last reset their taste.
    Goes by when the row was created, whatever its watched_when says."""
    return [r for r in rows if taste_reset_at is None or r.created_at >= taste_reset_at]


def build_profile(
    entries: list[Entry],
    titles: dict[str, TitleInfo],
    now: datetime,
    trailer_views: Iterable[TrailerView] = (),
    taste_reset_at: datetime | None = None,
) -> Profile:
    # A taste reset forgets what was learned, not what was logged or hidden: those
    # titles still aren't recommended again.
    logged = {e.title_id for e in entries if e.source != "feedback"}
    dismissed = {e.title_id for e in entries if e.source == "feedback" and e.feedback == "not_interested"}
    entries = since_reset(entries, taste_reset_at)
    trailer_views = since_reset(trailer_views, taste_reset_at)

    latest = latest_entries(entries)
    # History: a title counts as a rewatch if any of its entries says so.
    rewatched = {e.title_id for e in entries if e.source != "feedback" and e.is_rewatch}

    weights: dict[str, float] = defaultdict(float)
    evidence: Counter = Counter()
    title_signal: dict[str, float] = {}

    dropped_feature_counts: Counter = Counter()
    for tid, e in latest.items():
        if e.status == "dropped" and tid in titles:
            dropped_feature_counts.update(features(titles[tid]).keys())

    for tid, e in latest.items():
        title = titles.get(tid)
        d = decay(e, now)
        # Onboarding picks (status null) count by opinion only.
        base = OPINION_WEIGHT.get(e.opinion or "", 0.0) + status_weight(e, title)
        if tid in rewatched:
            base += REWATCH_WEIGHT
        title_signal[tid] = base * d
        if title is None:
            continue
        drop = drop_weight(e)
        for feat in features(title):
            w = base
            if drop and dropped_feature_counts[feat] >= DROP_GENERALISE_MIN:
                w += drop
            if e.opinion == "loved" and feature_type(feat) in SPECIFIC_TYPES:
                w += LOVED_SPECIFIC_BONUS
            weights[feat] += w * d
            evidence[feat] += 1

    # Feedback: the latest "more/less like this" per title.
    latest_feedback: dict[str, Entry] = {}
    for e in entries:
        if e.source == "feedback" and e.feedback in FEEDBACK_WEIGHT:
            cur = latest_feedback.get(e.title_id)
            if cur is None or (e.created_at, e.id) > (cur.created_at, cur.id):
                latest_feedback[e.title_id] = e
    for tid, e in latest_feedback.items():
        title = titles.get(tid)
        if title is None:
            continue
        w = FEEDBACK_WEIGHT[e.feedback or ""] * decay(e, now)
        for feat in features(title):
            weights[feat] += w

    # Trailers watched for 10+ seconds: a weak nudge, once per title (most recent view).
    latest_trailer: dict[str, TrailerView] = {}
    for v in trailer_views:
        if v.watched_seconds < TRAILER_MIN_SECONDS:
            continue
        cur = latest_trailer.get(v.title_id)
        if cur is None or v.created_at > cur.created_at:
            latest_trailer[v.title_id] = v
    for tid, v in latest_trailer.items():
        title = titles.get(tid)
        if title is None:
            continue
        age = max(0.0, (now - v.created_at).total_seconds() / 86400)
        w = TRAILER_WEIGHT * 0.5 ** (age / HALF_LIFE_DAYS)
        for feat in features(title):
            weights[feat] += w

    return Profile(
        weights=dict(weights),
        evidence=evidence,
        title_signal=title_signal,
        title_opinion={tid: e.opinion for tid, e in latest.items()},
        logged=logged,
        dismissed=dismissed,
    )


def seed_titles(profile: Profile, limit: int = 10) -> list[str]:
    """The user's top loved/liked titles, strongest (decayed) signal first."""
    liked = [
        tid for tid, op in profile.title_opinion.items() if op in ("loved", "liked") and profile.title_signal[tid] > 0
    ]
    return sorted(liked, key=lambda tid: profile.title_signal[tid], reverse=True)[:limit]


# =============================================================================
# Candidates
# =============================================================================
def is_excluded(
    title: TitleInfo,
    profile: Profile,
    watchlist: set[str],
    formats: set[str],
    never_show: set[str],
) -> bool:
    if title.title_id in profile.logged or title.title_id in watchlist or title.title_id in profile.dismissed:
        return True
    if title.kind not in formats:
        return True
    blocked = {g.lower() for g in never_show}
    return any(g.lower() in blocked for g in expand_genres(title.genres))


# =============================================================================
# Scoring
# =============================================================================
def score(title: TitleInfo, profile: Profile) -> tuple[float, dict[str, float]]:
    """Cosine with the positive profile minus a penalty for disliked features.

    Returns the score and each positive feature's contribution (for reasons).
    """
    vec = features(title)
    norm = math.sqrt(sum(v * v for v in vec.values()))
    if norm == 0:
        return 0.0, {}
    contributions: dict[str, float] = {}
    pos_dot = neg_dot = 0.0
    for feat, v in vec.items():
        w = profile.weights.get(feat, 0.0)
        if w > 0:
            pos_dot += w * v
            contributions[feat] = w * v
        elif w < 0:
            neg_dot += -w * v
    pos = pos_dot / (profile.pos_norm * norm) if profile.pos_norm else 0.0
    neg = neg_dot / (profile.neg_norm * norm) if profile.neg_norm else 0.0
    return pos - NEGATIVE_PENALTY * neg, contributions


# On equal taste weight, the more descriptive feature makes the better reason.
_SPECIFICITY = ["pair", "decgenre", "director", "creator", "cast", "genre", "kw", "company", "decade", "lang", "format"]


def _is_reason_worthy(feature: str) -> bool:
    """Format, decade and English are shared by most titles: they count towards the
    score but make poor reasons (and would defeat the diversity cap)."""
    kind = feature_type(feature)
    return kind not in ("format", "decade") and feature != "lang:en"


def _top_features(contributions: dict[str, float], profile: Profile) -> list[str]:
    """Features that matched the user's taste, strongest first, skipping a genre already
    covered by a more descriptive pair/decade feature ("Horror" after "Comedy-horror")."""
    ordered = sorted(
        (f for f in contributions if _is_reason_worthy(f)),
        key=lambda f: (-round(profile.weights.get(f, 0.0), 6), _SPECIFICITY.index(feature_type(f)), f),
    )
    picked: list[str] = []
    covered: set[str] = set()
    for feat in ordered:
        kind, _, value = feat.partition(":")
        if kind == "genre" and value in covered:
            continue
        if kind == "pair":
            covered.update(value.split("+"))
        elif kind == "decgenre":
            covered.add(value.partition(":")[2])
        picked.append(feat)
    return picked


def reasons_for(
    candidate: Candidate, contributions: dict[str, float], profile: Profile, names: dict[str, str]
) -> list[str]:
    reasons: list[str] = []
    seeds = [s for s in candidate.seeds if profile.title_opinion.get(s) in ("loved", "liked")]
    if seeds:
        best = max(seeds, key=lambda s: profile.title_signal.get(s, 0.0))
        reasons.append(f"Because you {profile.title_opinion[best]} {names.get(best, 'a title you logged')}")
    for feat in _top_features(contributions, profile):
        if len(reasons) >= 2:
            break
        reasons.append(feature_text(feat))
    return reasons[:2]


def diversify(recs: list[Recommendation], top_n: int = DIVERSITY_TOP_N, max_shared: int = DIVERSITY_MAX_SHARED):
    """Keeps score order, but no more than `max_shared` titles with the same top feature in the top `top_n`."""
    top: list[Recommendation] = []
    rest: list[Recommendation] = []
    counts: Counter = Counter()
    for rec in recs:
        if len(top) < top_n and counts[rec.top_feature] < max_shared:
            top.append(rec)
            counts[rec.top_feature] += 1
        else:
            rest.append(rec)
    return top + rest


def _novel_feature(title: TitleInfo, profile: Profile) -> str | None:
    """A genre of this title the user has barely logged."""
    vec = features(title)
    novel = [
        f for f in vec
        if feature_type(f) == "genre"
        and profile.evidence.get(f, 0) <= LOW_EVIDENCE_TITLES
        and abs(profile.weights.get(f, 0.0)) < LOW_EVIDENCE_WEIGHT
    ]
    return sorted(novel)[0] if novel else None


# =============================================================================
# Format balance
# =============================================================================
def format_minimum(recent_outcomes: list[str | None]) -> int:
    """Minimum slots for a chosen format, from its most recent impressions (newest first)."""
    recent = recent_outcomes[:FORMAT_RECENT_IMPRESSIONS]
    if any(o in POSITIVE_OUTCOMES for o in recent):
        return FORMAT_MIN_SLOTS
    ignored = sum(1 for o in recent if o in NEGATIVE_OUTCOMES)
    return FORMAT_MIN_SLOTS_IGNORED if ignored >= FORMAT_IGNORED_MIN else FORMAT_MIN_SLOTS


def format_engagement(
    entries: list[Entry],
    titles: dict[str, TitleInfo],
    impression_outcomes: Iterable[tuple[str, str | None]],
    now: datetime,
) -> dict[str, float]:
    """How much the user engages with each format: their log (by opinion, decayed)
    plus positive reactions to recommendations. Shares, summing to 1 (or all 0)."""
    raw: dict[str, float] = defaultdict(float)
    for tid, e in latest_entries(entries).items():
        title = titles.get(tid)
        if title is None:
            continue
        weight = ENGAGEMENT_OPINION.get(e.opinion or "", ENGAGEMENT_NO_OPINION)
        raw[title.kind] += weight * decay(e, now)
    for kind, outcome in impression_outcomes:
        if outcome in POSITIVE_OUTCOMES:
            raw[kind] += ENGAGEMENT_PER_POSITIVE_IMPRESSION
    total = sum(raw.values())
    return {f: (raw[f] / total if total else 0.0) for f in ALL_FORMATS}


def allocate_slots(
    formats: list[str],
    available: dict[str, int],
    engagement: dict[str, float],
    minimums: dict[str, int],
    total: int,
) -> dict[str, int]:
    """Slots per format: each chosen format gets its minimum (if it has the candidates),
    and the rest are shared in proportion to engagement (Sainte-Laguë), never more
    than a format has candidates for."""
    slots = {f: min(minimums.get(f, FORMAT_MIN_SLOTS), available.get(f, 0)) for f in formats}
    # Too many minimums for a tiny list: trim from the least engaged format.
    while sum(slots.values()) > total:
        f = min((f for f in formats if slots[f] > 1), key=lambda f: engagement.get(f, 0.0), default=None)
        if f is None:
            break
        slots[f] -= 1
    extra = {f: 0 for f in formats}
    for _ in range(total - sum(slots.values())):
        open_formats = [f for f in formats if slots[f] < available.get(f, 0)]
        if not open_formats:
            break
        best = max(
            open_formats,
            key=lambda f: (engagement.get(f, 0.0) / (2 * extra[f] + 1), available[f] - slots[f]),
        )
        slots[best] += 1
        extra[best] += 1
    return slots


# =============================================================================
# Ranking
# =============================================================================
def rank(
    candidates: list[Candidate],
    profile: Profile,
    *,
    watchlist: set[str] = frozenset(),  # type: ignore[assignment]
    formats: set[str] = frozenset(ALL_FORMATS),  # type: ignore[assignment]
    never_show: set[str] = frozenset(),  # type: ignore[assignment]
    names: dict[str, str] | None = None,
    engagement: dict[str, float] | None = None,
    minimums: dict[str, int] | None = None,
    limit: int = 12,
    debug: dict | None = None,
) -> list[Recommendation]:
    """Scores, filters and orders candidates, balanced across the chosen formats.

    `names` maps logged title ids to names for reasons. `engagement` and `minimums`
    come from format_engagement / format_minimum. Pass a dict as `debug` to get the
    candidate count and slots per format.
    """
    names = names or {}
    chosen = [f for f in ALL_FORMATS if f in formats]
    seen: set[str] = set()
    scored: list[Recommendation] = []
    for c in candidates:
        t = c.title
        if t.title_id in seen or is_excluded(t, profile, watchlist, formats, never_show):
            continue
        seen.add(t.title_id)
        s, contrib = score(t, profile)
        top = _top_features(contrib, profile)
        scored.append(
            Recommendation(
                title=t,
                score=round(s, 4),
                reasons=reasons_for(c, contrib, profile, names),
                top_feature=top[0] if top else None,
            )
        )
    scored.sort(key=lambda r: (-r.score, r.title.title_id))

    pools: dict[str, list[Recommendation]] = {f: [r for r in scored if r.title.kind == f] for f in chosen}
    available = {f: len(pools[f]) for f in chosen}
    shares = engagement or {f: 1.0 / len(chosen) for f in chosen} if chosen else {}
    slots = allocate_slots(chosen, available, shares, minimums or {}, limit)
    if debug is not None:
        for f in chosen:
            debug[f] = {
                "candidates": available[f],
                "slots": slots[f],
                "minimum": (minimums or {}).get(f, FORMAT_MIN_SLOTS),
                "engagement": round(shares.get(f, 0.0), 3),
            }
    if not scored:
        return []

    # Exploration: 1 of every 10 slots goes to the best title with a decent score that
    # leans on a genre the user has barely logged. It counts towards its format's slots.
    picked_total = sum(slots.values())
    explore_slots = [i for i in range(picked_total) if i % EXPLORATION_EVERY == EXPLORATION_EVERY - 1]
    min_score = scored[0].score * EXPLORATION_MIN_RELATIVE
    explorers: list[Recommendation] = []
    remaining = dict(slots)
    for rec in scored:
        if len(explorers) >= len(explore_slots):
            break
        if rec.score <= 0 or rec.score < min_score or remaining.get(rec.title.kind, 0) == 0:
            continue
        novel = _novel_feature(rec.title, profile)
        if novel is None:
            continue
        rec.is_exploration = True
        rec.reasons = [EXPLORATION_LABEL, f"New for you: {feature_text(novel)}"]
        explorers.append(rec)
        remaining[rec.title.kind] -= 1

    # Each format's best titles for its slots, then one list by score.
    main = [r for f in chosen for r in [r for r in pools[f] if not r.is_exploration][: remaining[f]]]
    main.sort(key=lambda r: (-r.score, r.title.title_id))
    main = diversify(main)
    for slot, rec in zip(explore_slots, explorers):
        main.insert(min(slot, len(main)), rec)
    return main[:limit]
