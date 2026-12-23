import { useLayoutEffect } from "react";

/**
 * Marks the document as /career while `active`: its tokens and its rules for what portals into <body> (menus,
 * popovers, dialogs) hang on `:root[data-career-skin="dots"]`, so /org, /jobs and the landing keep their own. A
 * `:root:has([data-career-skin])` test would do the same without this, but the browser re-runs it over the whole
 * document whenever any element is added or removed.
 */
export function useCareerDotsRootSkin(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    root.dataset.careerSkin = "dots";
    return () => {
      delete root.dataset.careerSkin;
    };
  }, [active]);
}
