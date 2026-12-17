import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

interface ScrollRowProps {
  title: string;
  /** Title cards. */
  children: ReactNode;
  /** Under the row, e.g. a credit. */
  footer?: ReactNode;
}

/** Dashboard section with its cards on one line. When they don't all fit it scrolls sideways,
 * with arrow buttons next to the title (phones just swipe). */
export default function ScrollRow({ title, children, footer }: ScrollRowProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [canScroll, setCanScroll] = useState({ back: false, forward: false });

  const measure = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    const back = row.scrollLeft > 1;
    const forward = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
    setCanScroll((prev) => (prev.back === back && prev.forward === forward ? prev : { back, forward }));
  }, []);

  useLayoutEffect(measure, [measure, children]);
  useEffect(() => {
    const observer = new ResizeObserver(measure);
    if (rowRef.current) observer.observe(rowRef.current);
    return () => observer.disconnect();
  }, [measure]);

  /** Moves by as many whole cards as fit. */
  function scroll(direction: 1 | -1) {
    const row = rowRef.current;
    const card = row?.firstElementChild;
    if (!row || !card) return;
    const step = card.getBoundingClientRect().width + parseFloat(getComputedStyle(row).columnGap);
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollBy({
      left: direction * Math.max(1, Math.floor(row.clientWidth / step)) * step,
      behavior: smooth ? "smooth" : "auto",
    });
  }

  return (
    <section className="dash-section">
      <div className="scroll-row-header">
        <h2 className="section-title">{title}</h2>
        {(canScroll.back || canScroll.forward) && (
          <div className="scroll-row-arrows">
            <button
              type="button"
              className="icon-button"
              aria-label={`Scroll ${title} back`}
              aria-disabled={!canScroll.back}
              onClick={() => scroll(-1)}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={`Scroll ${title} forward`}
              aria-disabled={!canScroll.forward}
              onClick={() => scroll(1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        )}
      </div>
      <div className="card-row scroll-row" ref={rowRef} onScroll={measure}>
        {children}
      </div>
      {footer}
    </section>
  );
}
