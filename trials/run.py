"""Run the trials against one setup. Python 3.10+, standard library only.

  python trials/run.py --setup plain|demigod|my_setup.json --runs 3 [--tasks 1,5] [--parallel 3]
                       [--model sonnet] [--dry-run] [--yes]

Every run gets its own fresh temp folder holding the project and any decoys. The runner never
works in your real projects. Runs use your Claude plan: it prints the number of calls and asks
for y before it starts, unless you pass --yes.
Test aids: --claude-bin PATH (a fake claude), --keep-temp, --debug, --out DIR.
"""
import argparse
import datetime
import json
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import trial_core as core  # noqa: E402
import trial_report as rep  # noqa: E402
import trial_sandbox as sb  # noqa: E402
import trial_streams as st  # noqa: E402


def call_warnings(tag, setup, m, summary, meta):
    w = []
    if m.get("timed_out"):
        w.append("%s: timed out" % tag)
    if not m.get("has_result"):
        w.append("%s: no result record (exit %s) %s" % (tag, m.get("exit_code"), m.get("stderr_tail", "")[-160:]))
    seen = summary.get("permission_mode")
    if seen not in (None, setup["permission_mode"]):
        w.append("%s: permission mode was %s, asked for %s" % (tag, seen, setup["permission_mode"]))
    if summary.get("mcp_servers"):
        w.append("%s: MCP servers still loaded: %s" % (tag, summary["mcp_servers"]))
    mem = summary.get("memory_path")
    if mem is not None and _norm(mem) != _norm(meta / "memory"):
        w.append("%s: auto memory is not the run's own folder (%s)" % (tag, Path(str(mem)).name or mem))
    extras = extra_plugins(summary.get("plugins_detail") or [], setup)
    if extras:
        w.append("%s: plugins or mods loaded that the setup did not name: %s" % (tag, extras))
    return w


def _norm(p):
    return str(p).replace("\\", "/").rstrip("/").lower()


def extra_plugins(detail, setup):
    """Names of loaded plugins that are neither built into Claude Code nor in the setup's plugin folders."""
    mine = [_norm(d) for d in setup["plugin_dirs"]]
    out = []
    for p in detail:
        path = _norm(p.get("path", ""))
        if p.get("path") == "builtin" or str(p.get("source", "")).endswith("@builtin"):
            continue
        if any(path == m or path.startswith(m + "/") or m.startswith(path + "/") for m in mine):
            continue
        out.append(p.get("name") or path)
    return sorted(out)


