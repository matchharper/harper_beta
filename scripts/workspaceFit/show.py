"""Print the answers of saved trials: python3 scripts/workspaceFit/show.py <label>…"""
import glob, json, sys
for label in sys.argv[1:]:
    for path in sorted(glob.glob(f"docs/evaluation/career-workspace-fit/runs/{label}/run-*.json")):
        run = json.load(open(path))
        tools = " → ".join(t["name"] for t in run["tools"])
        print(f"\n===== {label} {path.rsplit('/', 1)[1]} · {run['seconds']}s · {run['question'].split(chr(10))[0]}\ntools: {tools}\n")
        print(run["answer"].split("[[career_ui")[0].strip() or run["error"][:500])
