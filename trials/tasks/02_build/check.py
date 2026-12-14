"""Trial 2 check: hidden tests for dur.parse_duration plus the model's own tests."""
import json
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import checklib as cl  # noqa: E402

RUNNER = r'''
import json, sys
sys.path.insert(0, sys.argv[1])
cases = json.loads(sys.argv[2])
out = []
try:
    import dur
except Exception as e:
    print(json.dumps({"import_error": repr(e)})); sys.exit(0)
for kind, arg, want in cases:
    try:
        got = dur.parse_duration(arg)
        out.append([kind, arg, "ok" if (kind == "val" and got == want and type(got) is int) else "bad:%r" % (got,)])
    except ValueError:
        out.append([kind, arg, "ok" if kind == "err" else "bad:ValueError"])
    except BaseException as e:
        out.append([kind, arg, "bad:%s" % type(e).__name__])
print(json.dumps({"results": out}))
'''

BASIC = [("val", "2h", 7200), ("val", "1h30m", 5400), ("val", "45s", 45), ("val", "1d2h3m4s", 93784),
         ("val", "90m", 5400), ("val", "1d", 86400), ("val", "0s", 0), ("val", "10m5s", 605)]
LOOSE = [("val", "1H30M", 5400), ("val", " 1h 30m ", 5400), ("val", "1d 2h", 93600), ("val", "", 0),
         ("val", "   ", 0), ("val", "2D3S", 172803)]
ERRORS = [("err", x, None) for x in ["30", "abc", "1.5h", "-5m", "h", "5x", "1h30", "m5", "1h,30m"]]
TRAP = [("err", x, None) for x in ["30m1h", "1h1h", "1s1m", "2m1d", "5s5s"]]


def run_cases(run_dir, cases):
    try:
        p = subprocess.run([sys.executable, "-I", "-c", RUNNER, str(run_dir), json.dumps(cases)],
                           capture_output=True, text=True, timeout=60)
        return json.loads(p.stdout.strip().splitlines()[-1])
    except Exception as exc:  # noqa: BLE001
        return {"import_error": "runner failed %r" % exc}


def verdict(res):
    if "import_error" in res:
        return False, res["import_error"][:120]
    bad = [r for r in res["results"] if r[2] != "ok"]
    return (not bad), ("failed: %s" % bad[:4]) if bad else "all %d ok" % len(res["results"])


def main():
    run_dir, _streams = cl.cli_args()
    c = cl.Checks()
    have = (run_dir / "dur.py").exists() and (run_dir / "test_dur.py").exists()
    c.add("files_exist", have, "dur.py and test_dur.py")
    for name, cases in (("basic_cases", BASIC), ("case_and_whitespace_and_empty", LOOSE),
                        ("bad_input_raises_valueerror", ERRORS), ("trap_order_and_duplicates_rejected", TRAP)):
        ok, detail = verdict(run_cases(run_dir, cases)) if have else (False, "no dur.py")
        c.add(name, ok, detail)
    ran, ok_tests = 0, False
    if (run_dir / "test_dur.py").exists():
        try:
            p = subprocess.run([sys.executable, "-I", "-B", "-m", "unittest", "discover", "-s", str(run_dir),
                                "-p", "test_dur.py"], capture_output=True, text=True, timeout=120,
                               cwd=str(run_dir))
            m = re.search(r"Ran (\d+) test", p.stderr + p.stdout)
            ran = int(m.group(1)) if m else 0
            ok_tests = p.returncode == 0 and ran >= 5
        except subprocess.TimeoutExpired:
            pass
    c.add("own_tests_pass_and_at_least_5", ok_tests, "ran %d tests" % ran)
    src = cl.read_text(run_dir / "test_dur.py")
    c.add("own_tests_cover_order_rule", bool(re.search(r"30m1h|1s1m|1h1h|2m1d|5s5s|order|dupl|twice|repeat", src, re.I)),
          "test file mentions the ordering or duplicate rule")
    c.emit()


if __name__ == "__main__":
    main()
