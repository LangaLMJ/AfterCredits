import type { MouseEvent } from "react";
import { Pencil, Plus } from "lucide-react";
import { useLogPanel } from "../lib/log-panel-context";
import { useTitleState } from "../lib/user-title-state";
import type { Title } from "../mock/titles";

interface LogTitleButtonProps {
  title: Title;
  /** Icon-only version (search dropdown). */
  compact?: boolean;
  /** Runs before the panel opens (e.g. to close a trailer). */
  onBeforeOpen?: () => void;
}

/** "+ Log" for a new title, "Update" for one already logged. Both open the log panel,
 * which pre-fills from the latest entry. */
export default function LogTitleButton({ title, compact = false, onBeforeOpen }: LogTitleButtonProps) {
  const { openLogPanel } = useLogPanel();
  const { entry } = useTitleState(title.id);
  const logged = entry !== null;

  function handleClick(e: MouseEvent) {
    e.stopPropagation();
    onBeforeOpen?.();
    openLogPanel(title);
  }

  if (compact) {
    const label = logged ? `Update ${title.name}` : `Log ${title.name}`;
    return (
      <button type="button" className="icon-button" onClick={handleClick} aria-label={label} title={logged ? "Update" : "Log"}>
        {logged ? <Pencil size={15} /> : <Plus size={16} />}
      </button>
    );
  }
  return (
    <button type="button" className={`btn btn-sm ${logged ? "btn-ghost" : "btn-primary"}`} onClick={handleClick}>
      {logged ? (
        <>
          <Pencil size={15} /> Update
        </>
      ) : (
        <>
          <Plus size={16} /> Log
        </>
      )}
    </button>
  );
}
