import { useState } from "react";
import { useNavigate } from "react-router-dom";
import Navbar from "../components/Navbar";
import FormatStep from "../components/onboarding/FormatStep";
import PickStep from "../components/onboarding/PickStep";
import { detectCountry } from "../lib/region";
import { ALL_FORMATS, completeOnboarding, errorMessage } from "../lib/db";
import { MOCK_TITLES, type Opinion, type TitleKind } from "../mock/titles";

/** Tap cycle: not picked → liked → disliked → not picked. */
const NEXT_OPINION: Record<Opinion | "none", Opinion | undefined> = {
  none: "liked",
  liked: "disliked",
  disliked: undefined,
};

export default function Onboarding() {
  const navigate = useNavigate();
  const [step, setStep] = useState<1 | 2>(1);
  const [formats, setFormats] = useState<Set<TitleKind>>(() => new Set(ALL_FORMATS));
  const [country, setCountry] = useState(detectCountry);
  const [picks, setPicks] = useState<Map<string, Opinion>>(new Map());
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
        for (const id of prev.keys()) {
          if (MOCK_TITLES.find((t) => t.id === id)?.kind === format) next.delete(id);
        }
        return next;
      });
    }
  }

  function cyclePick(titleId: string) {
    setPicks((prev) => {
      const next = new Map(prev);
      const opinion = NEXT_OPINION[prev.get(titleId) ?? "none"];
      if (opinion) next.set(titleId, opinion);
      else next.delete(titleId);
      return next;
    });
  }

  async function finish() {
    setSaving(true);
    setSaveError("");
    try {
      await completeOnboarding(orderedFormats, country, picks);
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
            formats={orderedFormats}
            picks={picks}
            onCyclePick={cyclePick}
            onBack={() => setStep(1)}
            onFinish={finish}
            saving={saving}
            saveError={saveError}
          />
        )}
      </main>
    </>
  );
}
