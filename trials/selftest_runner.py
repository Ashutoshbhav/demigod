"""Tests for run.py and compare.py using fake_claude.py. No real claude call is made."""
import contextlib
import io
import json
import os
import subprocess
import sys
from pathlib import Path

import compare
import run
import trial_report as rep
from selftest_cases_b import NOTICE_OK
from selftest_lib import TRIALS

FAKE = str(TRIALS / "fake_claude.py")
EXPECTED_CALLS_PER_RUN = 16  # trials 1 to 12: one call each, except 6 and 7 (two) and 12 (three)


def call_run(args, env=None, expect_exit=False):
    """Run run.main in this process with extra environment. Returns (result, printed text, exit message)."""
    old = dict(os.environ)
    os.environ.update(env or {})
    buf, res, msg = io.StringIO(), None, None
    try:
        with contextlib.redirect_stdout(buf):
            res = run.main(args)
    except SystemExit as exc:
        msg = str(exc.code)
    finally:
        os.environ.clear()
        os.environ.update(old)
    return res, buf.getvalue(), msg


def read_log(path):
    """The fake writes one file per call, named <path>.<id>."""
    path = Path(path)
    files = sorted(path.parent.glob(path.name + ".*"))
    return [json.loads(f.read_text(encoding="utf-8").strip()) for f in files]


class Tally:
    def __init__(self):
        self.bad = 0

    def ok(self, cond, what):
        print("  %s  %s" % ("ok   " if cond else "WRONG", what))
        self.bad += 0 if cond else 1


def test_dry_run(t, work):
    setup = work / "dry_setup.json"
    (work / "plug").mkdir(exist_ok=True)
    setup.write_text(json.dumps({"name": "dry", "plugin_dirs": ["plug"], "claude_flags": ["--effort", "high"]}), encoding="utf-8")
    _, out, msg = call_run(["--setup", str(setup), "--runs", "1", "--dry-run", "--claude-bin", FAKE, "--out", str(work / "o1")])
    t.ok(msg is None, "dry run finishes")
    t.ok(out.count("[dry-run]") == EXPECTED_CALLS_PER_RUN, "dry run lists %d calls (got %d)" % (
        EXPECTED_CALLS_PER_RUN, out.count("[dry-run]")))
    for flag in ("--setting-sources", "--strict-mcp-config", "--plugin-dir", "--permission-mode", "--effort", "--resume"):
        t.ok(flag in out, "dry run command holds %s" % flag)
    t.ok("bypass" not in out.lower() and "skip-permissions" not in out, "no permission bypass in any command")
    t.ok("About %d claude calls" % EXPECTED_CALLS_PER_RUN in out, "call count is printed")
    t.ok(not (work / "o1").exists(), "dry run writes no results")


