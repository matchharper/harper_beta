"""What one person in a world saw and said, in time order, and nothing else.

usage: python3 scripts/worldPersonView.py <world.jsonl> <person key> <out.md>
"""
import json
import sys
from datetime import datetime, timedelta, timezone

SEOUL = timezone(timedelta(hours=9))
DAYS = "월화수목금토일"


def when(iso):
    t = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(SEOUL)
    return f"{t.month}/{t.day}({DAYS[t.weekday()]}) {t:%H:%M}"


def main():
    path, who, out = sys.argv[1:4]
    rows = [json.loads(line) for line in open(path, encoding="utf-8")]
    addresses = [p.get("email") for r in rows if r.get("kind") == "world" for p in r.get("people") or [] if p.get("key") == who]
    seen = set()
    lines = []
    for row in rows:
        for message in row.get("messages") or []:
            if message.get("who") != who or message.get("id") in seen:
                continue
            seen.add(message.get("id"))
            content = (message.get("content") or "").strip()
            if not content:
                continue
            kind = message.get("type")
            if message.get("role") == "user":
                if kind == "profile_submit":
                    continue
                label = "내가 씀"
            else:
                label = "Harper가 보낸 메일 (채팅에도 보임)" if kind == "mail" else "Harper (채팅)"
            lines.append((row["sim"], f"### {when(row['sim'])} · {label}\n\n{content}\n"))
        # Mail the hiring desk sent straight to this person (an introduction goes to both sides at once).
        if row.get("kind") == "desk_mail" and row.get("party") == "client" and any(address in (row.get("to") or []) for address in addresses):
            others = [a for a in row.get("to") or [] if a not in addresses]
            head = f"Harper가 보낸 메일 (받는 사람: 나{', ' + ', '.join(others) if others else ''}) · 제목: {row.get('subject')}"
            lines.append((row["sim"], f"### {when(row['sim'])} · {head}\n\n{(row.get('text') or '').strip()}\n" + (f"\n(첨부: {row['attached']}, 수락하면 캘린더에 들어가는 초대)\n" if row.get('attached') else "")))
    open(out, "w", encoding="utf-8").write("\n".join(text for _, text in sorted(lines, key=lambda pair: pair[0])))
    print(len(lines), "messages")


main()
