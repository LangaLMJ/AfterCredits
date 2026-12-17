import { useCallback, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { useClickOutside, useEscape } from "../lib/hooks";

interface DropdownProps {
  /** Text on the button. */
  label: ReactNode;
  /** Title of the list: the heading of the bottom sheet on phones. */
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Something is selected. */
  active?: boolean;
  className?: string;
  children: ReactNode;
}

/** A button with a popover under it; on phones (under 640px) a bottom sheet. The arrow keys
 * move between the elements inside marked with `data-option`. */
export default function Dropdown({ label, title, open, onOpenChange, active, className = "", children }: DropdownProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const closeToButton = useCallback(() => {
    onOpenChange(false);
    buttonRef.current?.focus();
  }, [onOpenChange]);
  useClickOutside(rootRef, close, open);
  useEscape(closeToButton, open);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) {
      // Closed by picking an option, which took the focus with it: back to the button.
      if (wasOpen.current && document.activeElement === document.body) buttonRef.current?.focus({ preventScroll: true });
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    // Near the right edge, line up with the button's right side instead.
    if (panel.getBoundingClientRect().right > document.documentElement.clientWidth - 16) panel.dataset.align = "end";
    const selected = panel.querySelector<HTMLElement>("[data-option][aria-checked=true], [data-option]:checked");
    (selected ?? panel.querySelector<HTMLElement>("[data-option]"))?.focus();
  }, [open]);

  function handleKeyDown(e: KeyboardEvent) {
    const options = [...(panelRef.current?.querySelectorAll<HTMLElement>("[data-option]") ?? [])];
    const at = options.indexOf(document.activeElement as HTMLElement);
    const target = {
      ArrowDown: options[(at + 1) % options.length],
      ArrowUp: options.at(at <= 0 ? -1 : at - 1),
      Home: options[0],
      End: options.at(-1),
    }[e.key];
    if (!target) return;
    e.preventDefault();
    target.focus();
  }

  return (
    <div
      className={`dropdown ${className}`.trim()}
      ref={rootRef}
      onBlur={(e) => {
        // Tabbed out of it.
        if (open && e.relatedTarget && !rootRef.current?.contains(e.relatedTarget)) close();
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className={`dropdown-button${active ? " dropdown-button-active" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        onKeyDown={(e) => {
          if (open || e.key !== "ArrowDown") return;
          e.preventDefault();
          onOpenChange(true);
        }}
      >
        {label} <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <>
          <div className="dropdown-backdrop" onClick={close} />
          <div ref={panelRef} className="dropdown-panel" role="dialog" aria-label={title} onKeyDown={handleKeyDown}>
            <div className="dropdown-header">
              <span>{title}</span>
              <button type="button" className="link-button" onClick={closeToButton}>Done</button>
            </div>
            {children}
          </div>
        </>
      )}
    </div>
  );
}

interface SingleSelectProps<T extends string> {
  label: string;
  options: { value: T; label: string; count?: number }[];
  value: T | null;
  onSelect: (value: T) => void;
}

/** A list inside a Dropdown to pick one option from. */
export function SingleSelect<T extends string>({ label, options, value, onSelect }: SingleSelectProps<T>) {
  return (
    <div role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          data-option
          aria-checked={option.value === value}
          className="menu-item dropdown-option"
          onClick={() => onSelect(option.value)}
        >
          <Check size={17} className="dropdown-check" aria-hidden="true" />
          <span>{option.label}</span>
          {option.count !== undefined && <span className="option-count">{option.count}</span>}
        </button>
      ))}
    </div>
  );
}
