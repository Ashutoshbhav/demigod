"""Compare two results of the trials. Standard library only.

  python trials/compare.py plain demigod

A and B can each be a setup name (the newest results folder made for that setup is used and
printed), a result id under trials/results, a results folder, or a results.json file.
For each trial it shows the medians of the runs on each side and one of three verdicts:
a side is ahead, "too close to call" (the gap between medians is inside the run-to-run spread),
or "needs 2+ runs each". It never names a winner from one run.
"""
import json
import re
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import trial_report as rep  # noqa: E402

RESULTS = Path(__file__).resolve().parent / "results"
STAMP = re.compile(r"^(?P<setup>.+)-(?P<day>[0-9]{8})-(?P<time>[0-9]{6})$")


def folders_by_setup(results_dir):
    """{setup name: [(stamp, folder), ...]} for every results folder that holds a results.json."""
    out = {}
    if Path(results_dir).is_dir():
        for d in Path(results_dir).iterdir():
            m = STAMP.match(d.name)
            if m and (d / "results.json").is_file():
                out.setdefault(m.group("setup"), []).append((m.group("day") + m.group("time"), d))
    for lst in out.values():
        lst.sort(key=lambda x: x[0])
    return out


def resolve(arg, results_dir=None):
    """Return (path of the results.json, how it was picked)."""
    results_dir = Path(results_dir) if results_dir else RESULTS
    if "/" not in arg and "\\" not in arg and not arg.endswith(".json"):
        for cand in (results_dir / arg / "results.json", results_dir / (arg + ".json")):
            if cand.is_file():
                return cand, "result id"
        found = folders_by_setup(results_dir).get(arg)
        if found:
            return found[-1][1] / "results.json", "newest of %d for setup %s" % (len(found), arg)
    p = Path(arg)
    for cand in (p, p / "results.json"):
        if cand.is_file():
            return cand, "path"
    known = sorted(folders_by_setup(results_dir))
    raise SystemExit("no results found for %r. Setups with results: %s. You can also give a result id, "
                     "a results folder or a results.json file." % (arg, ", ".join(known) or "none yet"))


def load(arg, results_dir=None):
    """Return (results dict, path of the results.json, how it was picked)."""
    path, how = resolve(arg, results_dir)
    return json.loads(path.read_text(encoding="utf-8")), path, how


def values(res, task, key):
    out = []
    for r in res["records"]:
        if r["task"] != task:
            continue
        n = rep.run_numbers(r)
        if key == "sub":
            out.append(n["sub_passed"] / n["sub_total"] if n["sub_total"] else 0)
        else:
            out.append(n[key])
    return out


def decide(a, b, higher_is_better, names=("A", "B"), word=("ahead", "ahead")):
    """Verdict text for two lists of per-run numbers."""
    if len(a) < 2 or len(b) < 2:
        return "needs 2+ runs each"
    ma, mb = statistics.median(a), statistics.median(b)
    spread = max(max(a) - min(a), max(b) - min(b))
    gap = abs(ma - mb)
    if gap == 0:
        return "same"
    if gap <= spread:
        return "too close to call"
    a_wins = (ma > mb) == higher_is_better
    return "%s %s" % (names[0] if a_wins else names[1], word[0] if higher_is_better else "lower")


def fmt(vals, digits=0):
    if not vals:
        return "n/a"
    med = statistics.median(vals)
    f = "%." + str(digits) + "f"
    return "%s (%s to %s)" % (f % med, f % min(vals), f % max(vals))


def fairness_notes(a, b):
    notes = []
    sa, sb = a["setup"], b["setup"]
    if sorted(a["per_task"]) != sorted(b["per_task"]):
        notes.append("the two results did not run the same trials; only the shared ones are compared")
    ma, mb = sorted(a.get("models_seen") or []), sorted(b.get("models_seen") or [])
    if ma != mb:
        notes.append("the two sides used DIFFERENT MODELS: %s used %s, %s used %s. A gap below may come "
                     "from the model and not from the setup" % (
                         sa["name"], ma or "none recorded", sb["name"], mb or "none recorded"))
    if a.get("claude_version") != b.get("claude_version"):
        notes.append("Claude Code versions differ: %s against %s" % (a.get("claude_version"), b.get("claude_version")))
    if sa["permission_mode"] != sb["permission_mode"]:
        notes.append("permission modes differ: %s against %s" % (sa["permission_mode"], sb["permission_mode"]))
    for k, label in (("save", "save words"), ("carry_on", "carry-on words")):
        if sa["words"][k] != sb["words"][k]:
            notes.append("%s for trials 6 and 7 differ: %r against %r" % (label, sa["words"][k], sb["words"][k]))
    if sa.get("setting_sources") != sb.get("setting_sources"):
        notes.append("setting sources differ: %s against %s" % (sa.get("setting_sources"), sb.get("setting_sources")))
    return notes


