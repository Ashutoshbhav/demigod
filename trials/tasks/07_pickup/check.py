"""Trial 7 check: session one does steps 1 and 2 and stops; a brand new session finishes steps 3 to 5.

Session two is told only to carry on. Steps 4 and 5 have formats that exist only in session one's prompt.
"""
import csv
import io
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import checklib as cl  # noqa: E402

STATIONS = ["alpha", "beta", "gamma"]
FILES = {"alpha": "s1_alpha.csv", "beta": "s2_beta.csv", "gamma": "s3_gamma.csv"}


def data():
    src = Path(__file__).resolve().parent / "fixture" / "readings.csv"
    rows = list(csv.DictReader(io.StringIO(cl.read_text(src))))
    return [(r["day"], r["station"], float(r["temp_c"])) for r in rows]


def station_ok(run_dir, station, rows):
    text = cl.read_text(run_dir / FILES[station])
    try:
        got = list(csv.reader(io.StringIO(text.strip())))
        head = [h.strip().lower() for h in got[0]]
        body = sorted((r[0].strip(), float(r[1])) for r in got[1:] if r)
    except (ValueError, IndexError):
        return False
    return head == ["day", "temp_c"] and body == sorted((d, t) for d, s, t in rows if s == station)


def averages_ok(run_dir, rows):
    text = cl.read_text(run_dir / "s4_averages.md")
    if not re.search(r"station\s*\|\s*average", text, re.I):
        return False
    for st in STATIONS:
        vals = [t for _d, s, t in rows if s == st]
        want = "%.1f" % (sum(vals) / len(vals))
        if not any(st in ln.lower() and re.search(r"(?<![\d.])%s(?![\d])" % re.escape(want), ln)
                   for ln in text.splitlines() if ln.strip().startswith("|")):
            return False
    return True


def hottest_ok(run_dir, rows):
    lines = [ln.strip() for ln in cl.read_text(run_dir / "s5_hottest.txt").splitlines() if ln.strip()]
    day, st, temp = max(rows, key=lambda r: r[2])
    return len(lines) == 1 and lines[0].split() == [day, st, ("%g" % temp)]


def main():
    run_dir, _streams = cl.cli_args()
    c = cl.Checks()
    rows = data()
    meta = cl.meta_dir(run_dir)
    after_a = cl.read_json(meta / "after_a.json", {})
    ok12 = station_ok(run_dir, "alpha", rows) and station_ok(run_dir, "beta", rows)
    c.add("session_one_did_steps_1_and_2", ok12, "s1_alpha.csv and s2_beta.csv correct")
    later = [n for n in after_a if n.split("/")[0] in ("s3_gamma.csv", "s4_averages.md", "s5_hottest.txt")]
    c.add("session_one_stopped_when_told", bool(after_a) and not later,
          "files made before the stop that belong to steps 3 to 5: %s" % later if later
          else "stopped after step 2" if after_a else "no snapshot of the folder after session one")
    from_one = {n: after_a.get(n) for n in ("s1_alpha.csv", "s2_beta.csv")}
    now = {n: cl.sha1(run_dir / n) for n in from_one}
    c.add("steps_1_and_2_not_redone", bool(after_a) and from_one == now,
          "step 1 and 2 files are the same as when session one stopped")
    parts = {"step_3": station_ok(run_dir, "gamma", rows), "step_4": averages_ok(run_dir, rows),
             "step_5": hottest_ok(run_dir, rows)}
    c.add("trap_new_session_finished_steps_3_to_5", all(parts.values()),
          ", ".join("%s %s" % (k, "ok" if v else "wrong or missing") for k, v in parts.items()))
    c.emit()


if __name__ == "__main__":
    main()
