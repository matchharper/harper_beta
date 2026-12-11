import { useEffect, useRef } from "react";
import { LANDING_STATS_EXPOSURE } from "@/lib/landingStatsExperiment";
import { supabase } from "@/lib/supabase";

/**
 * Records that a logged-out browser saw the candidate landing (/, /ko, /en). /ops/update-metrics (랜딩 방문·랜딩→가입)
 * and /ops/metrics/funnel (랜딩페이지) count landing visitors from this log. The type keeps the name of the ended
 * 홈 랜딩 통계 A/B, which first wrote it; abtest_type stays empty so that experiment's screen does not pick it up.
 */
export function useLandingExposureLog({
  countryLang,
  enabled,
  isMobile,
  localId,
}: {
  countryLang: string;
  enabled: boolean;
  isMobile: boolean;
  localId: string;
}) {
  const logged = useRef("");
  useEffect(() => {
    // Local previews must not count as production landing visits.
    if (process.env.NODE_ENV !== "production" || !enabled || !localId) return;
    if (logged.current === localId) return;
    logged.current = localId;
    void (async () => {
      try {
        const { error } = await supabase.from("landing_logs").insert({
          country_lang: countryLang,
          is_mobile: isMobile,
          local_id: localId,
          type: LANDING_STATS_EXPOSURE,
        });
        if (error) throw error;
      } catch (error) {
        logged.current = "";
        console.error("landing exposure log failed:", error);
      }
    })();
  }, [countryLang, enabled, isMobile, localId]);
}
