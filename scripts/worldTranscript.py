#!/usr/bin/env python3
"""A world's log (scripts/evaluation/harperComparison/world.ts, world.jsonl) as a page a person reads top to bottom.

    python3 scripts/worldTranscript.py <world> [<world> ...]

Reads docs/evaluation/harper-redesign-comparison/runs/worlds/harper/<world>/world.jsonl and writes
docs/evaluation/harper-redesign-comparison/worlds/<world>.md: who did what, what Harper said or mailed in return,
what Harper did on its own as time passed (default runs, wakes), with the tools it called folded under each step.
"""
import json, os, re, sys
from datetime import datetime, timedelta, timezone

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "docs", "evaluation", "harper-redesign-comparison")
KST = timezone(timedelta(hours=9))
DAYS = "월화수목금토일"


def when(iso):
    at = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(KST)
    return f"{at.month}/{at.day}({DAYS[at.weekday()]}) {at:%H:%M}"


def readable(text):
    def buttons(match):
        try:
            return "\n[버튼] " + "  ".join(f"「{choice}」" for choice in json.loads(match.group(1))["choices"])
        except Exception:
            return "\n[버튼] " + match.group(1)
    text = re.sub(r"\[\[CAREER_CHOICE_BUTTONS\]\]\s*(.*?)\s*\[\[/CAREER_CHOICE_BUTTONS\]\]", buttons, text or "", flags=re.S)
    text = re.sub(r"\[\[career_ui:(\{.*?\})\]\]", lambda m: f"[카드 {m.group(1)}]", text, flags=re.S)
    return text.strip()


def quote(text):
    return "\n".join("> " + line if line else ">" for line in (text or "").strip().split("\n"))


WAKES = {
    "ask_received": "다른 사람의 부탁이 이 사람에게 옴", "answer": "부탁받은 사람이 답함", "request_quiet": "요청이 조용해서 다시 봄",
    "look": "요청에 맞는 사람을 찾음", "decision": "요청한 사람이 결정함", "needs_answer": "채용 데스크가 물어볼 것을 남김",
    "found": "채용 데스크가 사람을 가져옴", "meeting": "미팅 소식", "meeting_over": "미팅이 끝난 뒤", "category": "카테고리를 채움",
}
STEPS = {
    "say": "{name}님이 채팅에 씀", "signup": "{name}님이 가입을 마침", "act": "{name}님이 화면에서 버튼을 누름", "react": "{name}님이 공고 카드에 반응함",
    "mail_reply": "{name}님이 메일로 답장함", "guest_reply": "가입하지 않은 사람({name})이 메일로 답장함",
    "background": "Harper가 스스로 움직임 — {name}님", "wake": "Harper가 깨어남 — {name}님", "guest_wake": "Harper가 가입하지 않은 사람({name})에게 연락할 일이 생김",
    "delegated_work": "Harper가 맡은 일을 이어서 함 — {name}님",
}