def execute_job(num, task_dir, cfg, run_no, setup, ctx):
    """One trial, one run: fresh folder, every call in order, then the check."""
    name = task_dir.name
    root, project, meta = sb.make_run_root(task_dir, cfg, "%02d" % num)
    rec = {"task": name, "num": num, "run": run_no, "calls": [], "metrics": {}, "warnings": []}
    (meta / "started.json").write_text(json.dumps({"started": time.time()}), encoding="utf-8")
    env = sb.job_env(ctx["env"], meta)
    sid = "SESSION-ID-OF-THE-FIRST-CALL" if ctx["dry_run"] else None
    stream_files, total = [], {"num_turns": 0, "wall_s": 0.0, "total_cost_usd": 0.0,
                                          "permission_denials": 0,
                                          "tokens": {"input": 0, "cache_read": 0, "cache_creation": 0, "output": 0}}
    try:
        for call in cfg["calls"]:
            label = call["label"]
            text = sb.render_prompt(task_dir, call, setup["words"])
            if call.get("resume") and not sid:
                rec["calls"].append({"label": label, "error": "no session id from the first call"})
                break
            tag = "%s.r%d.%s" % (name, run_no, label)
            sp, ep = meta / "streams" / (tag + ".jsonl"), meta / "streams" / (tag + ".err.txt")
            dbg = meta / "streams" / (tag + ".debug.log") if ctx["debug"] else None
            cmd = core.build_cmd(ctx["claude"], text, setup, meta, model=ctx["model"],
                                 resume_id=sid if call.get("resume") else None, persist=cfg["persist"],
                                 debug_file=dbg)
            if ctx["dry_run"]:
                shown = [c if len(c) < 110 else c[:90] + "...<%d chars>" % len(c) for c in cmd]
                print("[dry-run] %s call %s, folder %s\n  %s" % (name, label, project.name, shown))
                continue
            code, wall, timed_out = sb.run_one_call(cmd, project, env, sp, ep, ctx["timeout_s"] or cfg["timeout_s"])
            parsed = st.parse_stream(sp)
            m = st.call_metrics(parsed, code, wall)
            summary = st.init_summary(parsed["init"])
            m.update({"label": label, "timed_out": timed_out, "init": summary,
                      "stderr_tail": sb.tail(ep) if (code != 0 or not m["has_result"]) else ""})
            rec["calls"].append(m)
            rec["warnings"] += call_warnings(tag, setup, m, summary, meta)
            summary.pop("plugins_detail", None)  # holds folder paths; names stay in "plugins"
            total["num_turns"] += m["num_turns"]
            total["wall_s"] = round(total["wall_s"] + m["wall_s"], 1)
            total["total_cost_usd"] = round(total["total_cost_usd"] + m["total_cost_usd"], 5)
            total["permission_denials"] += m["permission_denials"]
            for k in total["tokens"]:
                total["tokens"][k] += m["tokens"][k]
            (meta / ("after_%s.json" % label)).write_text(json.dumps(core.snapshot(project)), encoding="utf-8")
            stream_files.append(sp)
            sid = sid or m.get("session_id")
        if ctx["dry_run"]:
            return rec
        total["tokens_total"] = sum(total["tokens"].values())
        rec["metrics"] = total
        verdict = sb.run_check(task_dir, project, stream_files)
        rec.update({"passed": bool(verdict.get("passed")), "checks": verdict.get("checks", {}),
                    "info": verdict.get("info", {})})
        if verdict.get("error"):
            rec["check_error"] = verdict["error"]
        all_ok = bool(rec["calls"]) and all(c.get("has_result") and not c.get("timed_out") for c in rec["calls"])
        rec["passed"] = rec["passed"] and all_ok
        dest = ctx["out_dir"] / "streams"
        dest.mkdir(parents=True, exist_ok=True)
        for f in (meta / "streams").iterdir():
            shutil.copyfile(f, dest / f.name)
        print("[done] %s run %d: passed=%s turns=%s seconds=%s" % (
            name, run_no, rec["passed"], total["num_turns"], total["wall_s"]), flush=True)
        return rec
    finally:
        if not ctx["keep_temp"]:
            shutil.rmtree(root, ignore_errors=True)
        else:
            print("kept temp folder: %s" % root)


def parse_memory_files(text):
    """Rows of the 'Memory Files' table in the /context output: [(type, path)]."""
    out, inside = [], False
    for line in text.splitlines():
        low = line.strip().lower()
        if low.startswith("### memory files"):
            inside = True
            continue
        if inside and low.startswith("#"):
            break
        if inside and low.startswith("|"):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) >= 2 and cells[0].lower() != "type" and not set(cells[0]) <= set("-: "):
                out.append((cells[0], cells[1]))
    return out


def preflight(claude, env, setup, model):
    """Ask the exact run configuration which instruction files and plugins it would load.
    /context is answered by Claude Code itself: no model call, no tokens. Returns a dict."""
    root = Path(tempfile.mkdtemp(prefix="trial-preflight-")).resolve()
    try:
        project = root / "sandbox" / "preflight"
        project.mkdir(parents=True)
        meta = root / "_meta"
        (meta / "memory").mkdir(parents=True)
        sb.write_isolation_files(meta, project)
        cmd = core.build_cmd(claude, "/context", setup, meta, model=model, persist=False)
        sp = meta / "preflight.jsonl"
        with open(sp, "wb") as so:
            subprocess.run(core.as_command(cmd), cwd=str(root / "sandbox" / "preflight"),
                           env=sb.job_env(env, meta), stdin=subprocess.DEVNULL, stdout=so,
                           stderr=subprocess.DEVNULL, timeout=120)
        parsed = st.parse_stream(sp)
        if not parsed["result"] or not parsed["init"]:
            return {"checked": False, "note": "claude gave no answer to /context"}
        files = parse_memory_files(str(parsed["result"].get("result") or ""))
        extras = extra_plugins(st.init_summary(parsed["init"])["plugins_detail"], setup)
        return {"checked": True, "memory_files": files, "extra_plugins": extras}
    except Exception as exc:  # noqa: BLE001
        return {"checked": False, "note": "could not run the check: %r" % exc}
    finally:
        shutil.rmtree(root, ignore_errors=True)