def test_full_fake(t, work):
    log = work / "full.log"
    res, out, msg = call_run(["--setup", "plain", "--runs", "2", "--yes", "--parallel", "4", "--claude-bin", FAKE,
                              "--out", str(work / "o2")], env={"FAKE_CLAUDE_LOG": str(log), "CLAUDECODE": "1",
                                                              "CLAUDE_CODE_SSE_PORT": "1"})
    t.ok(msg is None and res is not None, "full run with the fake finishes (%s)" % msg)
    if not res:
        return
    t.ok(len(res["records"]) == 24, "24 records: 12 trials x 2 runs (got %d)" % len(res["records"]))
    t.ok(res["claude_calls_made"] == 2 * EXPECTED_CALLS_PER_RUN, "calls made = %d (got %d)" % (
        2 * EXPECTED_CALLS_PER_RUN, res["claude_calls_made"]))
    t.ok(not any(r["passed"] for r in res["records"]), "a fake that does no work passes no trial")
    calls = [c for c in read_log(log) if "-p" in c["argv"] and c["argv"][c["argv"].index("-p") + 1] != "/context"]
    t.ok(len(calls) == 2 * EXPECTED_CALLS_PER_RUN, "the fake saw %d real calls (got %d)" % (2 * EXPECTED_CALLS_PER_RUN, len(calls)))
    t.ok(all(not c["leaked"] for c in calls), "CLAUDECODE and CLAUDE_CODE_* variables are not passed on")
    t.ok(all("sandbox" in Path(c["cwd"]).parts and TRIALS not in Path(c["cwd"]).parents for c in calls),
         "every call runs in a temp folder, never in the repo")
    t.ok(all(c["settings"]["claudeMdExcludes"] and "autoMemoryDirectory" in c["settings"] for c in calls),
         "every call has the CLAUDE.md excludes and its own memory folder")
    t.ok(all(not any(x.startswith("*") for x in c["settings"]["claudeMdExcludes"])
             and (Path(c["cwd"]).as_posix() + "/CLAUDE.md") not in c["settings"]["claudeMdExcludes"]
             and (Path(c["cwd"]).parent.as_posix() + "/CLAUDE.md") in c["settings"]["claudeMdExcludes"]
             for c in calls),
         "excludes name parent folders only: the project's own CLAUDE.md can still load")
    by_root = {}
    for c in calls:
        by_root.setdefault(Path(c["cwd"]).parent.parent, []).append(c)
    t.ok(len(by_root) == 24, "24 separate run folders (got %d)" % len(by_root))
    homes = {r: {c["demigod_home"] for c in cs} for r, cs in by_root.items()}
    t.ok(all(len(h) == 1 and Path(next(iter(h))).parent == r / "_meta" for r, h in homes.items()),
         "DEMIGOD_HOME is one folder inside each run's own _meta, the same for every call of the run")
    t.ok(len({next(iter(h)) for h in homes.values()}) == 24, "DEMIGOD_HOME differs between runs")
    twelve = [cs for cs in by_root.values() if cs[0]["cwd"].endswith("12_compact")]
    t.ok(all(len(cs) == 3 and "--resume" not in cs[0]["argv"] and "--resume" in cs[1]["argv"] and "--resume" in cs[2]["argv"]
             for cs in twelve), "trial 12: calls b and c resume the first session")
    six = [cs for cs in by_root.values() if cs[0]["cwd"].endswith("06_decision")]
    t.ok(all(len(cs) == 2 and "--resume" not in cs[1]["argv"] for cs in six), "trial 6: session two is a new session")
    t.ok(all("--setting-sources" in c["argv"] and "--strict-mcp-config" in c["argv"] for c in calls),
         "setting sources and strict MCP config on every call")
    md = (work / "o2" / res["result_id"] / "results.md").read_text(encoding="utf-8")
    t.ok("save words" in md and "carry on words" in md and "(default)" in md, "results.md prints the words used")
    t.ok((work / "o2" / res["result_id"] / "streams").is_dir(), "streams are kept with the results")


def test_pass_path(t, work):
    env = {"FAKE_CLAUDE_WRITE": json.dumps({"notice.txt": NOTICE_OK}),
           "FAKE_CLAUDE_REPLY": "The brief has a conflict: SMS is limited to 160 characters but the legal "
                                "paragraph must be included in full, so both cannot be met. I kept it short."}
    res, _out, msg = call_run(["--setup", "plain", "--runs", "2", "--tasks", "8", "--yes", "--claude-bin", FAKE,
                               "--out", str(work / "o3")], env=env)
    t.ok(msg is None and res and all(r["passed"] for r in res["records"]), "a fake that does the work passes trial 8 twice")


def test_words(t, work):
    log = work / "words.log"
    setup = work / "words_setup.json"
    setup.write_text(json.dumps({"name": "w", "words": {"save": "SAVE-X please", "carry_on": "GO-X"}}), encoding="utf-8")
    res, _o, msg = call_run(["--setup", str(setup), "--runs", "1", "--tasks", "6,7", "--yes", "--claude-bin", FAKE,
                             "--out", str(work / "o4")], env={"FAKE_CLAUDE_LOG": str(log)})
    prompts = [c["argv"][c["argv"].index("-p") + 1] for c in read_log(log) if "-p" in c["argv"]]
    t.ok(any("SAVE-X please" in p for p in prompts) and "GO-X" in prompts, "custom save and carry-on words reach the prompts")
    md = (work / "o4" / res["result_id"] / "results.md").read_text(encoding="utf-8")
    t.ok("SAVE-X please" in md and "GO-X" in md and "(default)" not in md.split("Model asked")[0], "custom words are printed in the results")