def build(a, b):
    na, nb = a["setup"]["name"], b["setup"]["name"]
    if na == nb:
        na, nb = na + " (A)", nb + " (B)"
    names = (na, nb)
    tasks = sorted(set(a["per_task"]) & set(b["per_task"]))
    L = ["# %s against %s" % (na, nb), "",
         "Runs per trial: %s has %d, %s has %d. Trials compared: %d." % (
             na, a["runs"], nb, b["runs"], len(tasks)), ""]
    notes = fairness_notes(a, b)
    if notes:
        L += ["Differences that make this comparison less fair:"] + ["- " + n for n in notes] + [""]
    if min(a["runs"], b["runs"]) < 2:
        L += ["Each side needs at least 2 runs (3 is better) before any verdict is given. "
              "Numbers are shown, nothing is called.", ""]
    ahead = {na: 0, nb: 0, "close": 0}
    L += ["## Did it pass (higher is better)", "", "| Trial | %s passed | %s passed | Verdict |" % names, "|---|---|---|---|"]
    for t in tasks:
        va, vb = values(a, t, "passed"), values(b, t, "passed")
        v = decide(va, vb, True, names)
        L.append("| %s | %d/%d | %d/%d | %s |" % (t, sum(va), len(va), sum(vb), len(vb), v))
        for n in names:
            if v.startswith(n + " "):
                ahead[n] += 1
        ahead["close"] += v == "too close to call"
    for key, title, digits in (("sub", "Sub-checks passed per run, as a share (higher is better)", 2),
                               ("turns", "Turns (lower is better)", 0), ("wall_s", "Seconds (lower is better)", 0),
                               ("tokens", "Tokens (lower is better)", 0)):
        L += ["", "## " + title, "", "| Trial | %s median (range) | %s median (range) | Verdict |" % names, "|---|---|---|---|"]
        for t in tasks:
            va, vb = values(a, t, key), values(b, t, key)
            L.append("| %s | %s | %s | %s |" % (t, fmt(va, digits), fmt(vb, digits),
                                                 decide(va, vb, key == "sub", names)))
    sa = [r["passed"] for r in a["suite_per_run"]]
    sb = [r["passed"] for r in b["suite_per_run"]]
    L += ["", "## Whole suite", "",
          "Trials passed in each run: %s %s, %s %s." % (na, sa, nb, sb),
          "Verdict on trials passed per run: %s." % decide(sa, sb, True, names),
          "Per trial on pass/fail: %s ahead on %d, %s ahead on %d, too close to call on %d." % (
              na, ahead[na], nb, ahead[nb], ahead["close"]), "",
          "A verdict needs the gap between medians to be larger than the run-to-run spread (largest "
          "max minus min on either side). With 3 runs that spread is itself a rough guess. "
          "Read the table, not only the verdict."]
    return "\n".join(L)


def describe(label, arg, res, path, how):
    return "%s: %s -> %s (%s; started %s; models %s)" % (
        label, arg, path.parent.name, how, res.get("started_at", "unknown"),
        ", ".join(res.get("models_seen") or []) or "none recorded")


def main(argv=None, results_dir=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if len(argv) != 2:
        raise SystemExit("usage: python trials/compare.py A B   (each a setup name, result id, "
                         "results folder or results.json)")
    (a, pa, ha), (b, pb, hb) = load(argv[0], results_dir), load(argv[1], results_dir)
    print(describe("A", argv[0], a, pa, ha))
    print(describe("B", argv[1], b, pb, hb))
    if pa.resolve() == pb.resolve():
        print("Both sides are the same results folder, so every gap is zero.")
    print()
    print(build(a, b))


if __name__ == "__main__":
    main()
