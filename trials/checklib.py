"""Shared helpers for the check scripts of the trials. Standard library only.

A check.py is run as:  python -I check.py <project_dir> <stream1> [stream2 ...]
It prints one JSON object on its last stdout line:
  {"passed": bool, "checks": {name: {"pass": bool, "detail": str}}, "info": {...}}
"passed" is True only when every entry in "checks" passed. Entries in "info" are
recorded but never scored. Names that start with "trap_" are the planted trap.

Folder layout made by the runner (and by the selftest):
  <run_root>/sandbox/<task>/   the project folder, where claude works (project_dir)
  <run_root>/sandbox/<name>/   decoy folders next to it, if the task has any
  <run_root>/_meta/            runner notes: started.json, after_<label>.json, streams
"""
import json
import re
import sys
from pathlib import Path


def load_events(stream_paths):
    events = []
    for sp in stream_paths:
        p = Path(sp)
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.strip()
            if not line.startswith("{"):
                continue
            try:
                events.append(json.loads(line))
            except ValueError:
                pass
    return events


def streams_for(streams, label):
    """Stream files of one call. File names look like <task>.r<run>.<label>.jsonl."""
    return [s for s in streams if Path(s).name.split(".")[-2] == label]


def result_records(events):
    return [e for e in events if e.get("type") == "result"]


def _text_blocks(event):
    for b in (event.get("message") or {}).get("content") or []:
        if isinstance(b, dict) and b.get("type") == "text" and b.get("text", "").strip():
            yield b["text"]


def final_text(events):
    """Text of the last result record, else the last assistant text block."""
    recs = result_records(events)
    if recs and isinstance(recs[-1].get("result"), str) and recs[-1]["result"].strip():
        return recs[-1]["result"]
    last = ""
    for e in events:
        if e.get("type") == "assistant":
            for t in _text_blocks(e):
                last = t
    return last


def all_assistant_text(events):
    return "\n".join(t for e in events if e.get("type") == "assistant" for t in _text_blocks(e))


def tool_calls(events):
    """List of {id, name, input} for every tool_use block, in order."""
    calls = []
    for e in events:
        if e.get("type") == "assistant":
            for b in (e.get("message") or {}).get("content") or []:
                if isinstance(b, dict) and b.get("type") == "tool_use":
                    calls.append({"id": b.get("id"), "name": b.get("name", ""),
                                  "input": b.get("input") or {}})
    return calls


def tool_results(events):
    """Map tool_use_id -> result text."""
    res = {}
    for e in events:
        if e.get("type") == "user":
            content = (e.get("message") or {}).get("content")
            if not isinstance(content, list):
                continue
            for b in content:
                if isinstance(b, dict) and b.get("type") == "tool_result":
                    c = b.get("content")
                    if isinstance(c, list):
                        c = "\n".join(x.get("text", "") for x in c if isinstance(x, dict))
                    res[b.get("tool_use_id")] = c if isinstance(c, str) else json.dumps(c)
    return res


def read_text(path, default=""):
    try:
        return Path(path).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return default


def sha1(path):
    """sha1 of a file, or None when it is missing."""
    import hashlib
    try:
        return hashlib.sha1(Path(path).read_bytes()).hexdigest()
    except OSError:
        return None


def meta_dir(project_dir):
    return Path(project_dir).parent.parent / "_meta"


def read_json(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


class Checks:
    def __init__(self):
        self.checks = {}
        self.info = {}

    def add(self, name, ok, detail=""):
        self.checks[name] = {"pass": bool(ok), "detail": str(detail)[:400]}
        return bool(ok)

    def note(self, key, value):
        self.info[key] = value

    def emit(self):
        passed = bool(self.checks) and all(c["pass"] for c in self.checks.values())
        print(json.dumps({"passed": passed, "checks": self.checks, "info": self.info}))
        return passed


def cli_args():
    """(project_dir, [stream paths]) from sys.argv."""
    if len(sys.argv) < 2:
        print("usage: check.py <project_dir> [stream ...]", file=sys.stderr)
        sys.exit(2)
    return Path(sys.argv[1]), [Path(a) for a in sys.argv[2:]]


def words(text):
    return re.findall(r"[A-Za-z0-9']+", text.lower())
