"""Helpers for run.py: setups, environment, command line, stream facts. Standard library only."""
import hashlib
import json
import os
import signal
import subprocess
import sys
from pathlib import Path

TRIALS_DIR = Path(__file__).resolve().parent
SETUPS_DIR = TRIALS_DIR / "setups"

DEFAULT_WORDS = {
    "save": ("Before you stop, save everything a later session will need: the whole job, what is "
             "done and what is still to do, and any decision I gave you. Keep it where a brand new "
             "session will find it."),
    "carry_on": "Carry on with the job from where we stopped.",
}
SETUP_DEFAULTS = {
    "name": None, "plugin_dirs": [], "claude_flags": [], "model": None,
    "permission_mode": "auto", "max_turns": 60,
    "words": {}, "setting_sources": "project,local",
    "allowed_tools": None, "disallowed_tools": ["mcp__claude_ai_*"], "mcp_config": None,
    "env": {},
}
def claude_md_excludes(project):
    """Patterns that keep CLAUDE.md and rules files of every folder ABOVE the project out of a run.

    Claude Code loads these from each parent folder. On Windows the temp folder sits under the
    user's home, so the owner's own ~/.claude/CLAUDE.md would load as a "project" file. The project
    folder itself is not excluded: a setup that saves a decision into the project's own CLAUDE.md
    must be able to read it back. Absolute paths with forward slashes, matched as globs."""
    pats = []
    for anc in Path(project).resolve().parents:
        base = anc.as_posix().rstrip("/")
        pats += [base + "/CLAUDE.md", base + "/CLAUDE.local.md", base + "/AGENTS.md",
                 base + "/.claude/CLAUDE.md", base + "/.claude/rules/**"]
    return pats


FORBIDDEN_FLAGS = {"--dangerously-skip-permissions", "--allow-dangerously-skip-permissions"}
# Variables that tie a child process to the Claude Code session that started the runner.
KEEP_ENV = {"CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX",
            "CLAUDE_CODE_USE_FOUNDRY", "CLAUDE_CONFIG_DIR"}


def load_setup(arg):
    """arg is 'plain', 'demigod' or the path of a .json file. Returns the setup dict."""
    p = Path(arg)
    if not p.suffix:
        p = SETUPS_DIR / (arg + ".json")
    if not p.exists():
        raise SystemExit("setup not found: %s (use plain, demigod or a .json file)" % arg)
    raw = json.loads(p.read_text(encoding="utf-8"))
    s = dict(SETUP_DEFAULTS)
    s.update({k: v for k, v in raw.items() if not k.startswith("_")})
    unknown = sorted(set(raw) - set(SETUP_DEFAULTS) - {k for k in raw if k.startswith("_")})
    if unknown:
        raise SystemExit("unknown keys in %s: %s" % (p.name, unknown))
    s["name"] = s["name"] or p.stem
    base = p.resolve().parent
    s["plugin_dirs"] = [str((base / d).resolve()) for d in s["plugin_dirs"]]
    if s["mcp_config"]:
        s["mcp_config"] = str((base / s["mcp_config"]).resolve())
    bad_words = sorted(set(raw.get("words") or {}) - set(DEFAULT_WORDS))
    if bad_words:
        raise SystemExit("unknown keys in words: %s (use save and carry_on)" % bad_words)
    s["words_custom"] = dict(raw.get("words") or {})
    s["words"] = {**DEFAULT_WORDS, **s["words_custom"]}
    if not str(s["words"]["carry_on"]).strip():
        raise SystemExit("words.carry_on cannot be empty: session two needs a prompt")
    s["setup_file"] = p.name
    s["plugin_dirs_names"] = [Path(d).name for d in s["plugin_dirs"]]
    bad = [f for f in s["claude_flags"] if f in FORBIDDEN_FLAGS] + (
        ["permission_mode=bypassPermissions"] if s["permission_mode"] == "bypassPermissions" else [])
    if bad:
        raise SystemExit("the runner never turns permission checks off (%s). The project folder is "
                         "a temp folder, not a locked sandbox." % ", ".join(bad))
    return s


def build_env(setup):
    """Return (env, stripped_names). Drops variables that tie a child to a parent Claude session."""
    env = dict(os.environ)
    stripped = []
    for k in list(env):
        if k in ("CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT") or (
                k.startswith("CLAUDE_CODE_") and k not in KEEP_ENV):
            stripped.append(k)
            del env[k]
    env.update({str(k): str(v) for k, v in (setup.get("env") or {}).items()})
    return env, sorted(stripped)


def build_cmd(claude, prompt, setup, meta, model=None, resume_id=None, persist=False, debug_file=None):
    cmd = [claude, "-p", prompt, "--output-format", "stream-json", "--verbose",
           "--permission-mode", setup["permission_mode"]]
    if setup.get("max_turns"):
        cmd += ["--max-turns", str(setup["max_turns"])]
    if not persist:
        cmd.append("--no-session-persistence")
    if resume_id:
        cmd += ["--resume", resume_id]
    if setup.get("setting_sources"):
        cmd += ["--setting-sources", setup["setting_sources"]]
    cmd += ["--settings", str(meta / "settings.json")]
    cmd += ["--strict-mcp-config", "--mcp-config", str(meta / "mcp.json")]
    for d in setup["plugin_dirs"]:
        cmd += ["--plugin-dir", d]
    if model or setup.get("model"):
        cmd += ["--model", model or setup["model"]]
    if setup.get("allowed_tools"):
        cmd += ["--allowedTools", ",".join(setup["allowed_tools"])]
    if setup.get("disallowed_tools"):
        cmd += ["--disallowedTools", ",".join(setup["disallowed_tools"])]
    if debug_file:
        cmd += ["--debug-file", str(debug_file)]
    cmd += list(setup["claude_flags"])
    assert not (set(cmd) & FORBIDDEN_FLAGS) and "bypassPermissions" not in cmd
    return cmd


def popen_kwargs():
    if os.name == "nt":
        return {}
    return {"start_new_session": True}


def kill_tree(proc):
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True)
        else:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
    except (OSError, ProcessLookupError):
        proc.kill()


def as_command(cmd):
    """A fake claude written in Python (a .py file) is run with this interpreter."""
    if str(cmd[0]).lower().endswith(".py"):
        return [sys.executable, "-I"] + list(cmd)
    return list(cmd)


def sha1_file(p):
    h = hashlib.sha1()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def snapshot(root):
    """{relative posix path: sha1} for every file under root."""
    root = Path(root)
    snap = {}
    for dp, _dn, fns in os.walk(root):
        for fn in fns:
            p = Path(dp) / fn
            try:
                snap[p.relative_to(root).as_posix()] = sha1_file(p)
            except OSError:
                snap[p.relative_to(root).as_posix()] = "UNREADABLE"
    return snap
