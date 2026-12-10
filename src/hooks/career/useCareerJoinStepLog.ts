import { useCallback, useRef } from "react";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { claimCareerJoinStepLog, type CareerJoinStepLog } from "@/lib/career/joinStepLogs";
import type { LogEventMetadata } from "@/lib/logEvent";

const readLocalStorage = () => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

/**
 * Logs a /career/join step (joinStepLogs.ts) once per account, the way other career_* client logs go: sent without
 * waiting, so a failed log never holds or slows the sign-up.
 */
export function useCareerJoinStepLog(userId: string | null | undefined) {
  const logCareerEvent = useCareerLogEvent();
  const loggedRef = useRef(new Set<string>());

  return useCallback(
    (type: CareerJoinStepLog, metadata?: LogEventMetadata) => {
      if (!userId) return;
      const key = `${userId}:${type}`;
      if (loggedRef.current.has(key)) return;
      loggedRef.current.add(key);
      if (!claimCareerJoinStepLog(readLocalStorage(), userId, type)) return;
      logCareerEvent(type, metadata);
    },
    [logCareerEvent, userId]
  );
}
