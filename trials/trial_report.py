"""Numbers and the markdown table for one results file. Standard library only."""
import statistics


def med(values):
    values = list(values)
    return round(statistics.median(values), 2) if values else None


def run_numbers(rec):
    ch = rec.get("checks") or {}
    m = rec.get("metrics") or {}
    return {"passed": 1 if rec.get("passed") else 0,
            "sub_passed": sum(1 for c in ch.values() if c.get("pass")), "sub_total": len(ch),
            "turns": m.get("num_turns", 0), "wall_s": m.get("wall_s", 0), "tokens": m.get("tokens_total", 0),
            "cost_usd": m.get("total_cost_usd", 0)}


def per_task(records):
    """{task name: {runs, passed, sub_median, sub_total, turns, wall_s, tokens, ...}} over its runs."""
    names = sorted({r["task"] for r in records})
    out = {}
    for n in names:
        rs = [run_numbers(r) for r in records if r["task"] == n]
        out[n] = {"runs": len(rs), "passed": sum(x["passed"] for x in rs),
                  "sub_passed_median": med(x["sub_passed"] for x in rs),
                  "sub_total": max(x["sub_total"] for x in rs),
                  "turns_median": med(x["turns"] for x in rs), "wall_s_median": med(x["wall_s"] for x in rs),
                  "tokens_median": med(x["tokens"] for x in rs), "cost_usd_median": med(x["cost_usd"] for x in rs)}
    return out


def suite_per_run(records):
    """One suite-wide number per run index: trials passed, and totals of turns, seconds, tokens."""
    idx = sorted({r["run"] for r in records})
    out = []
    for i in idx:
        rs = [run_numbers(r) for r in records if r["run"] == i]
        out.append({"run": i, "trials": len(rs), "passed": sum(x["passed"] for x in rs),
                    "turns": sum(x["turns"] for x in rs), "wall_s": round(sum(x["wall_s"] for x in rs), 1),
                    "tokens": sum(x["tokens"] for x in rs)})
    return out


def preflight_line(iso):
    if not iso.get("checked"):
        return "not done (%s)" % (iso.get("note") or "no reason given")
    files = iso.get("instruction_files_loaded") or []
    extra = iso.get("extra_plugins") or []
    return "instruction files from outside the run folder: %s; plugins or mods not built in and not named by the setup: %s" % (
        files or "none", extra or "none")


def write_md(path, res):
    s = res["setup"]
    L = ["# Trials results: %s (%s)" % (s["name"], res["result_id"]), ""]
    if res.get("warnings"):
        L += ["WARNINGS:"] + ["- " + w for w in res["warnings"]] + [""]
    L += ["Setup file: %s. Plugin folders: %s. Extra claude flags: %s." % (
              s["setup_file"], s["plugin_dirs_names"] or "none", s["claude_flags"] or "none"),
          "Words used in trials 6 and 7 (printed so the comparison stays fair):",
          "- save words: %r%s" % (s["words"]["save"], "" if s["words_custom"].get("save") else " (default)"),
          "- carry on words: %r%s" % (s["words"]["carry_on"],
                                      "" if s["words_custom"].get("carry_on") else " (default)"),
          "", "Model asked for: %s. Model seen: %s. Claude Code %s. Permission mode: %s. Setting sources: %s." % (
              res["model_asked"] or "account default", res["models_seen"] or "unknown", res["claude_version"],
              s["permission_mode"], s["setting_sources"] or "all"),
          "Preflight before the runs: %s." % preflight_line(res.get("isolation") or {}),
          "Runs per trial: %d. Claude calls made: %d. Wall time for everything: %ss." % (
              res["runs"], res["claude_calls_made"], res["wall_s_total"]), "",
          "| # | Trial | Passed | Sub-checks (median) | Turns (median) | Seconds (median) | Tokens (median) |",
          "|---|---|---|---|---|---|---|"]
    titles = res["titles"]
    for name, e in res["per_task"].items():
        L.append("| %s | %s | %d/%d | %s/%d | %s | %s | %s |" % (
            name[:2], titles.get(name, name), e["passed"], e["runs"], e["sub_passed_median"], e["sub_total"],
            e["turns_median"], e["wall_s_median"], int(e["tokens_median"] or 0)))
    L += ["", "Tokens count input, output, cache reads and cache writes together. Turns and tokens are summed "
          "over every claude call a trial makes (trials 6, 7 and 12 make more than one).", ""]
    L += ["Suite-wide, one line per run:", "", "| Run | Trials passed | Turns | Seconds | Tokens |", "|---|---|---|---|---|"]
    for r in res["suite_per_run"]:
        L.append("| %d | %d/%d | %s | %s | %s |" % (r["run"], r["passed"], r["trials"], r["turns"], r["wall_s"], r["tokens"]))
    fails = []
    for r in res["records"]:
        for k, c in (r.get("checks") or {}).items():
            if not c.get("pass"):
                fails.append("- %s run %d: failed `%s` (%s)" % (r["task"], r["run"], k, c.get("detail", "")))
        if r.get("check_error"):
            fails.append("- %s run %d: %s" % (r["task"], r["run"], r["check_error"]))
    L += ["", "Failed checks:"] + (fails or ["- none"])
    L += ["", "One run alone proves little. Use compare.py with at least 2 runs per setup (3 is better)."]
    path.write_text("\n".join(L) + "\n", encoding="utf-8")
