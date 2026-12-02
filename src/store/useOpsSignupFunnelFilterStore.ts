import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  SIGNUP_FUNNEL_MAX_DAYS,
  SIGNUP_FUNNEL_PRESET_WEEKS,
  SIGNUP_FUNNEL_WINDOWS,
} from "@/lib/ops/signupFunnel";

// /ops/metrics/funnel(가입 퍼널)에서 마지막으로 고른 가입 기간과 "가입 후 N일" 기간. 다음에 들어와도 그대로 보인다.

export type SignupFunnelPeriod = { type: "preset"; weeks: number } | { from: string; to: string; type: "custom" };

type State = {
  days: number | null;
  hasHydrated: boolean;
  period: SignupFunnelPeriod;
  setDays: (days: number | null) => void;
  setHasHydrated: (hasHydrated: boolean) => void;
  setPeriod: (period: SignupFunnelPeriod) => void;
};

const DAY_MS = 24 * 60 * 60 * 1_000;
const DEFAULT_PERIOD: SignupFunnelPeriod = { type: "preset", weeks: SIGNUP_FUNNEL_PRESET_WEEKS[0] };
const DEFAULT_DAYS = 7;

const isDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));

function normalizePeriod(value: unknown): SignupFunnelPeriod {
  const period = (value ?? {}) as Record<string, unknown>;
  if (period.type === "preset" && SIGNUP_FUNNEL_PRESET_WEEKS.includes(Number(period.weeks))) {
    return { type: "preset", weeks: Number(period.weeks) };
  }
  if (period.type === "custom") {
    const { from, to } = period;
    if (isDate(from) && isDate(to)) {
      const length = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
      if (length >= 1 && length <= SIGNUP_FUNNEL_MAX_DAYS) return { from, to, type: "custom" };
    }
  }
  return DEFAULT_PERIOD;
}

function normalizeDays(value: unknown): number | null {
  const match = SIGNUP_FUNNEL_WINDOWS.find((option) => option.days === value);
  return match ? match.days : DEFAULT_DAYS;
}

export const useOpsSignupFunnelFilterStore = create<State>()(
  persist(
    (set) => ({
      days: DEFAULT_DAYS,
      hasHydrated: false,
      period: DEFAULT_PERIOD,
      setDays: (days) => set({ days: normalizeDays(days) }),
      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
      // The page checks a picked range; a stored one is checked again when it is read back.
      setPeriod: (period) => set({ period }),
    }),
    {
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<State>;
        return {
          ...current,
          days: "days" in stored ? normalizeDays(stored.days) : DEFAULT_DAYS,
          period: normalizePeriod(stored.period),
        };
      },
      name: "ops-signup-funnel-filters",
      onRehydrateStorage: () => (state) => state?.setHasHydrated(true),
      partialize: (state) => ({ days: state.days, period: state.period }),
      storage: createJSONStorage(() => localStorage),
      version: 1,
    }
  )
);