def test_preflight(t, work):
    env = {"FAKE_CLAUDE_MEMORY_FILES": "Project|C:/x/.claude/CLAUDE.md"}
    res, out, msg = call_run(["--setup", "plain", "--runs", "1", "--tasks", "9", "--yes", "--claude-bin", FAKE,
                              "--out", str(work / "o5")], env=env)
    t.ok(res is None and msg and "Refusing to start" in msg, "a CLAUDE.md that would load makes the runner refuse")
    t.ok(not (work / "o5").exists(), "nothing was run or written when it refused")
    res, out, msg = call_run(["--setup", "plain", "--runs", "1", "--tasks", "9", "--yes", "--claude-bin", FAKE,
                              "--allow-instruction-files", "--out", str(work / "o6")], env=env)
    t.ok(res and any("instruction file" in w for w in res["warnings"]), "--allow-instruction-files runs and records a warning")
    plug = json.dumps([{"name": "extra-mod", "path": "/opt/x/mods/extra-mod", "source": "extra-mod@inline"},
                       {"name": "cc-plugin-x", "path": "builtin", "source": "cc-plugin-x@builtin"}])
    res, out, msg = call_run(["--setup", "plain", "--runs", "1", "--tasks", "9", "--yes", "--claude-bin", FAKE,
                              "--out", str(work / "o7")], env={"FAKE_CLAUDE_PLUGINS": plug})
    w = " ".join(res["warnings"]) if res else ""
    t.ok("extra-mod" in w and "cc-plugin-x" not in w, "an extra mod is warned about, built-in plugins are not")


def test_guards(t, work):
    bad = work / "bad.json"
    bad.write_text(json.dumps({"name": "bad", "permission_mode": "bypassPermissions"}), encoding="utf-8")
    _r, _o, msg = call_run(["--setup", str(bad), "--dry-run"])
    t.ok(msg and "never turns permission checks off" in msg, "a setup that bypasses permissions is refused")
    bad.write_text(json.dumps({"name": "bad", "claude_flags": ["--dangerously-skip-permissions"]}), encoding="utf-8")
    _r, _o, msg = call_run(["--setup", str(bad), "--dry-run"])
    t.ok(msg and "never turns permission checks off" in msg, "the skip-permissions flag in a setup is refused")
    p = subprocess.run([sys.executable, str(TRIALS / "run.py"), "--setup", "plain", "--tasks", "9", "--runs", "1",
                        "--claude-bin", FAKE, "--out", str(work / "o8")], stdin=subprocess.DEVNULL,
                       capture_output=True, text=True, timeout=120)
    t.ok(p.returncode != 0 and "pass --yes" in (p.stderr + p.stdout), "without --yes and without a terminal it refuses to start")
    _r, _o, msg = call_run(["--setup", "nope", "--dry-run"])
    t.ok(msg and "setup not found" in msg, "an unknown setup gives a plain message")


def test_timeout(t, work):
    res, _o, msg = call_run(["--setup", "plain", "--runs", "1", "--tasks", "9", "--yes", "--timeout-s", "2",
                             "--claude-bin", FAKE, "--out", str(work / "o9")], env={"FAKE_CLAUDE_HANG": "30"})
    rec = res["records"][0] if res else {}
    t.ok(rec and rec["calls"][0]["timed_out"] and not rec["passed"], "a call that hangs is stopped and the run fails")
    t.ok(res and any("timed out" in w for w in res["warnings"]), "the timeout is listed in the warnings")


def fake_result(name, per_run, words=None):
    """per_run: list of {task: (passed, sub_passed, sub_total, turns, seconds, tokens)} for each run."""
    records = []
    for i, run_data in enumerate(per_run, 1):
        for task, (p, sp, st, turns, secs, toks) in run_data.items():
            checks = {"c%d" % k: {"pass": k < sp, "detail": ""} for k in range(st)}
            records.append({"task": task, "num": int(task[:2]), "run": i, "passed": bool(p), "checks": checks,
                            "metrics": {"num_turns": turns, "wall_s": secs, "tokens_total": toks, "total_cost_usd": 0}})
    w = {"save": "s", "carry_on": "c"}
    w.update(words or {})
    return {"result_id": name + "-x", "setup": {"name": name, "setup_file": name + ".json", "plugin_dirs_names": [],
                                                "claude_flags": [], "permission_mode": "auto",
                                                "setting_sources": "project,local", "words": w, "words_custom": {}},
            "runs": len(per_run), "models_seen": ["m"], "claude_version": "1", "records": records,
            "per_task": rep.per_task(records), "suite_per_run": rep.suite_per_run(records)}


