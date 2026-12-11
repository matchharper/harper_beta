/** 정기 실행 메일을 선택지 버튼이 있는 것과 없는 것으로 나눈 KST 보낸 날별 수와, 72시간 안에 행동·답장이 온 수(/ops/update-metrics '메일 선택지 버튼'과 같은 집계). */
export type PeriodicMailChoiceResponse = {
  days: Array<{
    day: string;
    choiceEmails: number;
    choiceActed: number;
    choiceReplied: number;
    plainEmails: number;
    plainActed: number;
    plainReplied: number;
  }>;
  filters: { from: string; to: string };
};
