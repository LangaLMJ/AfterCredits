import { useLayoutEffect } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

/** A newly opened page starts at the top. Back and Forward are left to the browser. */
export default function ScrollToTop() {
  const { pathname } = useLocation();
  const type = useNavigationType();

  useLayoutEffect(() => {
    if (type !== "POP") window.scrollTo(0, 0);
  }, [pathname, type]);

  return null;
}
