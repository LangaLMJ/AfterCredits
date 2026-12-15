import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import Navbar from "../components/Navbar";
import FormatStep from "../components/onboarding/FormatStep";
import PickStep, { type Pick } from "../components/onboarding/PickStep";
import TmdbAttribution from "../components/TmdbAttribution";
import { useProfile } from "../lib/profile-context";
import { detectCountry } from "../lib/region";
import { ALL_FORMATS, completeOnboarding, errorMessage, saveOnboardingPicks, type Profile } from "../lib/db";
import type { OnboardingOpinion, Title, TitleKind } from "../mock/titles";

/** Tap cycle: not picked → liked → disliked → not picked. */
const NEXT_OPINION: Record<OnboardingOpinion | "none", OnboardingOpinion | undefined> = {
  none: "liked",
  liked: "disliked",
  disliked: undefined,
};

/** Onboarding for new users, or with ?fresh=1 just the pick step, after a taste reset. */
export default function Onboarding() {
  const [params] = useSearchParams();
  const { profile, loading, error } = useProfile();
  if (!params.has("fresh")) return <OnboardingSteps />;
  if (profile) return <OnboardingSteps existing={profile} />;
  return (
    <>
      <Navbar variant="app" />
      <main className="onboarding container">
        {loading ? (
          <p className="muted page-status">Loading…</p>
        ) : (
          <p className="form-error" role="alert">Couldn't load your profile: {error || "no profile found"}</p>
        )}
      </main>
    </>
  );
}

/** `existing`: only pick titles, keeping this profile's formats and country. */
function OnboardingSteps({ existing }: { existing?: Profile }) {
  const navigate = useNavigate();
  const { reload: reloadProfile } = useProfile();
  const [step, setStep] = useState<1 | 2>(existing ? 2 : 1);
  const [formats, setFormats] = useState<Set<TitleKind>>(() => new Set(existing?.formats ?? ALL_FORMATS));
  const [country, setCountry] = useState(() => existing?.country ?? detectCountry());
  const [picks, setPicks] = useState<Map<string, Pick>>(new Map());
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  // Keep formats in a stable order (movie, series, anime) regardless of click order.
  const orderedFormats = ALL_FORMATS.filter((f) => formats.has(f));

  function toggleFormat(format: TitleKind) {
    const removing = formats.has(format);
    setFormats((prev) => {
      const next = new Set(prev);
      if (removing) next.delete(format);
      else next.add(format);
      return next;
    });
    if (removing) {
      // Drop picks for a format the user no longer watches.
      setPicks((prev) => {
        const next = new Map(prev);
        for (const [id, pick] of prev) {
          if (pick.title.kind === format) next.delete(id);
        }
        return next;
      });
    }
  }

  function cyclePick(title: Title) {
    setPicks((prev) => {
      const next = new Map(prev);
      const opinion = NEXT_OPINION[prev.get(title.id)?.opinion ?? "none"];
      if (opinion) next.set(title.id, { title, opinion });
      else next.delete(title.id);
      return next;
    });
  }

  async function finish() {
    setSaving(true);
    setSaveError("");
    try {
      const opinions = new Map([...picks].map(([id, pick]) => [id, pick.opinion] as const));
      if (existing) {
        await saveOnboardingPicks(opinions);
      } else {
        await completeOnboarding(orderedFormats, country, opinions);
        reloadProfile(); // navbar search etc. pick up the new formats
      }
      navigate("/dashboard");
    } catch (err) {
      setSaveError(errorMessage(err));
      setSaving(false);
    }
  }

  return (
    <>
      <Navbar variant="app" />
      <main className="onboarding container">
        {step === 1 ? (
          <FormatStep
            formats={formats}
            onToggleFormat={toggleFormat}
            country={country}
            onCountryChange={setCountry}
            onContinue={() => setStep(2)}
          />
        ) : (
          <PickStep
            fresh={Boolean(existing)}
            formats={orderedFormats}
            region={country}
            picks={picks}
            onCyclePick={cyclePick}
            onBack={() => (existing ? navigate("/dashboard") : setStep(1))}
            onFinish={finish}
            saving={saving}
            saveError={saveError}
          />
        )}
      </main>
      {step === 2 && <TmdbAttribution />}
    </>
  );
}
