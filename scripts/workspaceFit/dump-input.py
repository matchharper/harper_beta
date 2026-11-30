"""Print the first model request of a saved run: python3 scripts/workspaceFit/dump-input.py <run.json>"""
import json, sys
request = json.load(open(sys.argv[1]))["modelCalls"][0]["request"]
text = lambda c: c if isinstance(c, str) else "\n---\n".join(p.get("text", "") for p in c or [])
for i, item in enumerate(request["input"]):
    print(f"== [{i}] {item.get('role') or item.get('type')}\n{text(item.get('content'))}\n")
for tool in request.get("tools", []):
    print(f"== tool {tool.get('name')}")
