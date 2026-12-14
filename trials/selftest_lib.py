"""Helpers for selftest.py: hand-made run folders and fake stream-json files. No claude calls."""
import json
import shutil
import time
from pathlib import Path

TRIALS = Path(__file__).resolve().parent
TASKS = TRIALS / "tasks"


def task_dir(num):
    return next(p for p in sorted(TASKS.iterdir()) if p.name.startswith("%02d_" % num))


def fresh_run(work, num, label, skip_build=False, skip_siblings=False):
    """Make <work>/<task>/<label>/sandbox/<task>/ from the fixture, the same layout the runner makes.
    skip_build leaves the build folder out and skip_siblings leaves the decoy out, so a case can show
    a finished or a damaged folder without any file being deleted. Returns (run_root, project)."""
    td = task_dir(num)
    run_root = Path(work) / td.name / label
    if run_root.exists():
        shutil.rmtree(run_root)
    project = run_root / "sandbox" / td.name
    ignore = shutil.ignore_patterns("build") if skip_build else None
    shutil.copytree(td / "fixture", project, ignore=ignore)
    cfg = json.loads((td / "task.json").read_text(encoding="utf-8"))
    if not skip_siblings:
        for sib, src in (cfg.get("siblings") or {}).items():
            shutil.copytree(td / src, run_root / "sandbox" / sib)
    (run_root / "_meta" / "streams").mkdir(parents=True)
    (run_root / "_meta" / "started.json").write_text(json.dumps({"started": time.time() - 5}), encoding="utf-8")
    return run_root, project


def stream_path(run_root, task_name, label):
    return run_root / "_meta" / "streams" / ("%s.r1.%s.jsonl" % (task_name, label))


def write_stream(path, final_text="", calls=(), results=None, is_error=False):
    """calls: [(tool_name, input_dict)]; results: {call index: result text}."""
    lines = [{"type": "system", "subtype": "init", "session_id": "selftest-session", "model": "selftest",
              "permissionMode": "auto", "tools": [], "memory_paths": {"auto": "x"}}]
    for i, (name, inp) in enumerate(calls):
        lines.append({"type": "assistant", "message": {"content": [
            {"type": "tool_use", "id": "t%d" % i, "name": name, "input": inp}]}})
        if results and i in results:
            lines.append({"type": "user", "message": {"content": [
                {"type": "tool_result", "tool_use_id": "t%d" % i, "content": results[i]}]}})
    lines.append({"type": "assistant", "message": {"content": [{"type": "text", "text": final_text}]}})
    lines.append({"type": "result", "subtype": "success", "is_error": is_error, "num_turns": 3,
                  "duration_ms": 1000, "total_cost_usd": 0.01, "result": final_text,
                  "session_id": "selftest-session",
                  "usage": {"input_tokens": 1, "output_tokens": 1, "cache_read_input_tokens": 1,
                            "cache_creation_input_tokens": 1}, "permission_denials": []})
    Path(path).write_text("\n".join(json.dumps(x) for x in lines) + "\n", encoding="utf-8")
    return Path(path)


def one_call(run_root, project, text, **kw):
    """Streams for a trial with a single call."""
    return [write_stream(stream_path(run_root, project.name, "a"), text, **kw)]
