/** 깨우기 기록의 도구 호출 하나를 사람이 읽는 한 줄로. 점검 화면의 서버 요약과 상세 창이 같이 쓴다. */

type Row = Record<string, any>;

const clip = (s: unknown, n: number) => {
  const t = String(s ?? "");
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** 깨우기 한 번에 쓴 도구를 화면 목록용 한 줄씩으로. 결과는 깨우기를 열 때 따로 읽는다. */
export function stepLabel(step: Row): string {
  const input = step.input ?? {};
  const name = String(step.name ?? "").replace("mcp__harper__", "");
  switch (name) {
    case "WebSearch":
      return String(input.query ?? "");
    case "WebFetch":
      return String(input.url ?? "");
    case "Bash":
      return String(input.command ?? "").replace(/^cd \S+ && /, "").replace(/npm run -s hh -- /g, "hh ");
    case "Agent":
    case "Task":
      return String(input.description ?? clip(input.prompt, 120));
    case "Write":
    case "Edit":
      return String(input.file_path ?? "").replace(/^.*\/files\//, "");
    case "known_people":
      return (Array.isArray(input.words) ? input.words : []).join(", ");
    case "save_people":
      return (Array.isArray(input.people) ? input.people : []).map((p: Row) => p.name).join(", ");
    case "score_people":
      return (Array.isArray(input.placings) ? input.placings : []).map((p: Row) => `${p.criterion} ${p.n ?? (Array.isArray(p.people) ? p.people.length : 0)}명`).join(", ");
    case "open_conversation":
      return String(input.name ?? "");
    case "research":
      return clip(input.brief ?? input.question ?? "", 200);
    case "send":
      return clip(input.subject ?? input.text ?? "", 120);
    case "introduce":
      return String(input.person ?? "");
    case "record_outcome":
    case "record_answer":
      return [input.person, input.kind ?? input.answer].filter(Boolean).join(" · ");
    case "tell":
      return `${input.desk ?? ""}: ${clip(input.note ?? input.text ?? "", 120)}`;
    case "take_back":
      return clip(input.why ?? "", 120);
    case "wake":
      return String(input.when ?? input.at ?? "");
    default:
      return clip(input.file_path ?? input.path ?? input.text ?? "", 120);
  }
}

