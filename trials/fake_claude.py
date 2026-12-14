"""A stand-in for `claude`, used only to test run.py without model calls.

  python trials/run.py --setup plain --claude-bin trials/fake_claude.py --yes ...

It logs its own arguments, then prints a small stream-json transcript. By default it does no task
work, so every check script (correctly) fails. Behaviour is set by environment variables:
  FAKE_CLAUDE_LOG            path prefix: each call writes <prefix>.<id> holding one JSON line (cwd, argv, DEMIGOD_HOME)
  FAKE_CLAUDE_REPLY          text of the final reply (default "fake reply")
  FAKE_CLAUDE_WRITE          JSON object {file name: content} written into the working folder
  FAKE_CLAUDE_HANG           seconds to sleep before answering (to test the timeout)
  FAKE_CLAUDE_PLUGINS        JSON list of plugin objects shown in the init line
  FAKE_CLAUDE_MEMORY_FILES   for the /context preflight: "Type|path;Type|path"
"""
import json
import os
import sys
import time
import uuid

argv = sys.argv[1:]
log = os.environ.get("FAKE_CLAUDE_LOG")
prompt = argv[argv.index("-p") + 1] if "-p" in argv else ""
settings_file = argv[argv.index("--settings") + 1] if "--settings" in argv else None
if log:
    with open("%s.%020d-%s" % (log, time.time_ns(), uuid.uuid4().hex), "w", encoding="utf-8") as f:  # one file per call: parallel-safe
        f.write(json.dumps({"cwd": os.getcwd(), "argv": argv, "demigod_home": os.environ.get("DEMIGOD_HOME"),
                            "settings": json.load(open(settings_file, encoding="utf-8")) if settings_file else None,
                            "leaked": sorted(k for k in os.environ if k.startswith("CLAUDE_CODE_")
                                             or k == "CLAUDECODE")}) + "\n")
if "--version" in argv:
    print("0.0.0 (fake)")
    sys.exit(0)
if os.environ.get("FAKE_CLAUDE_HANG"):
    time.sleep(float(os.environ["FAKE_CLAUDE_HANG"]))
sid = argv[argv.index("--resume") + 1] if "--resume" in argv else str(uuid.uuid4())
settings = argv[argv.index("--settings") + 1] if "--settings" in argv else None
mem = json.load(open(settings, encoding="utf-8")).get("autoMemoryDirectory") if settings else None
mode = argv[argv.index("--permission-mode") + 1] if "--permission-mode" in argv else "default"
plugins = json.loads(os.environ.get("FAKE_CLAUDE_PLUGINS", "[]"))
print(json.dumps({"type": "system", "subtype": "init", "session_id": sid, "model": "fake-model",
                  "permissionMode": mode, "tools": ["Read", "Write", "Bash"], "mcp_servers": [],
                  "plugins": plugins, "memory_paths": {"auto": mem + os.sep if mem else None}}))
reply = os.environ.get("FAKE_CLAUDE_REPLY", "fake reply")
usage = {"input_tokens": 1, "output_tokens": 2, "cache_read_input_tokens": 3, "cache_creation_input_tokens": 4}
if prompt == "/context":
    rows = [r.split("|", 1) for r in os.environ.get("FAKE_CLAUDE_MEMORY_FILES", "").split(";") if r]
    reply = "## Context Usage\n\n### Estimated usage by category\n\n| Category | Tokens |\n|---|---|\n| Skills | 1k |\n"
    if rows:
        reply += "\n### Memory Files\n\n| Type | Path | Tokens |\n|------|------|--------|\n"
        reply += "".join("| %s | %s | 10 |\n" % (t, p) for t, p in rows)
    reply += "\n### Skills\n\n| Skill | Source |\n|---|---|\n"
    usage = {}
else:
    for name, content in json.loads(os.environ.get("FAKE_CLAUDE_WRITE", "{}")).items():
        with open(name, "w", encoding="utf-8") as f:
            f.write(content)
    print(json.dumps({"type": "assistant", "message": {"content": [{"type": "text", "text": reply}]}}))
print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "num_turns": 1 if usage else 0,
                  "duration_ms": 5, "total_cost_usd": 0.001 if usage else 0, "result": reply,
                  "session_id": sid, "usage": usage, "permission_denials": []}))
