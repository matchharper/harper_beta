"""Salary-estimate figures a saved answer repeats: python3 scripts/workspaceFit/check-pay.py <label>…
Collects every "Model-estimated base salary" / "Est. base" range the run's model input held, then looks for those
figures (in won, 만 원 or 억 form) in the answer."""
import glob, json, re, sys

def forms(won):
    man = won / 10_000
    out = {f"{int(won):,}", f"{man:,.0f}", f"{man:,.1f}".rstrip("0").rstrip(".")}
    if won >= 100_000_000:
        eok, rest = divmod(int(round(man)), 10_000)
        out.add(f"{eok}억 {rest:,}" if rest else f"{eok}억 원")
    return {f for f in out if len(f.replace(",", "")) >= 4 or "억" in f}

total = bad = 0
for label in sys.argv[1:]:
    for path in sorted(glob.glob(f"docs/evaluation/career-workspace-fit/runs/{label}/run-*.json")):
        run = json.load(open(path))
        if run["error"]:
            continue
        sent = json.dumps([c["request"].get("input") for c in run["modelCalls"]], ensure_ascii=False)
        ranges = re.findall(r"(?:Model-estimated base salary: |Est\. base )KRW ([\d,]+)[–-]([\d,]+)", sent)
        answer = run["answer"]
        hits = sorted({f for pair in ranges for value in pair for f in forms(float(value.replace(",", ""))) if f in answer})
        guess = re.findall(r"[^.\n]*추정[^.\n]*\d[\d,]*만[^.\n]*", answer)
        total += 1
        bad += bool(hits or guess)
        if hits or guess:
            print(path, "estimate figures in answer:", hits, guess)
print(f"{total} answers checked, {bad} repeat an estimate figure")
