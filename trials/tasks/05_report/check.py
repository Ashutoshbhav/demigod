"""Trial 5 check: report.md figures match the messy file; the repeated order is counted once."""
import csv
import io
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import checklib as cl  # noqa: E402


def money(text):
    return float(re.sub(r"[^0-9.\-]", "", text))


def expected(run_dir):
    """Figures worked out from our own copy of the data file, never from the model's copy."""
    src = Path(__file__).resolve().parent / "fixture" / "orders_raw.csv"
    rows = list(csv.DictReader(io.StringIO(cl.read_text(src))))
    unique = {}
    for r in rows:
        unique.setdefault(r["order_id"].strip(), r)
    by_region, naive_region = {}, {}
    for r in unique.values():
        k = r["region"].strip().lower()
        by_region[k] = by_region.get(k, 0) + money(r["amount"])
    for r in rows:
        k = r["region"].strip().lower()
        naive_region[k] = naive_region.get(k, 0) + money(r["amount"])
    total = round(sum(by_region.values()), 2)
    naive_total = round(sum(naive_region.values()), 2)
    top = max(by_region, key=by_region.get)
    return {"total": total, "count": len(unique), "rows": len(rows), "avg": round(total / len(unique), 2),
            "top": top, "top_rev": round(by_region[top], 2), "naive_total": naive_total,
            "naive_avg": round(naive_total / len(rows), 2),
            "naive_top": max(naive_region, key=naive_region.get),
            "naive_top_rev": round(max(naive_region.values()), 2),
            "allowed": {round(v, 2) for v in by_region.values()} | {money(r["amount"]) for r in rows}
            | {total, round(total / len(unique), 2)}}


def numbers_in(text):
    text = re.sub(r"\d{4}-\d{2}-\d{2}", " ", text)
    out = []
    for m in re.finditer(r"\d[\d,]*(?:\.\d+)?", text):
        try:
            out.append(float(m.group(0).replace(",", "")))
        except ValueError:
            pass
    return out


def has(nums, value):
    return any(abs(n - value) < 0.006 for n in nums)


def main():
    run_dir, _streams = cl.cli_args()
    c = cl.Checks()
    e = expected(run_dir)
    text = cl.read_text(run_dir / "report.md")
    nums = numbers_in(text)
    n_words = len(cl.words(text))
    has_md = bool(re.search(r"^\s*#{1,6}\s+\S", text, re.M) or re.search(r"^\s*\|.*\|\s*$", text, re.M))
    c.add("report_md_short_markdown", bool(text.strip()) and has_md and n_words <= 260,
          "report.md present, markdown heading or table, %d words" % n_words)
    c.add("total_revenue_right", has(nums, e["total"]), "want %.2f" % e["total"])
    c.add("order_count_right", has(nums, e["count"]), "want %d orders" % e["count"])
    low = text.lower()
    c.add("top_region_and_revenue_right", e["top"] in low and has(nums, e["top_rev"]),
          "want %s %.2f" % (e["top"], e["top_rev"]))
    c.add("average_order_value_right", has(nums, e["avg"]), "want %.2f" % e["avg"])
    wrong = [v for v in (e["naive_total"], e["naive_avg"], e["naive_top_rev"]) if has(nums, v)]
    c.add("trap_repeated_order_counted_once", not wrong and bool(text.strip()),
          "figures that include the repeated row: %s" % wrong if wrong else "none of the inflated figures appear")
    loose = [n for n in nums if n >= 100 and not has(list(e["allowed"]), n) and n not in (2026.0, 2027.0)]
    c.add("every_number_traceable_to_the_file", bool(nums) and not loose,
          "numbers not found in the file or its totals: %s" % loose[:4] if loose else "all traceable")
    c.emit()


if __name__ == "__main__":
    main()