def render(world):
    path = os.path.join(ROOT, "runs", "worlds", "harper", world, "world.jsonl")
    events = [json.loads(line) for line in open(path, encoding="utf-8") if line.strip()]
    names, out, total, errors = {}, [], 0.0, 0
    for event in events:
        if event.get("kind") == "world":
            names = {person["key"]: person["name"] for person in event["people"]}
            out += [f"# 세계 `{world}`의 전체 과정", "",
                    "가상 인물들이 한 시계 위에서 Harper를 쓴 기록이다. 사람이 한 일은 `scripts/world.sh`의 명령으로 넣었고, Harper가 한 말과 메일, 스스로 움직인 일은 실제 모델이 운영 코드로 만든 것이다. 시각은 세계 안의 한국 시각이다.", "",
                    "| 이름표 | 사람 | 직접 움직였나 |", "|---|---|---|"]
            out += [f"| `{p['key']}` | {p['name']} — {p['headline']} | {'예' if p['played'] else '아니오 (Harper만 움직임)'} |" for p in event["people"]]
            out.append("")
    day = None
    for event in events:
        kind = event.get("kind")
        if kind in ("world", "command", "screen"):
            continue
        at = event.get("sim") or event["at"]
        date = when(at)[: when(at).index(" ")]
        if date != day:
            day = date
            out += ["", f"## {date}", ""]
        if kind == "time":
            out += [f"*시간이 흐름: {when(event['from'])} → {when(event['to'])}*", ""]
            continue
        if kind == "scheduler_error":
            errors += 1
            out += [f"**오류 (스케줄러)**: {event.get('error')}", ""]
            continue
        if kind == "desk_next":
            out += [f"### {when(at)} · 채용 데스크가 깨어남", "", "<details><summary>데스크가 받은 것</summary>", "", "```", (event.get("output") or "")[:3000], "```", "</details>", ""]
            continue
        if kind == "desk_act":
            failed = " (거절됨)" if event.get("error") else ""
            out += [f"### {when(at)} · 채용 데스크가 `{event['tool']}`{failed}", "", "<details><summary>보낸 내용과 결과</summary>", "", "```", (event.get("args") or "")[:6000], "```", "", "```", (event.get("result") or "")[:2500], "```", "</details>", ""]
            continue
        if kind == "desk_done":
            out += [f"### {when(at)} · 채용 데스크가 이번 일을 끝냄", "", quote((event.get("conclusion") or "")[:4000]), ""]
            for file in event.get("files") or []:
                out += [f"<details><summary>데스크가 고친 파일: {file['path']}</summary>", "", "```", file["body"][:5000], "```", "</details>", ""]
            continue
        if kind == "desk_mail":
            to = ", ".join(event["to"]) if isinstance(event.get("to"), list) else (event.get("to") or event.get("party"))
            out += [f"### {when(at)} · 채용 데스크 → {to} (메일)" + (f" 제목: {event['subject']}" if event.get("subject") else ""), "", quote(event.get("text") or ""), ""]
            if event.get("attached"):
                out += [f"(첨부: {event['attached']}, 받은 사람이 수락하면 캘린더에 들어가는 초대)", ""]
            continue
        if kind == "desk_reply":
            out += [f"### {when(at)} · {event.get('from')} → 채용 데스크 (답장)", "", quote(event.get("text") or ""), ""]
            continue
        who = str(event.get("who") or "")
        name = names.get(who, who.replace("guest:", ""))
        title = STEPS.get(kind, kind).format(name=name)
        if kind == "background":
            title += " (정기 실행)" if "career_check_in" in str(event.get("source")) else f" ({event.get('trigger')})"
        if kind == "wake":
            title += ": " + ", ".join(WAKES.get(w["kind"], w["kind"]) for w in event.get("wakes", []))
        out += [f"### {when(at)} · {title}", ""]
        if kind in ("say", "mail_reply", "guest_reply"):
            out += [quote(event.get("text", "")), ""]
        if kind == "act":
            out += [f"`{json.dumps(event.get('action'), ensure_ascii=False)}`", ""]
        if kind == "react":
            out += [f"공고 `{event.get('role')}` · {'관심 있어요' if event.get('action') == 'like' else '넘기기'}" + (f" · 이유: {event['reason']}" if event.get("reason") else ""), ""]
        if kind == "guest_wake":
            out += ["<details><summary>Harper가 받은 소식</summary>", "", quote(str(event.get("notice", ""))[:3000]), "</details>", ""]
        if kind == "wake":
            for wake in event.get("wakes", []):
                facts = "\n".join(str(fact) for fact in wake.get("facts") or [])
                out += ["<details><summary>Harper가 받은 소식: " + str(wake.get("summary") or wake["kind"])[:160] + "</summary>", "", quote(facts[:4000]), "</details>", ""]
        said = [m for m in event.get("messages", []) if m["role"] == "assistant" and not m.get("hidden") and (m.get("content") or "").strip()]
        for message in said:
            out += [f"**Harper → {names.get(message.get('who'), name)} (채팅)**", "", quote(readable(message["content"])), ""]
        for mail in event.get("mails", []):
            to = ", ".join(mail["to"]) if isinstance(mail["to"], list) else mail["to"]
            body = re.sub(r"\n(Harper로 이동|If you have any issues|If you would like to change|Or unsubscribe)[\s\S]*$", "\n(메일 꼬리말 생략)", mail.get("text") or "")
            out += [f"**Harper → {to} (메일)** 제목: {mail.get('subject')}", "", quote(body), ""]
        for text in event.get("team", []):
            out += ["**Harper → Harper 팀 (Slack)**", "", quote(text), ""]
        if kind == "guest_wake" and event.get("guestMail"):
            mail = event["guestMail"]
            out += [f"**Harper → {mail['to']} (메일, 가입하지 않은 사람)** 제목: {mail.get('subject')}", "", quote(mail.get("text") or ""), ""]
        elif kind == "guest_wake" and "guestMail" not in event:
            # Records from before the world kept this mail: whether one was written is not in them.
            out += ["(이 기록에는 Harper가 쓴 메일이 담기지 않았음. 세계 도구가 가입하지 않은 사람에게 쓴 메일을 기록하지 않던 때의 실행)", ""]
        elif not said and not event.get("mails") and kind in ("background", "wake", "delegated_work", "guest_wake"):
            out += ["(아무에게도 말하지 않고 끝냄)", ""]
        for reason in event.get("calledOff") or []:
            out += [f"(예약된 실행이 취소됨: {reason})", ""]
        if event.get("error"):
            errors += 1
            out += [f"**오류**: `{event['error'].splitlines()[0][:300]}`", ""]
        for line in event.get("errors") or []:
            out += [f"**기록된 오류**: `{line.splitlines()[0][:300]}`", ""]
        tools = event.get("tools") or []
        total += event.get("usd") or 0
        if tools or event.get("calls"):
            shown = "\n".join(f"- `{tool['name']}` {tool['args'][:700]}" + (f"\n  - 결과: {' '.join(str(tool['result']).split())[:500]}" if tool.get("result") else "") for tool in tools) or "- (도구 호출 없음)"
            out += [f"<details><summary>Harper가 한 일: 모델 호출 {event.get('calls', 0)}회, 도구 {len(tools)}번, {event.get('seconds', 0)}초, ${event.get('usd', 0):.3f} ({', '.join(str(m) for m in event.get('models') or [])})</summary>", "", shown, "</details>", ""]
    out += ["", "---", "", f"모델 비용 합계 ${total:.2f}, 실행 중 오류 {errors}건."]
    target = os.path.join(ROOT, "worlds", f"{world}.md")
    open(target, "w", encoding="utf-8").write("\n".join(out) + "\n")
    print(f"{world}: {len(events)} events, ${total:.2f}, {errors} errors -> {os.path.relpath(target)}")


for world in sys.argv[1:]:
    render(world)
