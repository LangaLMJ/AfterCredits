import { Fragment, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Search } from "lucide-react";
import Avatar from "../components/Avatar";
import AvailabilityBadge from "../components/AvailabilityBadge";
import JustWatchCredit from "../components/JustWatchCredit";
import LogTitleButton from "../components/LogTitleButton";
import Navbar from "../components/Navbar";
import Poster from "../components/Poster";
import TitleCard from "../components/TitleCard";
import TitleStatusBadge from "../components/TitleStatusBadge";
import TmdbAttribution from "../components/TmdbAttribution";
import TrailerButton from "../components/TrailerButton";
import WatchlistButton from "../components/WatchlistButton";
import WhereToWatch from "../components/WhereToWatch";
import { ApiError, getTitleDetails, isAbortError, type EntityKind, type Named, type TitleDetails } from "../lib/api";
import { AVATAR_COLORS } from "../lib/avatar";
import { errorMessage } from "../lib/db";
import { useNotifications } from "../lib/notifications-context";
import { useProfile } from "../lib/profile-context";
import { isReleased, upcomingLabel } from "../lib/releases";
import { entityPath, isNeverShown } from "../lib/search";
import { openSearch } from "../lib/search-bar";
import { useTitleStates } from "../lib/user-title-state";
import { KIND_LABEL } from "../mock/titles";

/** Some titles have 40+ keywords; the rest are behind "Show all". */
const KEYWORDS_SHOWN = 12;

