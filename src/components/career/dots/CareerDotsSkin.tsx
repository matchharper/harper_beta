import { createContext, useContext, useEffect, useLayoutEffect, useState } from "react";
import { canUseCareerDevControls } from "@/lib/internalAccess";
import { careerThemeExperimentArm } from "@/lib/career/themeExperiment";
import { useCareerWorkspaceUiStore } from "@/store/useCareerWorkspaceUiStore";

/**
 * Theme B (Dots-based structure and tokens). Staff pick it in the dev controls; everyone else gets it from the theme
 * A/B (lib/career/themeExperiment.ts). The workspace resolves it once, then hands the answer down so every part of
 * the screen agrees.
 */
export const CareerDotsSkinContext = createContext(false);

export const useCareerDotsSkin = () => useContext(CareerDotsSkinContext);

export function useResolveCareerDotsSkin(
  user: { email?: string | null; id?: string | null; created_at?: string | null } | null | undefined
) {
  const theme = useCareerWorkspaceUiStore((state) => state.designTheme);
  // The stored choice lives in localStorage, so the server render is always A; B turns on after mount.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return false;
  if (canUseCareerDevControls(user?.email)) return theme === "dots";
  return careerThemeExperimentArm(user) === "dots";
}

/**
 * Marks the document as theme B while `active`: theme B's tokens and its rules for what portals into <body> (menus,
 * popovers, dialogs) hang on `:root[data-career-skin="dots"]`. A `:root:has([data-career-skin])` test would do the
 * same without this, but the browser re-runs it over the whole document whenever any element is added or removed.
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
