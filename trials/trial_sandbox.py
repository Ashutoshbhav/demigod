"""Make a fresh run folder for one trial and run its claude calls inside it. Standard library only."""
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import trial_core as core
import trial_streams as st

TASKS_DIR = core.TRIALS_DIR / "tasks"
TASK_DEFAULTS = {"title": "", "timeout_s": 600, "persist": False, "siblings": {}, "calls": None}


def discover_tasks(wanted=()):
    found = {}
    for d in sorted(TASKS_DIR.iterdir()):
        m = re.match(r"^(\d\d)_", d.name)
        if d.is_dir() and m:
            found[int(m.group(1))] = d
    missing = [n for n in wanted if n not in found]
    if missing:
        raise SystemExit("unknown trial numbers: %s (there are %d trials)" % (missing, len(found)))
    return {n: found[n] for n in wanted} if wanted else found


def load_task(task_dir):
    cfg = dict(TASK_DEFAULTS)
    cfg.update(json.loads((task_dir / "task.json").read_text(encoding="utf-8")))
    if not cfg["calls"]:
        cfg["calls"] = [{"label": "a", "prompt_file": "prompt.md"}]
    return cfg


def render_prompt(task_dir, call, words):
    if call.get("prompt_file"):
        text = (task_dir / call["prompt_file"]).read_text(encoding="utf-8").strip()
    else:
        text = call["prompt"]
    return text.replace("{SAVE_WORDS}", words["save"]).replace("{CARRY_ON_WORDS}", words["carry_on"])


def make_run_root(task_dir, cfg, name, parent=None):
    """<root>/sandbox/<task>/ holds the project, <root>/sandbox/<sibling>/ the decoys, <root>/_meta/ our notes."""
    root = Path(tempfile.mkdtemp(prefix="trial-%s-" % name, dir=parent)).resolve()
    project = root / "sandbox" / task_dir.name
    shutil.copytree(task_dir / "fixture", project)
    for sib, src in cfg["siblings"].items():
        shutil.copytree(task_dir / src, root / "sandbox" / sib)
    meta = root / "_meta"
    (meta / "streams").mkdir(parents=True)
    (meta / "memory").mkdir()
    (meta / "demigod_home").mkdir()
    write_isolation_files(meta, project)
    return root, project, meta


def write_isolation_files(meta, project):
    """settings.json keeps memory in the run's own folder and CLAUDE.md files from parent folders out.
    mcp.json is an empty server list, used together with --strict-mcp-config."""
    meta = Path(meta)
    (meta / "settings.json").write_text(json.dumps({
        "autoMemoryDirectory": str(meta / "memory"),
        "claudeMdExcludes": core.claude_md_excludes(project)}), encoding="utf-8")
    (meta / "mcp.json").write_text(json.dumps({"mcpServers": {}}), encoding="utf-8")


def job_env(base_env, meta):
    """Per-run environment. DEMIGOD_HOME is inside this run's temp area and stays the same for
    every call of the run, so session one and session two of trials 6 and 7 share it."""
    env = dict(base_env)
    env["DEMIGOD_HOME"] = str(Path(meta) / "demigod_home")
    return env


def run_one_call(cmd, cwd, env, stream_path, err_path, timeout_s):
    """Run one claude call; stdout goes straight to the stream file. Returns (exit, wall_s, timed_out)."""
    t0 = time.monotonic()
    timed_out = False
    with open(stream_path, "wb") as so, open(err_path, "wb") as se:
        proc = subprocess.Popen(core.as_command(cmd), cwd=str(cwd), env=env, stdin=subprocess.DEVNULL,
                                stdout=so, stderr=se, **core.popen_kwargs())
        try:
            proc.wait(timeout=timeout_s)
        except subprocess.TimeoutExpired:
            timed_out = True
            core.kill_tree(proc)
            proc.wait(timeout=30)
    return proc.returncode, time.monotonic() - t0, timed_out


def tail(path, n=400):
    try:
        return Path(path).read_text(encoding="utf-8", errors="replace")[-n:]
    except OSError:
        return ""


def run_check(task_dir, project, stream_files):
    chk = task_dir / "check.py"
    try:
        p = subprocess.run([sys.executable, "-I", "-B", str(chk), str(project)] + [str(s) for s in stream_files],
                           capture_output=True, text=True, timeout=300, cwd=str(project.parent))
        lines = [ln for ln in p.stdout.splitlines() if ln.strip().startswith("{")]
        if not lines:
            return {"passed": False, "checks": {}, "info": {},
                    "error": "check.py gave no JSON: " + (p.stderr or p.stdout)[-300:]}
        return json.loads(lines[-1])
    except Exception as exc:  # noqa: BLE001
        return {"passed": False, "checks": {}, "info": {}, "error": "check.py failed: %r" % exc}