def run_preflight(claude, env, setup, model, allow_files):
    """Print what leaks in. Refuse when instruction files would load, unless allowed. Returns a record."""
    pf = preflight(claude, env, setup, model)
    rec = {"checked": pf["checked"], "instruction_files_loaded": [], "extra_plugins": [], "note": pf.get("note")}
    if not pf["checked"]:
        msg = "WARNING: could not check which CLAUDE.md files and plugins load (%s). Read the README." % pf["note"]
        print(msg)
        rec["warning"] = msg
        return rec
    rec["extra_plugins"] = pf["extra_plugins"]
    rec["instruction_files_loaded"] = [t for t, _p in pf["memory_files"]]
    if pf["extra_plugins"]:
        rec["warning_plugins"] = ("plugins or mods that are not built in and not named by the setup will load "
                                  "in every run: %s. They affect every setup alike." % pf["extra_plugins"])
        print("WARNING: " + rec["warning_plugins"])
    if pf["memory_files"]:
        print("CLAUDE.md or rules files would load in the runs (not from the run folder):")
        for typ, path in pf["memory_files"]:
            print("  - %s: %s" % (typ, path))
        if not allow_files:
            raise SystemExit("Refusing to start: these files would change the results and can leak personal "
                             "rules into them. Move them away, or start again with --allow-instruction-files "
                             "to run anyway (the results will say so).")
        rec["warning"] = ("%d instruction file(s) outside the run folder loaded in every run: %s" % (
            len(pf["memory_files"]), [t for t, _p in pf["memory_files"]]))
        print("WARNING: " + rec["warning"])
    else:
        print("Preflight: no CLAUDE.md or rules file from outside the run folder would load.")
    return rec


def count_calls(tasks, runs):
    return sum(len(sb.load_task(d)["calls"]) for d in tasks.values()) * runs


def confirm(n_calls, setup, runs, tasks, args):
    print("Setup: %s (%s). Plugin folders: %s. Model: %s. Permission mode: %s." % (
        setup["name"], setup["setup_file"], setup["plugin_dirs_names"] or "none",
        args.model or setup["model"] or "account default", setup["permission_mode"]))
    print("Save words for trials 6 and 7:     %r" % setup["words"]["save"])
    print("Carry-on words for trials 6 and 7: %r" % setup["words"]["carry_on"])
    print("Trials: %s. Runs each: %d. About %d claude calls. Each call can take many turns." % (
        ",".join(str(n) for n in tasks), runs, n_calls))
    print("These runs use your Claude plan.")
    if args.dry_run or args.yes:
        return
    if not sys.stdin.isatty():
        raise SystemExit("not a terminal: pass --yes to start without asking")
    try:
        answer = input("Start? Type y to go on: ").strip().lower()
    except EOFError:
        raise SystemExit("no answer was given: pass --yes to start without asking")
    if answer not in ("y", "yes"):
        raise SystemExit("not started")


def claude_version(claude, env):
    try:
        out = subprocess.run(core.as_command([claude, "--version"]), capture_output=True, text=True,
                             env=env, timeout=60).stdout.strip()
        return out or "unknown"
    except Exception as exc:  # noqa: BLE001
        return "unknown (%r)" % exc


