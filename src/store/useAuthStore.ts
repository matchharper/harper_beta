import { create } from "zustand";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { unregisterHarperAppDevice } from "@/hooks/career/useHarperAppDevice";
import { postLogEvent } from "@/lib/logEvent";
import { buildLandingLoginEmailType } from "@/lib/landingLogTypes";
import { linkOfficialJobEventsToCurrentUser } from "@/lib/officialJobs/events";
import {
  AUTH_PERSONA_STORAGE_KEY,
  getAuthSessionKey,
  readAuthPersona,
  serializeAuthPersona,
  type AuthPersona,
} from "@/lib/authSessionPersona";
import {
  CAREER_LANDING_ABTEST_TYPE,
  CAREER_LANDING_LOCAL_ID_STORAGE_KEY,
  CAREER_UTM_LOGIN_LOGGED_STORAGE_PREFIX,
  CAREER_UTM_SOURCE_STORAGE_KEY,
  normalizeCareerUtmSource,
} from "@/lib/career/utm";
import { markCareerSignedInBefore } from "@/lib/career/signedInBefore";

type AuthState = {
  loading: boolean;
  session: Session | null;
  user: User | null;
  persona: AuthPersona | null;
  setLoginPersona: (session: Session, persona: AuthPersona) => void;
  /** The sign-in about to complete on this page is for this persona: its session arrives already bound to it. */
  expectLoginPersona: (persona: AuthPersona) => void;
  initializeLoginPersona: (pagePersona: AuthPersona) => void;
  init: () => Promise<void>;
  signOut: (options?: { scope: "local" | "global" }) => Promise<void>;
};

let subscribed = false; // ✅ onAuthStateChange 중복 방지
let expectedLoginPersona: AuthPersona | null = null;
const LOGIN_COMPLETED_EVENT_TYPE = "login_completed";
const LOGIN_LOGGED_ACCESS_TOKEN_KEY = "harper_logged_login_access_token";

async function logPendingCareerUtmLogin(session: Session) {
  if (typeof window === "undefined") return;

  const email = String(session.user.email ?? "").trim();
  const localId = localStorage.getItem(CAREER_LANDING_LOCAL_ID_STORAGE_KEY);
  const source = normalizeCareerUtmSource(
    localStorage.getItem(CAREER_UTM_SOURCE_STORAGE_KEY)
  );
  if (!email || !localId || !source) return;

  const storageKey = `${CAREER_UTM_LOGIN_LOGGED_STORAGE_PREFIX}:${session.user.id}:${localId}:${source}`;
  if (localStorage.getItem(storageKey)) return;

  const { error } = await supabase.from("landing_logs").insert({
    local_id: localId,
    type: buildLandingLoginEmailType(email, source),
    abtest_type: CAREER_LANDING_ABTEST_TYPE,
    is_mobile: null,
    country_lang: null,
  });

  if (error) {
    console.warn("career UTM login log failed:", error.message);
    return;
  }

  localStorage.setItem(storageKey, "1");
}

export const useAuthStore = create<AuthState>((set, get) => ({
  loading: true,
  session: null,
  user: null,
  persona: null,

  setLoginPersona: (session, persona) => {
    const stored = serializeAuthPersona(session, persona);
    try {
      if (stored) window.localStorage.setItem(AUTH_PERSONA_STORAGE_KEY, stored);
    } catch {
      // Keep the current tab usable if browser storage is unavailable.
    }
    set({ session, user: session.user, persona, loading: false });
  },

  expectLoginPersona: (persona) => {
    expectedLoginPersona = persona;
  },

  initializeLoginPersona: (pagePersona) => {
    const { loading, session, persona, setLoginPersona } = get();
    if (loading || !session || persona) return;
    // Existing sessions adopt their first workspace without requiring a new login.
    // Respect a binding another tab may have saved before its storage event arrives.
    setLoginPersona(session, readAuthPersona(session) ?? pagePersona);
  },

  init: async () => {
    // 이미 init 되었으면 세션만 빠르게 반영하고 끝 (원하면 더 단순히 return 해도 됨)
    const { data } = await supabase.auth.getSession();
    const previous = get();
    const sessionKey = getAuthSessionKey(data.session);
    set({
      session: data.session ?? null,
      user: data.session?.user ?? null,
      persona:
        readAuthPersona(data.session) ??
        (sessionKey && sessionKey === getAuthSessionKey(previous.session)
          ? previous.persona
          : null),
      loading: false,
    });
    // A session on this browser that isn't a company login: /career/join opens on Welcome back from now on.
    if (data.session && get().persona !== "company") markCareerSignedInBefore();

    if (subscribed) return;
    subscribed = true;

    window.addEventListener("storage", (event) => {
      if (event.key === AUTH_PERSONA_STORAGE_KEY || event.key === null) {
        set({ persona: readAuthPersona(get().session) });
      }
    });

    supabase.auth.onAuthStateChange((event, sess) => {
      const previous = get();
      const sessionKey = getAuthSessionKey(sess);
      let persona =
        readAuthPersona(sess) ??
        (sessionKey && sessionKey === getAuthSessionKey(previous.session)
          ? previous.persona
          : null);
      // Bind before anyone renders the new session: unbound, AuthPersonaGate swaps the login page for its loader.
      if (event === "SIGNED_IN" && sess && !persona && expectedLoginPersona) {
        persona = expectedLoginPersona;
        const stored = serializeAuthPersona(sess, persona);
        try {
          if (stored) window.localStorage.setItem(AUTH_PERSONA_STORAGE_KEY, stored);
        } catch {
          // The store still holds it for this tab.
        }
      }
      if (event === "SIGNED_IN") expectedLoginPersona = null;
      set({
        session: sess ?? null,
        user: sess?.user ?? null,
        persona,
        loading: false,
      });

      if (typeof window === "undefined") return;
      if (sess && persona !== "company") markCareerSignedInBefore();

      if (event === "SIGNED_OUT") {
        // Do not clear another tab's newer login during an old session's logout.
        if (readAuthPersona(previous.session)) {
          window.localStorage.removeItem(AUTH_PERSONA_STORAGE_KEY);
        }
        window.sessionStorage.removeItem(LOGIN_LOGGED_ACCESS_TOKEN_KEY);
        return;
      }

      if (event !== "SIGNED_IN" || !sess?.access_token) return;

      const lastLoggedAccessToken = window.sessionStorage.getItem(
        LOGIN_LOGGED_ACCESS_TOKEN_KEY
      );
      if (lastLoggedAccessToken === sess.access_token) return;

      window.sessionStorage.setItem(
        LOGIN_LOGGED_ACCESS_TOKEN_KEY,
        sess.access_token
      );
      void postLogEvent(LOGIN_COMPLETED_EVENT_TYPE, {
        accessToken: sess.access_token,
      });
      void linkOfficialJobEventsToCurrentUser(sess.access_token);
      void logPendingCareerUtmLogin(sess);
    });
  },

  signOut: async (options) => {
    await unregisterHarperAppDevice();
    const { error } = await supabase.auth.signOut(options);
    if (error) throw error;
    set({ session: null, user: null, persona: null, loading: false });
  },
}));
