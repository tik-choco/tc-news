import { useEffect, useState } from "preact/hooks";
import { safeSetItem } from "../lib/safeStorage";

const STORAGE_KEY = "tc-news:last-home-visit";

/** The stored end of the previous Home visit, or null before the first one. */
export function readLastVisit(): number | null {
  try {
    const timestamp = Number(localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null;
  } catch {
    return null;
  }
}

export function useLastHomeVisit(): number | null {
  const [lastVisit, setLastVisit] = useState(readLastVisit);

  useEffect(() => {
    let visiting = !document.hidden;
    function endVisit() {
      if (!visiting) return;
      visiting = false;
      safeSetItem(STORAGE_KEY, String(Date.now()));
    }
    function onVisibilityChange() {
      if (document.hidden) {
        endVisit();
      } else if (!visiting) {
        visiting = true;
        setLastVisit(readLastVisit());
      }
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      endVisit();
    };
  }, []);

  return lastVisit;
}
