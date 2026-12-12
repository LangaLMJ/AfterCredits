import { useState, type MouseEvent } from "react";
import { AlertCircle, Check, Loader2, Plus } from "lucide-react";
import { addToLog } from "../lib/db";

type State = "idle" | "saving" | "added" | "exists" | "error";

const LABEL: Record<State, string> = {
  idle: "Log as watching",
  saving: "Saving…",
  added: "Added to your log",
  exists: "Already in your log",
  error: "Couldn't save. Try again",
};

/** "+" button: logs a title as watching. `compact` is the icon-only version used in the search dropdown. */
export default function LogTitleButton({ titleId, compact = false }: { titleId: string; compact?: boolean }) {
  const [state, setState] = useState<State>("idle");

  async function handleClick(e: MouseEvent) {
    e.stopPropagation();
    if (state === "saving" || state === "added" || state === "exists") return;
    setState("saving");
    try {
      setState(await addToLog(titleId, "watching"));
    } catch {
      setState("error");
    }
  }

  const icon =
    state === "saving" ? <Loader2 size={16} className="spin" /> :
    state === "added" || state === "exists" ? <Check size={16} /> :
    state === "error" ? <AlertCircle size={16} /> :
    <Plus size={16} />;

  if (compact) {
    return (
      <button
        type="button"
        className={`icon-button${state === "error" ? " icon-button-error" : ""}${state === "added" || state === "exists" ? " icon-button-done" : ""}`}
        onClick={handleClick}
        aria-label={LABEL[state]}
        title={LABEL[state]}
      >
        {icon}
      </button>
    );
  }
  return (
    <button
      type="button"
      className={`btn btn-sm ${state === "idle" || state === "error" ? "btn-primary" : "btn-ghost"}`}
      onClick={handleClick}
    >
      {icon} {LABEL[state]}
    </button>
  );
}
