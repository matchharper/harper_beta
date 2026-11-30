/** Trial condition: the person's pay floor is 80M instead of 100M. Changes what the model reads, not the account. */
export default function floor80(text: string) {
  return text.replaceAll("[b5 · 2026-11-04] 기대 보상 조건", "[b5 · 2026-11-27] 기대 보상 조건")
    .replaceAll("현금 연봉은 1억 원 정도부터 고려합니다", "현금 연봉은 8,000만 원 정도부터 고려합니다")
    // An earlier reply in the conversation named the old floor; left in, Harper apologises for a mistake nobody made.
    .replaceAll("현금 연봉 1억 원", "현금 연봉 8,000만 원");
}
