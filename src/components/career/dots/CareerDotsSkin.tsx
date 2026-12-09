import { createContext, useContext, useEffect, useState } from "react";
import { canUseCareerDevControls } from "@/lib/internalAccess";
import { useCareerWorkspaceUiStore } from "@/store/useCareerWorkspaceUiStore";

/**
 * Theme B (Dots-based structure and tokens) is a dev-controls preview. The workspace resolves it once from the
 * stored choice and the signed-in email, then hands the answer down so every part of the screen agrees.
 */
export const CareerDotsSkinContext = createContext(false);

export const useCareerDotsSkin = () => useContext(CareerDotsSkinContext);

export function useResolveCareerDotsSkin(email: string | null | undefined) {
  const theme = useCareerWorkspaceUiStore((state) => state.designTheme);
  // The stored choice lives in localStorage, so the server render is always A; B turns on after mount.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted && theme === "dots" && canUseCareerDevControls(email);
}
