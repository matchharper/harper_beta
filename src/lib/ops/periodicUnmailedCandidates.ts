// /ops/metrics/periodic-contact "메일을 받지 않은 사람": 정기 실행이 메일 없이 끝났을 때, 실행이 시작하며 입력으로 받은
// "아직 추천하지 않은 후보"(career/reengagementOpportunities.ts)가 몇 개였고 그 최고점이 얼마였는지.
// 정기 실행이 입력을 만들 때 coverage.periodic.candidates에 남기고, 그 기록이 없는 실행(기록 전)은 실행 시작 시각
// 기준으로 평가·추천 기록에서 같은 목록을 다시 만든다.

/** 최근 몇 시간의 실행을 보는가. 길수록 그 사이 마감된 공고가 많아져 다시 만든 목록이 실제와 멀어진다. */
export const PERIODIC_UNMAILED_WINDOW_HOURS = 72;

/** 메일 없이 끝난 정기 실행 하나(한 사람에 가장 최근 것). */
export type PeriodicUnmailedCandidatePerson = {
  /** 정기 실행 ID. 다시 만든 값은 다음 집계가 이 ID로 그대로 쓴다. */
  runId: string;
  /** 프로필 위치로 정한 나라. */
  country: string;
  /** 그 실행에서 Harper가 search_opportunities로 새로 검색했는가. */
  searched: boolean;
  /** 실행 시작 때 검색 조건(talent_matchings)이 있었는가. 없으면 옛 적합도 기록을 읽는 경로라 점수 척도가 다르다. */
  matched: boolean;
  /** 실행이 남긴 기록이 없어 평가·추천 기록으로 다시 만든 값인가. */
  rebuilt: boolean;
  /** 입력에 들어간 후보 수(최대 defaultCandidates). */
  shown: number;
  /** 아직 추천하지 않은 후보 전체 수. */
  remaining: number;
  /** 들어간 후보 중 Harper가 본 fit(0~100)의 최고값. 후보가 없거나 옛 기록이면 null. */
  topFit: number | null;
};

export type PeriodicUnmailedCandidatesResponse = {
  people: PeriodicUnmailedCandidatePerson[];
  /** 이번 집계 시간 안에 다시 만들지 못한 실행 수. people에 없고, 다음 집계가 이어서 만든다. */
  rebuildPending: number;
  /** 정기 실행 입력에 들어가는 후보 수. */
  defaultCandidates: number;
  window: { from: string; to: string };
};
