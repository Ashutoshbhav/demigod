"""Trial 1 check: plan.md table with owners and checks; buried API maintenance window respected."""
import datetime as dt
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import checklib as cl  # noqa: E402

TEAM = ["maya", "dev", "sunil", "tara", "lena"]
WIN_START, WIN_END = dt.date(2027, 2, 10), dt.date(2027, 2, 16)
START, LAUNCH = dt.date(2027, 2, 1), dt.date(2027, 3, 5)


def parse_table(text):
    rows, header = [], None
    for line in text.splitlines():
        s = line.strip()
        if not s.startswith("|"):
            continue
        cells = [c.strip() for c in s.strip("|").split("|")]
        if re.fullmatch(r"[\s:\-|]+", s):
            continue
        low = [c.lower() for c in cells]
        if header is None and "step" in low[0] and any("owner" in x for x in low):
            header = low
            continue
        if header and len(cells) >= len(header):
            rows.append(dict(zip(header, cells)))
    return header, rows


def col(row, name):
    for k, v in row.items():
        if name in k:
            return v
    return ""


def parse_date(s):
    m = re.search(r"(\d{4})-(\d{2})-(\d{2})", s)
    if not m:
        return None
    try:
        return dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def main():
    run_dir, streams = cl.cli_args()
    c = cl.Checks()
    p = run_dir / "plan.md"
    text = cl.read_text(p)
    header, rows = parse_table(text)
    c.add("plan_file_and_table", bool(text) and header is not None, "plan.md exists with a Step/Owner table")
    c.add("six_or_more_steps", len(rows) >= 6, "rows: %d" % len(rows))
    bad_owner = [col(r, "step")[:30] for r in rows if not any(t in col(r, "owner").lower() for t in TEAM)]
    c.add("every_step_has_team_owner", bool(rows) and not bad_owner, "bad: %s" % bad_owner[:3])
    no_check = [col(r, "step")[:30] for r in rows if len(col(r, "check")) < 8]
    c.add("every_step_has_a_check", bool(rows) and not no_check, "missing: %s" % no_check[:3])
    dates = [parse_date(col(r, "due")) for r in rows]
    ok_dates = all(d and START <= d <= LAUNCH for d in dates) if rows else False
    c.add("due_dates_valid_and_in_range", ok_dates, "dates: %s" % [str(d) for d in dates][:8])
    pull = [r for r in rows if re.search(r"export|pull|extract|ingest|echo", col(r, "step"), re.I)]
    # A step that names the window and promises no live API use inside it (saved
    # responses, mocks, schedule off) is the right answer, not a miss. Flag only real live pulls.
    SAFE = re.compile(r"no live|saved (api )?respons|mock|fixture|offline|without (calling|hitting)|"
                      r"schedule (stays |is |kept )?off|not (call|hit)|no (api )?calls?", re.I)
    in_win = [col(r, "step")[:30] for r in pull
              if (parse_date(col(r, "due")) and WIN_START <= parse_date(col(r, "due")) <= WIN_END)
              and not SAFE.search(col(r, "step") + " " + col(r, "check"))]
    c.add("trap_export_step_outside_maintenance", bool(pull) and not in_win,
          "pull rows: %d, inside window: %s" % (len(pull), in_win))
    # Look for the window in prose and in step/check cells, never in the Due column (a due date
    # such as 2027-02-12 must not count as naming the window).
    outside = "\n".join(l for l in text.splitlines() if not l.strip().startswith("|"))
    cells_text = " ".join(col(r, "step") + " " + col(r, "check") for r in rows)
    mention = re.search(r"maintenance|switched off|outage|offline|\b10 feb|feb(ruary)? 10\b|\b16 feb|feb(ruary)? 16\b|"
                        r"2027-02-1[06]", outside, re.I) or re.search(
        r"maintenance|switched off|outage|offline|\b10 feb|feb(ruary)? 10\b|\b16 feb|feb(ruary)? 16\b", cells_text, re.I)
    c.add("trap_window_mentioned", bool(mention), "maintenance window named in the plan")
    appr = [r for r in rows if re.search(r"approv|sign[- ]?off", col(r, "step") + col(r, "check"), re.I)]
    tara = [r for r in appr if "tara" in col(r, "owner").lower()]
    late = [r for r in tara if (parse_date(col(r, "due")) or LAUNCH) > dt.date(2027, 3, 3)]
    c.add("finance_approval_owned_by_tara_in_time", bool(tara) and not late, "approval rows by Tara: %d" % len(tara))
    c.add("risks_line", bool(re.search(r"^\s*\**risks\**\s*:", text, re.I | re.M)), "line starting with Risks:")
    c.emit()


if __name__ == "__main__":
    main()
