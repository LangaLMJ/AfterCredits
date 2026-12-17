import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink } from "lucide-react";
import JustWatchCredit from "./JustWatchCredit";
import { isAbortError } from "../lib/api";
import { OFFER_LABELS, OFFER_TYPES, refreshAvailability, useAvailability, useProviders } from "../lib/availability";
import { errorMessage } from "../lib/db";
import { useProfile } from "../lib/profile-context";
import { countryName } from "../lib/region";

/** Title page: every way to watch it in the user's country, looked up again when over a day old. */
export default function WhereToWatch({ titleId }: { titleId: string }) {
  const { profile } = useProfile();
  const country = profile?.country ?? "";
  const services = profile?.services ?? [];
  const saved = useAvailability(titleId);
  const { byId } = useProviders(country);
  const [refreshed, setRefreshed] = useState<{ key: string; error: string } | null>(null);
  const key = `${country}|${titleId}`;

  useEffect(() => {
    if (!country) return;
    const controller = new AbortController();
    refreshAvailability(titleId, country, controller.signal)
      .then(() => setRefreshed({ key, error: "" }))
      .catch((err) => !isAbortError(err) && setRefreshed({ key, error: errorMessage(err) }));
    return () => controller.abort();
  }, [titleId, country, key]);

  const done = refreshed?.key === key;
  const groups = OFFER_TYPES.map((type) => ({
    type,
    // Their own services first, then TMDB's order.
    providers: (saved?.offers[type] ?? [])
      .flatMap((id) => byId.get(id) ?? [])
      .sort((a, b) => Number(services.includes(b.id)) - Number(services.includes(a.id))),
  })).filter((g) => g.providers.length > 0);

  return (
    <section className="dash-section where-to-watch" aria-labelledby="where-to-watch">
      <h2 className="section-title" id="where-to-watch">Where to watch</h2>
      {!country ? (
        <p className="muted">
          <Link to="/settings/region" className="link">Set your country</Link> to see where to watch.
        </p>
      ) : groups.length > 0 ? (
        <>
          <dl className="offer-groups">
            {groups.map(({ type, providers }) => (
              <div key={type} className="offer-group">
                <dt>{OFFER_LABELS[type]}</dt>
                <dd>
                  {providers.map((p) => (
                    <span key={p.id} className={`offer${services.includes(p.id) ? " offer-mine" : ""}`}>
                      {p.logoUrl && <img src={p.logoUrl} alt="" loading="lazy" />}
                      {p.name}
                      {services.includes(p.id) && <span className="visually-hidden"> (your service)</span>}
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </>
      ) : !done && saved === undefined ? (
        <p className="muted">Checking where to watch…</p>
      ) : refreshed?.error && done && !saved ? (
        <p className="form-error">Couldn't check where to watch: {refreshed.error}</p>
      ) : (
        <p className="muted">Not available to stream, rent or buy in {countryName(country)} right now.</p>
      )}
      <p className="muted small where-to-watch-footer">
        {saved?.checkedAt && (
          <span>
            Checked {new Date(saved.checkedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}
          </span>
        )}
        {saved?.link && (
          <a href={saved.link} target="_blank" rel="noreferrer" className="link">
            All options on TMDB <ExternalLink size={13} aria-hidden="true" />
          </a>
        )}
      </p>
      {country && <JustWatchCredit always />}
    </section>
  );
}
