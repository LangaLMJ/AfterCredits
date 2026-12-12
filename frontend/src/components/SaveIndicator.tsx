import { AlertCircle, Check, Loader2 } from "lucide-react";
import type { SaveStatus } from "../lib/hooks";

/** Small "Saving… / Saved / error" line for settings sections. */
export default function SaveIndicator({ status, error }: { status: SaveStatus; error: string }) {
  if (status === "idle") return null;
  return (
    <p className={`save-indicator save-${status}`} role={status === "error" ? "alert" : "status"}>
      {status === "saving" && <><Loader2 size={15} className="spin" /> Saving…</>}
      {status === "saved" && <><Check size={15} /> Saved</>}
      {status === "error" && <><AlertCircle size={15} /> Couldn't save: {error}</>}
    </p>
  );
}
