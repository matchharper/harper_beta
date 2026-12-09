/** Set once a Career account has signed in on this browser; /career/join then opens on Welcome back. */
export const CAREER_SIGNED_IN_BEFORE_KEY = "harper:career-signed-in-before";

export function markCareerSignedInBefore() {
  try {
    window.localStorage.setItem(CAREER_SIGNED_IN_BEFORE_KEY, "1");
  } catch {
    // Storage blocked: the next visit starts as new.
  }
}

export function hasCareerSignedInBefore() {
  try {
    return window.localStorage.getItem(CAREER_SIGNED_IN_BEFORE_KEY) === "1";
  } catch {
    return false;
  }
}