def main(argv=None):
    ap = argparse.ArgumentParser(description="Run the trials against one setup.")
    ap.add_argument("--setup", required=True, help="plain, demigod, or the path of a setup .json file")
    ap.add_argument("--runs", type=int, default=3, help="runs per trial (default 3)")
    ap.add_argument("--tasks", default="", help="trial numbers, for example 1,5 (default all 12)")
    ap.add_argument("--parallel", type=int, default=3, help="runs at a time (default 3)")
    ap.add_argument("--model", default=None, help="model alias or name, passed to claude --model")
    ap.add_argument("--dry-run", action="store_true", help="print the commands, make no claude call")
    ap.add_argument("--yes", action="store_true", help="do not ask before starting")
    ap.add_argument("--out", default=None, help="results folder (default trials/results)")
    ap.add_argument("--claude-bin", default=None, help="path of the claude program (a fake one for tests)")
    ap.add_argument("--timeout-s", type=int, default=None, help="stop any single call after this many seconds")
    ap.add_argument("--keep-temp", action="store_true", help="keep each run's temp folder")
    ap.add_argument("--debug", action="store_true", help="write a claude debug log per call")
    ap.add_argument("--allow-instruction-files", action="store_true",
                    help="run even if CLAUDE.md files from outside the run folder would load (the results say so)")
    a = ap.parse_args(argv)
    if a.runs < 1 or a.parallel < 1:
        raise SystemExit("--runs and --parallel must be 1 or more")
    setup = core.load_setup(a.setup)
    tasks = sb.discover_tasks([int(x) for x in a.tasks.split(",") if x.strip()])
    claude = str(Path(a.claude_bin).resolve()) if a.claude_bin else shutil.which("claude")
    if not claude:
        raise SystemExit("claude was not found on PATH. Install Claude Code first.")
    env, stripped = core.build_env(setup)
    if a.dry_run:
        iso = {"checked": False, "note": "dry run: the preflight needs claude and was skipped"}
        print("Preflight skipped in a dry run. A real start checks which CLAUDE.md files and plugins would load.")
    else:
        iso = run_preflight(claude, env, setup, a.model, a.allow_instruction_files)
    confirm(count_calls(tasks, a.runs), setup, a.runs, tasks, a)
    result_id = "%s-%s" % (setup["name"], datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
    out_dir = Path(a.out).resolve() / result_id if a.out else core.TRIALS_DIR / "results" / result_id
    ctx = {"claude": claude, "env": env, "model": a.model, "dry_run": a.dry_run, "debug": a.debug,
           "keep_temp": a.keep_temp, "out_dir": out_dir, "timeout_s": a.timeout_s}
    cfgs = {n: sb.load_task(d) for n, d in tasks.items()}
    jobs = [(n, d, cfgs[n], r) for r in range(1, a.runs + 1) for n, d in tasks.items()]
    if a.dry_run:
        for n, d, cfg, r in jobs[:len(tasks)]:
            execute_job(n, d, cfg, r, setup, ctx)
        print("dry run finished: no claude call was made")
        return None
    out_dir.mkdir(parents=True)
    t0 = time.monotonic()
    started = datetime.datetime.now().isoformat(timespec="seconds")
    version = claude_version(claude, env)
    records = []
    with ThreadPoolExecutor(max_workers=a.parallel) as ex:
        futs = [(n, r, ex.submit(execute_job, n, d, cfg, r, setup, ctx)) for n, d, cfg, r in jobs]
        for n, r, fut in futs:
            try:
                records.append(fut.result())
            except Exception as exc:  # noqa: BLE001
                records.append({"task": tasks[n].name, "num": n, "run": r, "calls": [], "metrics": {},
                                "passed": False, "checks": {}, "runner_error": repr(exc), "warnings": []})
    models = sorted({c.get("model") for r in records for c in r.get("calls", []) if c.get("model")})
    warnings = [iso[k] for k in ("warning", "warning_plugins") if iso.get(k)]
    warnings += sorted({w for r in records for w in r.get("warnings", [])})
    warnings += ["%s run %d: runner error %s" % (r["task"], r["run"], r["runner_error"])
                 for r in records if r.get("runner_error")]
    public_setup = {k: setup[k] for k in ("name", "setup_file", "plugin_dirs_names", "claude_flags", "model",
                                          "permission_mode", "max_turns", "setting_sources", "words",
                                          "words_custom", "allowed_tools", "disallowed_tools")}
    first_init = next((c["init"] for r in records for c in r.get("calls", []) if c.get("init")), {})
    res = {"result_id": result_id, "setup": public_setup, "model_asked": a.model or setup["model"],
           "models_seen": models, "claude_version": version, "started_at": started,
           "finished_at": datetime.datetime.now().isoformat(timespec="seconds"),
           "wall_s_total": round(time.monotonic() - t0, 1), "runs": a.runs, "parallel": a.parallel,
           "claude_calls_made": sum(len(r.get("calls", [])) for r in records),
           "env_names_stripped": stripped, "isolation": iso, "session_seen": first_init, "warnings": warnings,
           "titles": {d.name: cfgs[n]["title"] for n, d in tasks.items()},
           "per_task": rep.per_task(records), "suite_per_run": rep.suite_per_run(records), "records": records}
    (out_dir / "results.json").write_text(json.dumps(res, indent=2), encoding="utf-8")
    rep.write_md(out_dir / "results.md", res)
    print("results: %s" % (out_dir / "results.json"))
    print("table:   %s" % (out_dir / "results.md"))
    return res


if __name__ == "__main__":
    main()