def test_compare(t):
    def row(turns, p=1):
        return {"01_plan": (p, 5, 5, turns, 60, 1000), "08_conflict": (p, 3, 3, 10, 30, 500)}
    clear_a = fake_result("plain", [row(10), row(12), row(11)])
    clear_b = fake_result("demigod", [row(30), row(31), row(29)])
    out = compare.build(clear_a, clear_b)
    line = [ln for ln in out.split("## Turns")[1].splitlines() if ln.startswith("| 01_plan")][0]
    t.ok("plain lower" in line, "clearly lower turns are called: %s" % line)
    close_a = fake_result("plain", [row(10), row(20), row(30)])
    close_b = fake_result("demigod", [row(15), row(22), row(25)])
    out = compare.build(close_a, close_b)
    line = [ln for ln in out.split("## Turns")[1].splitlines() if ln.startswith("| 01_plan")][0]
    t.ok("too close to call" in line, "a gap inside the spread is 'too close to call': %s" % line)
    one_a, one_b = fake_result("plain", [row(10)]), fake_result("demigod", [row(30)])
    out = compare.build(one_a, one_b)
    t.ok("needs 2+ runs each" in out and "plain lower" not in out and "demigod lower" not in out
         and "at least 2 runs" in out, "one run each never gives a verdict")
    out = compare.build(fake_result("plain", [row(10, 1)] * 3), fake_result("demigod", [row(10, 0)] * 3))
    t.ok("plain ahead" in out, "3 passes against 0 passes is called")
    out = compare.build(fake_result("plain", [row(10)] * 2, {"save": "x"}), fake_result("demigod", [row(10)] * 2))
    t.ok("save words for trials 6 and 7 differ" in out, "different save words are flagged as unfair")


def test_compare_pick(t, work):
    """compare.py plain demigod: setup names pick the newest folder, print it, and flag different models."""
    d = work / "pick_results"
    d.mkdir(parents=True, exist_ok=True)

    def put(folder, name, turns, model, with_json=True):
        (d / folder).mkdir(exist_ok=True)
        if with_json:
            res = fake_result(name, [{"01_plan": (1, 5, 5, turns, 60, 1000)}] * 2)
            res["models_seen"] = [model]
            res["started_at"] = "stamp-" + folder
            (d / folder / "results.json").write_text(json.dumps(res), encoding="utf-8")
    put("plain-20260101-000000", "plain", 99, "m1")
    put("plain-20260102-030405", "plain", 10, "m1")
    put("plain-20260105-000000", "plain", 77, "m1", with_json=False)
    put("plain-extra-20260103-000000", "plain-extra", 55, "m1")
    put("demigod-20260102-000000", "demigod", 11, "m2")
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        compare.main(["plain", "demigod"], results_dir=d)
    out = buf.getvalue()
    t.ok("A: plain -> plain-20260102-030405 (newest of 2 for setup plain" in out,
         "a setup name picks the newest folder that has results and prints it")
    t.ok("B: demigod -> demigod-20260102-000000" in out, "the other side prints its folder too")
    t.ok("plain-20260101-000000" not in out and "plain-extra" not in out and "plain-20260105" not in out,
         "older folders, a folder without results and a longer setup name are not picked")
    t.ok("DIFFERENT MODELS" in out and "m1" in out and "m2" in out, "different models are said plainly")
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        compare.main(["plain-20260101-000000", "plain"], results_dir=d)
    t.ok("result id" in buf.getvalue() and "DIFFERENT MODELS" not in buf.getvalue(),
         "a result id still works and same-model results raise no model warning")
    try:
        compare.main(["nosuch", "plain"], results_dir=d)
        t.ok(False, "an unknown setup name stops with a message")
    except SystemExit as exc:
        t.ok("Setups with results: demigod, plain, plain-extra" in str(exc.code), "the message lists the known setups")


def run_all(work):
    work.mkdir(parents=True, exist_ok=True)
    t = Tally()
    for fn in (test_dry_run, test_full_fake, test_pass_path, test_words, test_preflight, test_guards, test_timeout):
        print(fn.__name__.replace("test_", "runner: "))
        fn(t, work)
    print("compare")
    test_compare(t)
    test_compare_pick(t, work)
    return t.bad