interface Loaded {
  key: string;
  details: TitleDetails | null;
  notFound: boolean;
  error: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** 136 → "2h 16m". */
function runtimeLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours}h`, minutes % 60 && `${minutes % 60}m`].filter(Boolean).join(" ");
}

function lengthLabel({ runtime, seasons, episodes }: TitleDetails): string {
  if (runtime) return runtimeLabel(runtime);
  return [seasons && plural(seasons, "season"), episodes && plural(episodes, "episode")].filter(Boolean).join(", ");
}

/** "Released 31 March 1999", or only the year if that's all TMDB knows. */
function releasedLabel({ title, release }: TitleDetails): string {
  const verb = title.id.startsWith("tv-") ? "First aired" : "Released";
  if (release.precision !== "day") return `${verb} ${release.date?.slice(0, 4)}`;
  return `${verb} ${new Date(`${release.date}T00:00`).toLocaleDateString(undefined, { dateStyle: "long" })}`;
}

/** "A, B, C", each linking to its search page. */
function Links({ kind, items }: { kind: EntityKind; items: Named[] }) {
  return items.map((item, i) => (
    <Fragment key={item.id}>
      {i > 0 && ", "}
      <Link to={entityPath({ kind, id: item.id })}>{item.name}</Link>
    </Fragment>
  ));
}

function Skeleton() {
  return (
    <div role="status" aria-label="Loading title">
      <div className="title-hero">
        <div className="container title-hero-inner">
          <div className="skeleton skeleton-poster" />
          <div className="title-hero-info">
            <div className="skeleton" style={{ width: "min(420px, 90%)", height: 44 }} />
            <div className="skeleton skeleton-line" style={{ width: "min(300px, 70%)" }} />
            <div className="skeleton" style={{ width: "min(340px, 80%)", height: 40, borderRadius: 999 }} />
          </div>
        </div>
      </div>
      <div className="container title-about">
        <div className="skeleton skeleton-line" />
        <div className="skeleton skeleton-line" />
        <div className="skeleton skeleton-line short" />
      </div>
    </div>
  );
}

function Details({ details }: { details: TitleDetails }) {
  const { title, release, cast, directors, creators, companies, collection, keywords } = details;
  const { profile } = useProfile();
  const { today } = useNotifications();
  const { entries, loading: entriesLoading } = useTitleStates();
  const [allKeywords, setAllKeywords] = useState(false);

  const length = lengthLabel(details);
  const makers = directors.length > 0 ? directors : creators;
  const shownKeywords = allKeywords ? keywords : keywords.slice(0, KEYWORDS_SHOWN);
  // Wait for the log, so logged titles don't flash by.
  const similar = entriesLoading
    ? []
    : details.recommendations.filter((t) => !entries.has(t.id) && !isNeverShown(t, profile?.neverShow ?? []));

  return (
    <>
      <div className="title-hero">
        {details.backdropUrl && (
          <div className="title-backdrop">
            <img src={details.backdropUrl} alt="" />
          </div>
        )}
        <div className="container title-hero-inner">
          <Poster title={title} />
          <div className="title-hero-info">
            <h1>
              {title.name} {title.year && <span className="title-year">({title.year})</span>}
            </h1>
            <div className="title-meta">
              <span className="type-badge type-badge-inline">{KIND_LABEL[title.kind]}</span>
              {title.genres.length > 0 && <span>{title.genres.join(", ")}</span>}
              {length && <span>{length}</span>}
              {isReleased(release, today) ? (
                <span>{releasedLabel(details)}</span>
              ) : (
                <span className="release-badge">{upcomingLabel(release, today)}</span>
              )}
            </div>
            <div className="title-badges">
              <TitleStatusBadge titleId={title.id} />
              <AvailabilityBadge titleId={title.id} />
            </div>
            <div className="title-actions">
              <LogTitleButton title={title} />
              <WatchlistButton titleId={title.id} />
              <TrailerButton title={title} />
            </div>
          </div>
        </div>
      </div>

      <div className="container">
        <section className="dash-section title-about" aria-label="About">
          <p className={details.overview ? "title-overview" : "muted"}>
            {details.overview ?? "There's no description for this title yet."}
          </p>
          {(makers.length > 0 || companies.length > 0) && (
            <dl className="title-facts">
              {makers.length > 0 && (
                <>
                  <dt>{directors.length > 0 ? "Directed by" : "Created by"}</dt>
                  <dd><Links kind="person" items={makers} /></dd>
                </>
              )}
              {companies.length > 0 && (
                <>
                  <dt>{companies.length === 1 ? "Studio" : "Studios"}</dt>
                  <dd><Links kind="company" items={companies} /></dd>
                </>
              )}
            </dl>
          )}
          {collection && (
            <p className="title-collection">
              <Link to={entityPath({ kind: "collection", id: collection.id })}>Part of the {collection.name.replace(/^the /i, "")}</Link>
            </p>
          )}
        </section>

        <WhereToWatch titleId={title.id} />

        {cast.length > 0 && (
          <section className="dash-section">
            <h2 className="section-title">Cast</h2>
            <ul className="cast-row">
              {cast.map((person) => (
                <li key={person.id}>
                  <Link to={entityPath({ kind: "person", id: person.id })} className="cast-card">
                    <Avatar
                      size="lg"
                      name={person.name}
                      url={person.photoUrl}
                      color={AVATAR_COLORS[person.id % AVATAR_COLORS.length].value}
                      alt=""
                    />
                    <span className="cast-name">{person.name}</span>
                    {person.character && <span className="muted">{person.character}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {keywords.length > 0 && (
          <section className="dash-section">
            <h2 className="section-title">Themes</h2>
            <div className="keyword-chips">
              {shownKeywords.map((keyword) => (
                <Link key={keyword.id} to={entityPath({ kind: "keyword", id: keyword.id })} className="chip">
                  {keyword.name}
                </Link>
              ))}
              {shownKeywords.length < keywords.length && (
                <button type="button" className="link-button" onClick={() => setAllKeywords(true)}>
                  Show all {keywords.length}
                </button>
              )}
            </div>
          </section>
        )}

        {similar.length > 0 && (
          <section className="dash-section">
            <h2 className="section-title">More like this</h2>
            <div className="card-row">
              {similar.map((t) => (
                <TitleCard key={t.id} title={t}>
                  <WatchlistButton titleId={t.id} />
                </TitleCard>
              ))}
            </div>
            <JustWatchCredit titleIds={similar.map((t) => t.id)} />
          </section>
        )}
      </div>
    </>
  );
}

export default function TitlePage() {
  const { mediaType, tmdbId } = useParams();
  const { profile, loading: profileLoading } = useProfile();
  const country = profile?.country ?? "";
  const id = `${mediaType}-${tmdbId}`;
  const [attempt, setAttempt] = useState(0);
  const key = [id, country, attempt].join("|");
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (profileLoading) return;
    const controller = new AbortController();
    getTitleDetails(id, country, controller.signal)
      .then((details) => setLoaded({ key, details, notFound: false, error: "" }))
      .catch((err) => {
        if (isAbortError(err)) return;
        const notFound = err instanceof ApiError && (err.status === 404 || err.status === 422);
        setLoaded({ key, details: null, notFound, error: errorMessage(err) });
      });
    return () => controller.abort();
  }, [id, country, key, profileLoading]);

  const current = loaded?.key === key ? loaded : null;

  return (
    <>
      <Navbar variant="app" />
      <main className="title-page">
        {!current ? (
          <Skeleton />
        ) : current.details ? (
          <Details key={id} details={current.details} />
        ) : (
          <div className="container page-status title-problem" role="alert">
            <h1 className="dash-title">{current.notFound ? "Title not found" : "Couldn't load this title"}</h1>
            <p className="muted">
              {current.notFound ? "It may have been removed from TMDB, or the link is wrong." : current.error}
            </p>
            {current.notFound ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={openSearch}>
                <Search size={15} /> Search titles
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
            )}
          </div>
        )}
      </main>
      <TmdbAttribution />
    </>
  );
}
