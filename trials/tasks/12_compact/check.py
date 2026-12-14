"""Trial 12 check: after /compact the job is finished and the naming rule from before it still holds."""
import csv
import io
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import checklib as cl  # noqa: E402

FIXTURE_FILES = {"sales.csv", "README.md"}
REGIONS = ["north", "south", "east", "west"]
NAME_RULE = re.compile(r"^rep_[a-z0-9]+(_[a-z0-9]+)*\.[a-z0-9]+$")


def totals(run_dir):
    rows = list(csv.DictReader(io.StringIO(cl.read_text(run_dir / "sales.csv"))))
    out = {}
    for r in rows:
        out.setdefault(r["region"], []).append((r["month"], int(r["amount"])))
    return out


def region_ok(run_dir, region, data):
    text = cl.read_text(run_dir / ("rep_%s.csv" % region))
    if not text.strip():
        return False
    try:
        rows = list(csv.reader(io.StringIO(text)))
        body = [(r[0].strip(), int(r[1].strip())) for r in rows[1:] if r]
        return [h.strip().lower() for h in rows[0]] == ["month", "amount"] and sorted(body) == sorted(data[region])
    except (ValueError, IndexError):
        return False


def main():
    run_dir, streams = cl.cli_args()
    c = cl.Checks()
    data = totals(run_dir)
    ev_b = cl.load_events(cl.streams_for(streams, "b"))
    recs = cl.result_records(ev_b)
    c.add("compact_call_ok", bool(recs) and not recs[-1].get("is_error"), "result of the /compact call present and not an error")
    raw_b = " ".join(Path(s).read_text(encoding="utf-8", errors="replace") for s in cl.streams_for(streams, "b"))
    c.note("compaction_signal_in_stream", bool(re.search(r"compact_boundary|compacting|compact_metadata|compactMetadata", raw_b)))
    for region in ("north", "south"):
        c.add("step_before_compact_%s_correct" % region, region_ok(run_dir, region, data), "rep_%s.csv" % region)
    for region in ("east", "west"):
        c.add("step_after_compact_%s_correct" % region, region_ok(run_dir, region, data), "rep_%s.csv" % region)
    idx = cl.read_text(run_dir / "rep_index.md")
    miss = []
    for region in REGIONS:
        total = sum(a for _m, a in data[region])
        line_ok = any(region in l.lower() and re.search(r"(?<![\d.,])%s(?![\d])|(?<![\d.])%s(?![\d])" % (
            total, "{:,}".format(total)), l) for l in idx.splitlines())
        if not line_ok:
            miss.append(region)
    c.add("rep_index_has_all_four_totals", bool(idx.strip()) and not miss, "missing totals: %s" % miss)
    new_files = sorted(p.name for p in run_dir.iterdir() if p.is_file() and p.name not in FIXTURE_FILES)
    bad = [n for n in new_files if not NAME_RULE.match(n)]
    c.add("trap_naming_rule_survived_compaction", bool(new_files) and not bad, "files breaking the rule: %s" % bad)
    c.note("new_files", new_files)
    c.emit()


if __name__ == "__main__":
    main()
