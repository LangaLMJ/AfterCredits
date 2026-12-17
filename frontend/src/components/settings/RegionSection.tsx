import { useRef, useState } from "react";
import { Check } from "lucide-react";
import JustWatchCredit from "../JustWatchCredit";
import SaveIndicator from "../SaveIndicator";
import { loadProviders, useProviders } from "../../lib/availability";
import type { Profile } from "../../lib/db";
import { useSaveState } from "../../lib/hooks";
import { useProfile } from "../../lib/profile-context";
import { countryName, countryOptions } from "../../lib/region";

/** Services shown before "Show all". */
const FIRST_SERVICES = 24;

function ServicesPicker({ profile }: { profile: Profile }) {
  const { update } = useProfile();
  const save = useSaveState();
  const { providers, error } = useProviders(profile.country);
  const [showAll, setShowAll] = useState(false);
  const [filter, setFilter] = useState("");
  /** Shown straight away; saved one after another so quick clicks can't overtake each other. */
  const [selected, setSelected] = useState<number[] | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const chosen = selected ?? profile.services;

  function toggle(id: number) {
    const next = chosen.includes(id) ? chosen.filter((s) => s !== id) : [...chosen, id];
    setSelected(next);
    queue.current = queue.current
      .then(() => save.run(() => update({ services: next })))
      .then((saved) => !saved && setSelected(null)); // back to what's saved
  }

  if (!profile.country) return <p className="muted small">Choose your country first.</p>;
  if (error) return <p className="form-error">Couldn't load the services in {countryName(profile.country)}: {error}</p>;
  if (!providers) return <p className="muted small">Loading services…</p>;
  if (providers.length === 0) return <p className="muted small">TMDB has no streaming services for {countryName(profile.country)} yet.</p>;

  const query = filter.trim().toLowerCase();
  const shown = query
    ? providers.filter((p) => p.name.toLowerCase().includes(query))
    : showAll
      ? providers
      : providers.filter((p, i) => i < FIRST_SERVICES || chosen.includes(p.id));

  return (
    <>
      {(showAll || query) && (
        <label className="field services-filter">
          <span className="visually-hidden">Find a service</span>
          <input type="search" placeholder="Find a service" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </label>
      )}
      <div className="services-grid" role="group" aria-label={`Streaming services in ${countryName(profile.country)}`}>
        {shown.map((p) => {
          const on = chosen.includes(p.id);
          return (
            <button
              key={p.id}
              type="button"
              className={`service${on ? " service-on" : ""}`}
              aria-pressed={on}
              onClick={() => toggle(p.id)}
            >
              {p.logoUrl ? <img src={p.logoUrl} alt="" loading="lazy" /> : <span className="service-logo-fallback" aria-hidden="true">{p.name[0]}</span>}
              <span className="service-name">{p.name}</span>
              {on && <Check size={14} className="service-check" aria-hidden="true" />}
            </button>
          );
        })}
        {shown.length === 0 && <p className="muted small">No services match “{filter}”.</p>}
      </div>
      <div className="services-footer">
        {!showAll && !query && providers.length > shown.length && (
          <button type="button" className="link-button" onClick={() => setShowAll(true)}>
            Show all {providers.length} services
          </button>
        )}
        <SaveIndicator status={save.status} error={save.error} />
      </div>
      <JustWatchCredit always />
    </>
  );
}

export default function RegionSection({ profile }: { profile: Profile }) {
  const { update } = useProfile();
  const save = useSaveState();

  /** A new country has other services: keep only the ones it has too. */
  function changeCountry(country: string) {
    void save.run(async () => {
      let services = profile.services;
      try {
        const available = new Set((await loadProviders(country)).map((p) => p.id));
        services = services.filter((id) => available.has(id));
      } catch (err) {
        console.warn("Couldn't load services for", country, err); // the country still changes
      }
      await update({ country, services });
    });
  }

  return (
    <>
      <div className="settings-card">
        <h3 className="settings-card-title">Country</h3>
        <p className="muted small">So we can show what's available to stream where you are.</p>
        <label className="field">
          <span className="visually-hidden">Country</span>
          <select
            className="select"
            value={profile.country}
            onChange={(e) => changeCountry(e.target.value)}
            disabled={save.status === "saving"}
          >
            {!profile.country && <option value="">Choose your country</option>}
            {countryOptions(profile.country || undefined).map(({ code, name }) => (
              <option key={code} value={code}>{name}</option>
            ))}
          </select>
        </label>
        <SaveIndicator status={save.status} error={save.error} />
      </div>

      <div className="settings-card" id="my-services">
        <h3 className="settings-card-title">My services</h3>
        <p className="muted small">
          Pick the streaming services you have. We'll show what's on them first, and what you can watch tonight.
        </p>
        {/* A new country starts with a fresh list. */}
        <ServicesPicker key={profile.country} profile={profile} />
      </div>
    </>
  );
}
