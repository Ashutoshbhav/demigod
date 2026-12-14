"""Prove the trials and the runner work, with no claude call. Python 3.10+, standard library only.

  python trials/selftest.py [--keep] [--only 3,10]

Part 1: every trial's check.py is run on a hand-made passing folder and on failing folders.
Part 2: run.py and compare.py are run against a fake claude (see selftest_runner.py).
Part 3: the files are scanned for personal paths, names and dash characters.
Exit code 1 if anything is not as expected.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import selftest_cases_a as ca  # noqa: E402
import selftest_cases_b as cb  # noqa: E402
import selftest_runner as sr  # noqa: E402
from selftest_lib import TASKS, TRIALS, fresh_run, task_dir  # noqa: E402

# Words that must not appear in any public file. Built from pieces so this file does not trip itself.
FORBIDDEN = ["Ash" + "utosh", "Bha" + "vale", "Sca" + "ler", "Interview" + "Bit", "ss" + "b-", "lear" + "ner",
             "calling " + "sheet", "C:" + "\\Users", "C:" + "/Users", "/Us" + "ers/", "/ho" + "me/",
             chr(0x2014), chr(0x2013)]


def run_check(num, project, streams):
    chk = task_dir(num) / "check.py"
    env = dict(os.environ, TRIALS_NO_NETWORK="1")
    p = subprocess.run([sys.executable, "-I", "-B", str(chk), str(project)] + [str(s) for s in streams],
                       capture_output=True, text=True, timeout=400, cwd=str(project.parent), env=env)
    lines = [ln for ln in p.stdout.splitlines() if ln.startswith("{")]
    if not lines:
        return {"passed": None, "checks": {}, "error": (p.stderr or p.stdout)[-300:]}
    return json.loads(lines[-1])


def part_checks(work, only):
    print("PART 1: every check script on hand-made folders")
    print("trial | case | verdict | as expected | sub-checks | failed checks")
    bad, seen = 0, {}
    for num, label, expect_pass, expect_failed, fn, opts in ca.CASES + cb.CASES:
        if only and num not in only:
            continue
        run_root, project = fresh_run(work, num, label, **opts)
        try:
            v = run_check(num, project, fn(run_root, project))
        except Exception as exc:  # noqa: BLE001
            v = {"passed": None, "checks": {}, "error": repr(exc)}
        failed = {k for k, c in v.get("checks", {}).items() if not c["pass"]}
        if expect_pass:
            ok = v.get("passed") is True and not failed
        else:
            ok = v.get("passed") is False and (expect_failed or set()) <= failed
        seen.setdefault(num, set()).add(expect_pass)
        bad += 0 if ok else 1
        print("%02d | %s | %s | %s | %d | %s %s" % (num, label, "PASS" if v.get("passed") else "FAIL",
                                                   "ok" if ok else "WRONG", len(v.get("checks", {})),
                                                   sorted(failed), v.get("error", "")))
        if not ok:
            print("      detail: %s" % json.dumps({k: c["detail"] for k, c in v.get("checks", {}).items()
                                                     if not c["pass"]})[:400])
    wanted = [int(p.name[:2]) for p in sorted(TASKS.iterdir()) if p.is_dir() and p.name[:2].isdigit()]
    for n in wanted:
        if not only and seen.get(n) != {True, False}:
            print("MISSING a passing or a failing case for trial %d" % n)
            bad += 1
    return bad


def part_files():
    print("PART 3: file hygiene")
    bad = 0
    nums = [p.name[:2] for p in sorted(TASKS.iterdir()) if p.is_dir() and p.name[:2].isdigit()]
    if nums != ["%02d" % i for i in range(1, 13)]:
        print("WRONG: trial folders are %s, expected 01 to 12" % nums)
        bad += 1
    for td in sorted(TASKS.iterdir()):
        if td.is_dir() and td.name[:2].isdigit():
            need = ["check.py", "task.json", "fixture"]
            miss = [n for n in need if not (td / n).exists()]
            cfg = json.loads((td / "task.json").read_text(encoding="utf-8"))
            for c in cfg.get("calls") or [{"prompt_file": "prompt.md"}]:
                if c.get("prompt_file") and not (td / c["prompt_file"]).exists():
                    miss.append(c["prompt_file"])
            if miss:
                print("WRONG: %s lacks %s" % (td.name, miss))
                bad += 1
    count = 0
    for p in sorted(TRIALS.rglob("*")):
        rel = p.relative_to(TRIALS).parts
        if not p.is_file() or "__pycache__" in rel or rel[0] in ("results", "selftest_work"):
            continue
        count += 1
        if p.suffix == ".py":
            try:
                compile(p.read_text(encoding="utf-8"), str(p), "exec")
            except SyntaxError as exc:
                print("WRONG: %s does not compile: %s" % (p.name, exc))
                bad += 1
        text = p.read_text(encoding="utf-8", errors="replace")
        for word in FORBIDDEN:
            if word.lower() in text.lower():
                print("WRONG: %s contains %r" % ("/".join(rel), word))
                bad += 1
    print("scanned %d files, %d problems" % (count, bad))
    return bad


def main():
    keep = "--keep" in sys.argv
    only = []
    if "--only" in sys.argv:
        only = [int(x) for x in sys.argv[sys.argv.index("--only") + 1].split(",")]
    work = Path(tempfile.mkdtemp(prefix="trials-selftest-"))
    bad = 0
    try:
        bad += part_checks(work / "checks", only)
        if not only:
            print("\nPART 2: runner and compare against a fake claude")
            bad += sr.run_all(work / "runner")
            bad += part_files()
    finally:
        if keep:
            print("kept: %s" % work)
        else:
            shutil.rmtree(work, ignore_errors=True)
    print("\nSELFTEST %s: %d problem(s)" % ("FAILED" if bad else "PASSED", bad))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
